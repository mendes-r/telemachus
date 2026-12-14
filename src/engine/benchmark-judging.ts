/**
 * Judging one Trial of a Benchmark Run: each judge of its Benchmark is asked, once more after a failure, and again after
 * each subscription limit, and what it said and spent is kept with the Trial. The Trial is never run again for it. A
 * Judge Panel grades only when every member did: a grade from the rest would be another panel's.
 */
import { pause, resumed, type Clock, type Going } from "./benchmark-pauses.js";
import type { BenchmarkRunRecord, Judgement, TrialRecord } from "./benchmark-run-record.js";
import type { JudgeGrader } from "./benchmarks.js";
import { askJudge } from "./judge-grader.js";
import { panelGrade } from "./judge-panel.js";
import type { ResolvedModel } from "./model-profile.js";
import type { Cost, ProviderCatalog } from "./provider-catalog.js";

export interface JudgingHost {
  catalog: Pick<ProviderCatalog, "adapterFor" | "costOf" | "countsInUsd">;
  clock: Clock;
  save(record: BenchmarkRunRecord): Promise<void>;
  closed(): boolean;
}

/** A judge call that failed for an infrastructure reason is made again this often. */
const RETRIES = 1;

async function judgementOf(
  host: JudgingHost,
  going: Going,
  judge: ResolvedModel,
  grader: JudgeGrader,
  shown: string,
): Promise<Judgement> {
  const { record } = going;
  const spent: Cost = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
  const spec = { provider: judge.provider, model: judge.model };
  const kept = (said: Omit<Judgement, "judge" | "cost">): Judgement => ({
    judge,
    ...said,
    // What a model without a price spends is not known, which is not the same as nothing.
    ...(host.catalog.countsInUsd(spec) || spent.credits > 0 ? { cost: spent } : {}),
  });
  let failures = 0;
  for (;;) {
    const { usage, graded, limit, error } = await askJudge(host.catalog, judge, grader, shown);
    const cost = host.catalog.costOf(spec, usage);
    for (const key of ["costUsd", "estimatedCostUsd", "credits"] as const) spent[key] += cost[key];
    if (graded) return kept(graded);
    if (limit) {
      // A stop lets a running Trial finish, but waits for no limit.
      if (!record.stopped) {
        pause(going, host.clock, limit.reason, limit.resetsAt);
        await host.save(record);
        await resumed(going, host.clock, () => host.save(record));
      }
      if (record.stopped || host.closed()) return kept({ error: `Stopped at a subscription limit: ${limit.reason}` });
    } else if (failures++ === RETRIES || host.closed()) return kept({ error: error! });
  }
}

/** Gives a Trial what its judges said of it, and the grade that comes to. */
export async function judgeTrial(
  host: JudgingHost,
  going: Going,
  trial: TrialRecord,
  judges: ResolvedModel[],
  grader: JudgeGrader,
  shown: string,
): Promise<void> {
  trial.judgeShown = shown;
  trial.judgeScale = grader.scale;
  const judgements: Judgement[] = [];
  for (const judge of judges) judgements.push(await judgementOf(host, going, judge, grader, shown));
  trial.judgements = judgements;
  const failed = judgements.filter((j) => j.grade === undefined);
  if (failed.length > 0) {
    trial.status = "ungraded";
    trial.errorKind = "judge";
    trial.error =
      judges.length === 1 ? failed[0]!.error : failed.map((j) => `Judge "${j.judge.profile}": ${j.error}`).join("; ");
  } else {
    trial.status = "graded";
    trial.grade = panelGrade(
      grader.scale,
      judgements.map((j) => j.grade!),
    );
  }
}
