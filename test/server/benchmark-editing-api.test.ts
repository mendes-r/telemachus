import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import { createApp } from "../../src/server/app.js";
import { benchmarkWorkspace, readOnBranch } from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const send = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const ANSWER = { type: "command", run: 'test "$(cat answer.txt)" = 7' };

it("starts a Reference Run, lists it as waiting, and freezes it into a Case", async () => {
  open = await benchmarkWorkspace({ cases: {} });
  const app = createApp(open.engine);

  const started = await send(app, "POST", "/api/runs", {
    workflowId: "writer",
    inputs: { text: "7" },
    reference: { grader: ANSWER },
  });
  expect(started.status).toBe(202);
  const { id } = (await started.json()) as { id: string };
  await open.engine.idle();
  expect(await (await app.request("/api/reference-runs")).json()).toMatchObject([
    { id, reference: { state: "waiting", graded: { grade: 1 } } },
  ]);

  const frozen = await send(app, "POST", `/api/runs/${id}/reference/freeze`, { label: "pass" });
  expect(frozen.status).toBe(201);
  const { id: caseId } = (await frozen.json()) as { id: string };
  expect(parse((await readOnBranch(open.ws, `writer/cases/${caseId}.yaml`))!)).toMatchObject({
    inputs: { text: "7" },
    referenceRun: { grade: 1, label: "pass" },
  });
  expect(await (await app.request("/api/reference-runs")).json()).toEqual([]);
});

it("changes a Reference Run's criteria, discards it, and answers a refusal with what is wrong", async () => {
  open = await benchmarkWorkspace({ cases: {} });
  const app = createApp(open.engine);
  const refused = await send(app, "POST", "/api/runs", {
    workflowId: "writer",
    inputs: { text: "7" },
    reference: { grader: { type: "command", run: "" } },
  });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ error: expect.stringContaining("grader.run") });

  const { id } = (await (
    await send(app, "POST", "/api/runs", { workflowId: "writer", inputs: { text: "7" }, reference: { grader: ANSWER } })
  ).json()) as { id: string };
  await open.engine.idle();

  const again = await send(app, "PUT", `/api/runs/${id}/reference`, { grader: { type: "command", run: "exit 1" } });
  expect(await again.json()).toMatchObject({ reference: { graded: { grade: 0 } } });
  expect((await send(app, "PUT", `/api/runs/${id}/reference`, { grader: {} })).status).toBe(400);
  expect((await send(app, "POST", `/api/runs/${id}/reference/discard`)).status).toBe(200);
  expect((await send(app, "POST", `/api/runs/${id}/reference/freeze`, {})).status).toBe(409);
  expect((await send(app, "POST", "/api/runs/none/reference/freeze", {})).status).toBe(404);
});

it("changes the criteria of a Case, deletes it, and has no way left to write one by hand", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const grader = { type: "command", run: "test -f answer.txt" };
  const saved = await send(app, "PUT", "/api/benchmarks/writer/cases/forty-two", { grader });
  expect(saved.status).toBe(200);
  expect(await (await app.request("/api/benchmarks/writer")).json()).toMatchObject({
    cases: [{ id: "forty-two", grader, problems: [] }],
  });
  expect(
    (await send(app, "PUT", "/api/benchmarks/writer/cases/forty-two", { grader: { type: "command" } })).status,
  ).toBe(400);
  expect((await send(app, "POST", "/api/benchmarks/writer/cases", { id: "x" })).status).toBe(404);

  expect((await send(app, "DELETE", "/api/benchmarks/writer/cases/forty-two")).status).toBe(200);
  expect(await (await app.request("/api/benchmarks/writer")).json()).toMatchObject({ cases: [] });
  expect((await send(app, "DELETE", "/api/benchmarks/writer/cases/none")).status).toBe(404);
  expect((await app.request("/api/benchmarks/none")).status).toBe(404);
});

it("saves a Benchmark's Trial Confinement settings, and answers a refusal with what is wrong", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const settings = { allowedHosts: ["registry.npmjs.org"], allowedEnv: ["CI"], timeLimitMinutes: 5 };

  const saved = await send(app, "PUT", "/api/benchmarks/writer/settings", settings);
  expect(saved.status).toBe(200);
  expect(await (await app.request("/api/benchmarks/writer")).json()).toMatchObject(settings);

  const refused = await send(app, "PUT", "/api/benchmarks/writer/settings", { ...settings, allowedHosts: ["*"] });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ error: expect.stringContaining("allowedHosts") });
});

it("follows one Case across Benchmark Runs", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const run = await (await open.engine.measureBenchmark({ workflowId: "writer", k: 1 })).done;

  const view = await app.request("/api/benchmarks/writer/cases/forty-two");

  expect(view.status).toBe(200);
  expect(await view.json()).toMatchObject({
    case: { id: "forty-two" },
    runs: [{ id: run.id, trials: [{ number: 1, grade: 1 }] }],
  });
  expect((await app.request("/api/benchmarks/writer/cases/none")).status).toBe(404);
});

it("asks whether to keep a Workflow's Benchmark before it deletes the Workflow", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const asked = await send(app, "DELETE", "/api/workflows/writer");
  expect(asked.status).toBe(409);
  expect(await asked.json()).toMatchObject({ code: "workflow-has-benchmark" });
  expect((await send(app, "DELETE", "/api/workflows/writer?benchmark=nonsense")).status).toBe(400);

  expect((await send(app, "DELETE", "/api/workflows/writer?benchmark=keep")).status).toBe(200);
  expect(await (await app.request("/api/benchmarks")).json()).toMatchObject([{ id: "writer" }]);
  expect(await (await app.request("/api/workflows")).json()).toEqual([]);
});
