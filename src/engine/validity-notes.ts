/**
 * The validity notes of a Benchmark Run: what to have in mind when reading its verdict. The engine keeps them in the
 * record. Pure, so the UI uses it too, for a Benchmark Run still going.
 */
import type { BenchmarkRunRecord } from "./benchmark-run-record.js";
import { calibrationNotes } from "./calibration.js";

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Why Trials were left out, once the Benchmark Run is over. */
function stoppedNote({ stopped, budget = 0, spentUsd = 0 }: BenchmarkRunRecord): string[] {
  if (!stopped) return [];
  const why =
    stopped === "operator"
      ? "You stopped it early"
      : `It stopped early, having spent $${spentUsd.toFixed(2)} of its $${budget.toFixed(2)} budget`;
  return [`${why}: the verdict covers only the completed Trials.`];
}

/** What to have in mind when reading the verdict: what weakens it first, then how every Trial differs from a Run. */
export function validityNotes(run: BenchmarkRunRecord): string[] {
  const { suspect = [], unreferenced = [], fromStartingFiles = [], trials } = run;
  const retried = trials.filter((t) => t.retried).length;
  const saturated = [...new Set(trials.map((t) => t.case))].sort().filter((id) => {
    const graded = trials.filter((t) => t.case === id && t.grade !== undefined);
    const sides = new Set(trials.map((t) => t.side));
    return [...sides].every((side) => graded.some((t) => t.side === side)) && graded.every((t) => t.grade === 1);
  });
  const broken = trials.filter((t) => t.status === "ungraded" && t.errorKind === "infrastructure").length;
  const unjudged = trials.filter((t) => t.status === "ungraded" && t.errorKind === "judge").length;
  const unread = trials.filter((t) => t.status === "ungraded" && t.errorKind === "unreadable").length;
  // A Benchmark Run that failed left Trials unfinished, not failed twice.
  const twice = run.status !== "failed";
  return [
    ...(run.unconfined
      ? [
          "Run without Trial Confinement: Trials and Graders could read this machine, use the network and see Telemachus's environment.",
        ]
      : []),
    ...(run.status === "finished" ? stoppedNote(run) : []),
    ...(run.collectingLabels ? ["Made to collect results to label: it gives no verdict."] : []),
    ...(run.calibration ? calibrationNotes(run.calibration) : []),
    // Recorded before calibration was.
    ...(run.judges && !run.calibration
      ? ["Judge not calibrated: nothing shows how well its grades agree with yours."]
      : []),
    ...(suspect.length
      ? [
          `Suspect Benchmark Cases, failed by every Trial${run.measured ? "" : " on both sides"}: ${suspect.join(", ")}. Check them before blaming a Workflow.`,
        ]
      : []),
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
    ...(saturated.length
      ? [
          `Passed by every Trial${run.measured ? "" : " on both sides"}, so they can show no difference: ${saturated.join(", ")}.`,
        ]
      : []),
    ...(unreferenced.length
      ? [`Without a reference, so nothing shows they can be solved: ${unreferenced.join(", ")}.`]
      : []),
    ...(fromStartingFiles.length
      ? [`Started from Starting Files, not a Workspace commit: ${fromStartingFiles.join(", ")}.`]
      : []),
    "Operator Questions in Trials went unanswered.",
    "Approval Guards were approved automatically.",
    "Trials had no git history.",
  ];
}
