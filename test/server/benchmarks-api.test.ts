import { afterEach, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { benchmarkWorkspace } from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/api/benchmark-runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

it("lists Benchmarks, starts a Benchmark Run, and reads it and the history back", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  expect(await (await app.request("/api/benchmarks")).json()).toEqual([
    { id: "answers", name: "Answers", cases: ["forty-two"], uncommitted: [] },
  ]);

  const side = await open.side();
  const res = await post(app, {
    benchmark: "answers",
    baseline: side,
    candidate: side,
    k: 1,
    margin: 0.1,
    concurrency: 1,
  });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();

  expect(await (await app.request(`/api/benchmark-runs/${id}`)).json()).toMatchObject({
    id,
    status: "finished",
    k: 1,
    margin: 0.1,
    concurrency: 1,
    trials: [{ grade: 1 }, { grade: 1 }],
    comparison: { verdict: "cant-tell" },
  });
  expect(await (await app.request("/api/benchmark-runs")).json()).toMatchObject([{ id, status: "finished" }]);
  expect(await (await app.request("/api/runs")).json()).toEqual([]);
  expect((await app.request("/api/benchmark-runs/none")).status).toBe(404);
});

it("answers a refused Benchmark Run with the reason, and an empty request with no Benchmark", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  open.ws.write({ ".telemachus/benchmarks/answers/benchmark.yaml": "name: Changed\n" });
  const side = await open.side();

  const refused = await post(app, { benchmark: "answers", baseline: side, candidate: side });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({
    code: "uncommitted-benchmark",
    problems: [".telemachus/benchmarks/answers/benchmark.yaml"],
  });
  expect((await post(app, {})).status).toBe(404);
});

it("checks a Benchmark's Graders, and refuses settings out of range", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const check = await app.request("/api/benchmarks/answers/check", { method: "POST" });
  expect(await check.json()).toMatchObject({ cases: [{ case: "forty-two", referenced: false, problems: [] }] });
  expect((await app.request("/api/benchmarks/none/check", { method: "POST" })).status).toBe(404);
  const sided = await app.request("/api/benchmarks/answers/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseline: { workflowId: "nobody", version: "x" }, candidate: await open.side() }),
  });
  expect(await sided.json()).toMatchObject({
    mismatches: ['Baseline "nobody": No Workflow "nobody" in this Workspace'],
  });

  const side = await open.side();
  const refused = await post(app, { benchmark: "answers", baseline: side, candidate: side, concurrency: 20 });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "invalid-benchmark-run" });
});

it("passes a budget to the Benchmark Run, and stops one", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const side = await open.side();
  const stop = (id: string) => app.request(`/api/benchmark-runs/${id}/stop`, { method: "POST" });

  const refused = await post(app, { benchmark: "answers", baseline: side, candidate: side, budget: 1 });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "unenforceable-budget" });

  const res = await post(app, { benchmark: "answers", baseline: side, candidate: side, concurrency: 1 });
  const { id } = (await res.json()) as { id: string };
  const stopped = await stop(id);
  expect(stopped.status).toBe(200);
  expect(await stopped.json()).toMatchObject({ id, stopped: "operator" });
  await open.engine.idle();

  expect((await stop(id)).status).toBe(409);
  expect((await stop("none")).status).toBe(404);
});

it("names a Benchmark's judge, and answers one that is no Model Profile with the reason", async () => {
  open = await benchmarkWorkspace({
    files: {
      ".telemachus/model-profiles.yaml": "profiles:\n  - { name: Grading, provider: anthropic, model: m }\n",
    },
  });
  const app = createApp(open.engine);
  const put = (judges: unknown) =>
    app.request("/api/benchmarks/answers/judges", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ judges }),
    });

  const named = await put(["Grading"]);
  expect(named.status).toBe(200);
  expect(await named.json()).toMatchObject({ judges: ["Grading"] });
  const refused = await put(["Nobody"]);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({
    code: "invalid-benchmark",
    problems: ['there is no Model Profile "Nobody" for its judge'],
  });
  expect((await put("Grading")).status).toBe(400);
});
