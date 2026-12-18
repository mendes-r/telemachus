/** A Benchmark Run's budget: whether it can be enforced at all, and what has been spent against it. */
import type { BenchmarkRunRecord, Side, TrialRecord } from "./benchmark-run-record.js";
import { resolveModel, type ResolvedModel } from "./model-profile.js";
import { stepsOf } from "./model-profiles-file.js";
import type { ModelSpec } from "./providers.js";
import { EngineError } from "./runs.js";
import { workflowOf, type Setup } from "./setup.js";

/** The model each Step of a Setup's Workflow runs on, by Step id. */
export function modelsAt(setup: Setup): [string, ModelSpec | undefined][] {
  const { source, profiles } = workflowOf(setup.files, setup.workflowFile);
  return stepsOf(source ?? "").steps.map((s) => [String(s.id), resolveModel(profiles, s.model)]);
}

/** Refuses a budget that would be passed without anyone knowing: a Step whose cost Telemachus can't count. */
export function checkBudget(
  /** Whether what a model spends is known in USD. */
  countsInUsd: (model: ModelSpec) => boolean,
  setups: Partial<Record<Side, Setup>>,
  judges: ResolvedModel[],
): void {
  const problems: string[] = judges
    .filter((judge) => !countsInUsd(judge))
    .map((j) => `judge "${j.profile}": the cost of ${j.model} on ${j.provider} is not known in USD`);
  for (const [side, setup] of Object.entries(setups))
    for (const [step, model] of modelsAt(setup))
      if (!model || !countsInUsd(model))
        problems.push(
          `${side === "setup" ? "" : `${side} `}Step "${step}": the cost of ${model ? `${model.model} on ${model.provider}` : "its model"} is not known in USD`,
        );
  if (problems.length > 0)
    throw new EngineError(
      "unenforceable-budget",
      `Nothing was run. The budget could not be enforced: ${problems.join("; ")}. Start without a budget.`,
      problems,
    );
}

/** What a Trial's ended Runs and its judges spent: money, and a subscription's API-equivalent estimate. */
const spentUsd = ({ measurements, retried, interrupted = [], judgements = [], operatorCost }: TrialRecord) =>
  [
    ...(operatorCost ? [operatorCost] : []),
    ...[measurements, retried?.measurements, ...interrupted.map((i) => i.measurements)].map((m) => m?.total),
    ...judgements.map((j) => j.cost),
  ].reduce((sum, cost) => sum + (cost ? cost.costUsd + cost.estimatedCostUsd : 0), 0);

/** Counts what has been spent into the record. True once that is more than its budget. */
export function overBudget(record: BenchmarkRunRecord): boolean {
  if (record.budget === undefined) return false;
  // Rounded, so that an amount exactly at the budget is not taken to be over it.
  record.spentUsd = Math.round(record.trials.reduce((sum, t) => sum + spentUsd(t), 0) * 1e8) / 1e8;
  return record.spentUsd > record.budget;
}
