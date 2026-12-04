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
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { WorkflowProblem } from "../../engine/validation.js";
import type { Workflow } from "../../engine/workflow-schema.js";
import { useInventory } from "../use-live-data.js";
import { skillOptions } from "./pickers.js";
import { autoLayout, MAX_CHIPS, skillChips, toolChips, transitionLabel, type Chip } from "./step-box.js";

export type StepStatus = "not-started" | "running" | "waiting" | "paused" | "succeeded" | "failed" | "cancelled";

export const STATUS: Record<StepStatus, { label: string; icon: string }> = {
  "not-started": {
    label: "Not started",
    icon: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 2a6 6 0 1 1 0 12 6 6 0 0 1 0-12z",
  },
  running: { label: "Running", icon: "M12 2a10 10 0 1 0 10 10h-3a7 7 0 1 1-7-7V2z" },
  waiting: { label: "Waiting for approval", icon: "M6 4h4v16H6zm8 0h4v16h-4z" },
  paused: { label: "Paused", icon: "M6 4h4v16H6zm8 0h4v16h-4z" },
  succeeded: { label: "Succeeded", icon: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" },
  failed: {
    label: "Failed",
    icon: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  },
  cancelled: { label: "Cancelled", icon: "M7 7h10v10H7z" },
};

type StepNodeData = {
  label: string;
  instruction: string;
  model: string;
  skills: Chip[];
  tools: Chip[];
  /** Given where the canvas is editable: opens that part of the panel. */
  onOpenPart?: (part: StepPart) => void;
  problems: string[];
  status?: StepStatus;
  visits?: number;
};

export type StepPart = "Skills" | "Tools";

export const ScriptsMarker = () => (
  <svg className="chip-scripts" role="img" aria-label="has scripts" viewBox="0 0 24 24" width="11" height="11">
    <path d="M4 5l7 7-7 7M13 19h7" fill="none" stroke="currentColor" strokeWidth="2.5" />
  </svg>
);

/** What a chip says without a pointer: how a skill is loaded, and that it has scripts. */
const spoken = (chip: Chip) => (chip.scripts ? chip.title.replace(/\)$/, ", has scripts)") : chip.title);

