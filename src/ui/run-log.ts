import { resumable, type RunModel } from "./run-model.js";

export interface LogCall {
  tool: string;
  /** The argument that says what the call was about: its command, path or pattern. */
  what: string;
  args: unknown;
  result: string;
  failed: boolean;
}

export interface LogProblem {
  /** Absent for a problem of the Run as a whole. */
  step?: string;
  title: string;
  reason: string;
  /** What the Designer could change in the Workflow, when there is something to suggest. */
  fix?: string;
}

export interface RunLog {
  problems: LogProblem[];
  steps: { step: string; calls: LogCall[]; output?: string }[];
}

/** What a call was about, in a few words: its command, path or pattern, or else everything it was given. */
export const callSubject = (args: unknown): string => {
  const a = (args ?? {}) as Record<string, unknown>;
  const named = a.command ?? a.path ?? a.pattern ?? a.question ?? a.name;
  if (typeof named === "string") return named;
  // Each text as it is: as JSON, its line breaks would read as \n.
  return Object.entries(a)
    .map(([name, v]) => `${name}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
};

const GRANT = "Grant the Step that tool in Builder mode, or stop its instruction asking for it.";
const PATHS = "Widen the Step's file paths, or its file write access, in Builder mode.";
const TURNS = "Raise the Workflow's Turn limit, or give the Step a smaller job.";

/** What went wrong in a Run, and what each Step actually did: what an Operator needs to improve the Workflow. */
export function runLog(model: RunModel): RunLog {
  const problems: LogProblem[] = [];
  const steps = new Map<string, RunLog["steps"][number]>();
  const required = new Set<string>();
  const of = (step: string) => {
    if (!steps.has(step)) steps.set(step, { step, calls: [] });
    return steps.get(step)!;
  };
  for (const e of model.events) {
    if (e.type === "step-started") of(e.step);
    else if (e.type === "step-output") of(e.step).output = e.output;
    else if (e.type === "skill-loaded" && e.how === "required") required.add(`${e.step}/${e.skill}`);
    else if (e.type === "tool-call") {
      const call = {
        tool: e.tool,
        what: callSubject(e.args),
        args: e.args,
        result: e.result,
        failed: !!(e.failed || e.refused),
      };
      of(e.step).calls.push(call);
      if (!call.failed) continue;
      const subject = call.what ? `: ${call.what}` : "";
      problems.push({
        step: e.step,
        title: e.refused ? `${e.tool} was refused` : `${e.tool} failed${subject}`,
        reason: e.result,
        fix: e.refused ? GRANT : /^Refused: .*(allowed paths|write)/.test(e.result) ? PATHS : undefined,
      });
    } else if (e.type === "skill-refused" && !required.has(`${e.step}/${e.skill}`)) {
      problems.push({
        step: e.step,
        title: `Skill ${e.skill} was refused`,
        reason: "The Step does not declare this skill.",
        fix: "Add it to the Step's skills in Builder mode, or stop its instruction asking for it.",
      });
    } else if (e.type === "attempt-failed") {
      problems.push({
        step: e.step,
        title: `Attempt ${e.attempt} of ${e.maxAttempts} failed`,
        reason: e.errors.join("; "),
        fix: "Make the instruction say what the Output must look like.",
      });
    } else if (e.type === "approval-decided" && e.decision === "rejected") {
      problems.push({
        step: e.step,
        title: "Output rejected",
        reason: e.comment ?? "",
        fix: "Put what you asked for here into the Step's instruction.",
      });
    } else if (e.type === "run-finished" && e.error) {
      problems.push({ title: "Run failed", reason: e.error, fix: /Turns/.test(e.error) ? TURNS : undefined });
    }
  }
  for (const { step, pause, inPath } of model.waits.flatMap((w) => resumable(w) ?? []))
    problems.push({ step, title: inPath ? "Parallel Path paused" : "Run paused", reason: pause.reason });
  return { problems, steps: [...steps.values()] };
}
