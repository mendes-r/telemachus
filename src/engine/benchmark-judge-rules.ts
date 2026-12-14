/**
 * What refuses a Benchmark Run because of its judges, before anything is spent: a judge from a provider only one side
 * uses, whose leaning toward it could decide the verdict, and a judge that can't be asked here.
 */
import { modelsAt } from "./benchmark-budget.js";
import { SIDES, type BenchmarkSide, type Side } from "./benchmark-run-record.js";
import type { ResolvedModel } from "./model-profile.js";
import { usabilityText, type ProviderCatalog } from "./provider-catalog.js";
import { EngineError } from "./runs.js";
import type { WorkspaceGit } from "./workspace-git.js";

interface Evidence {
  git: WorkspaceGit;
  catalog: Pick<ProviderCatalog, "modelUsability">;
}

async function biased(
  { git }: Evidence,
  judges: ResolvedModel[],
  sides: Record<Side, BenchmarkSide>,
  files: Record<Side, string>,
): Promise<string[]> {
  if (judges.length === 0) return [];
  const used = new Map<Side, Set<string>>();
  for (const side of SIDES) {
    const models = await modelsAt(git, sides[side].version, files[side]);
    used.set(side, new Set(models.flatMap(([, model]) => (model ? [model.provider] : []))));
  }
  return judges.flatMap(({ profile, provider }) => {
    const only = SIDES.filter((side) => used.get(side)!.has(provider));
    return only.length === 1
      ? [`Judge "${profile}" is from ${provider}, a Provider that only the ${only[0]} uses`]
      : [];
  });
}

async function unusable({ catalog }: Evidence, judges: ResolvedModel[]): Promise<string[]> {
  const problems: string[] = [];
  for (const judge of judges) {
    const problem = usabilityText(await catalog.modelUsability(judge, { fresh: true }));
    if (problem) problems.push(`Judge "${judge.profile}" can't be asked: ${problem}`);
  }
  return problems;
}

/** Every way in which the judges rule out a Benchmark Run of these sides. */
export async function judgeMismatches(
  evidence: Evidence,
  judges: ResolvedModel[],
  sides: Record<Side, BenchmarkSide>,
  files: Record<Side, string>,
): Promise<string[]> {
  return [...(await biased(evidence, judges, sides, files)), ...(await unusable(evidence, judges))];
}

export async function checkJudges(
  evidence: Evidence,
  judges: ResolvedModel[],
  sides: Record<Side, BenchmarkSide>,
  files: Record<Side, string>,
): Promise<void> {
  const refuse = (code: "biased-judge" | "provider-unusable", problems: string[]) => {
    if (problems.length > 0) throw new EngineError(code, `Nothing was run. ${problems.join("; ")}`, problems);
  };
  refuse("biased-judge", await biased(evidence, judges, sides, files));
  refuse("provider-unusable", await unusable(evidence, judges));
}
