import { afterEach, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { AIMessage } from "@langchain/core/messages";
import { ANSWER_CASE, BENCHMARK, benchmarkWorkspace, toolCall, writesAnswer } from "../support/benchmark-fixture.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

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

  const res = await post(app, { benchmark: "answers", workflowId: "writer", k: 1, concurrency: 1 });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();

  expect(await (await app.request(`/api/benchmark-runs/${id}`)).json()).toMatchObject({
    id,
    status: "finished",
    k: 1,
    concurrency: 1,
    trials: [{ grade: 1 }],
  });
  expect(await (await app.request("/api/benchmark-runs")).json()).toMatchObject([{ id, status: "finished" }]);
  expect(await (await app.request("/api/runs")).json()).toEqual([]);
  expect((await app.request("/api/benchmark-runs/none")).status).toBe(404);
});

it("measures a Setup from a commit, and opens the Setup it kept from the Benchmark Run", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const res = await post(app, { benchmark: "answers", workflowId: "writer", commit: open.base, k: 1, concurrency: 1 });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();
  expect(await (await app.request(`/api/benchmark-runs/${id}`)).json()).toMatchObject({
    measured: { commit: open.base },
  });
  const setup = await app.request(`/api/benchmark-runs/${id}/setup/setup`);
  expect(setup.status).toBe(200);
  expect(await setup.json()).toMatchObject({ workflowFile: ".telemachus/workflows/writer.yaml", version: open.base });
  expect((await post(app, { benchmark: "answers", workflowId: "writer", commit: "nope" })).status).toBe(404);

  const check = await app.request("/api/benchmarks/answers/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ setup: { workflowId: "writer", commit: open.base } }),
  });
  expect(await check.json()).toMatchObject({ mismatches: [], uncommitted: {} });
});

it("answers a refused Benchmark Run with the reason, and an empty request with no Benchmark", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  open.ws.write({ ".telemachus/benchmarks/answers/benchmark.yaml": "name: Changed\n" });

  const refused = await post(app, { benchmark: "answers", workflowId: "writer" });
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

  const refused = await post(app, { benchmark: "answers", workflowId: "writer", concurrency: 20 });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "invalid-benchmark-run" });
});

it("passes a budget to the Benchmark Run, and stops one", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const stop = (id: string) => app.request(`/api/benchmark-runs/${id}/stop`, { method: "POST" });

  const refused = await post(app, { benchmark: "answers", workflowId: "writer", budget: 1 });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "unenforceable-budget" });

  const res = await post(app, { benchmark: "answers", workflowId: "writer", concurrency: 1 });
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

it("labels a Trial of a judged Benchmark Run, and keeps what judges were shown out of the history", async () => {
  const judge = new ScriptedChatModel([
    toolCall("extract", { reasoning: "Fine.", verdict: "pass" }),
    toolCall("extract", { reasoning: "Fine.", verdict: "pass" }),
    new AIMessage("unused"),
  ]);
  open = await benchmarkWorkspace({
    benchmark: `${BENCHMARK}judges: [Grading]\n`,
    files: {
      ".telemachus/model-profiles.yaml": "profiles:\n  - { name: Grading, provider: anthropic, model: m-judge }\n",
    },
    cases: { "forty-two": { yaml: 'inputs: { text: "42" }\ngrader: { type: judge, rubric: It holds it. }\n' } },
    options: {
      chatModelFactory: (spec) => (spec.model === "m-judge" ? judge : new ScriptedChatModel(writesAnswer())),
    },
  });
  const app = createApp(open.engine);
  const send = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const calibration = async () => (await app.request("/api/benchmarks/answers/calibration")).json();
  const request = { benchmark: "answers", workflowId: "writer", k: 1, concurrency: 1 };

  const refused = await post(app, request);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "uncalibrated-judge" });
  const res = await post(app, { ...request, collectLabels: true });
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();
  expect(await calibration()).toMatchObject({ passes: 0, fails: 0, judges: [{ labels: 0 }] });

  const trial = { case: "forty-two", side: "setup", number: 1 };
  const query = "case=forty-two&side=setup&number=1";
  const shown = await app.request(`/api/benchmark-runs/${id}/shown?${query}`);
  expect(((await shown.json()) as { shown: string }).shown).toContain("It holds it.");
  expect((await app.request(`/api/benchmark-runs/${id}/shown?case=none`)).status).toBe(404);
  expect(await (await app.request("/api/benchmark-runs")).text()).not.toContain("judgeShown");

  const labelled = await send(`/api/benchmark-runs/${id}/labels`, { ...trial, label: "fail" });
  expect(labelled.status).toBe(201);
  expect(await labelled.json()).toMatchObject({ fails: 1 });
  expect(await calibration()).toMatchObject({ fails: 1, judges: [{ labels: 1 }] });
  expect((await send(`/api/benchmark-runs/${id}/labels`, { ...trial, label: "maybe" })).status).toBe(400);
  expect((await send("/api/benchmark-runs/none/labels", { ...trial, label: "pass" })).status).toBe(404);
  expect((await app.request("/api/benchmarks/none/calibration")).status).toBe(404);
});

