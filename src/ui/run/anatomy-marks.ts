import { offeredToolName, RUN_SCRIPT_TOOL } from "../../engine/tool-names.js";
import type { Step } from "../../engine/workflow-schema.js";
import { attachedSkills, FILE_LABELS, mcpLabel, SHELL_LABEL } from "../editor/step-box.js";
import type { ToolCall } from "../run-model.js";

/** What a Visit did with each part of the Step's anatomy. */

export type SkillMark = "Loaded" | "Not loaded" | "Refused";

export interface SkillRow {
  name: string;
  /** Absent for a skill the Step doesn't declare. */
  loading?: "required" | "available";
  mark?: SkillMark;
}

/**
 * The Step's skills, then any others the Visit asked for. Without a Visit there are no marks; without a Step (its
 * Workflow can't be read back) only what the Visit asked for is known.
 */
export function skillRows(
  step: Step | undefined,
  visit: { loaded: string[]; refused: string[] } | undefined,
): SkillRow[] {
  const declared: SkillRow[] = step ? attachedSkills(step) : [];
  if (!visit) return declared;
  const mark = (name: string): SkillMark =>
    visit.loaded.includes(name) ? "Loaded" : visit.refused.includes(name) ? "Refused" : "Not loaded";
  const others = new Set([...visit.loaded, ...visit.refused].filter((n) => !declared.some((s) => s.name === n)));
  return [...declared, ...[...others].map((name) => ({ name }))].map((row) => ({ ...row, mark: mark(row.name) }));
}

export interface ToolRow {
  label: string;
  /** Absent without a Visit. Refused calls are counted among the calls. */
  calls?: number;
  refused?: number;
}

const READ_TOOLS = ["read_file", "search"];
const WRITE_TOOLS = [...READ_TOOLS, "write_file", "edit_file"];

/** The Step's Tools as the anatomy lists them, each with the names the model calls it by. */
function declaredTools(step: Step): { label: string; names: string[] }[] {
  const tools = step.mcpTools.map((t) => ({
    label: mcpLabel(t.server, t.tool),
    names: [offeredToolName(t.server, t.tool)],
  }));
  if (step.files)
    tools.push(
      step.files.write
        ? { label: FILE_LABELS.write, names: WRITE_TOOLS }
        : { label: FILE_LABELS.read, names: READ_TOOLS },
    );
  if (step.shell) tools.push({ label: SHELL_LABEL, names: ["run_command"] });
  return tools;
}

/** The Step's Tools, then any others the model asked for. A Skill Script is not a Tool: it is part of its skill. */
export function toolRows(step: Step | undefined, calls: ToolCall[] | undefined): ToolRow[] {
  const declared = step ? declaredTools(step) : [];
  if (!calls) return declared.map(({ label }) => ({ label }));
  const asked = calls.filter((c) => c.tool !== RUN_SCRIPT_TOOL);
  const others = [...new Set(asked.map((c) => c.tool))]
    .filter((name) => !declared.some((t) => t.names.includes(name)))
    .map((name) => ({ label: name, names: [name] }));
  return [...declared, ...others].map(({ label, names }) => {
    const own = asked.filter((c) => names.includes(c.tool));
    return { label, calls: own.length, refused: own.filter((c) => c.refused).length };
  });
}
