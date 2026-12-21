import { afterEach, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { AIMessage } from "@langchain/core/messages";
import {
  ANSWER_CASE,
  BENCHMARK,
  benchmarkWorkspace,
  git,
  listOnBranch,
  onBranch,
  readOnBranch,
  toolCall,
  WRITER,
  writesAnswer,
} from "../support/benchmark-fixture.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const post = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/api/measurements", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

it("lists Benchmarks, starts a Measurement, and reads it and the history back", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  expect(await (await app.request("/api/benchmarks")).json()).toEqual([{ id: "writer", cases: ["forty-two"] }]);

  const res = await post(app, { workflowId: "writer", k: 1, concurrency: 1 });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();

  expect(await (await app.request(`/api/measurements/${id}`)).json()).toMatchObject({
    id,
    status: "finished",
    k: 1,
    concurrency: 1,
    trials: [{ grade: 1 }],
  });
  expect(await (await app.request("/api/measurements")).json()).toMatchObject([{ id, status: "finished" }]);
  expect(await (await app.request("/api/runs")).json()).toEqual([]);
  expect((await app.request("/api/measurements/none")).status).toBe(404);
});

it("measures a Setup from a commit, and opens the Setup it kept from the Measurement", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const res = await post(app, { workflowId: "writer", commit: open.base, k: 1, concurrency: 1 });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();
  expect(await (await app.request(`/api/measurements/${id}`)).json()).toMatchObject({
    measured: { commit: open.base },
  });
  const setup = await app.request(`/api/measurements/${id}/setup/setup`);
  expect(setup.status).toBe(200);
  expect(await setup.json()).toMatchObject({ workflowFile: ".telemachus/workflows/writer.yaml", version: open.base });
  expect((await post(app, { workflowId: "writer", commit: "nope" })).status).toBe(404);

  const check = await app.request("/api/benchmarks/writer/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ setup: { workflowId: "writer", commit: open.base } }),
  });
  expect(await check.json()).toMatchObject({ mismatches: [], excluded: [], uncommitted: {} });
});

it("answers a refused Measurement with the reason, and a Workflow with no Benchmark with 404", async () => {
  open = await benchmarkWorkspace({ workflows: { writer: WRITER, bare: WRITER } });
  const app = createApp(open.engine);
  await open.engine.deleteBenchmark("bare");

  expect((await post(app, { workflowId: "bare" })).status).toBe(404);
  expect((await post(app, { workflowId: "nobody" })).status).toBe(404);
  expect((await post(app, {})).status).toBe(404);
});

it("checks a Benchmark's Graders, and refuses settings out of range", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const check = await app.request("/api/benchmarks/writer/check", { method: "POST" });
  expect(await check.json()).toMatchObject({ cases: [{ case: "forty-two", referenced: false, problems: [] }] });
  expect((await app.request("/api/benchmarks/none/check", { method: "POST" })).status).toBe(404);
  const sided = await app.request("/api/benchmarks/writer/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ setup: { workflowId: "nobody", version: "x" } }),
  });
  expect(await sided.json()).toMatchObject({
    mismatches: ['Workflow "nobody": No Workflow "nobody" in this Workspace'],
  });

  const refused = await post(app, { workflowId: "writer", concurrency: 20 });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "invalid-measurement" });
});

