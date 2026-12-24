import { AIMessage } from "@langchain/core/messages";
import type { Hono } from "hono";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type RunEvent } from "../../src/engine/index.js";
import "../setup/run-state-invariant.js";
import { createApp } from "../../src/server/app.js";
import { ApiError, createApi, type ApiDeps } from "../../src/ui/api.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

/** An EventSource that reads the app's SSE response in-process, so streams are tested without a network. */
function sseOver(app: Hono): ApiDeps["EventSource"] {
  return class {
    private listeners = new Map<string, ((e: { data: string }) => void)[]>();
    private closed = false;
    constructor(url: string) {
      void Promise.resolve(app.request(url))
        .then((res) => res.text())
        .then((text) => {
          for (const block of text.split("\n\n")) {
            const lines = block.split("\n");
            const data = lines.find((l) => l.startsWith("data:"));
            if (!data) continue;
            const type =
              lines
                .find((l) => l.startsWith("event:"))
                ?.slice(6)
                .trim() ?? "message";
            if (!this.closed) for (const l of this.listeners.get(type) ?? []) l({ data: data.slice(5).trim() });
          }
        });
    }
    addEventListener(type: string, listener: (e: { data: string }) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    close() {
      this.closed = true;
    }
  } as unknown as ApiDeps["EventSource"];
}

async function clientFor(files: Record<string, string>, env: Record<string, string>, script: AIMessage[] = []) {
  ws = createFixtureWorkspace(files);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env,
    chatModelFactory: () => new ScriptedChatModel([...script]),
  });
  const app = createApp(engine);
  return createApi({ fetch: (url, init) => Promise.resolve(app.request(url, init)), EventSource: sseOver(app) });
}

const HELLO = {
  ".telemachus/workflows/hello.yaml":
    "name: Hello\ninputs:\n  - { name: who, type: string }\nsteps:\n  - { id: greet, instruction: Greet., model: { name: m } }\n",
};

it("creates, saves, validates, lists and removes Workflows through the engine's own types", async () => {
  const api = await clientFor({}, { ANTHROPIC_API_KEY: "k" });
  await api.modelProfiles.add({ name: "fast", provider: "anthropic", model: "m" });
  const created = await api.workflows.create("Starter");
  expect(created).toMatchObject({ valid: true, workflow: { name: "Starter" } });

  const saved = await api.workflows.save(created.id, { ...created.workflow!, name: "Renamed" });
  expect(saved.workflow?.name).toBe("Renamed");
  expect(await api.workflows.list()).toMatchObject([{ id: created.id, workflow: { name: "Renamed" } }]);
  expect(await api.workflows.validate(created.id)).toMatchObject({ problems: [] });
  expect(await api.workflows.validate("nope")).toBeUndefined();

  await api.workflows.remove(created.id);
  expect(await api.workflows.list()).toEqual([]);
  await expect(api.workflows.remove(created.id)).rejects.toMatchObject({ code: "unknown-workflow", status: 404 });
});

it("adds, changes and removes Model Profiles, naming the Steps in the way of a removal", async () => {
  const api = await clientFor(HELLO, { ANTHROPIC_API_KEY: "k" });
  // A name with the characters a URL gives meaning to.
  await api.modelProfiles.add({ name: "a/b 50% · ?#", provider: "openai", model: "x" });
  const renamed = await api.modelProfiles.update("a/b 50% · ?#", { name: "c/d", default: true });
  expect(renamed.profiles[0]).toMatchObject({ name: "c/d", default: true, usable: false });
  expect((await api.modelProfiles.remove("c/d")).profiles.map((p) => p.name)).toEqual(["Anthropic · m"]);
  await expect(api.modelProfiles.remove("Anthropic · m")).rejects.toMatchObject({
    code: "model-profile-in-use",
    status: 409,
    problems: ['Workflow "Hello", Step "greet"'],
  });
  await expect(api.modelProfiles.update("gone", {})).rejects.toMatchObject({ status: 404 });
  await expect(api.modelProfiles.add({ name: "", provider: "openai", model: "x" })).rejects.toMatchObject({
    code: "invalid-model-profile",
    status: 400,
  });
  expect((await api.modelProfiles.list({ fresh: true })).profiles).toHaveLength(1);
});

