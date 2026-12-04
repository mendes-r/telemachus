import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type OnConnectEnd,
  type ReactFlowInstance,
  type OnEdgesChange,
  type OnNodesChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/style.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  skills: string[];
  tools: string[];
  problems: string[];
  status?: StepStatus;
};

const partIcon = (d: string) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
  >
    <path d={d} />
  </svg>
);
const BrainIcon = partIcon(
  "M12 5a3 3 0 0 0-6 .5A3 3 0 0 0 4 11a3 3 0 0 0 2 5 3 3 0 0 0 6 1zm0 0a3 3 0 0 1 6 .5 3 3 0 0 1 2 5.5 3 3 0 0 1-2 5 3 3 0 0 1-6 1z",
);
const BodyIcon = partIcon("M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 21v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3");
const ToolsIcon = partIcon("M14 7a4 4 0 0 0 5 5l-8 8-3-3 8-8a4 4 0 0 1-2-2zM14 7a4 4 0 0 1 5-4l-2 3 2 2 3-2");

function Part({ label, icon, items }: { label: string; icon: ReactNode; items: string[] }) {
  return (
    <div className="step-node-part" role="group" aria-label={label} title={label}>
      {icon}
      <ul>
        {items.length === 0 && <li className="none">No {label.toLowerCase()}</li>}
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

/** A Step box: its name, then three bands for the brain (skills), the body (model) and the tools (MCP). */
function StepNode({ data, selected }: NodeProps<Node<StepNodeData>>) {
  return (
    <div
      data-testid={`step-${data.label}`}
      title={data.instruction}
      className={`step-node${data.problems.length ? " has-problems" : ""}${selected ? " selected" : ""}${data.status ? ` step-status-${data.status}` : ""}`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="step-node-title">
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
        {data.status && (
          <div className={`step-node-status status-${data.status}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
              <path d={STATUS[data.status].icon} />
            </svg>{" "}
            {STATUS[data.status].label}
          </div>
        )}
      </div>
      <Part label="Skills" icon={BrainIcon} items={data.skills} />
      <Part label="Model" icon={BodyIcon} items={[data.model]} />
      <Part label="Tools" icon={ToolsIcon} items={data.tools} />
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
    out[s.id] = { x: d * 340, y: row * 220 };
  }
  return out;
}

/** The Workflow with some Steps drawn elsewhere. */
export const withLayout = (wf: Workflow, layout: Workflow["layout"]): Workflow =>
  layout ? { ...wf, layout: { ...wf.layout, ...layout } } : wf;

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
  /** The Designer asked for a new Step: with the button, or by dragging from a Step's output dot into empty space. */
  onAddStep?: (drag?: StepDrag) => void;
  /** A Step just added. It is brought into view if it isn't. A new object for each addition. */
  added?: { id: string } | null;
}

/** A drag from a Step's output dot: where the new Step goes, and where the others are drawn now. */
export interface StepDrag {
  from: string;
  position: { x: number; y: number };
  drawn: Record<string, { x: number; y: number }>;
}

/** The Workflow drawn as a graph. The Workflow it is given is the only state; every edit goes out through onChange. */
export function WorkflowCanvas(props: CanvasProps) {
  const { workflow, problems = [], readOnly = false, onChange, onSelect, onAddStep, added } = props;
  const positions = useMemo(() => ({ ...autoLayout(workflow), ...workflow.layout }), [workflow]);
  // React Flow hides a node until it knows its size. The nodes are rebuilt from the Workflow on every edit, so the
  // sizes it measured are kept here and handed back, or the whole graph blinks while a Step is dragged.
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [flow, setFlow] = useState<ReactFlowInstance<Node<StepNodeData>> | null>(null);
  // The canvas can still be changing width when the graph is first fitted, for example beside a Dock band that is
  // sliding shut. It is fitted again as the width settles.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!flow || !box.current) return;
    const observer = new ResizeObserver(() => void flow.fitView({ maxZoom: 1 }));
    observer.observe(box.current);
    const stop = setTimeout(() => observer.disconnect(), 700);
    return () => {
      clearTimeout(stop);
      observer.disconnect();
    };
  }, [flow]);
  useEffect(() => {
    if (!flow || !added) return;
    // After the panel has opened and narrowed the canvas (--slide-ms in styles.css).
    const settled = setTimeout(() => {
      const canvas = box.current?.getBoundingClientRect();
      const node = box.current
        ?.querySelector(`.react-flow__node[data-id="${CSS.escape(added.id)}"]`)
        ?.getBoundingClientRect();
      if (!canvas || !node) return;
      const inView =
        node.left >= canvas.left &&
        node.right <= canvas.right &&
        node.top >= canvas.top &&
        node.bottom <= canvas.bottom;
      if (!inView) void flow.fitView({ maxZoom: flow.getZoom(), duration: 200 });
    }, 600);
    return () => clearTimeout(settled);
  }, [flow, added]);
  const nodes: Node<StepNodeData>[] = workflow.steps.map((s) => ({
    id: s.id,
    type: "step",
    position: positions[s.id]!,
    measured: sizes[s.id],
    selected: props.selectedStep === s.id,
    data: {
      label: s.id,
      instruction: s.instruction,
      model: s.model.name,
      skills: [...s.skills.required, ...s.skills.available.map((name) => `${name} (available)`)],
      tools: s.mcpTools.map((t) => `${t.server}: ${t.tool}`),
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
    for (const c of changes) {
      if (c.type !== "dimensions" || !c.dimensions) continue;
      const size = c.dimensions;
      setSizes((all) => ({ ...all, [c.id]: size }));
    }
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

  const onConnectEnd: OnConnectEnd = (event, { fromNode, fromHandle }) => {
    if (readOnly || !flow || !fromNode || fromHandle?.type !== "source") return;
    const { clientX: x, clientY: y } = "changedTouches" in event ? event.changedTouches[0]! : event;
    // A touch event's target is where the drag began, so what it ended on is looked up. Only empty canvas counts.
    if (!document.elementFromPoint(x, y)?.classList.contains("react-flow__pane")) return;
    const at = flow.screenToFlowPosition({ x, y });
    // The input dot is halfway down the Step's left side: the new Step is placed with it where the drag ended.
    const height = sizes[fromNode.id]?.height ?? 0;
    onAddStep?.({ from: fromNode.id, position: { x: at.x, y: at.y - height / 2 }, drawn: positions });
  };

  return (
    <div ref={box} className="canvas" aria-label="Workflow canvas" data-readonly={readOnly}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={setFlow}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onPaneClick={() => onSelect?.(null)}
        // Clicking what is already selected changes no selection, but must still open a collapsed panel.
        onNodeClick={(_, node) => onSelect?.({ step: node.id })}
        onEdgeClick={readOnly ? undefined : (_, edge) => onSelect?.({ transition: edge.id })}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable={!readOnly}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
      >
        <Background />
        <Controls showInteractive={false} />
        {!readOnly && onAddStep && (
          <Panel position="top-right">
            <button type="button" className="canvas-add-step" onClick={() => onAddStep()}>
              Add Step
            </button>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}
