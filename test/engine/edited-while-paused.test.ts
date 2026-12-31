/** A Workflow edited while its Run waits on the Operator: the Run goes on with it as it is then, or is refused to. */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../src/engine/index.js";
import { flow } from "../support/flow.js";
import { guarded, parallelRuns, say, sh, write } from "../support/parallel-runs.js";
import type { ScriptItem } from "../support/scripted-chat-model.js";

const { open, workspace } = parallelRuns();

const WRITES = "files: { write: true }";
const SHELL = "shell: true";
/** a starts b and c, which meet at d. The path from b goes on at b2 once the Operator approves. */
const PATHS = ["a b", "a c", "b b2", "b2 d", "c d"];
const paths = (grants: Record<string, string> = {}, transitions = PATHS, steps = "a b b2 c d") =>
  guarded(flow(steps, transitions, { d: WRITES, ...grants }), "b b2");

/** Runs `before` until it waits, and saves `after` in its place. */
async function editedWhilePaused(before: string, after: string, scripts: Record<string, ScriptItem[]> = {}) {
  const ids = ["a", "b", "b2", "c", "d", "e"];
  const { engine } = await open(before, {
    ...Object.fromEntries(ids.map((id) => [id, [say(id.toUpperCase())]])),
    ...scripts,
  });
  const paused = await (await engine.startRun("w", {})).done;
  expect(paused.status).toBe("paused");
  workspace().write({ ".telemachus/workflows/w.yaml": after });
  return { engine, paused };
}
const started = (run: RunRecord) => run.events.flatMap((e) => (e.type === "step-started" ? [e.step] : []));
const results = (run: RunRecord, step: string) =>
  run.events.flatMap((e) => (e.type === "tool-call" && e.step === step ? [e.result] : []));
const file = (run: RunRecord, path: string) => join(workspace().dir, run.worktree!, path);

describe("a Step of a path that may write files only since the edit", () => {
  it.each([
    { others: "that read", c: "files: {}", from: [] },
    { others: "that write too", c: WRITES, from: ["c"] },
  ])("works in a worktree of its own, beside others $others", async ({ c, from }) => {
    const { engine, paused } = await editedWhilePaused(paths({ a: SHELL, c }), paths({ a: SHELL, b2: SHELL, c }), {
      a: [sh("echo a > a.txt"), say("A")],
      b2: [sh("pwd; cat a.txt; echo b > b.txt"), say("B2")],
      c: [...(c === WRITES ? [write("c.txt", "c\n")] : []), say("C")],
    });
    expect((paused.pathWorktrees ?? []).map((p) => p.first)).toEqual(from);
    const run = await (await engine.approveRun(paused.id)).done;
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("succeeded");
    expect(started(run)).toEqual(expect.arrayContaining(["a", "b", "c", "b2", "d"]));
    expect(started(run)).toHaveLength(5);
    const trees = realpathSync(join(workspace().dir, ".telemachus/worktrees"));
    expect(results(run, "b2")[0]).toBe(`${trees}/run-${run.id}-path-1\na\nExit code: 0`);
    expect(readFileSync(file(run, "b.txt"), "utf8")).toBe("b\n");
    if (from.length > 0) expect(readFileSync(file(run, "c.txt"), "utf8")).toBe("c\n");
    expect(run.pathWorktrees).toBeUndefined();
  });
});

it("a path whose Steps may no longer write files keeps its worktree, and what it wrote is brought in", async () => {
  const { engine, paused } = await editedWhilePaused(paths({ b: WRITES }), paths({ b2: "files: {}" }), {
    b: [write("b.txt", "b\n"), say("B")],
  });
  const run = await (await engine.approveRun(paused.id)).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");
  expect(readFileSync(file(run, "b.txt"), "utf8")).toBe("b\n");
});

it("a path added beside those under way is taken the next time, and changes nothing now", async () => {
  const added = paths({ b2: WRITES, e: WRITES }, [...PATHS, "a e", "e d"], "a e b b2 c d");
  const { engine, paused } = await editedWhilePaused(paths({ b2: WRITES }), added, {
    b2: [write("b.txt", "b\n"), say("B2")],
  });
  const run = await (await engine.approveRun(paused.id)).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");
  expect(started(run)).not.toContain("e");
  expect(existsSync(file(run, "b.txt"))).toBe(true);
});

describe("an edit that leaves the Run no way on is refused, and the Run waits until it is undone", () => {
  const before = paths({ b: WRITES, c: WRITES });
  it.each([
    [
      "a path begins at another Step",
      paths({ b: WRITES, c: WRITES }, ["a b0", "b0 b", "a c", "b b2", "b2 d", "c d"], "a b0 b b2 c d"),
      'started at "b" and "c" and that meet at "d"',
    ],
    ["a path is gone", paths({ b: WRITES }, ["a b", "b b2", "b2 d"], "a b b2 d"), 'started at "b" and "c"'],
    [
      "the paths meet at another Step",
      paths({ b: WRITES, c: WRITES, e: WRITES }, ["a b", "a c", "b b2", "b2 e", "c e", "e d"], "a b b2 c e d"),
      'meet at "d"',
    ],
    [
      "what waits for approval no longer does",
      paths({ b: WRITES, c: WRITES }, ["a b", "a c", "b d", "c d"], "a b c d"),
      'to go from Step "b" to "b2"',
    ],
  ])("%s", async (_, after, says) => {
    const { engine, paused } = await editedWhilePaused(before, after, {
      b: [write("b.txt", "b\n"), say("B")],
      c: [write("c.txt", "c\n"), say("C")],
    });
    await expect(engine.approveRun(paused.id)).rejects.toMatchObject({
      code: "workflow-changed",
      message: expect.stringContaining(says),
    });
    expect((await engine.getRun(paused.id))!.status).toBe("paused");
    workspace().write({ ".telemachus/workflows/w.yaml": before });
    const run = await (await engine.approveRun(paused.id)).done;
    expect(run.status).toBe("succeeded");
    expect(started(run)).toHaveLength(5);
    expect(existsSync(file(run, "b.txt")) && existsSync(file(run, "c.txt"))).toBe(true);
  });

  it("in a Run without Parallel Paths too, which else would succeed with the rest left out", async () => {
    const { engine, paused } = await editedWhilePaused(
      guarded(flow("a b", ["a b"]), "a b"),
      guarded(flow("a c", ["a c"]), "a c"),
    );
    await expect(engine.approveRun(paused.id)).rejects.toMatchObject({ code: "workflow-changed" });
  });
});
