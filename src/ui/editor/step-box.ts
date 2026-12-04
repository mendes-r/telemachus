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

/** Each skill once, in the panel's order. `scripted` names the skills that have Skill Scripts. */
export function skillChips(step: Step, scripted: ReadonlySet<string>): Chip[] {
  return [...new Set([...step.skills.required, ...step.skills.available])]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      label: name,
      title: `${name} (${step.skills.required.includes(name) ? "Always loaded" : "On demand"})`,
      scripts: scripted.has(name),
    }));
}

/** MCP tools, then file access, then Shell, as the panel lists them. */
export function toolChips(step: Step): Chip[] {
  const labels = step.mcpTools.map((t) => `${t.server} / ${t.tool}`);
  if (step.files) labels.push(step.files.write ? "Read and write" : "Read files");
  if (step.shell) labels.push("Shell");
  return labels.map((label) => ({ label, title: label, scripts: false }));
}

/** An upper estimate of a box's height, as styles.css draws it: name, model and status, then each row of chips. */
function boxHeight(step: Step): number {
  const row = (count: number) => (count ? 28 + 22 * Math.min(count, MAX_CHIPS + 1) : 0);
  return 80 + row(skillChips(step, new Set()).length) + row(toolChips(step).length);
}

const COLUMN = 340;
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
