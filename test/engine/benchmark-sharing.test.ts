import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  ANSWER_CASE,
  benchmarkFiles,
  benchmarkWorkspace,
  git,
  onBranch,
  readOnBranch,
} from "../support/benchmark-fixture.js";

type Opened = Awaited<ReturnType<typeof benchmarkWorkspace>>;
const opened: Opened[] = [];
const remotes: string[] = [];
afterEach(async () => {
  for (const o of opened.splice(0)) {
    await o.engine.idle();
    await o.engine.close();
    o.ws.cleanup();
  }
  for (const r of remotes.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** A bare repository in a temp directory, the only thing these tests ever push to. */
function bareRemote() {
  const dir = mkdtempSync(join(tmpdir(), "telemachus-remote-"));
  git(dir, "init", "--bare", "-b", "main");
  remotes.push(dir);
  return dir;
}

/** A Workspace of one Workflow, with the Cases given and `remote` as its origin. */
async function machine(
  remote: string | undefined,
  cases: Record<string, { yaml: string }> = { "forty-two": ANSWER_CASE },
) {
  const made = await benchmarkWorkspace({ cases });
  opened.push(made);
  if (remote) git(made.ws.dir, "remote", "add", "origin", remote);
  return made;
}

const refsOf = (dir: string) => git(dir, "for-each-ref", "--format=%(refname) %(objectname)").split("\n");
const userRefs = (dir: string) => refsOf(dir).filter((r) => r.startsWith("refs/heads/") && !r.includes("telemachus/"));
const caseYaml = (task: string) => ({
  yaml: `inputs: { text: "${task}" }\ngrader:\n  type: output-field\n  field: x\n  equals: "1"\n`,
});

it("says where the Benchmark is kept and what is not shared, and refuses to share with no remote", async () => {
  const a = await machine(undefined);

  expect(await a.engine.benchmarkSharing()).toMatchObject({
    branch: "telemachus/benchmarks",
    notShared: 1,
    fromTeammates: 0,
    conflicts: [],
  });
  expect(await a.engine.benchmarkSharing()).not.toHaveProperty("remote");
  await expect(a.engine.shareBenchmarks()).rejects.toMatchObject({ code: "benchmarks-not-shareable" });
});

it("pushes telemachus/benchmarks and nothing else, only when asked", async () => {
  const remote = bareRemote();
  const a = await machine(remote);
  const before = {
    user: userRefs(a.ws.dir),
    head: git(a.ws.dir, "rev-parse", "HEAD"),
    status: git(a.ws.dir, "status", "--porcelain"),
  };

  await a.engine.fetchBenchmarks();
  expect(git(remote, "for-each-ref", "--format=%(refname)")).toBe("");

  const status = await a.engine.shareBenchmarks();

  expect(git(remote, "for-each-ref", "--format=%(refname)")).toBe("refs/heads/telemachus/benchmarks");
  expect(git(remote, "rev-parse", "telemachus/benchmarks")).toBe(git(a.ws.dir, "rev-parse", "telemachus/benchmarks"));
  expect(status).toMatchObject({ remote: "origin", notShared: 0 });
  expect({
    user: userRefs(a.ws.dir),
    head: git(a.ws.dir, "rev-parse", "HEAD"),
    status: git(a.ws.dir, "status", "--porcelain"),
  }).toEqual(before);
});

it("fetches only the one branch, into a ref of its own, and takes a teammate's copy as its own when it has none", async () => {
  const remote = bareRemote();
  const b = await machine(remote, { "from-b": caseYaml("b") });
  await b.engine.shareBenchmarks();
  const fresh = await machine(remote, {});
  git(fresh.ws.dir, "update-ref", "-d", "refs/heads/telemachus/benchmarks");
  const refsBefore = refsOf(fresh.ws.dir);

  const status = await fresh.engine.fetchBenchmarks();

  expect(
    refsOf(fresh.ws.dir)
      .filter((r) => !refsBefore.includes(r))
      .map((r) => r.split(" ")[0]),
  ).toEqual(["refs/heads/telemachus/benchmarks", "refs/telemachus/shared/benchmarks"]);
  expect(status).toMatchObject({ notShared: 0, fromTeammates: 1 });
  expect(await fresh.engine.benchmarks()).toEqual([{ id: "writer", cases: ["from-b"] }]);
});

it("combines two diverged copies in one merge commit holding every file of both", async () => {
  const remote = bareRemote();
  const a = await machine(remote, { mine: caseYaml("a") });
  const b = await machine(remote, { theirs: caseYaml("b") });
  git(a.ws.dir, "update-ref", "refs/telemachus/cases/mine/result", a.base);
  await b.engine.shareBenchmarks();

  const status = await a.engine.fetchBenchmarks();

  const head = git(a.ws.dir, "rev-parse", "telemachus/benchmarks");
  expect(git(a.ws.dir, "log", "-1", "--format=%p", head).split(" ")).toHaveLength(2);
  expect((await a.engine.benchmarks())[0]!.cases).toEqual(["mine", "theirs"]);
  expect(status).toMatchObject({ notShared: 1, fromTeammates: 1, conflicts: [] });

  await a.engine.shareBenchmarks();
  expect(git(remote, "rev-parse", "telemachus/benchmarks")).toBe(head);
});

it("leaves a case changed on both sides to the Designer's pick, and shares nothing until then", async () => {
  const remote = bareRemote();
  const a = await machine(remote, { same: caseYaml("a") });
  const b = await machine(remote, { same: caseYaml("b") });
  await b.engine.shareBenchmarks();
  const before = git(a.ws.dir, "rev-parse", "telemachus/benchmarks");

  const status = await a.engine.fetchBenchmarks();

  expect(git(a.ws.dir, "rev-parse", "telemachus/benchmarks")).toBe(before);
  expect(status.conflicts).toEqual([
    expect.objectContaining({ key: "writer/cases/same", workflow: "writer", case: "same" }),
  ]);
  expect(status.conflicts[0]!.mine).toContain('text: "a"');
  expect(status.conflicts[0]!.theirs).toContain('text: "b"');
  await expect(a.engine.shareBenchmarks()).rejects.toMatchObject({ code: "benchmark-conflicts" });

  const resolved = await a.engine.resolveBenchmarkConflicts({ "writer/cases/same": "theirs" });

  expect(resolved.conflicts).toEqual([]);
  expect(await readOnBranch(a.ws, "writer/cases/same.yaml")).toContain('text: "b"');
  expect(git(a.ws.dir, "log", "-1", "--format=%p", "telemachus/benchmarks").split(" ")).toHaveLength(2);
  await a.engine.shareBenchmarks();
  expect(git(remote, "rev-parse", "telemachus/benchmarks")).toBe(git(a.ws.dir, "rev-parse", "telemachus/benchmarks"));
});

it("still opens when the remote can't be reached", async () => {
  const a = await machine(join(tmpdir(), "telemachus-no-such-remote"));

  const status = await a.engine.fetchBenchmarks();

  expect(status.problem).toMatch(/./);
  expect(status.notShared).toBe(1);
});

it("lists a case whose start commit is missing as unavailable, and one with no result ref as not on this machine", async () => {
  const a = await machine(undefined);
  await onBranch(a.ws, benchmarkFiles("a".repeat(40), { lost: ANSWER_CASE }), "teammate's case");
  git(a.ws.dir, "update-ref", "refs/telemachus/cases/forty-two/result", a.base);

  const draft = await a.engine.benchmark("writer");

  const byId = Object.fromEntries(draft.cases.map((c) => [c.id, c]));
  expect(byId["lost"]).toMatchObject({ unavailable: true, problems: [] });
  expect(byId["forty-two"]).toMatchObject({ unavailable: false, referenceResult: "here" });
  expect(byId["lost"]!.referenceResult).toBe("not-on-this-machine");
});

it("keeps a Measurement deleted on one copy deleted after combining with a copy that didn't change it", async () => {
  const remote = bareRemote();
  const a = await machine(remote);
  const b = await machine(remote, {});
  const { id } = await a.engine.measureBenchmark({ workflowId: "writer", k: 1, concurrency: 1 });
  await a.engine.idle();
  const summary = `writer/runs/${id}.json`;
  await a.engine.shareBenchmarks();
  await b.engine.fetchBenchmarks();
  expect(await readOnBranch(b.ws, summary)).toBeDefined();

  await a.engine.deleteMeasurement(id);
  // Nothing is pushed by the delete.
  expect(await readOnBranch(a.ws, summary)).toBeUndefined();
  expect(git(remote, "show", `telemachus/benchmarks:${summary}`)).toContain(id);
  // The other copy goes on, changing something else, and shares it.
  await onBranch(b.ws, { "writer/cases/later.yaml": "commit: x\n" }, "another change");
  await b.engine.shareBenchmarks();

  await a.engine.fetchBenchmarks();
  expect(await readOnBranch(a.ws, summary)).toBeUndefined();
  expect(await readOnBranch(a.ws, "writer/cases/later.yaml")).toBeDefined();
  await a.engine.shareBenchmarks();
  // Only Share spreads the delete.
  expect(() => git(remote, "cat-file", "-e", `telemachus/benchmarks:${summary}`)).toThrow();
});
