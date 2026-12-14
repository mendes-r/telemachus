/** A Benchmark Run's budget: whether it can be enforced at all, and what has been spent against it. */
import {
  SIDES,
  type BenchmarkRunRecord,
  type BenchmarkRunRequest,
  type Side,
  type TrialRecord,
} from "./benchmark-run-record.js";
import { resolveModel, type ResolvedModel } from "./model-profile.js";
import { stepsOf } from "./model-profiles-file.js";
import type { ModelSpec } from "./providers.js";
import { EngineError } from "./runs.js";
import { readAtVersion } from "./workflow-versions.js";
import type { WorkspaceGit } from "./workspace-git.js";

/** The model each Step of a Workflow Version runs on, by Step id. */
export async function modelsAt(
  git: WorkspaceGit,
  version: string,
  file: string,
): Promise<[string, ModelSpec | undefined][]> {
  const { source, profiles } = await readAtVersion(git, version, file);
  return stepsOf(source ?? "").steps.map((s) => [String(s.id), resolveModel(profiles, s.model)]);
}

/** Refuses a budget that would be passed without anyone knowing: a Step whose cost Telemachus can't count. */
export async function checkBudget(
  git: WorkspaceGit,
  /** Whether what a model spends is known in USD. */
  countsInUsd: (model: ModelSpec) => boolean,
  request: BenchmarkRunRequest,
  files: Record<Side, string>,
  judges: ResolvedModel[],
): Promise<void> {
  const problems: string[] = judges
    .filter((judge) => !countsInUsd(judge))
    .map((j) => `judge "${j.profile}": the cost of ${j.model} on ${j.provider} is not known in USD`);
  for (const side of SIDES)
    for (const [step, model] of await modelsAt(git, request[side].version, files[side]))
      if (!model || !countsInUsd(model))
        problems.push(
          `${side} Step "${step}": the cost of ${model ? `${model.model} on ${model.provider}` : "its model"} is not known in USD`,
        );
  if (problems.length > 0)
    throw new EngineError(
      "unenforceable-budget",
      `Nothing was run. The budget could not be enforced: ${problems.join("; ")}. Start without a budget.`,
      problems,
    );
}

/** What a Trial's ended Runs and its judges spent: money, and a subscription's API-equivalent estimate. */
const spentUsd = ({ measurements, retried, interrupted = [], judgements = [] }: TrialRecord) =>
  [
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
