import type { Step, Workflow } from "../../engine/workflow-schema.js";

/** What a Step box on the canvas shows, and where boxes go when the file records no position. */

export interface Chip {
  label: string;
  title: string;
  /** The skill has Skill Scripts. */
  scripts: boolean;
}

/** A row shows this many chips, and "+N" for the rest. */
export const MAX_CHIPS = 3;

export const LOADING_LABELS = { required: "Always loaded", available: "On demand" } as const;
export const FILE_LABELS = { read: "Read files", write: "Read and write" } as const;
export const SHELL_LABEL = "Shell";
export const mcpLabel = (server: string, tool: string) => `${server} / ${tool}`;

const GUARD_WORDS = {
  "operator-approval": { short: "approval", full: "Guard: Operator approval" },
  "output-schema": { short: "schema", full: "Guard: Output matches its schema" },
} as const;

/** What a Transition says on the graph, and in full on hover and to screen readers. Nothing without a Guard. */
export const transitionLabel = (guard: Workflow["transitions"][number]["guard"]) => guard && GUARD_WORDS[guard.type];

/** A Step's skills, each once and by name, with how it is loaded: a skill named both ways is a Required Skill. */
export function attachedSkills(step: Step): { name: string; loading: keyof typeof LOADING_LABELS }[] {
  return [...new Set([...step.skills.required, ...step.skills.available])]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, loading: step.skills.required.includes(name) ? "required" : "available" }));
}

/** Each skill once, in the panel's order. `scripted` names the skills that have Skill Scripts. */
export function skillChips(step: Step, scripted: ReadonlySet<string>): Chip[] {
  return attachedSkills(step).map(({ name, loading }) => ({
    label: name,
    title: `${name} (${LOADING_LABELS[loading]})`,
    scripts: scripted.has(name),
  }));
}

/** MCP tools, then file access, then Shell, as the panel lists them. */
export function toolChips(step: Step): Chip[] {
  const labels = step.mcpTools.map((t) => mcpLabel(t.server, t.tool));
  if (step.files) labels.push(FILE_LABELS[step.files.write ? "write" : "read"]);
  if (step.shell) labels.push(SHELL_LABEL);
  return labels.map((label) => ({ label, title: label, scripts: false }));
}

/** An upper estimate of a box's height, as styles.css draws it: name, model and status, then each row of chips. */
function boxHeight(step?: Step): number {
  const row = (count: number) => (count ? 28 + 22 * Math.min(count, MAX_CHIPS + 1) : 0);
  return 80 + (step ? row(skillChips(step, new Set()).length) + row(toolChips(step).length) : 0);
}

export const COLUMN = 340;
/** As styles.css draws a box. */
const WIDTH = 220;
const ROW = 220;
const GAP = 40;

/** Where a Step is drawn when the file records no position: columns by distance from the first Step. */
export function autoLayout(wf: Workflow): Record<string, { x: number; y: number }> {
  const depth = new Map<string, number>();
  const queue = [wf.steps[0]?.id].filter((x): x is string => !!x);
  if (queue[0]) depth.set(queue[0], 0);
  for (let i = 0; i < queue.length; i++) {
    for (const t of wf.transitions) {
      if (t.from === queue[i] && !depth.has(t.to)) {
        depth.set(t.to, depth.get(queue[i]!)! + 1);
        queue.push(t.to);
      }
    }
  }
  // How far down each column is filled.
  const filled = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const s of wf.steps) {
    const d = depth.get(s.id) ?? Math.max(0, ...depth.values()) + 1;
    const y = filled.get(d) ?? 0;
    filled.set(d, y + Math.max(ROW, boxHeight(s) + GAP));
    out[s.id] = { x: d * COLUMN, y };
  }
  return out;
}

/** `wanted`, or as far below it as a new Step has to go to cover none of the Steps drawn at `drawn`. */
export function freeSpot(
  wf: Workflow,
  drawn: Record<string, { x: number; y: number }>,
  wanted: { x: number; y: number },
): { x: number; y: number } {
  // A new Step has no chips, so its box is the shortest one.
  const height = boxHeight();
  let { y } = wanted;
  for (;;) {
    const covered = wf.steps.find((s) => {
      const at = drawn[s.id]!;
      return Math.abs(at.x - wanted.x) < WIDTH && at.y < y + height && y < at.y + boxHeight(s);
    });
    if (!covered) return { x: wanted.x, y };
    y = drawn[covered.id]!.y + boxHeight(covered) + GAP;
  }
}
