import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine, type RetrospectiveChange } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createApi } from "../../src/ui/api.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const submit = (more = {}): FakeTurn => ({
  calls: [{ name: "submit_findings", args: { findings: [], ...more } }],
});

async function serve(examine: FakeTurn[]) {
  ws = createFixtureWorkspace({
    ".telemachus/model-profiles.yaml":
      "profiles:\n  - { name: worker, provider: claude-code, model: s }\n  - { name: examiner, provider: copilot, model: g }\n",
    ".telemachus/workflows/w.yaml": "name: W\nsteps:\n  - { id: a, instruction: A., model: worker }\n",
  });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: () => {
      throw new Error("unused");
    },
    hosts: { "claude-code": new FakeHost([{ text: "Done." }]), copilot: new FakeHost(examine) },
  });
  const app = createApp(engine);
  const api = createApi({ fetch: async (url, init) => app.request(url, init), EventSource: undefined as never });
  const run = await engine.startRun("w", {});
  await run.done;
  return { app, api: api.runs.retrospectives, id: run.id };
}

/** Reads what the shared event stream says of Retrospectives until `last` holds. */
async function follow(response: Response, last: (change: RetrospectiveChange) => boolean) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const seen: RetrospectiveChange[] = [];
  let rest = "";
  while (!seen.some(last)) {
    const { value, done } = await reader.read();
    if (done) break;
    const parts = (rest + decoder.decode(value, { stream: true })).split("\n\n");
    rest = parts.pop()!;
    for (const part of parts)
      if (part.includes("event: retrospectives")) seen.push(JSON.parse(/^data: ?(.*)$/m.exec(part)![1]!));
  }
  await reader.cancel();
  return seen;
}

it("starts, follows, lists and deletes a Run's Retrospectives", async () => {
  const { app, api, id } = await serve([submit({ answer: "Because." })]);
  expect(await api.list(id)).toEqual({ reports: [] });
  const following = follow(await app.request("/api/events"), (change) => !change.making);
  const started = await api.start(id, { model: "examiner", question: "Why?" });
  const seen = await following;
  expect(seen[0]).toMatchObject({ runId: id, making: { id: started.id, state: "running", question: "Why?" } });
  expect(seen.at(-1)).toEqual({ runId: id });
  const made = await api.list(id);
  expect(made.reports).toMatchObject([{ id: started.id, question: "Why?", answer: "Because." }]);
  expect(made.latest).toBeUndefined();
  await api.remove(id, started.id);
  expect(await api.list(id)).toEqual({ reports: [] });
  await expect(api.remove(id, started.id)).rejects.toMatchObject({ code: "unknown-retrospective", status: 404 });
  await expect(api.remove(id, "../../runs/x")).rejects.toMatchObject({ code: "unknown-retrospective", status: 404 });
});

it("tells a client that comes later why one failed", async () => {
  const { api, id } = await serve([{ fails: new Error("502 from upstream") }]);
  await api.start(id, { model: "examiner" });
  await expect
    .poll(() => api.list(id))
    .toMatchObject({ reports: [], latest: { state: "failed", code: "model-failed", error: "502 from upstream" } });
  await expect(api.cancel(id)).rejects.toMatchObject({ code: "retrospective-not-active", status: 409 });
});

it("answers a refusal with its code and status", async () => {
  const { api, id } = await serve([]);
  await expect(api.start(id, { model: "gone" })).rejects.toMatchObject({ code: "unknown-model-profile", status: 404 });
  await expect(api.start(id, {} as never)).rejects.toMatchObject({ code: "invalid-retrospective", status: 400 });
  await expect(api.start("nope", { model: "examiner" })).rejects.toMatchObject({ code: "unknown-run", status: 404 });
  await expect(api.list("nope")).rejects.toMatchObject({ code: "unknown-run", status: 404 });
});

it("is started, cancelled and deleted by this machine's own page only", async () => {
  const { app, id } = await serve([]);
  const headers = { host: "localhost:4300", origin: "https://elsewhere.example", "content-type": "text/plain" };
  const body = JSON.stringify({ model: "examiner" });
  for (const [method, path] of [
    ["POST", ""],
    ["POST", "/cancel"],
    ["DELETE", "/x"],
  ] as const) {
    const url = `http://localhost:4300/api/runs/${id}/retrospectives${path}`;
    expect((await app.request(url, { method, headers, ...(method === "POST" ? { body } : {}) })).status).toBe(403);
  }
  expect(await engine.retrospectives(id)).toEqual({ reports: [] });
});
