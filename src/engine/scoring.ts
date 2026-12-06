import type { Span } from "@opentelemetry/api";
import { LimitReachedError, type HostAdapter, type HostUsage } from "./host.js";
import type { Cost, Usage } from "./provider-catalog.js";
import type { Telemetry } from "./telemetry.js";
import { runTurns } from "./turn-loop.js";
import type { Eval } from "./workflow-schema.js";

/** One Eval's result for one Step: a score in 0..1, or an error when the Eval itself could not run. */
export interface EvalResult {
  id: string;
  score?: number;
  reason?: string;
  error?: string;
  /** The error is the judge reaching its subscription limit: the Eval is unscored, not broken. */
  limited?: boolean;
  /** What the judge used, raw, and what that cost in the Provider's own unit. Already counted in the Step's Measure. */
  usage: Required<HostUsage>;
  turns: number;
  cost: Cost;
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

/** Where a judge runs: it has no tools, but a host still needs a directory. */
export interface JudgeContext {
  cwd: string;
  signal?: AbortSignal;
  /** The Step's span: each judge's chat spans go under it. */
  trace?: { telemetry: Telemetry; span: Span };
  costOf(spec: { provider: string; model: string }, usage: Usage): Cost;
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
    const spec = { provider: e.model.provider, model: e.model.name };
    const none = { usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, credits: 0 }, turns: 0 };
    let ran: { usage: Required<HostUsage>; turns: number } = none;
    try {
      const question = `Rubric:\n${e.rubric}\n\nStep instruction:\n${subject.instruction}\n\nStep output:\n${subject.output}`;
      const run = await runTurns({
        host: hostFor(spec),
        model: e.model,
        systemPrompt: JUDGE_PROMPT,
        opening: [question],
        tools: [],
        turnLimit: 1,
        cwd: ctx.cwd,
        signal: ctx.signal,
        trace: ctx.trace,
      });
      ran = run;
      // A judge's limit never pauses the Run: the Step's Output is already accepted. The Eval stays unscored.
      if (run.limit) throw new LimitReachedError(run.limit.reason, run.limit.resetsAt);
      if (run.output === undefined) throw new Error("Judge gave no reply");
      results.push({ id: e.id, ...parseVerdict(run.output), ...measured(ran, spec, ctx) });
    } catch (err) {
      results.push({
        id: e.id,
        error: err instanceof Error ? err.message : String(err),
        ...(err instanceof LimitReachedError ? { limited: true } : {}),
        ...measured(ran, spec, ctx),
      });
    }
    spend.turns += ran.turns;
    spend.usage.inputTokens += ran.usage.inputTokens;
    spend.usage.outputTokens += ran.usage.outputTokens;
    spend.usage.estimatedCostUsd += ran.usage.estimatedCostUsd;
    spend.usage.credits += ran.usage.credits;
  }
  return { results, spend };
}

/** What one judge spent, as its Eval records it: raw usage and the cost in the Provider's own unit. */
function measured(
  ran: { usage: Required<HostUsage>; turns: number },
  spec: { provider: string; model: string },
  ctx: JudgeContext,
) {
  return { usage: ran.usage, turns: ran.turns, cost: ctx.costOf(spec, ran.usage) };
}
