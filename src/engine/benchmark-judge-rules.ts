/**
 * What refuses a Benchmark Run because of its judges, before anything is spent: a judge from a provider only one side
 * uses, whose leaning toward it could decide the verdict, and a judge that can't be asked here.
 */
import { modelsAt } from "./benchmark-budget.js";
import { SIDES, type Side } from "./benchmark-run-record.js";
import type { ResolvedModel } from "./model-profile.js";
import { usabilityText, type ProviderCatalog } from "./provider-catalog.js";
import { EngineError } from "./runs.js";
import type { Setup } from "./setup.js";

interface Evidence {
  catalog: Pick<ProviderCatalog, "modelUsability">;
}

function biased(judges: ResolvedModel[], setups: Partial<Record<Side, Setup>>): string[] {
  // A leaning toward one side's Provider only means something with two sides.
  if (judges.length === 0 || !setups.baseline || !setups.candidate) return [];
  const used = new Map<Side, Set<string>>();
  for (const side of SIDES) {
    const models = modelsAt(setups[side]!);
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
  setups: Partial<Record<Side, Setup>>,
): Promise<string[]> {
  return [...biased(judges, setups), ...(await unusable(evidence, judges))];
}

export async function checkJudges(
  evidence: Evidence,
  judges: ResolvedModel[],
  setups: Partial<Record<Side, Setup>>,
): Promise<void> {
  const refuse = (code: "biased-judge" | "provider-unusable", problems: string[]) => {
    if (problems.length > 0) throw new EngineError(code, `Nothing was run. ${problems.join("; ")}`, problems);
  };
  refuse("biased-judge", biased(judges, setups));
  refuse("provider-unusable", await unusable(evidence, judges));
}
