import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { Eval } from "./workflow-schema.js";

/** One Eval's result for one Step: a score in 0..1, or an error when the Eval itself could not run. */
export interface EvalResult {
  id: string;
  score?: number;
  reason?: string;
  error?: string;
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((p) => (typeof p === "string" ? p : ((p as { text?: string }).text ?? ""))).join("")
      : "";

/** Pulls `{score, reason}` out of a judge reply, tolerating prose or code fences around the JSON. */
function parseVerdict(text: string): { score: number; reason?: string } {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("Judge reply contained no JSON verdict");
  const verdict = JSON.parse(json) as { score?: unknown; reason?: unknown };
  if (typeof verdict.score !== "number" || !Number.isFinite(verdict.score) || verdict.score < 0 || verdict.score > 1)
    throw new Error("Judge score must be a number between 0 and 1");
  return { score: verdict.score, ...(typeof verdict.reason === "string" ? { reason: verdict.reason } : {}) };
}

/**
 * Runs a Step's Evals against its Output. Never throws: an Eval that fails is recorded as an error,
 * and nothing here influences which Transition the Run takes.
 */
export async function runEvals(
  evals: Eval[],
  subject: { instruction: string; output: string },
  modelFor: (spec: { provider: string; model: string }) => BaseChatModel,
): Promise<EvalResult[]> {
  const results: EvalResult[] = [];
  for (const e of evals) {
    try {
      const judge = modelFor({ provider: e.model.provider, model: e.model.name });
      const reply = await judge.invoke([
        new SystemMessage(
          'You grade the output of one workflow step against a rubric. Reply with only JSON: {"score": <number from 0 to 1>, "reason": "<one sentence>"}.',
        ),
        new HumanMessage(
          `Rubric:\n${e.rubric}\n\nStep instruction:\n${subject.instruction}\n\nStep output:\n${subject.output}`,
        ),
      ]);
      results.push({ id: e.id, ...parseVerdict(textOf(reply.content)) });
    } catch (err) {
      results.push({ id: e.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