/** One row of a Step box: its skills or its Tools as chips. An empty row is not drawn. */
function ChipRow({ part, chips, onOpen }: { part: StepPart; chips: Chip[]; onOpen?: (part: StepPart) => void }) {
  if (chips.length === 0) return null;
  const hidden = chips.slice(MAX_CHIPS);
  const content = (
    <>
      <span className="chip-row-label">{part}</span>
      <span className="chips" role="list">
        {chips.slice(0, MAX_CHIPS).map((chip) => (
          <span className="chip" role="listitem" key={chip.label} title={chip.title} aria-label={spoken(chip)}>
            <span className="chip-text">{chip.label}</span>
            {chip.scripts && <ScriptsMarker />}
          </span>
        ))}
        {hidden.length > 0 && (
          <span
            className="chip"
            role="listitem"
            title={hidden.map((chip) => chip.title).join(", ")}
            aria-label={`+${hidden.length}: ${hidden.map(spoken).join(", ")}`}
          >
            +{hidden.length}
            {hidden.some((chip) => chip.scripts) && <ScriptsMarker />}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div className="step-node-part" role="group" aria-label={part}>
      {onOpen ? (
        <button
          type="button"
          className="chip-row"
          onClick={(e: MouseEvent) => {
            // The box's own click would only select the Step.
            e.stopPropagation();
            onOpen(part);
          }}
          // Nor must Enter or Space reach the box, which takes them as selecting it.
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
        >
          {content}
        </button>
      ) : (
        <div className="chip-row">{content}</div>
      )}
    </div>
  );
}

/** A Step box: its name and model together, then its skills and its Tools. */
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
        <div className="step-node-model">{data.model}</div>
        {data.status && (
          <div className={`step-node-status status-${data.status}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
              <path d={STATUS[data.status].icon} />
            </svg>{" "}
            {STATUS[data.status].label}
            {data.visits !== undefined && data.visits > 1 && (
              <span className="step-node-visits">{data.visits} Visits</span>
            )}
          </div>
        )}
      </div>
      <ChipRow part="Skills" chips={data.skills} onOpen={data.onOpenPart} />
      <ChipRow part="Tools" chips={data.tools} onOpen={data.onOpenPart} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { step: StepNode };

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
  /** How many Visits each Step has had, shown beside its status when more than one. */
  visitCounts?: Record<string, number>;
  /** The skills to mark "has scripts". Given for a Run, from its record; otherwise the Inventory says. */
  scripted?: ReadonlySet<string>;
  onChange?: (workflow: Workflow) => void;
  onSelect?: (selection: { step?: string; transition?: string } | null) => void;
  /** The Designer asked for a new Step: with the button, or by dragging from a Step's output dot into empty space. */
  onAddStep?: (drag?: StepDrag) => void;
  /** The Designer clicked a Step's row of skill or Tool chips. Not offered on a read-only graph. */
  onOpenPart?: (step: string, part: StepPart) => void;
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
  const { workflow, problems = [], readOnly = false, onChange, onSelect, onAddStep, onOpenPart, added } = props;
  const inventory = useInventory();
  const inInventory = useMemo(
    () => new Set((inventory ? skillOptions(inventory) : []).filter((s) => s.scripts.length).map((s) => s.name)),
    [inventory],
  );
  const scripted = props.scripted ?? inInventory;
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
      model: `${s.model.provider} / ${s.model.name}`,
      skills: skillChips(s, scripted),
      tools: toolChips(s),
      onOpenPart: !readOnly && onOpenPart ? (part: StepPart) => onOpenPart(s.id, part) : undefined,
      problems: problems.filter((p) => p.step === s.id).map((p) => p.message),
      status: props.stepStatus?.[s.id],
      visits: props.visitCounts?.[s.id],
    },
  }));
  const edges: Edge[] = workflow.transitions.map((t) => {
    const id = edgeId(t.from, t.to);
    const issues = problems.filter((p) => p.transition?.from === t.from && p.transition.to === t.to);
    const guard = transitionLabel(t.guard);
    const messages = issues.map((i) => i.message);
    const label = [guard?.short, ...messages].filter(Boolean).join(" | ");
    const full = [guard?.full, ...messages].filter(Boolean).join(" | ");
    return {
      id,
      source: t.from,
      target: t.to,
      // The title is the hover text of the label; the line itself carries the same words for screen readers.
      label: label ? (
        <>
          <title>{full}</title>
          {label}
        </>
      ) : undefined,
      ariaLabel: [`Transition from ${t.from} to ${t.to}`, full].filter(Boolean).join(", "),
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
    // Selecting is not editing: a read-only graph reports it too, by keyboard as by mouse.
    for (const c of changes) {
      if (c.type === "select" && c.selected) onSelect?.({ step: c.id });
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
      }
    }
    if (next !== workflow) onChange(next);
  };
  const onEdgesChange = (changes: Parameters<OnEdgesChange>[0]) => {
    // Selecting is not editing, as for Steps.
    for (const c of changes) {
      if (c.type === "select" && c.selected) onSelect?.({ transition: c.id });
    }
    if (readOnly || !onChange) return;
    let next = workflow;
    for (const c of changes) {
      if (c.type === "remove") {
        next = { ...next, transitions: next.transitions.filter((t) => edgeId(t.from, t.to) !== c.id) };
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
    <div
      ref={box}
      className="canvas"
      aria-label="Workflow canvas"
      data-readonly={readOnly}
      // Escape goes back to nothing selected. Captured, or the graph blurs the box and the panel closes.
      onKeyDownCapture={(e) => {
        if (!onSelect || e.key !== "Escape" || !(props.selectedStep || props.selectedTransition)) return;
        e.preventDefault();
        e.stopPropagation();
        onSelect?.(null);
      }}
    >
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
        onEdgeClick={(_, edge) => onSelect?.({ transition: edge.id })}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable={!readOnly || !!onSelect}
        // Transitions take focus only where selecting them does something.
        edgesFocusable={!readOnly || !!onSelect}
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
