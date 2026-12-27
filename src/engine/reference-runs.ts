/**
 * Reference Runs (ADR 0019): a Run the Designer flags before it starts, writing the criteria its Grader will apply.
 * When it ends, succeeded or failed, it is graded against its own worktree, outside any Trial machinery. The Designer
 * then freezes it into a Benchmark Case of its Workflow, or discards it. The flag is only in the Run's record: nothing
 * the Run's model receives differs from an ordinary Run's.
 */
import { stringify } from "yaml";
import { benchmarkFolder } from "./benchmark-branch.js";
import { judgeProblems, GraderSchema, readSettings, type BenchmarkSource, type Grader } from "./benchmarks.js";
import { labelFile } from "./calibration-labels.js";
import type { LabelGrade } from "./calibration.js";
import { changedFiles } from "./changed-files.js";
import { gradeResult } from "./grading.js";
import { withoutDefaults } from "./grader-kinds.js";
import { durationOf } from "./measurements.js";
import { findModelProfile, resolvedProfile } from "./model-profile.js";
import { loadModelProfiles } from "./model-profiles-file.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import { isWaitingToBeFrozen } from "./run-state.js";
import { EngineError, type ReferenceGrade, type ReferenceState, type RunRecord } from "./runs.js";
import { git as runGit } from "./workspace-git.js";

/** What grading, freezing and discarding a Reference Run need of the engine. */
export interface ReferenceDeps {
  source: BenchmarkSource;
  catalog: Pick<ProviderCatalog, "adapterFor" | "costOf" | "countsInUsd">;
  /** A POSIX shell for a command Grader; undefined when there is none. */
  findShell(): string | undefined;
}

const invalid = (problems: string[]) =>
  new EngineError("invalid-reference-run", `The Reference Run can't be used: ${problems.join("; ")}`, problems);

/** The Model Profiles of a Benchmark's judges, as the Workspace's file has them now; or why they can't judge. */
async function judgesOf({ source }: ReferenceDeps, workflowId: string) {
  const { judges: named } = await readSettings(source.branch, workflowId);
  const profiles = (await loadModelProfiles(source.workspaceDir)).profiles.filter((p) => p.saved);
  const problems = judgeProblems(named, profiles);
  if (problems.length > 0) throw invalid(problems);
  return named!.map((name) => resolvedProfile(findModelProfile(profiles, name)!));
}

