/**
 * Opt-in: runs real Steps on your Claude Code login and spends some of your subscription.
 *   TELEMACHUS_CLAUDE_SMOKE=1 npx vitest run claude-code-smoke
 * Off by default, so CI stays offline, and skipped when Claude Code is not signed in.
 */
import { afterAll, describe, expect, it } from "vitest";
import { claudeCodeHost, openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace } from "../support/fixture-workspace.js";

const MODEL = process.env.TELEMACHUS_CLAUDE_SMOKE_MODEL ?? "haiku";
const enabled = process.env.TELEMACHUS_CLAUDE_SMOKE === "1";

/** Waits until a Step has asked the Operator something, then answers after `delayMs`. */
async function answerAfter(engine: Engine, id: string, delayMs: number, answer: string) {
  while (!(await engine.getRun(id))?.events.some((e) => e.type === "question-asked")) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  await new Promise((r) => setTimeout(r, delayMs));
  await engine.answerRun(id, answer);
}

const ASKING = `
name: Asking
steps:
  - id: ask
    instruction: Call ask_operator once to ask what the secret word is, then reply with the word from the answer and nothing else.
    model: { provider: claude-code, name: ${MODEL} }
    questions: true
    files: { write: false }
    maxTurns: 5
`;

const WORKFLOW = `
name: Smoke
steps:
  - id: text
    instruction: Read note.txt with read_file, then reply with the word it contains and nothing else.
    model: { provider: claude-code, name: ${MODEL} }
    files: { write: false }
    maxTurns: 5
  - id: json
    instruction: Submit the word from the previous Step.
    model: { provider: claude-code, name: ${MODEL} }
    output: { type: json, schema: { type: object, properties: { word: { type: string } }, required: [word] } }
    maxTurns: 5
transitions:
  - { from: text, to: json }
`;

describe.skipIf(!enabled)("claude-code against the real Agent SDK", () => {
  const host = claudeCodeHost();
  afterAll(() => host.close?.());

  it("runs a text Step and a JSON Step end to end", { timeout: 300_000 }, async (context) => {
    const problem = (await host.status!()).problem;
    if (problem) context.skip(problem);
    const ws = createFixtureWorkspace({ "note.txt": "ithaca\n", ".telemachus/workflows/w.yaml": WORKFLOW });
    const engine = await openEngine({
      workspaceDir: ws.dir,
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { "claude-code": host },
    });
    try {
      const record = await (await engine.startRun("w", {})).done;
      expect(record.error).toBeUndefined();
      expect(record.outputs.text.toLowerCase()).toContain("ithaca");
      expect(JSON.parse(record.outputs.json).word.toLowerCase()).toContain("ithaca");
      // The Step's tool was reached through the in-process MCP server.
      expect(record.events).toContainEqual(expect.objectContaining({ type: "tool-call", tool: "read_file" }));
      expect(record.measurements.total.inputTokens).toBeGreaterThan(0);
      expect(record.measurements.total.estimatedCostUsd).toBeGreaterThan(0);
      expect(record.measurements.total.costUsd).toBe(0);
    } finally {
      await engine.idle();
      await engine.close();
      ws.cleanup();
    }
  });

  // Takes 5 minutes of wall-clock time. The call must neither time out nor be moved to the background.
  it(
    "holds an ask_operator call open for 5 minutes and finishes with the answer",
    { timeout: 900_000 },
    async (context) => {
      const problem = (await host.status!()).problem;
      if (problem) context.skip(problem);
      const ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": ASKING });
      const engine = await openEngine({
        workspaceDir: ws.dir,
        chatModelFactory: () => {
          throw new Error("unused");
        },
        hosts: { "claude-code": host },
      });
      try {
        const handle = await engine.startRun("w", {});
        const answering = answerAfter(engine, handle.id, 5 * 60_000, "The secret word is heron.");
        const record = await handle.done;
        await answering;
        expect(record.error).toBeUndefined();
        expect(record.questions).toHaveLength(1);
        expect(record.questions[0].waitedMs).toBeGreaterThanOrEqual(5 * 60_000);
        expect(record.outputs.ask.toLowerCase()).toContain("heron");
      } finally {
        await engine.idle();
        await engine.close();
        ws.cleanup();
      }
    },
  );
});
