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

it("adds, changes and deletes the Cases of a Workflow's Benchmark", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  await send(app, "DELETE", "/api/benchmarks/writer/cases/forty-two");
  const commits = (await (await app.request("/api/commits")).json()) as { commit: string }[];
  const commit = commits[0]!.commit;
  const added = await send(app, "POST", "/api/benchmarks/writer/cases", { id: "one", commit, inputs: { text: "1" } });
  expect(added.status).toBe(201);

  const grader = { type: "command", run: "true" };
  const saved = await send(app, "PUT", "/api/benchmarks/writer/cases/one", { commit, inputs: { text: "1" }, grader });
  expect(saved.status).toBe(200);
  expect(await (await app.request("/api/benchmarks/writer")).json()).toMatchObject({
    id: "writer",
    cases: [{ id: "one", commit, grader, problems: [] }],
  });

  expect((await send(app, "DELETE", "/api/benchmarks/writer/cases/one")).status).toBe(200);
  expect(await (await app.request("/api/benchmarks/writer")).json()).toMatchObject({ cases: [] });
});

it("makes a Case from a Run, and answers a refusal with what is wrong", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const run = await open.engine.startRun("writer", { text: "7" });
  await run.done;

  const made = await send(app, "POST", "/api/benchmarks/writer/cases", { run: run.id });
  expect(made.status).toBe(201);
  const { id, commit } = (await made.json()) as { id: string; commit: string };
  expect(parse((await readOnBranch(open.ws, `writer/cases/${id}.yaml`))!)).toEqual({ commit, inputs: { text: "7" } });

  const refused = await send(app, "POST", "/api/benchmarks/writer/cases", { id: "x", commit, inputs: {} });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ problems: ['Input "text" is required'] });
  expect((await send(app, "POST", "/api/benchmarks/writer/cases", {})).status).toBe(400);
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