/** Checks the criteria a Run is to be flagged with, and gives the flag. Throws EngineError, starting nothing. */
export async function referenceRequest(
  deps: ReferenceDeps,
  workflowId: string,
  request: { grader: unknown },
): Promise<ReferenceState> {
  const parsed = GraderSchema.safeParse(request?.grader);
  if (!parsed.success)
    throw invalid(parsed.error.issues.map((i) => `${["grader", ...i.path].join(".")}: ${i.message}`));
  if (parsed.data.type === "judge") await judgesOf(deps, workflowId);
  return { grader: parsed.data, state: "waiting" };
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Grades what a Reference Run left, with `grader`. Throws when it can't be graded. */
async function gradeLeft(
  deps: ReferenceDeps,
  record: RunRecord,
  grader: Grader,
  result: string,
): Promise<ReferenceGrade> {
  const { source, catalog } = deps;
  const shell = grader.type === "command" ? deps.findShell() : "";
  if (shell === undefined) throw new Error("There is no POSIX shell here to run the Grader's command");
  const judges = grader.type === "judge" ? await judgesOf(deps, record.workflowId) : [];
  const start = record.baseCommit!;
  const { grade, said, unjudged, judged } = await gradeResult(
    grader,
    {
      directory: source.git.absolute(record.worktree!),
      hidden: [],
      shell,
      events: record.events,
      diff: () => runGit(source.workspaceDir, "diff", start, result),
      changes: () => changedFiles((...args) => source.git.bytes(...args), start, result),
    },
    // Nobody waits for a judge's subscription limit here: the Designer grades it again later.
    { catalog, judges },
  );
  if (unjudged !== undefined) throw new Error(unjudged);
  return { grade: grade!, reasoning: said, ...(judged ? { judged } : {}) };
}

/** Grades a finished Reference Run, and keeps the grade, or why there is none, in its record. Never throws. */
export async function gradeReference(deps: ReferenceDeps, record: RunRecord): Promise<void> {
  const reference = record.reference!;
  delete reference.graded;
  delete reference.gradeError;
  try {
    if (!record.worktree || record.discarded || !record.branch) throw new Error("The Run's worktree is gone");
    // What the Run left, taken before the Grader, which may leave files of its own, runs.
    reference.result ??= await deps.source.git.resolveCommit(`refs/heads/${record.branch}`);
    if (!reference.result) throw new Error("The Run's branch is gone");
    reference.graded = await gradeLeft(deps, record, reference.grader, reference.result);
  } catch (e) {
    reference.gradeError = messageOf(e);
  }
}

/** The Run as a Reference Run that still waits for the Designer and is over; refuses any other. */
function waiting(record: RunRecord): RunRecord & { reference: ReferenceState } {
  const { id, reference } = record;
  if (!reference) throw new EngineError("not-a-reference-run", `Run "${id}" is not a Reference Run`);
  if (reference.state !== "waiting")
    throw new EngineError("not-a-reference-run", `Reference Run "${id}" is already ${reference.state}`);
  if (!isWaitingToBeFrozen(record))
    throw new EngineError(
      "run-active",
      `Reference Run "${id}" is not over: it can be frozen once it has succeeded or failed`,
    );
  return record as RunRecord & { reference: ReferenceState };
}

// Each of these changes a Run's record and saves nothing: `Runs.changeReference` applies them.

/** Changes the criteria of a Reference Run that waits, and grades its result again with them. */
export async function setReferenceCriteria(deps: ReferenceDeps, record: RunRecord, grader: unknown): Promise<void> {
  const found = waiting(record);
  found.reference = { ...found.reference, ...(await referenceRequest(deps, found.workflowId, { grader })) };
  await gradeReference(deps, found);
}

/** Lets go of a Reference Run: nothing is written, and it is an ordinary Run again. */
export async function discardReference(record: RunRecord): Promise<void> {
  waiting(record).reference.state = "discarded";
}

const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Freezes a Reference Run as a Benchmark Case: the commit it started from, its Run Inputs and criteria, and what it left.
 * Returns the Case's id.
 */
export async function freezeReference(
  deps: ReferenceDeps,
  record: RunRecord,
  { label }: { label?: LabelGrade } = {},
): Promise<string> {
  const found = waiting(record);
  const { reference } = found;
  const invalidLabel = (why: string) => new EngineError("invalid-calibration-label", why);
  if (
    label !== undefined &&
    label !== "pass" &&
    label !== "fail" &&
    !(typeof label === "number" && label >= 0 && label <= 1)
  )
    throw invalidLabel("The label must be pass, fail or a score from 0 to 1");
  if (!found.baseCommit || !reference.result)
    throw new EngineError("invalid-reference-run", `Reference Run "${found.id}" has no result to freeze`);
  const { source } = deps;
  const root = benchmarkFolder(found.workflowId);
  const taken = new Set(
    (await source.branch.files(`${root}/cases/`)).map((f) =>
      f.path.slice(`${root}/cases/`.length).replace(/\.ya?ml$/, ""),
    ),
  );
  const base = `run-${found.id.slice(0, 8)}`;
  let caseId = base;
  for (let n = 2; taken.has(caseId) || !CASE_ID.test(caseId); n++) caseId = `${base}-${n}`;
  const { graded } = reference;
  const total = found.measurements.total;
  const file = {
    commit: found.baseCommit,
    ...(Object.keys(found.inputs).length ? { inputs: found.inputs } : {}),
    grader: withoutDefaults(reference.grader),
    referenceRun: {
      ...(graded ? { grade: graded.grade, reasoning: graded.reasoning } : {}),
      ...(label !== undefined ? { label } : {}),
      measurements: {
        costUsd: total.costUsd,
        estimatedCostUsd: total.estimatedCostUsd,
        credits: total.credits,
        turns: total.turns,
        latencyMs: durationOf(found.measurements),
        visits: total.visits,
      },
      questions: found.questions.flatMap((q) =>
        q.outcome === "answered" && q.answer ? [{ question: q.question, answer: q.answer }] : [],
      ),
    },
  };
  // A judge's grade of the result, beside the Designer's own, is what tells whether the judge agrees with them.
  const labelled =
    label !== undefined && graded?.judged
      ? labelFile(
          found.workflowId,
          caseId,
          graded.judged.shown,
          label,
          graded.judged.judgements.flatMap(({ judge: { provider, model }, grade }) =>
            grade === undefined ? [] : [{ provider, model, grade }],
          ),
        )
      : undefined;
  // The refs first: they are local and the same each time, so a freeze that fails after them can be made again.
  await source.git.keepRef(`refs/telemachus/cases/${caseId}/start`, found.baseCommit);
  await source.git.keepRef(`refs/telemachus/cases/${caseId}/result`, reference.result);
  await source.branch.write(
    {
      put: {
        [`${root}/cases/${caseId}.yaml`]: stringify(file),
        ...(labelled ? { [labelled.path]: labelled.content } : {}),
      },
    },
    `Freeze case ${caseId} of ${found.workflowId}`,
  );
  reference.state = "frozen";
  reference.caseId = caseId;
  return caseId;
}
