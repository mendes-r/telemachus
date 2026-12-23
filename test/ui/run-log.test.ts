import { describe, expect, it } from "vitest";
import type { RunEvent } from "../../src/engine/index.js";
import { runLog } from "../../src/ui/run-log.js";
import { reduceRun } from "../../src/ui/run-model.js";

const log = (events: RunEvent[]) => runLog(reduceRun(events));
const started: RunEvent = { type: "step-started", step: "pr" };
const call = (tool: string, args: unknown, result: string, extra: object = {}): RunEvent => ({
  type: "tool-call",
  step: "pr",
  tool,
  args,
  result,
  ...extra,
});

describe("runLog", () => {
  it("lists what each Step ran and what it handed on, so a thing it never did can be seen", () => {
    const { steps, problems } = log([
      started,
      call("run_command", { command: "git log" }, "abc\nExit code: 0"),
      call("read_file", { path: "a.md" }, "text"),
      { type: "step-output", step: "pr", output: "Here is the body." },
    ]);
    expect(steps).toEqual([
      {
        step: "pr",
        calls: [
          {
            tool: "run_command",
            what: "git log",
            args: { command: "git log" },
            result: "abc\nExit code: 0",
            failed: false,
          },
          { tool: "read_file", what: "a.md", args: { path: "a.md" }, result: "text", failed: false },
        ],
        output: "Here is the body.",
      },
    ]);
    expect(problems).toEqual([]);
  });

  it("says what a call with no command, path or pattern was given, with its line breaks as they are", () => {
    const { steps } = log([started, call("docs__save", { title: "Notes", body: "one\ntwo", draft: true }, "ok")]);
    expect(steps[0]!.calls[0]!.what).toBe("title: Notes, body: one\ntwo, draft: true");
  });

  it("explains each problem and how the Workflow could avoid it", () => {
    const { problems } = log([
      started,
      call("run_command", { command: "gh pr create" }, "gh: not logged in\nExit code: 1", { failed: true }),
      call("Bash", {}, 'Tool "Bash" is not available to this Step.', { refused: true }),
      call("write_file", { path: "x" }, 'Refused: "x" is outside this Step\'s allowed paths (docs/**)', {
        failed: true,
      }),
      { type: "skill-refused", step: "pr", skill: "tdd" },
      { type: "attempt-failed", step: "pr", attempt: 1, maxAttempts: 2, errors: ["title is required"], output: "{}" },
      { type: "approval-decided", step: "pr", decision: "rejected", comment: "Too long" },
      { type: "run-finished", status: "failed", error: 'Step "pr" used all 5 Turns without producing its Output' },
    ]);
    expect(problems.map((p) => [p.title, p.reason, p.fix])).toEqual([
      ["run_command failed: gh pr create", "gh: not logged in\nExit code: 1", undefined],
      [
        "Bash was refused",
        'Tool "Bash" is not available to this Step.',
        "Grant the Step that tool in Builder mode, or stop its instruction asking for it.",
      ],
      [
        "write_file failed: x",
        'Refused: "x" is outside this Step\'s allowed paths (docs/**)',
        "Widen the Step's file paths, or its file write access, in Builder mode.",
      ],
      [
        "Skill tdd was refused",
        "The Step does not declare this skill.",
        "Add it to the Step's skills in Builder mode, or stop its instruction asking for it.",
      ],
      ["Attempt 1 of 2 failed", "title is required", "Make the instruction say what the Output must look like."],
      ["Output rejected", "Too long", "Put what you asked for here into the Step's instruction."],
      [
        "Run failed",
        'Step "pr" used all 5 Turns without producing its Output',
        "Raise the Workflow's Turn limit, or give the Step a smaller job.",
      ],
    ]);
    expect(problems[0].step).toBe("pr");
    expect(problems.at(-1)!.step).toBeUndefined();
  });

  it("does not count a skill the Step already had as a problem, as older Run records have it", () => {
    const { problems } = log([
      started,
      { type: "skill-loaded", step: "pr", skill: "pr", how: "required" },
      { type: "skill-refused", step: "pr", skill: "pr" },
    ]);
    expect(problems).toEqual([]);
  });
});
