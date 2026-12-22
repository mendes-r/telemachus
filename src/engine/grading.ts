/**
 * Grading one finished result with any Grader: a Trial's, or a Reference Run's. A command or an Output Field Grader is
 * run on what was left; for a Judge Grader each judge is asked, once more after a failure, and what each said and spent
 * is kept. A Judge Panel grades only when every member did: a grade from the rest would be another panel's.
 */
import type { Grader, JudgeGrader } from "./benchmarks.js";
import type { ChangedFile } from "./changed-files.js";
import { grade, type Graded } from "./grader.js";
import type { SubscriptionLimit } from "./host.js";
import { askJudge, judgeShown } from "./judge-grader.js";
import { panelGrade, type JudgeScale } from "./judge-panel.js";
import type { Judgement } from "./measurement-record.js";
import { COST_UNITS } from "./measurements.js";
import type { ResolvedModel } from "./model-profile.js";
import type { Cost, ProviderCatalog } from "./provider-catalog.js";

/** What a finished Run left, for its Grader. The changes are only read for a Judge Grader. */
export interface FinishedResult extends Graded {
  /** Everything it changed, as a unified diff. */
  diff(): Promise<string>;
  changes(): Promise<ChangedFile[]>;
}

/** Who judges, and what may interrupt them. Only read for a Judge Grader. */
export interface Judging {
  catalog: Pick<ProviderCatalog, "adapterFor" | "costOf" | "countsInUsd">;
  judges: ResolvedModel[];
  /** Waits for a subscription limit to reset. False when the judge is not to be asked again; so is having no `waitOut`. */
  waitOut?(limit: SubscriptionLimit): Promise<boolean>;
  /** Whether Telemachus is closing, and a failed judge is not asked again. */
  closing?(): boolean;
}

/** What a Judge Grader's judges were shown and said. */
export interface Judged {
  shown: string;
  scale: JudgeScale;
  judgements: Judgement[];
}

export interface Grading {
  /** From 0 to 1. Absent when a judge could not be asked. */
  grade?: number;
  /** What the Grader printed or read, or the judges' reasoning. */
  said: string;
  /** Why the Grader never got as far as judging. A command's grade is then 0. */
  unjudged?: string;
  /** Only for a Judge Grader. */
  judged?: Judged;
}

/** A judge call that failed for an infrastructure reason is made again this often. */
const RETRIES = 1;

/** Grades `result` with `grader`. Throws when it can't be read; a judge that can't be asked is no throw. */
export async function gradeResult(grader: Grader, result: FinishedResult, judging: Judging): Promise<Grading> {
  if (grader.type !== "judge") {
    const { grade: given, output, unjudged } = await grade(grader, result);
    return { grade: given, said: output, ...(unjudged === undefined ? {} : { unjudged }) };
  }
  const shown = judgeShown(grader, {
    diff: await result.diff(),
    changes: await result.changes(),
    output: result.events.findLast((e) => e.type === "step-output")?.output,
  });
  const judgements: Judgement[] = [];
  for (const judge of judging.judges) judgements.push(await judgementOf(judging, judge, grader, shown));
  const judged = { shown, scale: grader.scale, judgements };
  const alone = judgements.length === 1;
  const failed = judgements.filter((j) => j.grade === undefined);
  if (failed.length > 0) {
    const unjudged = alone ? failed[0]!.error! : failed.map((j) => `Judge "${j.judge.profile}": ${j.error}`).join("; ");
    return { said: "", unjudged, judged };
  }
  return {
    grade: panelGrade(
      grader.scale,
      judgements.map((j) => j.grade!),
    ),
    said: alone ? judgements[0]!.reasoning! : judgements.map((j) => `${j.judge.profile}: ${j.reasoning}`).join("\n\n"),
    judged,
  };
}

async function judgementOf(
  { catalog, waitOut, closing }: Judging,
  judge: ResolvedModel,
  grader: JudgeGrader,
  shown: string,
): Promise<Judgement> {
  const spent: Cost = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
  const spec = { provider: judge.provider, model: judge.model };
  const kept = (said: Omit<Judgement, "judge" | "cost">): Judgement => ({
    judge,
    ...said,
    // What a model without a price spends is not known, which is not the same as nothing.
    ...(catalog.countsInUsd(spec) || spent.credits > 0 ? { cost: spent } : {}),
  });
  let failures = 0;
  for (;;) {
    const { usage, graded, limit, error } = await askJudge(catalog, judge, grader, shown);
    const cost = catalog.costOf(spec, usage);
    for (const unit of COST_UNITS) spent[unit] += cost[unit];
    if (graded) return kept(graded);
    if (limit) {
      if (!(await waitOut?.(limit))) return kept({ error: `Stopped at a subscription limit: ${limit.reason}` });
    } else if (failures++ === RETRIES || closing?.()) return kept({ error: error! });
  }
}
