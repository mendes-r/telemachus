/**
 * The Grader check, before anything is spent: each Benchmark Case's Grader must judge the untouched start of the Case
 * (its commit) and fail it, and pass on the Case's reference when it has one, so that a broken or
 * already solved Case is caught.
 *
 * An Output Field Grader reads the Output of the Step a Trial ended on, and neither commit has one: it fails on the
 * untouched commit by its nature and could never pass on a reference, so nothing is tried. That its field can hold the
 * expected value is checked against the Setup's Workflow instead (benchmark-compatibility.ts). A Judge Grader is not
 * tried either: there is no Trial on an untouched commit to judge.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Benchmark, BenchmarkCase, CaseStart, CommandGrader } from "./benchmarks.js";
import { grade, readHiddenFiles, type Graded, type GraderResult } from "./grader.js";
import { isTriableOnACommit } from "./grader-kinds.js";
import { applyPatch, createTrialRepository, removeTrialRepository } from "./trial-repository.js";
import type { WorkspaceGit } from "./workspace-git.js";

export interface CaseCheck {
  case: string;
  /** Whether it has a reference. Without one, nothing shows that it can be solved. */
  referenced: boolean;
  /** Why the Case can't be used; empty when it can. */
  problems: string[];
  /** Its Grader reads what a Trial leaves behind, so there was nothing to try it on: a reference, if it has one, is not used. */
  unchecked?: true;
  /** Its Grader's command was not run: it could only have run unconfined, which was not asked for. */
  untried?: true;
}

export interface GraderCheck {
  benchmark: string;
  /** The commit the Benchmark was read at. */
  benchmarkCommit: string;
  cases: CaseCheck[];
}

type TriableCase = BenchmarkCase & { grader: CommandGrader };

/** The end of what a Grader printed, enough to see what went wrong. */
const said = ({ output }: GraderResult) => (output.trim() ? `: ${output.trim().slice(-500)}` : "");

export async function checkGraders(
  workspaceDir: string,
  git: WorkspaceGit,
  shell: string,
  benchmark: Benchmark,
  /**
   * Whether Grader commands are run at all, and what confines them, as a Trial's Grader is confined; nothing confines
   * them in an unconfined Measurement.
   */
  { run: runCommands, confine }: { run: boolean; confine?: Graded["confine"] },
): Promise<GraderCheck> {
  /** Grades a repository holding a start, with a patch applied to it if one is given. */
  const graded = async (of: TriableCase, start: CaseStart, patch?: string): Promise<GraderResult> => {
    const repository = await createTrialRepository(workspaceDir, git, { id: `check-${randomUUID()}`, start });
    try {
      if (patch !== undefined) await applyPatch(workspaceDir, repository, patch);
      return await grade(of.grader, {
        directory: join(workspaceDir, repository.path),
        hidden: await readHiddenFiles(git, of),
        shell,
        events: [],
        ...(confine ? { confine } : {}),
      });
    } finally {
      await removeTrialRepository(workspaceDir, repository.path);
    }
  };

  const check = async (of: TriableCase): Promise<string[]> => {
    const problems: string[] = [];
    const tryOn = async (what: string, run: () => Promise<string | undefined>) => {
      try {
        const problem = await run();
        if (problem) problems.push(problem);
      } catch (e) {
        problems.push(`the Grader could not be checked on ${what}: ${(e as Error).message}`);
      }
    };
    const untouched = "the untouched Case commit";
    await tryOn(untouched, async () => {
      const result = await graded(of, of.start);
      // A Grader that never judged has not failed the start: it would fail every Trial in the same way.
      if (result.unjudged) return `on ${untouched}, ${result.unjudged}${said(result)}`;
      return result.grade < 1
        ? undefined
        : `the Grader passes on ${untouched}, so the Case is solved already or the Grader tests nothing`;
    });
    const { reference } = of;
    if (reference)
      await tryOn("the reference solution", async () => {
        const result = await ("commit" in reference
          ? graded(of, { commit: reference.commit })
          : graded(of, of.start, reference.patch));
        return result.grade === 1 ? undefined : `the Grader does not pass on the reference solution${said(result)}`;
      });
    return problems;
  };

  const cases: CaseCheck[] = [];
  for (const c of benchmark.cases) {
    const { grader } = c;
    cases.push({
      case: c.id,
      referenced: !!c.reference,
      ...(!isTriableOnACommit(grader)
        ? { problems: [], unchecked: true }
        : runCommands
          ? { problems: await check({ ...c, grader }) }
          : { problems: [], untried: true }),
    });
  }
  return { benchmark: benchmark.id, benchmarkCommit: benchmark.commit, cases };
}