it("starts a Run, replays its events, and serves the record, history, approvals and performance", async () => {
  const api = await clientFor(HELLO, { ANTHROPIC_API_KEY: "k" }, [new AIMessage("Hi there")]);
  const { id } = await api.runs.start("hello", { who: "Ada" });

  const events: RunEvent[] = [];
  await new Promise<void>((resolve) => {
    const stop = api.runs.events(id, (event) => {
      events.push(event);
      if (event.type === "run-finished") {
        stop();
        resolve();
      }
    });
  });
  expect(events.map((e) => e.type)).toContain("step-output");
  expect(events.at(-1)).toMatchObject({ type: "run-finished", status: "succeeded" });

  expect(await api.runs.get(id)).toMatchObject({ id, workflowId: "hello", status: "succeeded" });
  expect(await api.runs.list()).toMatchObject([{ id }]);
  expect(await api.approvals.list()).toEqual([]);
  expect(await api.performance.get()).toHaveProperty("runs");
});

it("diffs a finished Run's branch, then reports run-discarded once it is discarded", async () => {
  const api = await clientFor(HELLO, { ANTHROPIC_API_KEY: "k" }, [new AIMessage("Hi there")]);
  const { id } = await api.runs.start("hello", { who: "Ada" });
  await engine.idle();

  expect(await api.runs.diff(id)).toBe("");
  await api.runs.discard(id);
  await expect(api.runs.diff(id)).rejects.toMatchObject({ code: "run-discarded", status: 409 });
});

it("rejects with an ApiError carrying the engine's code, message and status", async () => {
  const api = await clientFor(HELLO, {});
  const missingKey = await api.runs.start("hello", { who: "Ada" }).catch((e) => e);
  expect(missingKey).toBeInstanceOf(ApiError);
  expect(missingKey).toMatchObject({ code: "model-profile-unusable", status: 400 });
  expect(missingKey.message).toContain("ANTHROPIC_API_KEY");

  await expect(api.runs.get("nope")).rejects.toMatchObject({ status: 404, message: "No such Run" });
  await expect(api.runs.approve("nope")).rejects.toMatchObject({ code: "unknown-run" });
  await expect(api.runs.reject("nope", "no")).rejects.toMatchObject({ code: "unknown-run" });
  await expect(api.runs.cancel("nope")).rejects.toMatchObject({ code: "unknown-run" });
});

/** The connections opened, each with what the server and the browser can say on it. */
function fakeSources() {
  const opened: { url: string; closed: boolean; say(type: string, value?: unknown): void }[] = [];
  const EventSource = class {
    private heard: [string, (e: unknown) => void][] = [];
    private at: (typeof opened)[number];
    constructor(url: string) {
      const say = (type: string, value?: unknown) =>
        this.heard.filter(([t]) => t === type).forEach(([, listener]) => listener({ data: JSON.stringify(value) }));
      opened.push((this.at = { url, closed: false, say }));
    }
    addEventListener(type: string, listener: (e: unknown) => void) {
      this.heard.push([type, listener]);
    }
    removeEventListener(type: string, listener: (e: unknown) => void) {
      this.heard = this.heard.filter(([t, l]) => t !== type || l !== listener);
    }
    close() {
      this.at.closed = true;
    }
  } as unknown as ApiDeps["EventSource"];
  return { opened, api: createApi({ fetch: () => Promise.reject(new Error("unused")), EventSource }) };
}

// A browser allows six connections to one host, over all its windows: one for each list left none for a second window.
it("follows every list of the Workspace over one connection, open for as long as any is followed", () => {
  const { opened, api } = fakeSources();
  const heard: unknown[] = [];
  const stops = [
    api.workflows.subscribe((v) => heard.push(["workflows", v])),
    api.inventory.subscribe((v) => heard.push(["inventory", v])),
    api.runs.subscribe((v) => heard.push(["runs", v])),
    api.measurements.subscribe((v) => heard.push(["measurements", v])),
    api.runs.retrospectives.subscribe((v) => heard.push(["retrospectives", v])),
  ];
  expect(opened).toHaveLength(1);
  opened[0]!.say("runs", [1]);
  opened[0]!.say("retrospectives", { runId: "r" });
  expect(heard).toEqual([
    ["runs", [1]],
    ["retrospectives", { runId: "r" }],
  ]);
  stops[2]!();
  opened[0]!.say("runs", [3]);
  expect(heard).toHaveLength(2);
  expect(opened[0]!.closed).toBe(false);
  for (const stop of stops) stop();
  expect(opened[0]!.closed).toBe(true);
  api.runs.subscribe(() => {});
  expect(opened).toHaveLength(2);
});

it("tells one who joins an open connection so, and all when it opens again", () => {
  const { opened, api } = fakeSources();
  const opens = { first: 0, late: 0 };
  api.runs.subscribe(
    () => {},
    () => opens.first++,
  );
  opened[0]!.say("open");
  api.inventory.subscribe(
    () => {},
    () => opens.late++,
  );
  expect(opens).toEqual({ first: 1, late: 1 });
  opened[0]!.say("open");
  expect(opens).toEqual({ first: 2, late: 2 });
});
