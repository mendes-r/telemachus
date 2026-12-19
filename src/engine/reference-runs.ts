/**
 * Reference Runs (ADR 0019): a Run the Designer flags before it starts, writing the criteria its Grader will apply.
 * When it ends, succeeded or failed, it is graded against its own worktree, outside any Trial machinery. The Designer
 * then freezes it into a Benchmark Case of its Workflow, or discards it. The flag is only in the Run's record: nothing
 * the Run's model receives differs from an ordinary Run's.
 */
import { stringify } from "yaml";
import { benchmarkFolder } from "./benchmark-branch.js";
import { readBenchmarkDraft, type BenchmarkCaseDraft } from "./benchmark-editing.js";
import {
  judgeProblems,
  GraderSchema,
  readSettings,
  type BenchmarkSource,
  type Grader,
  type JudgeGrader,
} from "./benchmarks.js";
import { labelFile } from "./calibration-labels.js";
import type { LabelGrade } from "./calibration.js";
import type { Judgement } from "./benchmark-run-record.js";
import { grade } from "./grader.js";
import { withoutDefaults } from "./grader-kinds.js";
import { askJudge, judgeShown } from "./judge-grader.js";
import { panelGrade } from "./judge-panel.js";
import { COST_UNITS } from "./measurements.js";
import { findModelProfile, resolvedProfile } from "./model-profile.js";
import { loadModelProfiles } from "./model-profiles-file.js";
import type { Cost, ProviderCatalog } from "./provider-catalog.js";
import { EngineError, type ReferenceGrade, type ReferenceState, type RunRecord } from "./runs.js";
import type { TrialChange } from "./trial-repository.js";
import { git as runGit } from "./workspace-git.js";

/** What grading, freezing and discarding a Reference Run need of the engine. */
export interface ReferenceDeps {
  source: BenchmarkSource;
  catalog: Pick<ProviderCatalog, "adapterFor" | "costOf" | "countsInUsd">;
  /** A POSIX shell for a command Grader; undefined when there is none. */
  findShell(): string | undefined;
  /** Keeps the Run's record after a change to its flag. */
  save(record: RunRecord): Promise<void>;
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

const LARGEST_READ = 1_000_000;

/** The files that differ between two commits, read from git. */
async function changesBetween(deps: ReferenceDeps, from: string, to: string): Promise<TrialChange[]> {
  const { git, workspaceDir } = deps.source;
  const raw = (await runGit(workspaceDir, "diff", "--raw", "-z", "--no-renames", "--abbrev=64", from, to)).split("\0");
  const changes: TrialChange[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , id, letter] = raw[i]!.split(" ");
    const path = raw[i + 1]!;
    if (letter === "D" || mode === "160000") {
      changes.push({ path, status: letter === "D" ? "deleted" : "changed", size: 0 });
      continue;
    }
    const size = Number((await runGit(workspaceDir, "cat-file", "-s", id!)).trim());
    changes.push({
      path,
      status: letter === "A" ? "added" : "changed",
      size,
      ...(size > LARGEST_READ ? {} : { content: await git.blobBytes(id!) }),
      ...(mode === "120000" ? { link: true as const } : {}),
    });
  }
  return changes;
}

