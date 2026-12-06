import { LimitReachedError, type HostAdapter, type HostUsage } from "./host.js";
import type { Eval } from "./workflow-schema.js";

/** One Eval's result for one Step: a score in 0..1, or an error when the Eval itself could not run. */
export interface EvalResult {
  id: string;
  score?: number;
  reason?: string;
  error?: string;
  /** The error is the judge reaching its subscription limit: the Eval is unscored, not broken. */
  limited?: boolean;
}

/** What the judges of one Step's Evals spent. It counts towards that Step's Measure. */
export interface JudgeSpend {
  usage: Required<HostUsage>;
  turns: number;
}

/** Pulls `{score, reason}` out of a judge reply, tolerating prose or code fences around the JSON. */
function parseVerdict(text: string): { score: number; reason?: string } {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("Judge reply contained no JSON verdict");
  const verdict = JSON.parse(json) as { score?: unknown; reason?: unknown };
  if (typeof verdict.score !== "number" || !Number.isFinite(verdict.score) || verdict.score < 0 || verdict.score > 1)
    throw new Error("Judge score must be a number between 0 and 1");
  return { score: verdict.score, ...(typeof verdict.reason === "string" ? { reason: verdict.reason } : {}) };
}

const JUDGE_PROMPT =
  'You grade the output of one workflow step against a rubric. Reply with only JSON: {"score": <number from 0 to 1>, "reason": "<one sentence>"}.';

/** Where a judge's session runs: it has no tools, but a host still needs a directory. */
export interface JudgeContext {
  cwd: string;
  signal?: AbortSignal;
}

/** Asks a judge one question through the host seam: one Turn, no tools. */
async function ask(
  host: HostAdapter,
  model: string,
  question: string,
  ctx: JudgeContext,
  spend: JudgeSpend,
): Promise<string> {
  let turns = 0;
  const stop = new AbortController();
  const session = await host.startSession({
    model,
    systemPrompt: JUDGE_PROMPT,
    tools: [],
    cwd: ctx.cwd,
    signal: ctx.signal ? AbortSignal.any([ctx.signal, stop.signal]) : stop.signal,
    turnLimit: 1,
    callTool: async (name) => ({ text: `Tool "${name}" is not available to a judge.`, isError: true }),
    turnStarted() {
      if (turns++ === 0) {
        spend.turns++;
        return true;
      }
      stop.abort();
      return false;
    },
    replyEnded() {},
    text() {},
    usage(spent) {
      spend.usage.inputTokens += spent.inputTokens;
      spend.usage.outputTokens += spent.outputTokens;
      spend.usage.estimatedCostUsd += spent.estimatedCostUsd ?? 0;
      spend.usage.credits += spent.credits ?? 0;
    },
  });
  try {
    return await session.send([question]);
  } finally {
    await session.close().catch(() => {});
  }
}

/**
 * Runs a Step's Evals against its Output. Never throws: an Eval that fails is recorded as an error,
 * and nothing here influences which Transition the Run takes.
 */
export async function runEvals(
  evals: Eval[],
  subject: { instruction: string; output: string },
  hostFor: (spec: { provider: string; model: string }) => HostAdapter,
  ctx: JudgeContext,
): Promise<{ results: EvalResult[]; spend: JudgeSpend }> {
  const results: EvalResult[] = [];
  const spend: JudgeSpend = { usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, credits: 0 }, turns: 0 };
  for (const e of evals) {
    try {
      const judge = hostFor({ provider: e.model.provider, model: e.model.name });
      const question = `Rubric:\n${e.rubric}\n\nStep instruction:\n${subject.instruction}\n\nStep output:\n${subject.output}`;
      results.push({ id: e.id, ...parseVerdict(await ask(judge, e.model.name, question, ctx, spend)) });
    } catch (err) {
      results.push({
        id: e.id,
        error: err instanceof Error ? err.message : String(err),
        // A judge's limit never pauses the Run: the Step's Output is already accepted. The Eval stays unscored.
        ...(err instanceof LimitReachedError ? { limited: true } : {}),
      });
    }
  }
  return { results, spend };
}
