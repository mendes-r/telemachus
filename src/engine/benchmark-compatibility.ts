/**
 * Whether a Workflow, as one side's Workflow Version has it, can be compared on a Benchmark: it has to take exactly the
 * problem the Benchmark Cases give, and give what their Output Field Graders read. Checked before anything is spent, so
 * that no Trial fails for a reason that has nothing to do with quality.
 */
import type { Benchmark, BenchmarkCase, OutputFieldGrader } from "./benchmarks.js";
import { MODEL_PROFILES_FILE, parseModelProfiles } from "./model-profiles-file.js";
import { expectedValue } from "./output-field-grader.js";
import { transitionsFrom } from "./output-fields.js";
import type { Step, Workflow } from "./workflow-schema.js";
import { parseWorkflow } from "./workflows.js";
import type { WorkspaceGit } from "./workspace-git.js";

/** Every mismatch between a Benchmark and the Workflow of one Workflow Version; empty when they can be compared. */
export async function incompatibilities(
  git: WorkspaceGit,
  benchmark: Benchmark,
  { workflowId, version }: { workflowId: string; version: string },
  file: string,
): Promise<string[]> {
  const source = await git.fileAt(version, file);
  if (source === undefined) return [`its Workflow Version has no ${file}`];
  const { profiles } = parseModelProfiles((await git.fileAt(version, MODEL_PROFILES_FILE)) ?? "");
  const { valid, workflow, problems = [] } = parseWorkflow(workflowId, source, profiles);
  if (!valid || !workflow) return problems.map((problem) => `it can't be run: ${problem}`);
  return [...inputMismatches(benchmark, workflow), ...fieldMismatches(benchmark.cases, workflow)];
}

function inputMismatches({ inputs, cases }: Benchmark, workflow: Workflow): string[] {
  const declared = new Map(workflow.inputs.map((input) => [input.name, input]));
  return [
    ...inputs.flatMap(({ name, type }) => {
      const found = declared.get(name);
      if (!found) return [`it does not declare the Benchmark's Run Input "${name}"`];
      return found.type === type
        ? []
        : [`its Run Input "${name}" is a ${found.type}, and the Benchmark's is a ${type}`];
    }),
    // A Run Input the Workflow can do without may be its own; one it requires has to come from every Case.
    ...workflow.inputs.flatMap(({ name, required }) => {
      const without = required && cases.find((c) => c.inputs[name] === undefined || c.inputs[name] === "");
      return without ? [`it requires Run Input "${name}", which Benchmark Case "${without.id}" does not give`] : [];
    }),
  ];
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
  if (pattern !== undefined)
    return field.type === "text" ? [] : [`${what} is a ${field.type}, and only text takes a pattern ${of}`];
  const value = expectedValue(field.type, equals!);
  const possible = value !== undefined && (field.type !== "choice" || field.options?.includes(String(value)));
  return possible ? [] : [`${what} can never be ${JSON.stringify(equals)} ${of}`];
}