/** Asks the Benchmark's judges, each once more after a failure. A subscription limit is an error here. */
async function judged(
  deps: ReferenceDeps,
  record: RunRecord,
  grader: JudgeGrader,
  result: string,
): Promise<ReferenceGrade> {
  const judges = await judgesOf(deps, record.workflowId);
  const shown = judgeShown(grader, {
    diff: await runGit(deps.source.workspaceDir, "diff", record.baseCommit!, result),
    changes: await changesBetween(deps, record.baseCommit!, result),
    output: record.events.findLast((e) => e.type === "step-output")?.output,
  });
  const judgements: Judgement[] = [];
  for (const judge of judges) {
    const spec = { provider: judge.provider, model: judge.model };
    const spent: Cost = { costUsd: 0, estimatedCostUsd: 0, credits: 0 };
    let said: Judgement | undefined;
    for (let attempt = 0; !said && attempt < 2; attempt++) {
      const { usage, graded, limit, error } = await askJudge(deps.catalog, judge, grader, shown);
      const cost = deps.catalog.costOf(spec, usage);
      for (const unit of COST_UNITS) spent[unit] += cost[unit];
      if (graded) said = { judge, ...graded };
      else if (limit) said = { judge, error: `Stopped at a subscription limit: ${limit.reason}` };
      else if (attempt === 1) said = { judge, error: error! };
    }
    judgements.push({ ...said!, cost: spent });
  }
  const failed = judgements.filter((j) => j.grade === undefined);
  if (failed.length > 0)
    throw new Error(failed.map((j) => `Judge "${j.judge.profile}" could not be asked: ${j.error}`).join("; "));
  const reasoning =
    judgements.length === 1
      ? judgements[0]!.reasoning!
      : judgements.map((j) => `${j.judge.profile}: ${j.reasoning}`).join("\n\n");
  return {
    grade: panelGrade(
      grader.scale,
      judgements.map((j) => j.grade!),
    ),
    reasoning,
    judged: { shown, scale: grader.scale, judgements },
  };
}

/** Grades what a Reference Run left, with `grader`: its worktree for a command, its Output for a field, a judge's eyes for a rubric. */
async function gradeResult(deps: ReferenceDeps, record: RunRecord, grader: Grader, result: string) {
  if (grader.type === "judge") return judged(deps, record, grader, result);
  const shell = grader.type === "command" ? deps.findShell() : "";
  if (shell === undefined) throw new Error("There is no POSIX shell here to run the Grader's command");
  const graded = await grade(grader, {
    directory: deps.source.git.absolute(record.worktree!),
    hidden: [],
    shell,
    events: record.events,
  });
  if (graded.unjudged) throw new Error(graded.unjudged);
  return { grade: graded.grade, reasoning: graded.output };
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
    reference.graded = await gradeResult(deps, record, reference.grader, reference.result);
  } catch (e) {
    reference.gradeError = messageOf(e);
  }
}

/** The Reference Run `record` names, which must still wait for the Designer and be over. */
function waiting(record: RunRecord | undefined, id: string): RunRecord & { reference: ReferenceState } {
  if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
  if (!record.reference) throw new EngineError("not-a-reference-run", `Run "${id}" is not a Reference Run`);
  if (record.reference.state !== "waiting")
    throw new EngineError("not-a-reference-run", `Reference Run "${id}" is already ${record.reference.state}`);
  if (record.status !== "succeeded" && record.status !== "failed")
    throw new EngineError(
      "run-active",
      `Reference Run "${id}" is not over: it can be frozen once it has succeeded or failed`,
    );
  return record as RunRecord & { reference: ReferenceState };
}

/** Changes the criteria of a Reference Run that waits, and grades its result again with them. */
export async function setReferenceCriteria(
  deps: ReferenceDeps,
  record: RunRecord | undefined,
  id: string,
  grader: unknown,
): Promise<RunRecord> {
  const found = waiting(record, id);
  found.reference = { ...found.reference, ...(await referenceRequest(deps, found.workflowId, { grader })) };
  await gradeReference(deps, found);
  await deps.save(found);
  return found;
}

/** Lets go of a Reference Run: nothing is written, and it is an ordinary Run again. */
export async function discardReference(
  deps: ReferenceDeps,
  record: RunRecord | undefined,
  id: string,
): Promise<RunRecord> {
  const found = waiting(record, id);
  found.reference.state = "discarded";
  await deps.save(found);
  return found;
}

const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The Case a Reference Run is frozen as: the commit it started from, its Run Inputs and criteria, and what it left. */
export async function freezeReference(
  deps: ReferenceDeps,
  record: RunRecord | undefined,
  id: string,
  { label }: { label?: LabelGrade } = {},
): Promise<BenchmarkCaseDraft> {
  const found = waiting(record, id);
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
    throw new EngineError("invalid-reference-run", `Reference Run "${id}" has no result to freeze`);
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
        latencyMs: total.latencyMs,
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
  await deps.save(found);
  const frozen = (await readBenchmarkDraft(source, found.workflowId)).cases.find((c) => c.id === caseId);
  return frozen!;
}