it("measures one Setup, lists its stored result, and compares two stored results later", async () => {
  open = await benchmarkWorkspace({ cases: { a: ANSWER_CASE, b: ANSWER_CASE } });
  const app = createApp(open.engine);
  const measure = async () => {
    const res = await post(app, { benchmark: "answers", workflowId: "writer", k: 2, concurrency: 1 });
    expect(res.status).toBe(202);
    await open!.engine.idle();
    return ((await res.json()) as { id: string }).id;
  };
  const [first, second] = [await measure(), await measure()];

  const results = (await (await app.request("/api/benchmark-results?workflow=writer")).json()) as { id: string }[];
  expect(results.map((r) => r.id).sort()).toEqual([first, second].sort());
  expect((await app.request(`/api/benchmark-results/${first}`)).status).toBe(200);
  expect((await app.request("/api/benchmark-results/none")).status).toBe(404);
  // The Setup kept with it, read as the Workflow it holds, to be drawn.
  const drawn = (await (await app.request(`/api/benchmark-runs/${first}/setup/setup/workflow`)).json()) as {
    workflow: { steps: unknown[] };
  };
  expect(drawn.workflow.steps.length).toBeGreaterThan(0);
  expect((await app.request(`/api/benchmark-runs/${first}/setup/baseline/workflow`)).status).toBe(404);

  const made = await app.request("/api/benchmark-comparisons", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseline: first, candidate: second, margin: 0.2 }),
  });
  expect(made.status).toBe(201);
  const comparison = (await made.json()) as { id: string };
  expect(comparison).toMatchObject({ margin: 0.2, excluded: [], comparison: { cases: 2 } });
  expect(await (await app.request("/api/benchmark-comparisons")).json()).toMatchObject([{ id: comparison.id }]);
  expect((await app.request(`/api/benchmark-comparisons/${comparison.id}`)).status).toBe(200);
  const refused = await app.request("/api/benchmark-comparisons", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseline: first, candidate: "none" }),
  });
  expect(refused.status).toBe(404);
});

it("declares a Benchmark's Run Inputs, and gives a Workflow's Setup hash", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const put = (inputs: unknown) =>
    app.request("/api/benchmarks/answers/inputs", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputs }),
    });

  const saved = await put([{ name: "text", type: "string", required: false }]);
  expect(await saved.json()).toMatchObject({ inputs: [{ name: "text", type: "string", required: false }] });
  expect((await put("text")).status).toBe(400);

  const setup = await app.request("/api/workflows/writer/setup");
  expect(await setup.json()).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{16,}$/) });
  expect((await app.request("/api/workflows/nobody/setup")).status).toBe(404);
});
