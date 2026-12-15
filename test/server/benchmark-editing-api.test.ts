import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import { createApp } from "../../src/server/app.js";
import { benchmarkWorkspace } from "../support/benchmark-fixture.js";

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

it("creates a Benchmark and adds, changes and deletes its Cases", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const created = await send(app, "POST", "/api/benchmarks", { name: "Notes", inputs: [] });
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ id: "notes", cases: [] });

  const commits = (await (await app.request("/api/commits")).json()) as { commit: string }[];
  const commit = commits[0]!.commit;
  const added = await send(app, "POST", "/api/benchmarks/notes/cases", { id: "one", commit, inputs: {} });
  expect(added.status).toBe(201);

  const grader = { type: "command", run: "true" };
  const saved = await send(app, "PUT", "/api/benchmarks/notes/cases/one", { commit, grader });
  expect(saved.status).toBe(200);
  expect(await (await app.request("/api/benchmarks/notes")).json()).toMatchObject({
    name: "Notes",
    cases: [{ id: "one", commit, grader, problems: [] }],
  });

  expect((await send(app, "DELETE", "/api/benchmarks/notes/cases/one")).status).toBe(200);
  expect(await (await app.request("/api/benchmarks/notes")).json()).toMatchObject({ cases: [] });
});

it("makes a Case from a Run, and answers a refusal with what is wrong", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const run = await open.engine.startRun("writer", { text: "7" });
  await run.done;

  const made = await send(app, "POST", "/api/benchmarks/answers/cases", { run: run.id });
  expect(made.status).toBe(201);
  const { id, commit } = (await made.json()) as { id: string; commit: string };
  const file = join(open.ws.dir, `.telemachus/benchmarks/answers/cases/${id}.yaml`);
  expect(parse(readFileSync(file, "utf8"))).toEqual({ commit, inputs: { text: "7" } });

  const refused = await send(app, "POST", "/api/benchmarks/answers/cases", { id: "x", commit, inputs: {} });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ problems: ['Input "text" is required'] });
  expect((await send(app, "POST", "/api/benchmarks/answers/cases", {})).status).toBe(400);
  expect((await send(app, "POST", "/api/benchmarks", {})).status).toBe(400);
  expect((await send(app, "DELETE", "/api/benchmarks/answers/cases/none")).status).toBe(404);
  expect((await app.request("/api/benchmarks/none")).status).toBe(404);
});

it("copies a Run's files into a portable Case after giving their size, and changes its Starting Files", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const run = await open.engine.startRun("writer", { text: "7" });
  await run.done;

  const size = await app.request(`/api/runs/${run.id}/starting-files`);
  expect(await size.json()).toEqual({ files: 2, bytes: expect.any(Number) });
  expect((await app.request("/api/runs/none/starting-files")).status).toBe(404);

  const made = await send(app, "POST", "/api/benchmarks/answers/cases", { run: run.id, startingFiles: true });
  expect(made.status).toBe(201);
  const { id, startingFiles } = (await made.json()) as { id: string; startingFiles: string[] };
  expect(startingFiles).toEqual([".telemachus/workflows/writer.yaml", "README.md"]);

  const content = Buffer.from("notes\n").toString("base64");
  const changes = { write: [{ path: "docs/notes.txt", content }], remove: ["README.md"] };
  const path = `/api/benchmarks/answers/cases/${id}`;
  const saved = await send(app, "PUT", path, { inputs: { text: "7" }, startingFileChanges: changes });
  expect(await saved.json()).toMatchObject({ startingFiles: [".telemachus/workflows/writer.yaml", "docs/notes.txt"] });

  for (const bad of [{ write: [{ path: "../x", content }] }, { write: [{ path: "x", content: "not base64!" }] }, 7]) {
    const refused = await send(app, "PUT", path, { inputs: { text: "7" }, startingFileChanges: bad });
    expect(refused.status).toBe(400);
  }
});

it("saves a Benchmark's Trial Confinement settings, and answers a refusal with what is wrong", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const settings = { allowedHosts: ["registry.npmjs.org"], allowedEnv: ["CI"], timeLimitMinutes: 5 };

  const saved = await send(app, "PUT", "/api/benchmarks/answers/settings", settings);
  expect(saved.status).toBe(200);
  expect(await (await app.request("/api/benchmarks/answers")).json()).toMatchObject(settings);

  const refused = await send(app, "PUT", "/api/benchmarks/answers/settings", { ...settings, allowedHosts: ["*"] });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ error: expect.stringContaining("allowedHosts") });
});