it("passes a budget to the Measurement, and stops one", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const stop = (id: string) => app.request(`/api/measurements/${id}/stop`, { method: "POST" });

  const refused = await post(app, { workflowId: "writer", budget: 1 });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "unenforceable-budget" });

  const res = await post(app, { workflowId: "writer", concurrency: 1 });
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
    app.request("/api/benchmarks/writer/judges", {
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

it("labels a Trial of a judged Measurement, and keeps what judges were shown out of the history", async () => {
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
  const calibration = async () => (await app.request("/api/benchmarks/writer/calibration")).json();
  const request = { workflowId: "writer", k: 1, concurrency: 1 };

  const refused = await post(app, request);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "uncalibrated-judge" });
  const res = await post(app, { ...request, collectLabels: true });
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();
  expect(await calibration()).toMatchObject({ passes: 0, fails: 0, judges: [{ labels: 0 }] });

  const trial = { case: "forty-two", side: "setup", number: 1 };
  const query = "case=forty-two&side=setup&number=1";
  const shown = await app.request(`/api/measurements/${id}/shown?${query}`);
  expect(((await shown.json()) as { shown: string }).shown).toContain("It holds it.");
  expect((await app.request(`/api/measurements/${id}/shown?case=none`)).status).toBe(404);
  expect(await (await app.request("/api/measurements")).text()).not.toContain("judgeShown");

  const labelled = await send(`/api/measurements/${id}/labels`, { ...trial, label: "fail" });
  expect(labelled.status).toBe(201);
  expect(await labelled.json()).toMatchObject({ fails: 1 });
  expect(await calibration()).toMatchObject({ fails: 1, judges: [{ labels: 1 }] });
  expect((await send(`/api/measurements/${id}/labels`, { ...trial, label: "maybe" })).status).toBe(400);
  expect((await send("/api/measurements/none/labels", { ...trial, label: "pass" })).status).toBe(404);
  expect((await app.request("/api/benchmarks/none/calibration")).status).toBe(404);
});

it("measures one Setup, lists its stored result, and compares two stored results later", async () => {
  open = await benchmarkWorkspace({ cases: { a: ANSWER_CASE, b: ANSWER_CASE } });
  const app = createApp(open.engine);
  const measure = async () => {
    const res = await post(app, { workflowId: "writer", k: 2, concurrency: 1 });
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
  const drawn = (await (await app.request(`/api/measurements/${first}/setup/setup/workflow`)).json()) as {
    workflow: { steps: unknown[] };
  };
  expect(drawn.workflow.steps.length).toBeGreaterThan(0);
  expect((await app.request(`/api/measurements/${first}/setup/baseline/workflow`)).status).toBe(404);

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

it("still lists and compares a summary stored in the format written before the Measurement rename", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const res = await post(app, { workflowId: "writer", k: 1, concurrency: 1 });
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();

  // A copy made by an older Telemachus: the same keys, under `<workflow>/runs/<id>.json` on the Benchmarks branch.
  const stored = JSON.parse((await readOnBranch(open.ws, `writer/runs/${id}.json`))!) as Record<string, unknown>;
  const older = "00000000-0000-4000-8000-000000000000";
  await onBranch(
    open.ws,
    { [`writer/runs/${older}.json`]: JSON.stringify({ ...stored, id: older, startedAt: "2020-01-01T00:00:00.000Z" }) },
    "an older copy",
  );

  const listed = (await (await app.request("/api/benchmark-results?workflow=writer")).json()) as { id: string }[];
  expect(listed.map((r) => r.id).sort()).toEqual([id, older].sort());
  const made = await app.request("/api/benchmark-comparisons", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseline: older, candidate: id }),
  });
  expect(made.status).toBe(201);
  expect(await made.json()).toMatchObject({ baseline: { id: older }, candidate: { id }, excluded: [] });
});

it("gives a Workflow's Setup hash", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);

  const setup = await app.request("/api/workflows/writer/setup");
  expect(await setup.json()).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{16,}$/) });
  expect((await app.request("/api/workflows/nobody/setup")).status).toBe(404);
});

