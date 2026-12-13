import type { WorkflowTemplate } from "../../engine/index.js";

const STEP_BOX = { width: 80, height: 28 };

/** A small drawing of a Workflow Template's graph: its Steps where its layout puts them, and its Transitions. */
export function GraphPreview({ workflow }: { workflow: WorkflowTemplate["workflow"] }) {
  const at = (id: string, i: number) => workflow.layout?.[id] ?? { x: i * 140, y: 0 };
  const spots = new Map(workflow.steps.map((s, i) => [s.id, at(s.id, i)]));
  const xs = [...spots.values()].map((p) => p.x);
  const ys = [...spots.values()].map((p) => p.y);
  const [minX, minY] = [Math.min(...xs) - 6, Math.min(...ys) - 6];
  const [w, h] = [Math.max(...xs) + STEP_BOX.width + 6 - minX, Math.max(...ys) + STEP_BOX.height + 6 - minY];
  return (
    <svg aria-hidden="true" className="template-preview" viewBox={`${minX} ${minY} ${w} ${h}`} width="100%">
      {workflow.transitions.map((t, i) => {
        const [a, b] = [spots.get(t.from), spots.get(t.to)];
        if (!a || !b) return null;
        const back = b.x < a.x;
        const [x1, x2] = back ? [a.x, b.x + STEP_BOX.width] : [a.x + STEP_BOX.width, b.x];
        const dy = back ? 8 : 0;
        return (
          <line
            key={i}
            x1={x1}
            y1={a.y + STEP_BOX.height / 2 + dy}
            x2={x2}
            y2={b.y + STEP_BOX.height / 2 + dy}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray={back ? "4 3" : undefined}
          />
        );
      })}
      {workflow.steps.map((s) => {
        const p = spots.get(s.id)!;
        return (
          <g key={s.id}>
            <rect
              x={p.x}
              y={p.y}
              width={STEP_BOX.width}
              height={STEP_BOX.height}
              rx="4"
              fill="none"
              stroke="currentColor"
            />
            <text
              x={p.x + STEP_BOX.width / 2}
              y={p.y + STEP_BOX.height / 2 + 4}
              textAnchor="middle"
              fontSize="11"
              fill="currentColor"
            >
              {s.id}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
