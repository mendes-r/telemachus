/**
 * Whether a Workflow, as a Setup has it, can be compared on a Benchmark: it has to take exactly the
 * problem the Benchmark Cases give, and give what their Output Field Graders read. Checked before anything is spent, so
 * that no Trial fails for a reason that has nothing to do with quality.
 */
import type { Benchmark, BenchmarkCase, OutputFieldGrader } from "./benchmarks.js";
import { expectedValue } from "./output-field-grader.js";
import { parallelPathsFrom } from "./parallel-paths.js";
import { transitionsFrom } from "./output-fields.js";
import { validateInputs } from "./runs.js";
import { workflowOf, type Setup } from "./setup.js";
import type { Step, Workflow } from "./workflow-schema.js";
import { parseWorkflow } from "./workflows.js";

/** A Benchmark Case whose Run Inputs the Workflow of a Setup can't be given, and why. */
export interface ExcludedCase {
  case: string;
  problems: string[];
}

/** The Workflow of one Setup, when it can be read as one. */
function workflowIn(workflowId: string, setup: Setup): Workflow | undefined {
  const { source, profiles } = workflowOf(setup.files, setup.workflowFile);
  if (source === undefined) return undefined;
  const { valid, workflow } = parseWorkflow(workflowId, source, profiles);
  return valid ? workflow : undefined;
}

/**
 * Splits a Benchmark's Cases by whether the Workflow of one Setup can be given their Run Inputs: those that fit are
 * measured, the rest are listed as excluded, never dropped silently. A Workflow that can't be read excludes nothing:
 * `incompatibilities` says why it can't be measured.
 */
export function fitting(
  benchmark: Benchmark,
  workflowId: string,
  setup: Setup,
): { benchmark: Benchmark; excluded: ExcludedCase[] } {
  const workflow = workflowIn(workflowId, setup);
  if (!workflow) return { benchmark, excluded: [] };
  const excluded = benchmark.cases.flatMap((c) => {
    const problems = validateInputs(workflow.inputs, c.inputs, "Workflow");
    return problems.length > 0 ? [{ case: c.id, problems }] : [];
  });
  const out = new Set(excluded.map((e) => e.case));
  return { benchmark: { ...benchmark, cases: benchmark.cases.filter((c) => !out.has(c.id)) }, excluded };
}

/**
 * Every mismatch between a Benchmark and the Workflow of one Setup; empty when they can be compared. A Case whose Run
 * Inputs don't fit is excluded (see `fitting`), not a mismatch, unless no Case is left.
 */
export function incompatibilities(benchmark: Benchmark, workflowId: string, setup: Setup): string[] {
  const { source, profiles } = workflowOf(setup.files, setup.workflowFile);
  if (source === undefined) return [`its Setup has no ${setup.workflowFile}`];
  const { valid, workflow, problems = [] } = parseWorkflow(workflowId, source, profiles);
  if (!valid || !workflow) return problems.map((problem) => `it can't be run: ${problem}`);
  const parallel = parallelRefusal(workflow);
  if (parallel) return [parallel];
  const { benchmark: fits, excluded } = fitting(benchmark, workflowId, setup);
  if (fits.cases.length === 0 && excluded.length > 0)
    return excluded.map((e) => `Benchmark Case "${e.case}" can't be given its Run Inputs: ${e.problems.join("; ")}`);
  return fieldMismatches(fits.cases, workflow);
}

/**
 * Why a Workflow that starts Parallel Paths can't be measured: a Trial's repository has no worktrees for them yet.
 */
function parallelRefusal(workflow: Workflow): string | undefined {
  const starting = workflow.steps.find((s) => parallelPathsFrom(workflow, s.id));
  return (
    starting &&
    `a Measurement can't run Parallel Paths yet, and Step "${starting.id}" starts them. It can still be run in Run mode`
  );
}

/** The Steps a Run can end on: those no Transition leaves. */
const endingSteps = (workflow: Workflow) => workflow.steps.filter((s) => transitionsFrom(workflow, s.id).length === 0);

function fieldMismatches(cases: BenchmarkCase[], workflow: Workflow): string[] {
  return cases.flatMap(({ id, grader }) =>
    grader.type === "output-field" ? endingSteps(workflow).flatMap((step) => fieldMismatch(id, grader, step)) : [],
  );
}

/** Why the Output of one ending Step could never be graded as a Case asks. */
function fieldMismatch(caseId: string, grader: OutputFieldGrader, step: Step): string[] {
  const { field: name, equals, pattern } = grader;
  const of = `(Benchmark Case "${caseId}")`;
  const field = step.output.fields.find((f) => f.name === name);
  if (!field) return [`Step "${step.id}" can end it and declares no Output field "${name}" ${of}`];
  const what = `Output field "${name}" of Step "${step.id}"`;
  if (field.type === "list") return [`${what} is a list, which an Output Field Grader can't compare ${of}`];
  if (field.type === "choices")
    return [`${what} holds several choices, which an Output Field Grader can't compare ${of}`];
  if (pattern !== undefined)
    return field.type === "text" ? [] : [`${what} is a ${field.type}, and only text takes a pattern ${of}`];
  const value = expectedValue(field.type, equals!);
  const possible = value !== undefined && (field.type !== "choice" || field.options?.includes(String(value)));
  return possible ? [] : [`${what} can never be ${JSON.stringify(equals)} ${of}`];
}
