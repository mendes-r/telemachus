import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEngine, type Engine, type HostAdapter, type RunEvent, type RunRecord } from "../../src/engine/index.js";
import type { SessionRequest } from "../../src/engine/host.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const INSTRUCTIONS = readFileSync(new URL("../../src/engine/shipped/retrospective.md", import.meta.url), "utf8");

const WORKFLOW = `
name: Ship
steps:
  - id: pr
    instruction: Open the PR.
    model: worker
    files: { write: true }
    skills: { required: [pr] }
`;
const FILES = {
  "AGENTS.md": "Always run the checks.\n",
  ".env": "TOKEN=hunter2",
  ".claude/skills/pr/SKILL.md": "---\nname: pr\ndescription: PRs\n---\n\nShow evidence.\n",
  ".telemachus/model-profiles.yaml":
    "profiles:\n  - { name: worker, provider: claude-code, model: sonnet }\n  - { name: examiner, provider: copilot, model: gpt }\n",
  ".telemachus/workflows/ship.yaml": WORKFLOW,
};

const work: FakeTurn[] = [
  { calls: [{ name: "search", args: { pattern: "x" } }], usage: { inputTokens: 100, outputTokens: 10 } },
  { text: "Done.", usage: { inputTokens: 200, outputTokens: 20 } },
];

/** A Workspace whose Runs replay `run` and whose Retrospectives replay `examine`. */
async function open(examine: FakeTurn[] | HostAdapter, run: FakeTurn[] = work, files: Record<string, string> = {}) {
  ws = createFixtureWorkspace({ ...FILES, ...files });
  const examiner = Array.isArray(examine) ? new FakeHost(examine) : examine;
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": new FakeHost([...run]), copilot: examiner },
  });
  return examiner as FakeHost;
}
const finishedRun = async (): Promise<RunRecord> => (await engine.startRun("ship", {})).done;

const finding = (events: number[], more: Record<string, unknown> = {}) => ({
  title: "It searched for nothing",
  effect: "cost",
  cause: "The instruction doesn't say where to look.",
  certainty: "likely",
  evidence: events.map((event) => ({ event, shows: "It searched." })),
  belongs: "workflow",
  place: "Step pr",
  change: "Say where to look.",
  ...more,
});
const submit = (findings: unknown[], more: Record<string, unknown> = {}): FakeTurn => ({
  calls: [{ name: "submit_findings", args: { findings, ...more } }],
  usage: { inputTokens: 1000, outputTokens: 50, credits: 2 },
});
const make = async (runId: string, question?: string) =>
  (await engine.startRetrospective(runId, { model: "examiner", ...(question ? { question } : {}) })).done;
const saved = (record: RunRecord) => join(ws.dir, ".telemachus/runs", `${record.id}.json`);
const folder = (runId: string) => join(ws.dir, ".telemachus/retrospectives", runId);

/** Puts a record in the Workspace as if a Telemachus had saved it. */
function seed(events: RunEvent[], more: Partial<RunRecord> = {}): string {
  const id = more.id ?? "seeded";
  const record = {
    id,
    workflowId: "ship",
    workflowName: "Ship",
    inputs: {},
    status: "succeeded",
    startedAt: "2026-01-01T00:00:00.000Z",
    outputs: {},
    measurements: { steps: {}, total: {} },
    events,
    approvals: [],
    questions: [],
    ...more,
  };
  mkdirSync(join(ws.dir, ".telemachus/runs"), { recursive: true });
  writeFileSync(join(ws.dir, ".telemachus/runs", `${id}.json`), JSON.stringify(record));
  return id;
}
const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString();
const call = (from: number, to: number): RunEvent => ({
  type: "tool-call",
  step: "pr",
  tool: "run_command",
  args: {},
  result: "ok",
  startedAt: at(from),
  at: at(to),
});
/** One Turn whose calls, events 3 to 9, take 10 s, 20 s and so on, one after another. */
const timed = (): RunEvent[] => {
  const events: RunEvent[] = [
    { type: "run-started", at: at(0) },
    { type: "step-started", step: "pr", at: at(0) },
    { type: "turn", step: "pr", turn: 1, at: at(0) },
  ];
  for (let i = 1, start = 0; i <= 7; start += i++ * 10) events.push(call(start, start + i * 10));
  events.push(
    { type: "turn-ended", step: "pr", at: at(300) },
    { type: "step-output", step: "pr", output: "o", at: at(300) },
    { type: "run-finished", status: "succeeded", at: at(300) },
  );
  return events;
};

