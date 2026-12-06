/**
 * Opt-in smoke test against the real Copilot SDK. It spends the user's Copilot seat, so it is off unless
 * TELEMACHUS_COPILOT_SMOKE=1, and skipped when there is no login. TELEMACHUS_COPILOT_MODEL picks the model.
 *
 *   TELEMACHUS_COPILOT_SMOKE=1 npx vitest run test/engine/copilot-smoke.test.ts
 */
import { describe, expect, it } from "vitest";
import { createCopilotHost, openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace } from "../support/fixture-workspace.js";

/** Waits until a Step has asked the Operator something, then answers after `delayMs`. */
async function answerAfter(engine: Engine, id: string, delayMs: number, answer: string) {
  while (!(await engine.getRun(id))?.events.some((e) => e.type === "question-asked")) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  await new Promise((r) => setTimeout(r, delayMs));
  await engine.answerRun(id, answer);
}

describe.skipIf(process.env.TELEMACHUS_COPILOT_SMOKE !== "1")("Copilot, for real", () => {
  it("runs a text Step and a JSON Step end to end", { timeout: 300_000 }, async (ctx) => {
    const host = createCopilotHost();
    const problem = (await host.status!()).problem;
    if (problem) {
      await host.close!();
      ctx.skip(problem);
    }
    const name = process.env.TELEMACHUS_COPILOT_MODEL ?? (await host.status!()).models[0].id;
    const model = `{ provider: copilot, name: "${name}" }`;
    const ws = createFixtureWorkspace({
      "note.txt": "The secret word is heron.",
      ".telemachus/workflows/w.yaml": `name: Smoke
steps:
  - id: text
    instruction: Read note.txt and reply with the secret word only.
    model: ${model}
    files: { write: false }
    maxTurns: 5
  - id: json
    instruction: Report the secret word you were given.
    model: ${model}
    output: { type: json, schema: { type: object, properties: { word: { type: string } }, required: [word] } }
    maxTurns: 5
transitions:
  - { from: text, to: json }
`,
    });
    const engine = await openEngine({
      workspaceDir: ws.dir,
      chatModelFactory: () => {
        throw new Error("unused");
      },
      hosts: { copilot: host },
    });
    try {
      const record = await (await engine.startRun("w", {})).done;
      expect(record.error).toBeUndefined();
      expect(record.outputs.text.toLowerCase()).toContain("heron");
      expect(JSON.parse(record.outputs.json).word.toLowerCase()).toContain("heron");
      expect(record.measurements.total.inputTokens).toBeGreaterThan(0);
      expect(record.measurements.total.outputTokens).toBeGreaterThan(0);
      console.log("Measured:", record.measurements.total);
    } finally {
      await engine.idle();
      await engine.close();
      ws.cleanup();
    }
  });

  // Takes 5 minutes of wall-clock time. The call must neither time out nor be dropped by the session.
  it(
    "holds an ask_operator call open for 5 minutes and finishes with the answer",
    { timeout: 900_000 },
    async (ctx) => {
      const host = createCopilotHost();
      const problem = (await host.status!()).problem;
      if (problem) {
        await host.close!();
        ctx.skip(problem);
      }
      const name = process.env.TELEMACHUS_COPILOT_MODEL ?? (await host.status!()).models[0].id;
      const ws = createFixtureWorkspace({
        ".telemachus/workflows/w.yaml": `name: Asking
steps:
  - id: ask
    instruction: Call ask_operator once to ask what the secret word is, then reply with the word from the answer and nothing else.
    model: { provider: copilot, name: "${name}" }
    questions: true
    files: { write: false }
    maxTurns: 5
`,
      });
      const engine = await openEngine({
        workspaceDir: ws.dir,
        chatModelFactory: () => {
          throw new Error("unused");
        },
        hosts: { copilot: host },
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
