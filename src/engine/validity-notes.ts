/**
 * The validity notes of a Measurement: what to have in mind when reading its verdict. The engine keeps them in the
 * record. Pure, so the UI uses it too, for a Measurement still going.
 */
import type { MeasurementRecord } from "./measurement-record.js";
import { calibrationNotes, unverifiedNote } from "./calibration.js";

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Why Trials were left out, once the Measurement is over. */
function stoppedNote({ stopped, budget = 0, spentUsd = 0 }: MeasurementRecord): string[] {
  if (!stopped) return [];
  const why =
    stopped === "operator"
      ? "You stopped it early"
      : `It stopped early, having spent $${spentUsd.toFixed(2)} of its $${budget.toFixed(2)} budget`;
  return [`${why}: the verdict covers only the completed Trials.`];
}

/** The Benchmark Cases every graded Trial passed: they can show no difference between Workflows. */
export function saturatedCases({ trials }: MeasurementRecord): string[] {
  return [...new Set(trials.map((t) => t.case))].sort().filter((id) => {
    const graded = trials.filter((t) => t.case === id && t.grade !== undefined);
    return graded.length > 0 && graded.every((t) => t.grade === 1);
  });
}

/** The note on Cases every Trial failed, if there are any. The report shows it before the others. */
export function suspectNote({ suspect = [] }: MeasurementRecord): string[] {
  if (!suspect.length) return [];
  return [
    `Suspect Benchmark Cases, failed by every Trial: ${suspect.join(", ")}. Check them before blaming a Workflow.`,
  ];
}

/** The note on Cases every Trial passed, if there are any. The report shows it before the others. */
export function saturatedNote(run: MeasurementRecord): string[] {
  const saturated = saturatedCases(run);
  if (!saturated.length) return [];
  return [`Passed by every Trial, so they can show no difference: ${saturated.join(", ")}.`];
}

/** What to have in mind when reading the verdict: what weakens it first, then how every Trial differs from a Run. */
export function validityNotes(run: MeasurementRecord): string[] {
  const { unreferenced = [], trials } = run;
  const retried = trials.filter((t) => t.retried).length;
  const broken = trials.filter((t) => t.status === "ungraded" && t.errorKind === "infrastructure").length;
  const unjudged = trials.filter((t) => t.status === "ungraded" && t.errorKind === "judge").length;
  const unread = trials.filter((t) => t.status === "ungraded" && t.errorKind === "unreadable").length;
  // A Measurement that failed left Trials unfinished, not failed twice.
  const twice = run.status !== "failed";
  return [
    ...(run.unconfined
      ? [
          "Run without Trial Confinement: Trials and Graders could read this machine, use the network and see Telemachus's environment.",
        ]
      : []),
    ...(run.status === "finished" ? stoppedNote(run) : []),
    ...(run.collectingLabels ? ["Made to collect results to label: it gives no verdict."] : []),
    ...(run.calibration && run.unverifiedJudge ? [unverifiedNote(run.calibration)] : []),
    ...(run.calibration && !run.unverifiedJudge ? calibrationNotes(run.calibration) : []),
    // Recorded before calibration was.
    ...(run.judges && !run.calibration
      ? ["Judge not calibrated: nothing shows how well its grades agree with yours."]
      : []),
    ...suspectNote(run),
    ...(broken && twice
      ? [
          `${count(broken, "Trial")} failed for an infrastructure reason, twice, and ${broken === 1 ? "has" : "have"} no grade.`,
        ]
      : []),
    ...(broken && !twice
      ? [`${count(broken, "Trial")} ${broken === 1 ? "has" : "have"} no grade, for an infrastructure reason.`]
      : []),
    ...(unjudged
      ? [
          `${count(unjudged, "Trial")} ${unjudged === 1 ? "has" : "have"} no grade: ${(run.judges?.length ?? 1) > 1 ? "a member of the Judge Panel" : "the judge"} could not be asked.`,
        ]
      : []),
    ...(unread
      ? [
          `${count(unread, "Trial")} ${unread === 1 ? "has" : "have"} no grade: ${unread === 1 ? "its" : "their"} changes could not be read, so no judge was asked.`,
        ]
      : []),
    ...(retried
      ? [`${count(retried, "Trial")} ${retried === 1 ? "was" : "were"} run again after an infrastructure failure.`]
      : []),
    ...saturatedNote(run),
    ...(unreferenced.length
      ? [`No reference solution, so nothing shows they can be solved: ${unreferenced.join(", ")}.`]
      : []),
    "Operator Questions in Trials were answered by the Simulated Operator, not a person.",
    "Approval Guards were approved automatically.",
    "Trials ran in a clone of the Workspace with its git history up to each Benchmark Case's commit, not in a worktree.",
  ];
}
