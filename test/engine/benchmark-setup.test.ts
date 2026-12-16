import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { benchmarkWorkspace, commit, toolCall, WRITER, writesAnswer } from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const WORKFLOW_FILE = ".telemachus/workflows/writer.yaml";
const STYLED = `${WRITER.replace("{ name: m }", "m").trimEnd()}\n    skills: { required: [style], available: [] }\n`;
const skill = (body: string) => `---\nname: style\ndescription: How to write.\n---\n${body}\n`;
const profiles = (extra = "") =>
  `profiles:\n  - { name: m, provider: anthropic, model: fast }\n  - { name: other, provider: anthropic, model: x${extra} }\n`;

const files = {
  ".claude/skills/style/SKILL.md": skill("one"),
  ".telemachus/model-profiles.yaml": profiles(),
};

/** Measures the working copy with both sides the same, and returns the finished Benchmark Run. */
async function measure(opened: Awaited<ReturnType<typeof benchmarkWorkspace>>) {
  const side = { workflowId: "writer" };
  return (
    await opened.engine.startBenchmarkRun({
      benchmark: "answers",
      baseline: side,
      candidate: side,
      k: 1,
      concurrency: 1,
    })
  ).done;
}

it("gives two starts with identical files the same Setup hash, and changes it with any declared file", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files });
  const { ws } = opened;
  const first = await measure(opened);
  const second = await measure(opened);

  expect(first.baseline!.setup).toMatch(/^[0-9a-f]{64}$/);
  expect(first.candidate!.setup).toBe(first.baseline!.setup);
  expect(second.baseline!.setup).toBe(first.baseline!.setup);

  const edits: [string, string][] = [
    [WORKFLOW_FILE, STYLED.replace("Write the file.", "Write it well.")],
    [".claude/skills/style/SKILL.md", skill("two")],
    [".claude/skills/style/extra.txt", "EXTRA\n"],
    // The Provider or model of the Model Profile the Step names.
    [".telemachus/model-profiles.yaml", profiles().replace("model: fast", "model: faster")],
  ];
  const seen = new Set([first.baseline!.setup]);
  for (const [path, content] of edits) {
    const before = readFileSyncOr(join(ws.dir, path));
    ws.write({ [path]: content });
    const run = await measure(opened);
    expect(seen.has(run.baseline!.setup!), path).toBe(false);
    seen.add(run.baseline!.setup!);
    if (before === undefined) rmSync(join(ws.dir, path));
    else ws.write({ [path]: before });
  }
  // What no Step names is not part of the Setup.
  ws.write({ ".telemachus/model-profiles.yaml": profiles().replace("model: x", "model: y") });
  expect((await measure(opened)).baseline!.setup).toBe(first.baseline!.setup);
}, 60_000);

function readFileSyncOr(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

it("measures uncommitted files, and marks a Setup that matches a commit as its Workflow Version", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files });
  const { ws, engine } = opened;
  const committed = await measure(opened);
  const [latest] = await engine.workflowVersions("writer");
  expect(committed.baseline!.version).toBe(latest!.commit);

  ws.write({ ".claude/skills/style/SKILL.md": skill("draft") });
  const draft = await measure(opened);
  expect(draft.status).toBe("finished");
  expect(draft.baseline!.version).toBeUndefined();
  expect(draft.baseline!.setup).not.toBe(committed.baseline!.setup);

  // Committed, it is a Workflow Version again.
  commit(ws, { ".claude/skills/style/SKILL.md": skill("draft") });
  const again = await measure(opened);
  expect(again.baseline!.version).toBe((await engine.workflowVersions("writer"))[0]!.commit);
  expect(again.baseline!.setup).toBe(draft.baseline!.setup);
});

it("keeps edits made while it runs from its Trials, which see the Setup as it was when it started", async () => {
  const seen: string[] = [];
  const opened = await workspace({
    workflows: { writer: STYLED },
    files,
    script: () => [
      (messages: BaseMessage[]) => {
        seen.push(messages.map((m) => String(m.content)).join("\n"));
        // Edited while the Benchmark Run is running.
        writeFileSync(join(opened.ws.dir, WORKFLOW_FILE), STYLED.replace("Write the file.", "EDITED-INSTRUCTION"));
        writeFileSync(join(opened.ws.dir, ".claude/skills/style/SKILL.md"), skill("EDITED-SKILL"));
        return toolCall("write_file", { path: "answer.txt", content: "42" });
      },
      new AIMessage("done"),
    ],
  });
  opened.ws.write({ ".claude/skills/style/SKILL.md": skill("STARTED-SKILL") });

  const run = await measure(opened);

  expect(run.trials.map((t) => t.status)).toEqual(["graded", "graded"]);
  expect(seen).toHaveLength(2);
  for (const prompt of seen) {
    expect(prompt).toContain("STARTED-SKILL");
    expect(prompt).not.toContain("EDITED");
  }
});

it("keeps a snapshot of each side's Setup that can be opened later", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files, script: writesAnswer });
  const { ws, engine } = opened;
  ws.write({ ".claude/skills/style/SKILL.md": skill("MEASURED") });
  const run = await measure(opened);
  ws.write({ ".claude/skills/style/SKILL.md": skill("CHANGED-AFTER") });

  const snapshot = (await engine.benchmarkRunSetup(run.id, "baseline"))!;

  expect(snapshot.hash).toBe(run.baseline!.setup);
  expect(snapshot.workflowFile).toBe(WORKFLOW_FILE);
  expect(snapshot.files.map((f) => f.path)).toEqual([
    ".claude/skills/style/SKILL.md",
    ".telemachus/model-profiles.yaml",
    WORKFLOW_FILE,
  ]);
  expect(snapshot.files.find((f) => f.path.endsWith("SKILL.md"))!.content).toContain("MEASURED");
  expect(await engine.benchmarkRunSetup(run.id, "candidate")).toMatchObject({ hash: run.candidate!.setup });
  expect(await engine.benchmarkRunSetup("missing", "baseline")).toBeUndefined();
});

it("hashes each Benchmark Case and its Grader, so a changed one can be told", async () => {
  const opened = await workspace();
  const first = await measure(opened);
  const again = await measure(opened);
  expect(Object.keys(first.caseHashes!)).toEqual(["forty-two"]);
  expect(first.caseHashes!["forty-two"]!.case).toMatch(/^[0-9a-f]{64}$/);
  expect(again.caseHashes).toEqual(first.caseHashes);

  const root = ".telemachus/benchmarks/answers/cases";
  const yaml = readFileSync(join(opened.ws.dir, `${root}/forty-two.yaml`), "utf8");
  commit(opened.ws, { [`${root}/forty-two/check/answer.sh`]: 'test "$(cat answer.txt)" = 42 || exit 1\n' });
  const regraded = await measure(opened);
  expect(regraded.caseHashes!["forty-two"]!.case).toBe(first.caseHashes!["forty-two"]!.case);
  expect(regraded.caseHashes!["forty-two"]!.grader).not.toBe(first.caseHashes!["forty-two"]!.grader);

  commit(opened.ws, { [`${root}/forty-two.yaml`]: yaml.replace('text: "42"', 'text: "43"') });
  const reinput = await measure(opened);
  expect(reinput.caseHashes!["forty-two"]!.case).not.toBe(first.caseHashes!["forty-two"]!.case);
});