describe("making a Retrospective", () => {
  it("gives the model the Run, what it used and read-only tools, and keeps its report", async () => {
    const examiner = await open([submit([finding([4])])]);
    const run = await finishedRun();
    expect(run.events[4]).toMatchObject({ type: "tool-call", tool: "search" });

    expect(await make(run.id)).toMatchObject({ state: "made" });

    const [{ request, sent }] = examiner.sessions;
    expect(request.systemPrompt).toBe(INSTRUCTIONS);
    expect(request.tools.map((t) => t.name).sort()).toEqual([
      "list_events",
      "list_files",
      "read_as_run",
      "read_event",
      "read_file",
      "search_files",
      "submit_findings",
    ]);
    expect(request.cwd).not.toContain(ws.dir);
    const told = sent[0]!.join("\n");
    expect(told).toContain('Visit 1 of Step "pr"');
    expect(told).toContain("event 4: search");
    expect(told).toContain("instruction: Open the PR.");
    expect(told).toContain(".claude/skills/pr/SKILL.md");
    expect(told).toContain("AGENTS.md");

    const { reports, latest } = await engine.retrospectives(run.id);
    expect(latest).toBeUndefined();
    expect(reports).toMatchObject([
      {
        runId: run.id,
        model: { profile: "examiner", provider: "copilot", model: "gpt" },
        times: "kept",
        hasBenchmark: false,
        dropped: 0,
        turns: 1,
        usage: { inputTokens: 1000, outputTokens: 50, credits: 2, costUsd: 0, estimatedCostUsd: 0 },
        findings: [
          {
            title: "It searched for nothing",
            certainty: "likely",
            belongs: "workflow",
            evidence: [{ event: 4, shows: "It searched.", step: "pr", visit: 1 }],
            cost: { workMs: expect.any(Number) },
          },
        ],
      },
    ]);
  });

  it("works the costs out itself, drops findings without real evidence, and keeps the five that matter most", async () => {
    await open([
      submit([
        finding([3], { title: "10 s" }),
        finding([9, 9], { title: "70 s" }),
        finding([], { title: "none named" }),
        finding([4, 99], { title: "no such event" }),
        finding([4.5], { title: "no event at all" }),
        finding([4], { title: "wrong", effect: "failure" }),
        finding([5, 6], { title: "30 s and 40 s" }),
        finding([8], { title: "60 s" }),
        finding([7], { title: "50 s" }),
      ]),
    ]);
    const id = seed(timed());
    await make(id);
    const [report] = (await engine.retrospectives(id)).reports;
    expect(report!.findings.map((f) => [f.title, f.cost.workMs])).toEqual([
      ["wrong", 20_000],
      ["70 s", 70_000],
      ["30 s and 40 s", 70_000],
      ["60 s", 60_000],
      ["50 s", 50_000],
    ]);
    expect(report!.dropped).toBe(3);
  });

  it("keeps a report that found nothing worth changing", async () => {
    await open([submit([])]);
    const run = await finishedRun();
    await make(run.id);
    expect((await engine.retrospectives(run.id)).reports).toMatchObject([{ findings: [], dropped: 0 }]);
  });

  it("says whether the Workflow has a Benchmark to measure a change with", async () => {
    await open([submit([])]);
    const run = await finishedRun();
    await engine.setBenchmarkSettings("ship", {});
    expect((await engine.benchmarks()).map((b) => b.id)).toEqual(["ship"]);
    await make(run.id);
    expect((await engine.retrospectives(run.id)).reports[0]!.hasBenchmark).toBe(true);
  });

  it("puts the asker's question first, and wants it answered", async () => {
    const examiner = await open([submit([]), submit([], { answer: "It polled." })]);
    const run = await finishedRun();
    await make(run.id, "Why did PR take so long?");
    expect(examiner.sessions[0]!.sent[0]!.join("\n")).toContain("Why did PR take so long?");
    expect(examiner.sessions[0]!.results[0]).toMatchObject({ isError: true });
    expect((await engine.retrospectives(run.id)).reports).toMatchObject([
      { question: "Why did PR take so long?", answer: "It polled.", turns: 2 },
    ]);
  });

  it("has findings of the wrong form sent again", async () => {
    const examiner = await open([submit([{ title: "?" }]), submit([])]);
    const run = await finishedRun();
    expect(await make(run.id)).toMatchObject({ state: "made" });
    expect(examiner.sessions[0]!.results[0]).toMatchObject({ isError: true, text: expect.stringContaining("cause") });
  });

  it("says so for a Run saved before Turns and tool calls had times", async () => {
    const examiner = await open([submit([finding([3])])]);
    const events = timed().flatMap((e): RunEvent[] => {
      if (e.type === "turn-ended") return [];
      const { at: _, startedAt: __, ...rest } = e as RunEvent & { at?: string; startedAt?: string };
      return [e.type === "turn" || e.type === "tool-call" ? (rest as RunEvent) : e];
    });
    const id = seed(events);
    await make(id);
    expect(examiner.sessions[0]!.sent[0]!.join("\n")).toContain("no times for its Turns and tool calls");
    expect((await engine.retrospectives(id)).reports).toMatchObject([
      { times: "missing", findings: [{ cost: { incomplete: true } }] },
    ]);
  });

  it("changes nothing of the Run, its figures or Performance", async () => {
    await open([submit([finding([4])])]);
    const run = await finishedRun();
    const before = [readFileSync(saved(run), "utf8"), await engine.getRun(run.id), await engine.performance()];
    await make(run.id);
    expect([readFileSync(saved(run), "utf8"), await engine.getRun(run.id), await engine.performance()]).toEqual(before);
    expect(await engine.listRuns()).toHaveLength(1);
  });
});

