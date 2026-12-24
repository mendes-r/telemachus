// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ModelProfileInfo,
  Retrospective,
  RetrospectiveFinding,
  RunEvent,
  RunRecord,
  RunRetrospectives,
} from "../../src/engine/index.js";
import { ApiError } from "../../src/ui/api.js";
import { NoticeSign } from "../../src/ui/notice-sign.js";
import { RunDetails } from "../../src/ui/run-details.js";
import type { PickedStep } from "../../src/ui/run-panel.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The server: what it holds of each Run, who follows it, and what it was asked. */
const server = vi.hoisted(() => ({
  runs: {} as Record<string, { record: unknown; events: unknown[] }>,
  state: {} as Record<string, unknown>,
  /** Who hears of every Run's Retrospectives, over the connection the lists share. */
  followers: [] as ((change: never) => void)[],
  /** The Runs whose reports were fetched. */
  fetched: [] as string[],
  asked: [] as unknown[][],
  answer: (() => Promise.resolve({ id: "new" })) as (...args: unknown[]) => Promise<unknown>,
  profiles: { profiles: [] as unknown[], problem: undefined as string | undefined },
}));
vi.mock("../../src/ui/use-live-data.js", () => ({
  live: { workflows: { subscribe: () => () => {} } },
  useRuns: () => [],
  usePerformance: () => undefined,
  useModelProfiles: () => server.profiles.profiles,
  useLoadedModelProfiles: () => server.profiles,
}));
vi.mock("../../src/ui/api.js", async (original) => {
  const ask =
    (what: string) =>
    (...args: unknown[]) => {
      server.asked.push([what, ...args]);
      return server.answer(what, ...args);
    };
  return {
    ...(await original<object>()),
    api: {
      runs: {
        get: async (id: string) => server.runs[id]!.record,
        workflow: async () => ({ workflow: null, changedSince: false }),
        diff: async () => "",
        imageUrl: () => "",
        events(id: string, listener: (e: unknown) => void) {
          queueMicrotask(() => server.runs[id]!.events.forEach(listener));
          return () => {};
        },
        retrospectives: {
          async list(id: string) {
            server.fetched.push(id);
            return server.state[id];
          },
          subscribe(listener: (change: never) => void, onOpen: () => void) {
            server.followers.push(listener);
            onOpen();
            return () => void server.followers.splice(server.followers.indexOf(listener), 1);
          },
          start: ask("start"),
          cancel: ask("cancel"),
          remove: ask("remove"),
        },
      },
    },
  };
});

const profile = (name: string, provider: string, usable = true) =>
  ({ name, provider, model: "m", usable, saved: true, ...(usable ? {} : { problem: "No key" }) }) as ModelProfileInfo;
const EVENTS: RunEvent[] = [
  { type: "step-started", step: "draft" },
  { type: "tool-call", step: "draft", tool: "shell", args: { command: "sleep 90" }, result: "timed out" },
  { type: "step-output", step: "draft", output: "Done." },
  { type: "step-started", step: "publish" },
  { type: "step-output", step: "publish", output: "Published." },
  { type: "run-finished", status: "succeeded" },
];
const record = (id: string, more: Partial<RunRecord> = {}) =>
  ({ id, workflowName: `Flow ${id}`, startedAt: "2026-12-22T12:00:00Z", status: "succeeded", ...more }) as RunRecord;
