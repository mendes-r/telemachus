/**
 * What refuses a Benchmark Run before anything is spent, besides the Grader check and the budget: a setting out of
 * range, and a side that is not a Workflow or does not match the Benchmark. A side is measured as the working copy has
 * it, committed or not, or as a commit has it.
 */
import { incompatibilities } from "./benchmark-compatibility.js";
import { ALL_SIDES, type BenchmarkRunRequest, type BenchmarkSide, type Side } from "./benchmark-run-record.js";
import type { Benchmark } from "./benchmarks.js";
import { EngineError } from "./runs.js";
import type { GuardrailName } from "./verdict.js";
import { readSetup, setupAt, type Setup } from "./setup.js";
import type { WorkflowEntry } from "./workflows.js";
import type { WorkspaceGit } from "./workspace-git.js";

const DEFAULT_K = 5;
const DEFAULT_MARGIN = 0.1;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 8;
const GUARDRAIL_NAMES: readonly GuardrailName[] = ["cost", "turns", "duration", "visits"];

/** The settings of a request with their defaults. Refuses any out of range, listing each. */
export function settingsOf(
  request: Pick<BenchmarkRunRequest, "k" | "margin" | "concurrency" | "budget" | "guardrails">,
) {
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
  workspaceDir: string;
  /** What of a Workflow is not committed, by its file: empty when all a Workflow Version covers is. */
  uncommitted(file: string): Promise<string[]>;
  /** The Workflow file of the working copy, which names the Workflow's Setup. */
  workflow(id: string): Promise<WorkflowEntry | undefined>;
}

/** How a side is named in what refuses it. */
const sideName = (side: Side, { workflowId }: BenchmarkSide) =>
  `${side === "baseline" ? "Baseline" : side === "candidate" ? "Candidate" : "Workflow"} "${workflowId}"`;

/** The Setup of one side's Workflow, as the working copy has it now, or as the commit chosen has it, never checked out. */
export async function sideSetup(
  { workflow, workspaceDir, git }: SideEvidence,
  { workflowId, commit }: BenchmarkSide,
): Promise<Setup> {
  const entry = await workflow(workflowId);
  if (!entry?.file) throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" in this Workspace`);
  if (commit === undefined) return readSetup(workspaceDir, entry.file);
  const resolved = await git.resolveCommit(commit);
  if (!resolved) throw new EngineError("unknown-commit", `No commit "${commit}" in this Workspace`);
  if (!(await git.filesAt(resolved, [entry.file])).length)
    throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" at commit ${resolved.slice(0, 7)}`);
  return setupAt(git, resolved, entry.file);
}

/** Refuses the start with every way in which a side's Workflow doesn't match the Benchmark. */
export function checkSides(
  benchmark: Benchmark,
  request: Partial<Record<Side, BenchmarkSide>>,
  setups: Partial<Record<Side, Setup>>,
): void {
  const mismatched = (Object.keys(setups) as Side[]).flatMap((side) =>
    incompatibilities(benchmark, request[side]!.workflowId, setups[side]!).map(
      (problem) => `${sideName(side, request[side]!)}: ${problem}`,
    ),
  );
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
  for (const side of ALL_SIDES) {
    const chosen = sides[side];
    if (!chosen) continue;
    try {
      const setup = await sideSetup(evidence, chosen);
      mismatches.push(
        ...incompatibilities(benchmark, chosen.workflowId, setup).map((p) => `${sideName(side, chosen)}: ${p}`),
      );
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      mismatches.push(`${sideName(side, chosen)}: ${e.message}`);
    }
  }
  return mismatches;
}
