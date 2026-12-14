/**
 * What refuses a Benchmark Run before anything is spent, besides the Grader check and the budget: a setting out of
 * range, and a side that is not a Workflow Version, has uncommitted changes or does not match the Benchmark.
 */
import { incompatibilities } from "./benchmark-compatibility.js";
import { SIDES, type BenchmarkRunRequest, type BenchmarkSide, type Side } from "./benchmark-run-record.js";
import type { Benchmark } from "./benchmarks.js";
import { EngineError } from "./runs.js";
import type { GuardrailName } from "./verdict.js";
import { listWorkflowVersions } from "./workflow-versions.js";
import type { WorkflowEntry } from "./workflows.js";
import type { WorkspaceGit } from "./workspace-git.js";

const DEFAULT_K = 5;
const DEFAULT_MARGIN = 0.05;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 8;
const GUARDRAIL_NAMES: readonly GuardrailName[] = ["cost", "turns", "duration", "visits"];

/** The settings of a request with their defaults. Refuses any out of range, listing each. */
export function settingsOf(request: BenchmarkRunRequest) {
  const { k = DEFAULT_K, margin = DEFAULT_MARGIN, concurrency = DEFAULT_CONCURRENCY } = request;
  const { budget } = request;
  const problems = [
    ...(budget === undefined || (Number.isFinite(budget) && budget > 0) ? [] : ["The budget must be above 0 USD"]),
    ...(Number.isInteger(k) && k >= 1 ? [] : ["K must be a whole number, 1 or more"]),
    ...(Number.isFinite(margin) && margin >= 0 && margin <= 1 ? [] : ["The margin must be from 0 to 1"]),
    ...(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= MAX_CONCURRENCY
      ? []
      : [`Trials at once must be a whole number from 1 to ${MAX_CONCURRENCY}`]),
    ...Object.entries(request.guardrails ?? {}).flatMap(([name, limit]) =>
      GUARDRAIL_NAMES.includes(name as GuardrailName) && Number.isFinite(limit) && limit >= 0
        ? []
        : [`A guardrail limit is 0 or more, on ${GUARDRAIL_NAMES.join(", ")}: not ${name} = ${String(limit)}`],
    ),
  ];
  if (problems.length > 0) throw new EngineError("invalid-benchmark-run", problems.join("; "), problems);
  const { guardrails } = request;
  return {
    k,
    margin,
    concurrency,
    ...(budget === undefined ? {} : { budget }),
    ...(guardrails && Object.keys(guardrails).length > 0 ? { guardrails } : {}),
  };
}

export interface SideEvidence {
  git: WorkspaceGit;
  /** What of a Workflow is not committed, by its file: empty when all a Workflow Version covers is. */
  uncommitted(file: string): Promise<string[]>;
  /** The Workflow file of the working copy, which names the Workflow's versions. */
  workflow(id: string): Promise<WorkflowEntry | undefined>;
}

/** How a side is named in what refuses it. */
const sideName = (side: Side, { workflowId }: BenchmarkSide) =>
  `${side === "baseline" ? "Baseline" : "Candidate"} "${workflowId}"`;

/** The Workflow file of one side, once its version is known to be a committed Workflow Version of it. */
export async function sideFile(
  { git, workflow }: SideEvidence,
  { workflowId, version }: BenchmarkSide,
): Promise<string> {
  const entry = await workflow(workflowId);
  if (!entry?.file) throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" in this Workspace`);
  const versions = await listWorkflowVersions(git, entry.file);
  if (!versions.some((v) => v.commit === version))
    throw new EngineError(
      "unknown-workflow-version",
      versions.length === 0
        ? `Workflow "${workflowId}" has no Workflow Version. Commit it, then start again.`
        : `"${version}" is not a Workflow Version of Workflow "${workflowId}"`,
    );
  return entry.file;
}

/** A side with uncommitted changes: the Workflow Version compared would not be the Workflow as it is. */
async function uncommittedProblems(
  evidence: SideEvidence,
  side: Side,
  chosen: BenchmarkSide,
  file: string,
): Promise<string[]> {
  const parts = await evidence.uncommitted(file);
  return parts.length === 0 ? [] : [`${sideName(side, chosen)}: it has uncommitted changes in ${parts.join(", ")}`];
}

/** Every way in which a side's Workflow doesn't match the Benchmark. */
async function compatibilityProblems(
  { git }: SideEvidence,
  benchmark: Benchmark,
  side: Side,
  chosen: BenchmarkSide,
  file: string,
): Promise<string[]> {
  const found = await incompatibilities(git, benchmark, chosen, file);
  return found.map((problem) => `${sideName(side, chosen)}: ${problem}`);
}

/** Refuses the start with every problem of both sides: uncommitted changes first, then mismatches. */
export async function checkSides(
  evidence: SideEvidence,
  benchmark: Benchmark,
  request: BenchmarkRunRequest,
  files: Record<Side, string>,
): Promise<void> {
  const of = async (problemsOf: (side: Side) => Promise<string[]>) => {
    const problems: string[] = [];
    for (const side of SIDES) problems.push(...(await problemsOf(side)));
    return problems;
  };
  const uncommitted = await of((side) => uncommittedProblems(evidence, side, request[side], files[side]));
  if (uncommitted.length > 0)
    throw new EngineError(
      "uncommitted-workflow",
      `Nothing was run. Commit these changes, then start again. ${uncommitted.join("; ")}`,
      uncommitted,
    );
  const mismatched = await of((side) => compatibilityProblems(evidence, benchmark, side, request[side], files[side]));
  if (mismatched.length > 0)
    throw new EngineError(
      "incompatible-benchmark-run",
      `Nothing was run. The Workflows and the Benchmark don't match: ${mismatched.join("; ")}`,
      mismatched,
    );
}

/** What `checkSides` would refuse in the sides given, and a side that can't be one, listed without refusing. */
export async function sideMismatches(
  evidence: SideEvidence,
  benchmark: Benchmark,
  sides: Partial<Record<Side, BenchmarkSide>>,
): Promise<string[]> {
  const mismatches: string[] = [];
  for (const side of SIDES) {
    const chosen = sides[side];
    if (!chosen) continue;
    try {
      const file = await sideFile(evidence, chosen);
      mismatches.push(
        ...(await uncommittedProblems(evidence, side, chosen, file)),
        ...(await compatibilityProblems(evidence, benchmark, side, chosen, file)),
      );
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      mismatches.push(`${sideName(side, chosen)}: ${e.message}`);
    }
  }
  return mismatches;
}
