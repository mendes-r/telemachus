/** What refuses a Benchmark Run because of its judges, before anything is spent: a judge that can't be asked here. */
import type { ResolvedModel } from "./model-profile.js";
import { usabilityText, type ProviderCatalog } from "./provider-catalog.js";
import { EngineError } from "./runs.js";

interface Evidence {
  catalog: Pick<ProviderCatalog, "modelUsability">;
}

async function unusable({ catalog }: Evidence, judges: ResolvedModel[]): Promise<string[]> {
  const problems: string[] = [];
  for (const judge of judges) {
    const problem = usabilityText(await catalog.modelUsability(judge, { fresh: true }));
    if (problem) problems.push(`Judge "${judge.profile}" can't be asked: ${problem}`);
  }
  return problems;
}

/** Every way in which the judges rule out a Benchmark Run. */
export const judgeMismatches = unusable;

export async function checkJudges(evidence: Evidence, judges: ResolvedModel[]): Promise<void> {
  const problems = await unusable(evidence, judges);
  if (problems.length > 0)
    throw new EngineError("provider-unusable", `Nothing was run. ${problems.join("; ")}`, problems);
}