describe("which Runs can have one", () => {
  it("takes a failed, a cancelled, a Draft and a Reference Run", async () => {
    await open(
      [submit([]), submit([]), submit([]), submit([])],
      [{ fails: new Error("boom") }, { fails: new Error("boom") }],
    );
    const failed = await finishedRun();
    expect(failed.status).toBe("failed");
    expect(await make(failed.id)).toMatchObject({ state: "made" });
    const cancelled = seed(timed(), { id: "cancelled", status: "cancelled" });
    expect(await make(cancelled)).toMatchObject({ state: "made" });
    const reference = seed(timed(), {
      id: "reference",
      reference: { grader: { command: ["true"] } as never, state: "frozen" },
    });
    expect(await make(reference)).toMatchObject({ state: "made" });
    ws.write({ ".telemachus/workflows/ship.yaml": WORKFLOW.replace("Open the PR.", "Draft it.") });
    const draft = await finishedRun();
    expect(draft.draft).toBe(true);
    expect(await make(draft.id)).toMatchObject({ state: "made" });
  });

  it("refuses a Trial, a Run that is not finished and one there is not", async () => {
    await open([]);
    const trial = seed(timed(), { id: "trial", trial: { benchmarkRunId: "m", repository: "t" } });
    await expect(make(trial)).rejects.toMatchObject({ code: "run-is-trial" });
    const paused = seed(timed().slice(0, -1), { id: "paused", status: "paused" });
    await expect(make(paused)).rejects.toMatchObject({ code: "run-active" });
    await expect(make("nope")).rejects.toMatchObject({ code: "unknown-run" });
    await expect(make("../runs/trial")).rejects.toMatchObject({ code: "unknown-run" });
  });

  it("refuses a Model Profile there is not, and a request that is no request", async () => {
    await open([]);
    const run = await finishedRun();
    await expect(engine.startRetrospective(run.id, { model: "gone" })).rejects.toMatchObject({
      code: "unknown-model-profile",
    });
    for (const asked of [{}, { model: "examiner", question: 3 }, { model: "examiner", question: "x".repeat(10_000) }])
      await expect(engine.startRetrospective(run.id, asked as never)).rejects.toMatchObject({
        code: "invalid-retrospective",
      });
    expect((await engine.retrospectives(run.id)).latest).toBeUndefined();
  });
});

