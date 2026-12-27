/**
 * What refuses a Measurement before anything is spent, besides the Grader check and the budget: a setting out of
 * range, and a Setup that is not a Workflow or does not match the Benchmark. It is measured as the working copy has
 * it, committed or not, or as a commit has it.
 */
import { incompatibilities, mergesPaths } from "./benchmark-compatibility.js";
import type { MeasureRequest, SetupSource } from "./measurement-record.js";
import type { Benchmark } from "./benchmarks.js";
import { EngineError } from "./runs.js";
import { readSetup, setupAt, type Setup } from "./setup.js";
import type { WorkflowEntry } from "./workflows.js";
import { GIT_TOO_OLD, type WorkspaceGit } from "./workspace-git.js";

const DEFAULT_K = 5;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 8;

/** The settings of a request with their defaults. Refuses any out of range, listing each. */
export function settingsOf(request: Pick<MeasureRequest, "k" | "concurrency" | "budget">) {
  const { k = DEFAULT_K, concurrency = DEFAULT_CONCURRENCY } = request;
  const { budget } = request;
  const problems = [
    ...(budget === undefined || (Number.isFinite(budget) && budget > 0) ? [] : ["The budget must be above 0 USD"]),
    ...(Number.isInteger(k) && k >= 1 ? [] : ["K must be a whole number, 1 or more"]),
    ...(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= MAX_CONCURRENCY
      ? []
      : [`Trials at once must be a whole number from 1 to ${MAX_CONCURRENCY}`]),
  ];
  if (problems.length > 0) throw new EngineError("invalid-measurement", problems.join("; "), problems);
  return { k, concurrency, ...(budget === undefined ? {} : { budget }) };
}

export interface SetupEvidence {
  git: WorkspaceGit;
  workspaceDir: string;
  /** What of a Workflow is not committed, by its file: empty when all a Workflow Version covers is. */
  uncommitted(file: string): Promise<string[]>;
  /** The Workflow file of the working copy, which names the Workflow's Setup. */
  workflow(id: string): Promise<WorkflowEntry | undefined>;
}

/** The Setup of a Workflow, as the working copy has it now, or as the commit chosen has it, never checked out. */
export async function readSource(
  { workflow, workspaceDir, git }: SetupEvidence,
  { workflowId, commit }: SetupSource,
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

/** Every way in which a Workflow doesn't match the Benchmark, each naming the Workflow. */
async function mismatchesOf(git: WorkspaceGit, benchmark: Benchmark, { workflowId }: SetupSource, setup: Setup) {
  const problems = incompatibilities(benchmark, workflowId, setup);
  if (mergesPaths(workflowId, setup) && !(await git.canMerge())) problems.push(GIT_TOO_OLD);
  return problems.map((problem) => `Workflow "${workflowId}": ${problem}`);
}

/** Refuses the start with every way in which the Setup's Workflow doesn't match the Benchmark. */
export async function checkSetup(
  { git }: SetupEvidence,
  benchmark: Benchmark,
  source: SetupSource,
  setup: Setup,
): Promise<void> {
  const mismatched = await mismatchesOf(git, benchmark, source, setup);
  if (mismatched.length > 0)
    throw new EngineError(
      "incompatible-measurement",
      `Nothing was run. The Workflows and the Benchmark don't match: ${mismatched.join("; ")}`,
      mismatched,
    );
}

/** The Setup asked about, unless it can't be one, and what `checkSetup` would refuse in it, without refusing. */
export async function setupMismatches(
  evidence: SetupEvidence,
  benchmark: Benchmark,
  source: SetupSource,
): Promise<{ setup?: Setup; mismatches: string[] }> {
  try {
    const setup = await readSource(evidence, source);
    return { setup, mismatches: await mismatchesOf(evidence.git, benchmark, source, setup) };
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    return { mismatches: [`Workflow "${source.workflowId}": ${e.message}`] };
  }
}