it("shares the Benchmarks branch with a remote, and tells a missing remote from a conflict", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { git } = await import("../support/benchmark-fixture.js");
  const remote = mkdtempSync(join(tmpdir(), "telemachus-remote-"));
  git(remote, "init", "--bare", "-b", "main");
  try {
    open = await benchmarkWorkspace();
    const app = createApp(open.engine);
    const send = (path: string, body?: unknown) =>
      app.request(`/api/benchmark-branch/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });

    expect(await (await app.request("/api/benchmark-branch")).json()).toMatchObject({
      branch: "telemachus/benchmarks",
      notShared: 1,
      conflicts: [],
    });
    expect((await send("share")).status).toBe(409);

    git(open.ws.dir, "remote", "add", "origin", remote);
    expect(await (await send("fetch")).json()).toMatchObject({ remote: "origin", notShared: 1 });
    expect(await (await send("share")).json()).toMatchObject({ remote: "origin", notShared: 0 });
    expect(git(remote, "for-each-ref", "--format=%(refname)")).toBe("refs/heads/telemachus/benchmarks");
  } finally {
    rmSync(remote, { recursive: true, force: true });
  }
});

it("no longer answers the routes from before Benchmark Runs became Measurements", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const res = await post(app, { workflowId: "writer", k: 1, concurrency: 1 });
  const { id } = (await res.json()) as { id: string };
  await open.engine.idle();

  expect((await app.request(`/api/measurements/${id}`)).status).toBe(200);
  expect((await app.request("/api/benchmark-runs")).status).toBe(404);
  expect((await app.request(`/api/benchmark-runs/${id}`)).status).toBe(404);
  expect((await app.request("/api/benchmark-runs/events")).status).toBe(404);
});

it("deletes a finished Measurement with its summary and the Comparisons that use it, and keeps the rest", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const measure = async () => {
    const { id } = (await (await post(app, { workflowId: "writer", k: 1, concurrency: 1 })).json()) as { id: string };
    await open!.engine.idle();
    return id;
  };
  const compare = async (baseline: string, candidate: string) =>
    (
      (await (
        await app.request("/api/benchmark-comparisons", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ baseline, candidate }),
        })
      ).json()) as { id: string }
    ).id;
  const [a, b, c] = [await measure(), await measure(), await measure()];
  const [ab, bc] = [await compare(a, b), await compare(b, c)];
  const summary = `writer/runs/${a}.json`;
  expect(await readOnBranch(open.ws, summary)).toBeDefined();
  const heads = await open.engine.benchmarkResults("writer");
  expect(heads).toHaveLength(3);

  const res = await app.request(`/api/measurements/${a}`, { method: "DELETE" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ comparisons: [ab] });

  expect((await app.request(`/api/measurements/${a}`)).status).toBe(404);
  expect(((await (await app.request("/api/measurements")).json()) as { id: string }[]).map((r) => r.id).sort()).toEqual(
    [b, c].sort(),
  );
  expect(await readOnBranch(open.ws, summary)).toBeUndefined();
  expect(await readOnBranch(open.ws, `writer/comparisons/${ab}.json`)).toBeUndefined();
  expect(await readOnBranch(open.ws, `writer/comparisons/${bc}.json`)).toBeDefined();
  expect(await readOnBranch(open.ws, `writer/runs/${b}.json`)).toBeDefined();
  // Nothing is pushed: it is a commit of the local branch.
  expect(git(open.ws.dir, "log", "-1", "--format=%s", "telemachus/benchmarks")).toContain(a.slice(0, 8));
  expect((await app.request(`/api/measurements/${a}`, { method: "DELETE" })).status).toBe(404);
});

it("refuses to delete a Measurement that is still measuring", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const { id } = (await (await post(app, { workflowId: "writer", k: 1, concurrency: 1 })).json()) as { id: string };
  const refused = await app.request(`/api/measurements/${id}`, { method: "DELETE" });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "measurement-not-finished" });
  await open.engine.idle();
  expect((await app.request(`/api/measurements/${id}`)).status).toBe(200);
});

it("keeps the Calibration Labels of a deleted Measurement's Trials", async () => {
  const judge = new ScriptedChatModel([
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
  const { id } = (await (
    await post(app, { workflowId: "writer", k: 1, concurrency: 1, collectLabels: true })
  ).json()) as { id: string };
  await open.engine.idle();
  await app.request(`/api/measurements/${id}/labels`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ case: "forty-two", side: "setup", number: 1, label: "fail" }),
  });
  const labels = async () => (await (await app.request("/api/benchmarks/writer/calibration")).json()) as object;
  expect(await labels()).toMatchObject({ fails: 1 });

  expect((await app.request(`/api/measurements/${id}`, { method: "DELETE" })).status).toBe(200);
  expect(await labels()).toMatchObject({ fails: 1, judges: [{ labels: 1 }] });
});

it("deletes all of one Workflow's Measurements and Comparisons in one commit, and keeps its Cases and Calibration Labels", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const measure = async () => {
    const { id } = (await (await post(app, { workflowId: "writer", k: 1, concurrency: 1 })).json()) as { id: string };
    await open!.engine.idle();
    return id;
  };
  const [a, b, c] = [await measure(), await measure(), await measure()];
  const compare = async (baseline: string, candidate: string) =>
    (
      (await (
        await app.request("/api/benchmark-comparisons", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ baseline, candidate }),
        })
      ).json()) as { id: string }
    ).id;
  const [ab, bc] = [await compare(a, b), await compare(b, c)];
  const before = git(open.ws.dir, "rev-list", "--count", "telemachus/benchmarks");
  const cases = await listOnBranch(open.ws, "writer/cases");
  const kept = (await listOnBranch(open.ws, "writer")).filter((f) => !/^writer\/(runs|comparisons)\//.test(f));

  const res = await app.request("/api/measurements?workflow=writer", { method: "DELETE" });
  expect(res.status).toBe(200);
  const counts = (await res.json()) as { measurements: string[]; comparisons: string[] };
  expect(counts.measurements.sort()).toEqual([a, b, c].sort());
  expect(counts.comparisons.sort()).toEqual([ab, bc].sort());

  expect(await (await app.request("/api/measurements")).json()).toEqual([]);
  for (const id of [a, b, c]) expect(await readOnBranch(open.ws, `writer/runs/${id}.json`)).toBeUndefined();
  for (const id of [ab, bc]) expect(await readOnBranch(open.ws, `writer/comparisons/${id}.json`)).toBeUndefined();
  expect(Number(git(open.ws.dir, "rev-list", "--count", "telemachus/benchmarks"))).toBe(Number(before) + 1);
  expect(await listOnBranch(open.ws, "writer/cases")).toEqual(cases);
  expect(cases.length).toBeGreaterThan(0);
  // Everything but summaries and Comparisons (the settings, the Cases, any Calibration Labels) is as it was.
  expect(await listOnBranch(open.ws, "writer")).toEqual(kept);
});

it("deletes only the named Workflow's Measurements", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const { id } = (await (await post(app, { workflowId: "writer", k: 1, concurrency: 1 })).json()) as { id: string };
  await open.engine.idle();
  const res = await app.request("/api/measurements?workflow=other", { method: "DELETE" });
  expect(await res.json()).toEqual({ measurements: [], comparisons: [] });
  expect((await app.request(`/api/measurements/${id}`)).status).toBe(200);
  expect((await app.request("/api/measurements", { method: "DELETE" })).status).toBe(400);
});

it("refuses to delete all Measurements while one of the Workflow's is measuring, deleting nothing", async () => {
  open = await benchmarkWorkspace();
  const app = createApp(open.engine);
  const first = (await (await post(app, { workflowId: "writer", k: 1, concurrency: 1 })).json()) as { id: string };
  await open.engine.idle();
  const second = (await (await post(app, { workflowId: "writer", k: 1, concurrency: 1 })).json()) as { id: string };
  const refused = await app.request("/api/measurements?workflow=writer", { method: "DELETE" });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "measurement-not-finished" });
  await open.engine.idle();
  expect((await app.request(`/api/measurements/${first.id}`)).status).toBe(200);
  expect((await app.request(`/api/measurements/${second.id}`)).status).toBe(200);
});