describe("what the model can look up", () => {
  const looks = (...calls: { name: string; args: unknown }[]) => [{ calls }, submit([])];
  const answers = (examiner: FakeHost) => examiner.sessions[0]!.results.map((r) => r.text);

  it("reads events and Workspace files in parts, and no `.env` file", async () => {
    const examiner = await open(
      looks(
        { name: "read_event", args: { event: 4 } },
        { name: "list_events", args: { containing: "Done" } },
        { name: "read_file", args: { path: "AGENTS.md" } },
        { name: "list_files", args: {} },
        { name: "search_files", args: { text: "hunter2" } },
        { name: "read_file", args: { path: ".env" } },
        { name: "read_event", args: {} },
      ),
    );
    await make((await finishedRun()).id);
    const [event, list, file, folder, search, env, wrong] = answers(examiner);
    expect(event).toContain("tool: search");
    expect(list).toContain("step-output");
    expect(file).toContain("Always run the checks.");
    expect(folder).toContain("AGENTS.md");
    expect(folder).not.toContain(".env");
    expect(search).toBe("No matches.");
    expect(env).toMatch(/^Refused/);
    expect(wrong).toMatch(/event/);
  });

  it("gives the Workflow, skills and AGENTS.md as the Run had them, and says how they are today", async () => {
    const examiner = await open(
      looks(
        { name: "read_as_run", args: { path: ".claude/skills/pr/SKILL.md" } },
        { name: "read_as_run", args: { path: "AGENTS.md" } },
        { name: "read_as_run", args: { path: ".env" } },
      ),
    );
    const run = await finishedRun();
    ws.write({ ".claude/skills/pr/SKILL.md": "---\nname: pr\ndescription: PRs\n---\n\nNo evidence.\n" });
    await make(run.id);
    const [skill, agents, env] = answers(examiner);
    expect(skill).toContain("Show evidence.");
    expect(agents).toContain("Always run the checks.");
    expect(env).toMatch(/^There is no/);
    const told = examiner.sessions[0]!.sent[0]!.join("\n");
    expect(told).toMatch(/pr\/SKILL\.md.*changed since/);
    expect(told).toMatch(/AGENTS\.md.*the same today/);
  });

  it("says what of a Draft Run can't be read back", async () => {
    const examiner = await open([submit([])]);
    ws.write({ ".claude/skills/pr/SKILL.md": "---\nname: pr\ndescription: PRs\n---\n\nUncommitted.\n" });
    const run = await finishedRun();
    expect(run.draftSkill).toBe("pr");
    await make(run.id);
    const told = examiner.sessions[0]!.sent[0]!.join("\n");
    expect(told).toContain("instruction: Open the PR.");
    expect(told).toMatch(/skill "pr".*can't be read back/);
    expect(told).not.toContain("Show evidence.");
  });

  it("says which files the Run may have read that were never committed, and which it can't give as they were", async () => {
    const examiner = await open([submit([])], work, {
      ".claude/skills/pr/scripts/check.sh": "echo then\n",
      ".gitignore": "local/\n",
    });
    ws.write({
      "local/AGENTS.md": "Ignored by git.\n",
      "new/AGENTS.md": "Not added yet.\n",
      "node_modules/p/AGENTS.md": "A package's.\n",
    });
    await make((await finishedRun()).id);
    const lines = examiner.sessions[0]!.sent[0]!.join("\n").split("\n");
    for (const path of ["local/AGENTS.md", "new/AGENTS.md"])
      expect(lines.find((l) => l.includes(path))).toMatch(/not committed.*may have read.*can't be read back/);
    expect(lines.filter((l) => l.includes("node_modules"))).toEqual([]);
    expect(lines.find((l) => l.includes("scripts/check.sh"))).toMatch(/skill "pr".*not given as the Run had/);
  });

  it("says that an AGENTS.md may have been there that is gone today", async () => {
    const examiner = await open([submit([])]);
    await make((await finishedRun()).id);
    const told = examiner.sessions[0]!.sent[0]!.join("\n");
    expect(told).toMatch(/AGENTS\.md.*untracked or ignored.*not recorded/);
    expect(told).not.toMatch(/other files in the folder/);
  });

  it("says that nothing can be read back of a Run whose commit is gone", async () => {
    const examiner = await open([submit([])]);
    await make(seed(timed(), { workflowVersion: "0".repeat(40), baseCommit: "0".repeat(40) }));
    expect(examiner.sessions[0]!.sent[0]!.join("\n")).toMatch(/Workflow.*can't be read back/);
  });
});

/** A model that never answers, and that doesn't notice being told to stop. */
const deaf = () => {
  const requests: SessionRequest[] = [];
  const host: HostAdapter = {
    async startSession(request) {
      requests.push(request);
      return {
        send: () => {
          request.turnStarted();
          return new Promise<string>(() => {});
        },
        close: async () => {},
      };
    },
  };
  return { host, requests };
};

describe("one at a time", () => {
  it("refuses a second one for the Run, also when both start at once, and goes on with the first", async () => {
    const { host, requests } = deaf();
    await open(host);
    const run = await finishedRun();
    const other = seed(timed());
    const both = await Promise.allSettled([
      engine.startRetrospective(run.id, { model: "examiner" }),
      engine.startRetrospective(run.id, { model: "examiner" }),
    ]);
    expect(both.map((b) => b.status)).toEqual(["fulfilled", "rejected"]);
    expect((both[1] as PromiseRejectedResult).reason).toMatchObject({ code: "retrospective-active" });
    // Another Run's is its own.
    await engine.startRetrospective(other, { model: "examiner" });
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect((await engine.retrospectives(run.id)).latest).toMatchObject({ state: "running", turns: 1 });
  });

  it("saves nothing when it is cancelled, and can be made again", async () => {
    const { host, requests } = deaf();
    await open(host);
    const run = await finishedRun();
    const { done } = await engine.startRetrospective(run.id, { model: "examiner", question: "Why?" });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(await engine.cancelRetrospective(run.id)).toMatchObject({ reports: [], latest: { state: "cancelled" } });
    expect(await done).toMatchObject({ state: "cancelled" });
    expect(requests[0]!.signal!.aborted).toBe(true);
    expect(existsSync(folder(run.id))).toBe(false);
    await expect(engine.cancelRetrospective(run.id)).rejects.toMatchObject({ code: "retrospective-not-active" });
    await engine.startRetrospective(run.id, { model: "examiner" });
    expect((await engine.retrospectives(run.id)).latest).toMatchObject({ state: "running" });
  });

  it.each<[string, FakeTurn[], string, RegExp]>([
    ["the model fails", [{ fails: new Error("502 from upstream") }], "model-failed", /502 from upstream/],
    ["a limit is met", [{ limit: { reason: "Weekly limit" } }], "limit-reached", /Weekly limit/],
    [
      "it reaches the Turn limit",
      Array.from({ length: 200 }, () => ({ calls: [{ name: "list_events", args: {} }] })),
      "model-failed",
      /Turns/,
    ],
  ])("saves nothing and keeps the reason when %s", async (_, script, code, reason) => {
    await open(script);
    const run = await finishedRun();
    await make(run.id, "Why?");
    expect(await engine.retrospectives(run.id)).toMatchObject({
      reports: [],
      latest: { state: "failed", code, error: expect.stringMatching(reason), question: "Why?" },
    });
    expect(existsSync(folder(run.id))).toBe(false);
  });
});

describe("keeping them", () => {
  it("keeps earlier ones, newest first, out of git and away from the Run records", async () => {
    await open([submit([], { answer: "one" }), submit([], { answer: "two" })]);
    const run = await finishedRun();
    await make(run.id);
    await make(run.id);
    const { reports } = await engine.retrospectives(run.id);
    expect(reports.map((r) => r.answer)).toEqual(["two", "one"]);
    expect(readdirSync(folder(run.id))).toHaveLength(2);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: ws.dir, encoding: "utf8" })).not.toMatch(/retro/);

    await engine.deleteRetrospective(run.id, reports[0]!.id);
    expect((await engine.retrospectives(run.id)).reports.map((r) => r.answer)).toEqual(["one"]);
    for (const id of [reports[0]!.id, "../../runs/x", ""])
      await expect(engine.deleteRetrospective(run.id, id)).rejects.toMatchObject({ code: "unknown-retrospective" });
  });

  it("keeps them when the branch is discarded, and deletes them with the Run", async () => {
    await open([submit([])]);
    const run = await finishedRun();
    await make(run.id);
    await engine.discardRun(run.id);
    expect((await engine.retrospectives(run.id)).reports).toHaveLength(1);
    await engine.deleteRun(run.id);
    expect(existsSync(folder(run.id))).toBe(false);
    await expect(engine.retrospectives(run.id)).rejects.toMatchObject({ code: "unknown-run" });
  });

  it("leaves none behind when the Run is deleted while one is being made", async () => {
    // It submits its findings however late, and whatever it was told.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await open({
      async startSession(request) {
        return {
          async send() {
            request.turnStarted();
            await held;
            await request.callTool("submit_findings", { findings: [] }).catch(() => {});
            return "";
          },
          async close() {},
        };
      },
    });
    const run = await finishedRun();
    const { done } = await engine.startRetrospective(run.id, { model: "examiner" });
    const deleting = engine.deleteRun(run.id);
    release();
    await deleting;
    expect(await done).toMatchObject({ state: "cancelled" });
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(folder(run.id))).toBe(false);
    await expect(make(run.id)).rejects.toMatchObject({ code: "unknown-run" });
  });

  it("starts none for a Run that is deleted at the same moment", async () => {
    await open([submit([])]);
    const run = await finishedRun();
    const [started] = await Promise.allSettled([make(run.id), engine.deleteRun(run.id)]);
    if (started.status === "fulfilled") expect(started.value).toMatchObject({ state: "cancelled" });
    expect(existsSync(folder(run.id))).toBe(false);
  });

  it("is stopped when Telemachus closes, saving nothing", async () => {
    const { host, requests } = deaf();
    await open(host);
    const run = await finishedRun();
    const { done } = await engine.startRetrospective(run.id, { model: "examiner" });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await engine.close();
    expect(await done).toMatchObject({ state: "cancelled" });
    expect(requests[0]!.signal!.aborted).toBe(true);
    expect(existsSync(folder(run.id))).toBe(false);
  });

  it("tells of each change which Run it is, with how far it is only while it is being made", async () => {
    await open([{ calls: [{ name: "list_events", args: {} }] }, submit([])]);
    const run = await finishedRun();
    const seen: string[] = [];
    const off = engine.onRetrospectives(({ runId, making }) => {
      expect(runId).toBe(run.id);
      seen.push(making ? `${making.state} ${making.turns}` : "look again");
    });
    await make(run.id);
    expect(seen).toEqual(["running 0", "running 1", "running 2", "look again"]);
    const { reports } = await engine.retrospectives(run.id);
    await engine.deleteRetrospective(run.id, reports[0]!.id);
    expect(seen.slice(4)).toEqual(["look again"]);
    off();
    await engine.startRetrospective(run.id, { model: "examiner" }).then(({ done }) => done);
    expect(seen).toHaveLength(5);
  });
});
