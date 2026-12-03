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

export type StepStatus = "not-started" | "running" | "waiting" | "succeeded" | "failed";

const STATUS: Record<StepStatus, { label: string; icon: string }> = {
  "not-started": {
    label: "Not started",
    icon: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 2a6 6 0 1 1 0 12 6 6 0 0 1 0-12z",
  },
  running: { label: "Running", icon: "M12 2a10 10 0 1 0 10 10h-3a7 7 0 1 1-7-7V2z" },
  waiting: { label: "Waiting for approval", icon: "M6 4h4v16H6zm8 0h4v16h-4z" },
  succeeded: { label: "Succeeded", icon: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" },
  failed: {
    label: "Failed",
    icon: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  },
};

type StepNodeData = {
  label: string;
  instruction: string;
  model: string;
  problems: string[];
  status?: StepStatus;
};

function StepNode({ data, selected }: NodeProps<Node<StepNodeData>>) {
  return (
    <div
      data-testid={`step-${data.label}`}
      className={`step-node${data.problems.length ? " has-problems" : ""}${selected ? " selected" : ""}${data.status ? ` step-status-${data.status}` : ""}`}
    >
      <Handle type="target" position={Position.Left} />
      <strong>
        {data.problems.length > 0 && (
          <svg
            className="step-node-warning"
            role="img"
            aria-label="Has validation problems"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="currentColor"
          >
            <path d="M12 2 1 21h22L12 2zm-1 7h2v6h-2V9zm0 8h2v2h-2v-2z" />
          </svg>
        )}{" "}
        {data.label}
      </strong>
      <div>{data.model}</div>
      {data.status && (
        <div className={`step-node-status status-${data.status}`}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <path d={STATUS[data.status].icon} />
          </svg>{" "}
          {STATUS[data.status].label}
        </div>
      )}
      <div className="step-node-instruction">{data.instruction}</div>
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
  /** Status of each Step, shown on the Step when given (a Run's graph). */
  stepStatus?: Record<string, StepStatus>;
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
      status: props.stepStatus?.[s.id],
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
      className: issues.length ? "has-problems" : undefined,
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
    <div className="canvas" aria-label="Workflow canvas" data-readonly={readOnly}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onPaneClick={() => onSelect?.(null)}
        onNodeClick={readOnly ? (_, node) => onSelect?.({ step: node.id }) : undefined}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable={!readOnly}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