const finding = (more: Partial<RetrospectiveFinding> = {}): RetrospectiveFinding => ({
  title: "It slept",
  effect: "cost",
  cause: "It polled.",
  certainty: "shown",
  evidence: [{ event: 1, shows: "a sleep of 90 s", step: "draft", visit: 1 }],
  belongs: "workflow",
  change: "Don't poll.",
  cost: { workMs: 1_047_000, incomplete: true },
  ...more,
});
const report = (id: string, more: Partial<Retrospective> = {}): Retrospective => ({
  id,
  runId: "r1",
  model: { profile: `profile-${id}`, provider: "anthropic", model: "m" },
  startedAt: "2026-12-23T12:00:00Z",
  finishedAt: "2026-12-23T12:02:03Z",
  turns: 12,
  usage: { inputTokens: 1000, outputTokens: 20, costUsd: 0, estimatedCostUsd: 0, credits: 0 },
  answer: `Answer ${id}`,
  findings: [],
  dropped: 0,
  times: "kept",
  hasBenchmark: false,
  ...more,
});
const progress = (id: string, state: "running" | "failed" | "cancelled", more = {}) => ({
  id,
  state,
  model: { profile: "deep", provider: "copilot" as const, model: "g" },
  startedAt: new Date().toISOString(),
  turns: 0,
  ...more,
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let nth = 0;
/** A Run of its own for each test: a question being written is kept by Run for as long as the page is open. */
let id: string;
beforeEach(() => {
  id = `r${++nth}`;
  localStorage.clear();
  Element.prototype.scrollIntoView = () => {};
  (globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s };
  server.runs = { [id]: { record: record(id), events: EVENTS }, other: { record: record("other"), events: EVENTS } };
  server.state = { [id]: { reports: [] }, other: { reports: [] } };
  server.followers = [];
  server.fetched = [];
  server.asked = [];
  server.answer = () => Promise.resolve({ id: "new" });
  server.profiles = { profiles: [profile("fast", "anthropic"), profile("deep", "copilot")], problem: undefined };
  host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

function Band({ runId }: { runId: string }) {
  const [picked, onPick] = useState<PickedStep | null>(null);
  return createElement("div", {}, [
    createElement(RunDetails, { key: "band", runId, picked, onPick }),
    createElement(NoticeSign, { key: "sign" }),
  ]);
}
const open = (runId = id) => act(async () => root.render(createElement(Band, { runId })));
const close = () => act(async () => root.render(null));
/** The server says how the Run's Retrospectives stand now. */
const says = (state: Partial<RunRetrospectives>, runId = id) =>
  act(async () => {
    server.state[runId] = { reports: [], ...state };
    const making = state.latest?.state === "running" ? { making: state.latest } : {};
    for (const l of [...server.followers]) l({ runId, ...making } as never);
  });
const buttons = () => [...host.querySelectorAll("button")].filter((b) => !b.closest("[hidden]"));
const button = (name: string) => buttons().find((b) => b.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const tab = () => host.querySelector<HTMLElement>(".retrospective")!;
const text = () => tab().textContent!;
const field = () => tab().querySelector("textarea");
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), value);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
const pick = (select: HTMLSelectElement, value: string) =>
  act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
const announced = () => host.querySelector(".run-details-side > [role=status]")!.textContent;
const notices = () => host.querySelector(".notice-sign [role=alert]")!.textContent;

describe("where it can be asked for", () => {
  it("is a tab of a finished Run, which says before that when it can be", async () => {
    server.runs[id] = { record: record(id, { status: "running" }), events: EVENTS.slice(0, 2) };
    await open();
    await press("Retrospective");
    expect(text()).toContain("once the Run is finished");
    expect(field()).toBeNull();
    expect(server.followers).toEqual([]);
  });

  it("is not there for a Trial", async () => {
    server.runs[id]!.record = record(id, { trial: { measurementId: "m" } as never });
    await open();
    expect(button("Figures")).toBeDefined();
    expect(button("Retrospective")).toBeUndefined();
  });
});

describe("starting one", () => {
  it("asks for the Model Profile, says where the Run goes, and remembers what was picked, apart from the Guide", async () => {
    await open();
    await press("Retrospective");
    expect(text()).toContain("go to Anthropic");
    await pick(tab().querySelector("select")!, "deep");
    expect(text()).toContain("go to Copilot");
    await type("  Why so slow?  ");
    await press("Start Retrospective");
    expect(server.asked).toEqual([["start", id, { model: "deep", question: "Why so slow?" }]]);
    expect(localStorage.getItem("telemachus.retrospective.model")).toBe('"deep"');
    expect(localStorage.getItem("telemachus.guide.model")).toBeNull();
    await open("other");
    await press("Retrospective");
    expect(tab().querySelector("select")!.value).toBe("deep");
  });

  it("is started without a question", async () => {
    await open();
    await press("Retrospective");
    await press("Start Retrospective");
    expect(server.asked[0]![2]).not.toHaveProperty("question");
  });

  it("is off, with the reason beside it, when no Model Profile can be used", async () => {
    server.profiles.profiles = [profile("fast", "anthropic", false)];
    await open();
    await press("Retrospective");
    const start = button("Start Retrospective")!;
    expect(start.disabled).toBe(true);
    const why = document.getElementById(start.getAttribute("aria-describedby")!)!;
    expect(why.textContent).toContain("No Model Profile can be used");
    expect(button("Open settings")).toBeDefined();
  });

  it("tells in a Notice why it was refused, and keeps the question", async () => {
    server.answer = () => Promise.reject(new ApiError(404, "No Model Profile deep", "unknown-model-profile"));
    await open();
    await press("Retrospective");
    await type("Why?");
    await press("Start Retrospective");
    expect(notices()).toContain("No Model Profile deep");
    expect(field()!.value).toBe("Why?");
  });
});

describe("one being made", () => {
  it("shows that it is at work, tells only its start and end, and can be cancelled", async () => {
    await open();
    await press("Retrospective");
    await says({ latest: progress("new", "running", { question: "Why?" }) });
    expect(text()).toContain("Looking into this Run");
    expect(text()).toContain("Why?");
    expect(text()).toContain("deep — Copilot · g");
    expect(field()).toBeNull();
    const started = announced();
    expect(started).toContain("being made");
    await says({ latest: progress("new", "running", { turns: 7 }) });
    expect(text()).toContain("Turn 7");
    expect(announced()).toBe(started);
    expect(server.fetched).toEqual([id]);
    expect(tab().querySelector("[role=status]")).toBeNull();
    await press("Cancel Retrospective");
    expect(server.asked).toEqual([["cancel", id]]);
    await says({ latest: progress("new", "cancelled", { question: "Why?" }) });
    expect(announced()).toContain("cancelled");
    expect(field()!.value).toBe("Why?");
    expect(notices()).toBe("");
  });

  it("goes on when the band is closed, and is there on return", async () => {
    await open();
    await close();
    expect(server.followers).toEqual([]);
    server.state[id] = { reports: [], latest: progress("new", "running") };
    await open();
    await press("Retrospective");
    expect(text()).toContain("Looking into this Run");
  });

  it("that fails is a Notice with the reason, once dismissed for good, and what was asked is still in the form", async () => {
    await open();
    await press("Retrospective");
    await type("Why?");
    await press("Start Retrospective");
    await says({ latest: progress("new", "running", { question: "Why?" }) });
    const failed = { latest: progress("new", "failed", { question: "Why?", error: "502 from upstream" }) };
    await says(failed);
    expect(notices()).toContain("502 from upstream");
    expect(field()!.value).toBe("Why?");
    await act(async () => host.querySelector<HTMLElement>(".notice-dismiss")!.click());
    expect(notices()).toBe("");
    await close();
    await open();
    expect(notices()).toBe("");
    // Changed since, it is not put back as it was asked.
    await press("Retrospective");
    await type("");
    expect(field()!.value).toBe("");
  });

  it("clears the form and opens the report of the one who waited, without leaving the tab in view", async () => {
    await open();
    await press("Retrospective");
    await type("Why?");
    await press("Start Retrospective");
    await says({ latest: progress("new", "running", { question: "Why?" }) });
    await press("Steps");
    await says({ reports: [report("new", { question: "Why?" })] });
    expect(announced()).toBe("The Retrospective is ready.");
    expect(button("Steps")!.getAttribute("aria-pressed")).toBe("true");
    await press("Retrospective");
    expect(text()).toContain("Answer new");
    expect(field()).toBeNull();
    await press("New Retrospective");
    expect(field()!.value).toBe("");
  });

  it("keeps the form open while its text is cleared, after the band was closed and opened again", async () => {
    server.state[id] = { reports: [report("old")] };
    await open();
    await press("Retrospective");
    await press("New Retrospective");
    await type("Why?");
    await close();
    await open();
    await press("Retrospective");
    expect(field()!.value).toBe("Why?");
    field()!.focus();
    await type("");
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    await press("New Retrospective");
    expect(field()).toBeNull();
  });

  it("closes the form for its report, also when its making was never heard of", async () => {
    server.state[id] = { reports: [report("old")] };
    await open();
    await press("Retrospective");
    await press("New Retrospective");
    await type("Why?");
    await press("Start Retrospective");
    await says({ reports: [report("new"), report("old")] });
    expect(text()).toContain("Answer new");
    expect(field()).toBeNull();
  });

  it("leaves a way to start another when the last report is deleted with the form closed by hand", async () => {
    server.state[id] = { reports: [report("old")] };
    await open();
    await press("Retrospective");
    await press("New Retrospective");
    await press("New Retrospective");
    expect(field()).toBeNull();
    await says({ reports: [] });
    expect(field()).not.toBeNull();
  });

  it("leaves the report that was open when it fails before the server has answered the start", async () => {
    server.state[id] = { reports: [report("old")] };
    let answers!: (v: unknown) => void;
    server.answer = () => new Promise((resolve) => (answers = resolve));
    await open();
    await press("Retrospective");
    await press("New Retrospective");
    await press("Start Retrospective");
    await says({ reports: [report("old")], latest: progress("quick", "running") });
    await says({ reports: [report("old")], latest: progress("quick", "failed", { error: "502 from upstream" }) });
    await act(async () => answers({ id: "quick" }));
    expect(text()).toContain("Answer old");
    expect(notices()).toContain("502 from upstream");
  });

  it("doesn't take away the report being read when it is made in another window", async () => {
    server.state[id] = { reports: [report("old")] };
    await open();
    await press("Retrospective");
    await says({ reports: [report("old")], latest: progress("new", "running") });
    expect(text()).toContain("Answer old");
    await says({ reports: [report("new"), report("old")] });
    expect(text()).toContain("Answer old");
    await press("Open it");
    expect(text()).toContain("Answer new");
    expect(text()).not.toContain("Answer old");
  });

  it("is not shown on another Run, nor what was asked there", async () => {
    await open();
    await press("Retrospective");
    await type("Why?");
    await says({ latest: progress("new", "running") });
    await open("other");
    await press("Retrospective");
    expect(text()).not.toContain("Looking into");
    expect(field()!.value).toBe("");
    expect(announced()).toBe("");
  });
});

describe("a report", () => {
  const show = async (...reports: Retrospective[]) => {
    server.state[id] = { reports };
    await open();
    await press("Retrospective");
  };

  it("answers first, then says of each finding what it cost, why, and what to change where", async () => {
    await show(
      report("a", {
        question: "Why so slow?",
        findings: [
          finding({ replacement: { old: "Open a PR.", new: "Open a PR. <b>Don't</b> check." }, place: "Step draft" }),
          finding({ title: "It guessed", effect: "failure", certainty: "likely", cost: { incomplete: true } }),
        ],
        hasBenchmark: true,
      }),
    );
    let from = 0;
    for (const part of [
      "Why so slow?",
      "Answer a",
      "It slept",
      "At least 17 min 27 s of work",
      "Shown by the Run",
      "It polled.",
      "In the Workflow: Step draft",
      "Don't poll.",
      "Open a PR.",
      "Open a PR. <b>Don't</b> check.",
      "a sleep of 90 s",
      "It guessed",
      "failure",
      "Its time isn't recorded",
      "Likely",
      "a Measurement can tell",
      "profile-a — Anthropic · m",
      "2 min 3 s, 12 Turns",
    ]) {
      const at = text().indexOf(part, from);
      expect(at, part).toBeGreaterThanOrEqual(0);
      from = at;
    }
    expect(tab().querySelector("b")).toBeNull();
  });

  it("tells nothing worth changing from findings that were left out", async () => {
    await show(report("a", { dropped: 2 }), report("b"));
    expect(text()).toContain("doesn't mean there is nothing worth changing");
    await pick(tab().querySelector("select")!, "b");
    expect(text()).toContain("Nothing worth changing was found.");
    expect(text()).toContain("profile-b — Anthropic");
  });

  it("leads from its evidence to that event in Steps, each time", async () => {
    await show(report("a", { findings: [finding()] }));
    for (let n = 0; n < 2; n++) {
      await press("a sleep of 90 s");
      expect(button("Steps")!.getAttribute("aria-pressed")).toBe("true");
      const marked = host.querySelector(".feed-evidence")!;
      expect(marked.textContent).toContain("timed out");
      expect(document.activeElement).toBe(marked);
      await press("Retrospective");
    }
  });

  it("folds a long list of evidence", async () => {
    const evidence = Array.from({ length: 12 }, (_, i) => ({ event: 1, shows: `poll ${i}`, step: "draft", visit: 1 }));
    await show(report("a", { findings: [finding({ evidence })] }));
    const more = [...tab().querySelectorAll("details")].find((d) => d.textContent!.startsWith("7 more"))!;
    expect(more.open).toBe(false);
    expect(more.textContent).toContain("poll 5");
  });

  it("is copied as Markdown, and says so, or that it couldn't be", async () => {
    const copied: string[] = [];
    const clipboard = (writeText: (t: string) => Promise<void>) =>
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    clipboard(async (t) => void copied.push(t));
    await show(report("a", { findings: [finding()] }));
    await press("Copy as Markdown");
    expect(copied[0]).toContain(`# Retrospective of Flow ${id}`);
    expect(tab().querySelector("[role=status]")!.textContent).toBe("Copied");
    clipboard(() => Promise.reject(new Error("denied")));
    await press("Copy as Markdown");
    expect(tab().querySelector("[role=status]")!.textContent).toBe("");
    expect(notices()).toContain("couldn't be copied");
  });

  it("is deleted after asking", async () => {
    await show(report("a"), report("b"));
    await press("Delete…");
    expect(server.asked).toEqual([]);
    await press("Cancel");
    expect(document.activeElement).toBe(button("Delete…"));
    await press("Delete…");
    await press("Delete");
    expect(server.asked).toEqual([["remove", id, "a"]]);
    await says({ reports: [report("b")] });
    expect(text()).toContain("Answer b");
  });
});
