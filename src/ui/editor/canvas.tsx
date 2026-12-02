import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type OnEdgesChange,
  type OnNodesChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/style.css";
import { useMemo } from "react";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";

type StepNodeData = { label: string; instruction: string; model: string; problems: string[] };

function StepNode({ data, selected }: NodeProps<Node<StepNodeData>>) {
  return (
    <div
      data-testid={`step-${data.label}`}
      style={{
        background: "#fff",
        color: "#111",
        border: `2px solid ${data.problems.length ? "#c0392b" : selected ? "#2563eb" : "#888"}`,
        borderRadius: 6,
        padding: 8,
        width: 200,
        fontSize: 12,
      }}
    >
      <Handle type="target" position={Position.Left} />
      <strong>{data.label}</strong>
      <div>{data.model}</div>
      <div style={{ color: "#555", maxHeight: 36, overflow: "hidden" }}>{data.instruction}</div>
      {data.problems.map((p) => (
        <div key={p} role="alert" style={{ color: "#c0392b" }}>
          {p}
        </div>
      ))}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { step: StepNode };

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
  const rows = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const s of wf.steps) {
    const d = depth.get(s.id) ?? Math.max(0, ...depth.values()) + 1;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    out[s.id] = { x: d * 280, y: row * 140 };
  }
  return out;
}

export const edgeId = (from: string, to: string) => `${from}->${to}`;

export interface CanvasProps {
  workflow: Workflow;
  problems?: WorkflowProblem[];
  readOnly?: boolean;
  selectedStep?: string | null;
  selectedTransition?: string | null;
  onChange?: (workflow: Workflow) => void;
  onSelect?: (selection: { step?: string; transition?: string } | null) => void;
}

/** The Workflow drawn as a graph. The Workflow it is given is the only state; every edit goes out through onChange. */
export function WorkflowCanvas(props: CanvasProps) {
  const { workflow, problems = [], readOnly = false, onChange, onSelect } = props;
  const positions = useMemo(() => ({ ...autoLayout(workflow), ...workflow.layout }), [workflow]);
  const nodes: Node<StepNodeData>[] = workflow.steps.map((s) => ({
    id: s.id,
    type: "step",
    position: positions[s.id]!,
    selected: props.selectedStep === s.id,
    data: {
      label: s.id,
      instruction: s.instruction,
      model: s.model.name,
      problems: problems.filter((p) => p.step === s.id).map((p) => p.message),
    },
  }));
  const edges: Edge[] = workflow.transitions.map((t) => {
    const id = edgeId(t.from, t.to);
    const issues = problems.filter((p) => p.transition?.from === t.from && p.transition.to === t.to);
    const label = [
      t.guard ? `guard: ${t.guard.type === "operator-approval" ? "operator approval" : "output schema"}` : "",
      ...issues.map((i) => i.message),
    ]
      .filter(Boolean)
      .join(" | ");
    return {
      id,
      source: t.from,
      target: t.to,
      label: label || undefined,
      selected: props.selectedTransition === id,
      markerEnd: { type: MarkerType.ArrowClosed },
      style: issues.length ? { stroke: "#c0392b" } : undefined,
      labelStyle: issues.length ? { fill: "#c0392b" } : undefined,
    };
  });

  const onNodesChange = (changes: Parameters<OnNodesChange<Node<StepNodeData>>>[0]) => {
    if (readOnly || !onChange) return;
    let next = workflow;
    for (const c of changes) {
      if (c.type === "position" && c.position) {
        next = { ...next, layout: { ...positions, ...next.layout, [c.id]: c.position } };
      } else if (c.type === "remove") {
        next = {
          ...next,
          steps: next.steps.filter((s) => s.id !== c.id),
          transitions: next.transitions.filter((t) => t.from !== c.id && t.to !== c.id),
        };
      } else if (c.type === "select" && c.selected) {
        onSelect?.({ step: c.id });
      }
    }
    if (next !== workflow) onChange(next);
  };
  const onEdgesChange = (changes: Parameters<OnEdgesChange>[0]) => {
    if (readOnly || !onChange) return;
    let next = workflow;
    for (const c of changes) {
      if (c.type === "remove") {
        next = { ...next, transitions: next.transitions.filter((t) => edgeId(t.from, t.to) !== c.id) };
      } else if (c.type === "select" && c.selected) {
        onSelect?.({ transition: c.id });
      }
    }
    if (next !== workflow) onChange(next);
  };
  const onConnect = (c: Connection) => {
    if (readOnly || !onChange || !c.source || !c.target) return;
    if (workflow.transitions.some((t) => t.from === c.source && t.to === c.target)) return;
    onChange({ ...workflow, transitions: [...workflow.transitions, { from: c.source, to: c.target }] });
  };

  return (
    <div
      style={{ width: "100%", height: 420, border: "1px solid #ccc" }}
      aria-label="Workflow canvas"
      data-readonly={readOnly}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onPaneClick={() => onSelect?.(null)}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable={!readOnly}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
        fitView
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
