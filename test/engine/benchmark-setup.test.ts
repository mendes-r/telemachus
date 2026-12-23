import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import {
  benchmarkWorkspace,
  onBranch,
  readOnBranch,
  commit,
  toolCall,
  WRITER,
  writesAnswer,
  measureOne,
} from "../support/benchmark-fixture.js";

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

/** Measures the working copy, and returns the finished Measurement. */
async function measure(opened: Awaited<ReturnType<typeof benchmarkWorkspace>>) {
  const side = { workflowId: "writer" };
  return (
    await measureOne(opened.engine, {
      setup: side,
      k: 1,
      concurrency: 1,
    })
  ).done;
}

it("gives two starts with identical files the same Setup hash, and changes it with any declared file", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files });
  const { ws, engine } = opened;
  // What a start would measure: that a Measurement has this very hash is checked below, and in benchmark-editing.
  const hash = async () => (await engine.workflowSetup("writer")).hash;
  const first = await hash();

  expect(first).toMatch(/^[0-9a-f]{64}$/);
  expect(await hash()).toBe(first);
  expect((await measure(opened)).measured!.setup).toBe(first);

  const edits: [string, string][] = [
    [WORKFLOW_FILE, STYLED.replace("Write the file.", "Write it well.")],
    [".claude/skills/style/SKILL.md", skill("two")],
    [".claude/skills/style/extra.txt", "EXTRA\n"],
    // The Provider or model of the Model Profile the Step names.
    [".telemachus/model-profiles.yaml", profiles().replace("model: fast", "model: faster")],
  ];
  const seen = new Set([first]);
  for (const [path, content] of edits) {
    const before = readFileSyncOr(join(ws.dir, path));
    ws.write({ [path]: content });
    const edited = await hash();
    expect(seen.has(edited), path).toBe(false);
    seen.add(edited);
    if (before === undefined) rmSync(join(ws.dir, path));
    else ws.write({ [path]: before });
  }
  // What no Step names is not part of the Setup.
  ws.write({ ".telemachus/model-profiles.yaml": profiles().replace("model: x", "model: y") });
  expect(await hash()).toBe(first);
});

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
  expect(committed.measured!.version).toBe(latest!.commit);

  ws.write({ ".claude/skills/style/SKILL.md": skill("draft") });
  const draft = await measure(opened);
  expect(draft.status).toBe("finished");
  expect(draft.measured!.version).toBeUndefined();
  expect(draft.measured!.setup).not.toBe(committed.measured!.setup);

  // Committed, it is a Workflow Version again.
  commit(ws, { ".claude/skills/style/SKILL.md": skill("draft") });
  const again = await measure(opened);
  expect(again.measured!.version).toBe((await engine.workflowVersions("writer"))[0]!.commit);
  expect(again.measured!.setup).toBe(draft.measured!.setup);
});

it("keeps edits made while it runs from its Trials, which see the Setup as it was when it started", async () => {
  const seen: string[] = [];
  const opened = await workspace({
    workflows: { writer: STYLED },
    files,
    script: () => [
      (messages: BaseMessage[]) => {
        seen.push(messages.map((m) => String(m.content)).join("\n"));
        // Edited while the Measurement is running.
        writeFileSync(join(opened.ws.dir, WORKFLOW_FILE), STYLED.replace("Write the file.", "EDITED-INSTRUCTION"));
        writeFileSync(join(opened.ws.dir, ".claude/skills/style/SKILL.md"), skill("EDITED-SKILL"));
        return toolCall("write_file", { path: "answer.txt", content: "42" });
      },
      new AIMessage("done"),
    ],
  });
  opened.ws.write({ ".claude/skills/style/SKILL.md": skill("STARTED-SKILL") });

  const run = await measure(opened);

  expect(run.trials.map((t) => t.status)).toEqual(["graded"]);
  expect(seen).toHaveLength(1);
  for (const prompt of seen) {
    expect(prompt).toContain("STARTED-SKILL");
    expect(prompt).not.toContain("EDITED");
  }
});

it("keeps the Setup it measured, to be opened later", async () => {
  const opened = await workspace({ workflows: { writer: STYLED }, files, script: writesAnswer });
  const { ws, engine } = opened;
  ws.write({ ".claude/skills/style/SKILL.md": skill("MEASURED") });
  const run = await measure(opened);
  ws.write({ ".claude/skills/style/SKILL.md": skill("CHANGED-AFTER") });

  const kept = (await engine.measurementSetup(run.id))!;

  expect(kept.hash).toBe(run.measured!.setup);
  expect(kept.workflowFile).toBe(WORKFLOW_FILE);
  expect(kept.files.map((f) => f.path)).toEqual([
    ".claude/skills/style/SKILL.md",
    ".telemachus/model-profiles.yaml",
    WORKFLOW_FILE,
  ]);
  expect(kept.files.find((f) => f.path.endsWith("SKILL.md"))!.content).toContain("MEASURED");
  expect(await engine.measurementSetup("missing")).toBeUndefined();
});

it("hashes each Benchmark Case and its Grader, so a changed one can be told", async () => {
  const opened = await workspace();
  const first = await measure(opened);
  const again = await measure(opened);
  expect(Object.keys(first.caseHashes!)).toEqual(["forty-two"]);
  expect(first.caseHashes!["forty-two"]!.case).toMatch(/^[0-9a-f]{64}$/);
  expect(again.caseHashes).toEqual(first.caseHashes);

  const root = "writer/cases";
  const yaml = (await readOnBranch(opened.ws, `${root}/forty-two.yaml`))!;
  await onBranch(opened.ws, { [`${root}/forty-two/check/answer.sh`]: 'test "$(cat answer.txt)" = 42 || exit 1\n' });
  const regraded = await measure(opened);
  expect(regraded.caseHashes!["forty-two"]!.case).toBe(first.caseHashes!["forty-two"]!.case);
  expect(regraded.caseHashes!["forty-two"]!.grader).not.toBe(first.caseHashes!["forty-two"]!.grader);

  await onBranch(opened.ws, { [`${root}/forty-two.yaml`]: yaml.replace('text: "42"', 'text: "43"') });
  const reinput = await measure(opened);
  expect(reinput.caseHashes!["forty-two"]!.case).not.toBe(first.caseHashes!["forty-two"]!.case);
});
