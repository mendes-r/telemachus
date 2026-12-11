import {
  Background,
  BaseEdge,
  ControlButton,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ViewportPortal,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type ReactFlowInstance,
  type OnEdgesChange,
  type OnNodesChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/style.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { decidingField, transitionsFrom } from "../../engine/output-fields.js";
import { resolveModel } from "../../engine/model-profile.js";
import { workflowWarnings, type WorkflowProblem } from "../../engine/validation.js";
import { useModelProfiles } from "../use-live-data.js";
import type { TransitionRef, Workflow } from "../../engine/workflow-schema.js";
import { BoundWarnings } from "./bound-warnings.js";
import { DRAG_TYPE, endDrag, readDropped } from "./drag.js";
import { deleteBound, deleteSteps, deleteTransitions, startsFreshContext } from "./context-bounds.js";
import { addResource, type SkillKind } from "./form-state.js";
import { addStepWithDefault } from "./new-step.js";
import { BOUND_PAD, GRID, boundShape, fitHeight, hullPath, settle, snap } from "./layout.js";
import {
  blendRoutes,
  findHops,
  isRouteJump,
  labelPoint,
  routePath,
  routeTransition,
  spreadLanes,
  type Point,
  type Rect,
} from "./route.js";

/** The Steps of a Workflow folded to their title and model. Kept on this machine, not in the Workflow file. */
function useCollapsedSteps(workflow: string) {
  const key = `telemachus.collapsed-steps.${workflow}`;
  const read = (): Set<string> => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  };
  const [state, setState] = useState({ key, steps: read() });
  // Another Workflow has its own set.
  const steps = state.key === key ? state.steps : read();
  if (state.key !== key) setState({ key, steps });
  const set = (next: Set<string> | ((was: Set<string>) => Set<string>)) => {
    const value = typeof next === "function" ? next(steps) : next;
    setState({ key, steps: value });
    try {
      localStorage.setItem(key, JSON.stringify([...value]));
    } catch {
      // Without storage, the Steps are folded for as long as the page is open.
    }
  };
  return [steps, set] as const;
}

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
  waitingLabel?: string;
  /** The Step may ask the Operator questions. */
  questions: boolean;
  /** The Step is waiting for the Operator's answer to a question right now. */
  asking: boolean;
  /** Only the title and the model are shown: the Skills and Tools bands are folded away. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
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

function Part({
  label,
  icon,
  items,
  children,
}: {
  label: string;
  icon: ReactNode;
  items: string[];
  children?: ReactNode;
}) {
  return (
    <div className="step-node-part" role="group" aria-label={label} title={label}>
      {icon}
      <ul>
        {items.length === 0 && <li className="none">No {label.toLowerCase()}</li>}
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {children}
    </div>
  );
}

/** One half of the Skills band, shown only while a skill is dragged: dropping there declares the skill that way. */
function SkillDropHalf({ kind }: { kind: SkillKind }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`skill-drop${over ? " over" : ""}`}
      data-skill-kind={kind}
      onDragEnter={() => setOver(true)}
      onDragLeave={() => setOver(false)}
      onDrop={() => setOver(false)}
    >
      {kind === "required" ? "Required" : "Available"}
    </div>
  );
}

/** A Step box: its name, then three bands for the brain (skills), the body (model) and the tools (MCP). */
function StepNode({ data, selected }: NodeProps<Node<StepNodeData>>) {
  // A Step is a whole number of grid cells high, so Steps can be lined up on the grid: its height is its content's,
  // rounded up.
  const box = useRef<HTMLDivElement>(null);
  const fit = () => {
    const el = box.current;
    if (!el) return;
    el.style.minHeight = "";
    el.style.minHeight = `${fitHeight(el.offsetHeight)}px`;
  };
  // Refitted after every render, and when the content wraps differently. The content is watched, not the box: the box
  // is held at its last height by its own minimum.
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(fit);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [data.collapsed]);
  return (
    <div
      ref={box}
      data-testid={`step-${data.label}`}
      title={data.instruction}
      className={`step-node${data.problems.length ? " has-problems" : ""}${selected ? " selected" : ""}${data.status ? ` step-status-${data.status}` : ""}${data.collapsed ? " collapsed" : ""}`}
    >
      <Handle type="target" position={Position.Left} aria-label="Input" />
      {(data.questions || data.asking) && (
        <span
          className={`question-tag${data.asking ? " asking" : ""}`}
          role="img"
          aria-label={data.asking ? "Waiting for the Operator's answer" : "Can ask the Operator questions"}
          title={data.asking ? "Waiting for the Operator's answer" : "Can ask the Operator questions"}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path d="M3 12c3-3 5-3.5 9-1.5 4-2 6-1.5 9 1.5-3 6-6 7.5-9 7.5S6 18 3 12z" />
            <path d="M3 12c4 1.5 14 1.5 18 0" />
          </svg>
        </span>
      )}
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
        <button
          type="button"
          className="step-collapse nodrag"
          aria-expanded={!data.collapsed}
          aria-label={`${data.collapsed ? "Show" : "Hide"} skills and tools of Step ${data.label}`}
          title={data.collapsed ? "Show skills and tools" : "Hide skills and tools"}
          onClick={(e) => {
            e.stopPropagation();
            data.onToggleCollapsed();
          }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={data.collapsed ? "M6 9l6 6 6-6" : "M6 15l6-6 6 6"} />
          </svg>
        </button>
        {data.status && (
          <div className={`step-node-status status-${data.status}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
              <path d={STATUS[data.status].icon} />
            </svg>{" "}
            {data.status !== "waiting"
              ? STATUS[data.status].label
              : data.asking
                ? "Waiting for your answer"
                : (data.waitingLabel ?? STATUS.waiting.label)}
          </div>
        )}
      </div>
      {!data.collapsed && (
        <Part label="Skills" icon={BrainIcon} items={data.skills}>
          <div className="skill-drop-zones" aria-hidden="true">
            <SkillDropHalf kind="required" />
            <SkillDropHalf kind="available" />
          </div>
        </Part>
      )}
      <Part label="Model" icon={BodyIcon} items={[data.model]} />
      {!data.collapsed && <Part label="Tools" icon={ToolsIcon} items={data.tools} />}
      <Handle type="source" position={Position.Right} aria-label="Output" />
    </div>
  );
}
type BoundNodeData = {
  label?: string;
  /** The corners of the hull to draw, relative to the node's own corner. */
  points: Point[];
  width: number;
  height: number;
  /** Where the name tag sits, relative to the node's corner. */
  labelAt: Point;
};

/**
 * The outline of a Context Bound: one dashed, rounded shape around all its Steps, so a Step beside it does not look like
 * a member. It sits behind the Steps; clicking it selects the bound.
 */
function BoundNode({ id, data, selected }: NodeProps<Node<BoundNodeData>>) {
  const { width, height } = data;
  const path = hullPath(data.points, BOUND_PAD);
  return (
    <div className={`context-bound${selected ? " selected" : ""}`} data-testid={`context-bound-${boundIdOf(id)}`}>
      <svg width={width} height={height} overflow="visible" aria-hidden="true">
        <path className="context-bound-fill" data-testid={`context-bound-hull-${boundIdOf(id)}`} d={path} />
        <path className="context-bound-line" d={path} />
      </svg>
      {data.label && (
        <span className="context-bound-name" style={{ left: data.labelAt.x, top: data.labelAt.y }}>
          {data.label}
        </span>
      )}
    </div>
  );
}
const nodeTypes = { step: StepNode, bound: BoundNode };

const BOUND_PREFIX = "bound:";
/** The node id a Context Bound is drawn under, and the bound id a node id stands for (`undefined` for a Step). */
const boundNodeId = (boundId: string) => `${BOUND_PREFIX}${boundId}`;
const boundIdOf = (nodeId: string) => (nodeId.startsWith(BOUND_PREFIX) ? nodeId.slice(BOUND_PREFIX.length) : undefined);
const BOUND_LABEL_ROOM = 28;
type RoutedEdgeData = { points: Point[]; hops: Point[]; lines: string[]; hint?: string; invalid: boolean };

/** Corners are drawn soft, as n8n draws its connections. */
const EDGE_RADIUS = 64;

const GLIDE_MS = 200;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * The route to draw for `target`. A route that changes in kind glides from the old one to the new over GLIDE_MS; the
 * ends of the line always follow `target`, and a small change (a Step being dragged) is followed at once.
 *
 * The glide deliberately ignores `prefers-reduced-motion`: it is a short change of shape, not a sweep across the screen.
 */
function useGlide(target: Point[]): Point[] {
  const [glide, setGlide] = useState({ target, from: target, t: 1, run: 0 });
  let current = glide;
  if (target !== glide.target && !sameRoute(target, glide.target)) {
    const shown = blendRoutes(glide.from, glide.target, easeInOut(glide.t));
    current = isRouteJump(glide.target, target)
      ? { target, from: shown, t: 0, run: glide.run + 1 }
      : { ...glide, target };
    setGlide(current);
  }
  const { run } = current;
  useEffect(() => {
    if (run === 0) return;
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - began) / GLIDE_MS);
      setGlide((g) => (g.run === run ? { ...g, t } : g));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [run]);
  return blendRoutes(current.from, current.target, easeInOut(current.t));
}
const sameRoute = (a: Point[], b: Point[]) =>
  a.length === b.length && a.every((p, i) => p.x === b[i]!.x && p.y === b[i]!.y);

/**
 * A Transition drawn along its route, which keeps clear of every Step. Its label is HTML so it can wrap: the room between
 * two Steps is narrower than most labels.
 */
function RoutedEdge({ data, markerEnd, style, interactionWidth }: EdgeProps<Edge<RoutedEdgeData>>) {
  const points = useGlide(data?.points ?? []);
  const at = labelPoint(points);
  return (
    <>
      <BaseEdge
        path={routePath(points, EDGE_RADIUS, data?.hops)}
        markerEnd={markerEnd}
        style={style}
        interactionWidth={interactionWidth}
      />
      {!!data?.lines.length && (
        <EdgeLabelRenderer>
          <div
            className={`edge-label${data.invalid ? " has-problems" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)` }}
            title={data.hint}
          >
            {data.lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
const edgeTypes = { routed: RoutedEdge };

/** The size a Step is taken to have before it has been measured. */
const UNMEASURED = { width: 220, height: 160 };

/** Tool names as a Step box shows them: MCP tools, then the built-in ones. */
export function toolLabels(s: Workflow["steps"][number]): string[] {
  return [
    ...s.mcpTools.map((t) => `${t.server}: ${t.tool}`),
    ...(s.files ? [s.files.write ? "Files: read & write" : "Files: read"] : []),
    ...(s.shell ? ["Shell"] : []),
  ];
}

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

/** On a Transition out of a branching Step: the value that takes it, and the field it is a value of. */
function routeLabel(wf: Workflow, t: Workflow["transitions"][number]): { text: string; field?: string } {
  const source = wf.steps.find((s) => s.id === t.from);
  const field = source && transitionsFrom(wf, t.from).length > 1 ? decidingField(source) : undefined;
  return field ? { text: t.when?.join(", ") || "no value yet", field: field.name } : { text: "" };
}

export interface CanvasProps {
  workflow: Workflow;
  problems?: WorkflowProblem[];
  readOnly?: boolean;
  selectedStep?: string | null;
  /** Every selected Step, when more than one is. Takes the place of `selectedStep`. */
  selectedSteps?: string[];
  /** The id of the selected Context Bound. */
  selectedBound?: string | null;
  selectedTransition?: string | null;
  /** The Step a Run is waiting on an Operator's answer from. */
  askingStep?: string | null;
  /** What a Step marked `waiting` waits for, other than an answer: an approval, unless the Run says otherwise. */
  waitingLabel?: string;
  /** Status of each Step, shown on the Step when given (a Run's graph). */
  stepStatus?: Record<string, StepStatus>;
  onChange?: (workflow: Workflow) => void;
  onSelect?: (selection: { step?: string; steps?: string[]; bound?: string; transition?: string } | null) => void;
  /** An edit changed more than was asked for, such as splitting a Context Bound. */
  onNotice?: (notes: string[]) => void;
}

/** The Workflow drawn as a graph. The Workflow it is given is the only state; every edit goes out through onChange. */
export function WorkflowCanvas(props: CanvasProps) {
  const { workflow, problems = [], readOnly = false, onChange, onSelect, onNotice } = props;
  const placed = useMemo(() => ({ ...autoLayout(workflow), ...workflow.layout }), [workflow]);
  // React Flow hides a node until it knows its size. The nodes are rebuilt from the Workflow on every edit, so the
  // sizes it measured are kept here and handed back, or the whole graph blinks while a Step is dragged.
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  // A Run's graph is never edited, so its Steps are settled as they are drawn. An editor settles them in the Workflow,
  // when it is opened and when a Step is dropped, so nothing moves while a Step is dragged.
  const positions = useMemo(
    () => (readOnly ? settle(workflow, placed, sizes).positions : placed),
    [readOnly, workflow, placed, sizes],
  );
  const [collapsed, setCollapsed] = useCollapsedSteps(workflow.name);
  const [flow, setFlow] = useState<ReactFlowInstance<Node<StepNodeData | BoundNodeData>> | null>(null);
  // A Workflow is often opened from a Dock band that is still sliding shut, so the canvas is still widening when the
  // graph is first fitted. It is fitted again as the width settles.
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
  // Each Context Bound is a box derived from where its Steps are drawn now; nothing of it is stored.
  const profiles = useModelProfiles();
  const warnings = readOnly ? [] : workflowWarnings(workflow, profiles);
  const warningsOf = (steps: string[]) => warnings.filter((w) => steps.includes(w.step));
  const rectOf = (id: string): Rect => ({ ...positions[id]!, ...(sizes[id] ?? UNMEASURED) });
  const boundNodes: Node<BoundNodeData>[] = (workflow.contextBounds ?? []).flatMap((b) => {
    const members = b.steps.filter((id) => positions[id]);
    if (members.length === 0) return [];
    const shape = boundShape(workflow, members, Object.fromEntries(members.map((id) => [id, rectOf(id)])));
    const left = Math.min(...shape.points.map((p) => p.x)) - BOUND_PAD;
    const top = Math.min(...shape.points.map((p) => p.y)) - BOUND_PAD - BOUND_LABEL_ROOM;
    const right = Math.max(...shape.points.map((p) => p.x)) + BOUND_PAD;
    const bottom = Math.max(...shape.points.map((p) => p.y)) + BOUND_PAD;
    const local = (p: Point): Point => ({ x: p.x - left, y: p.y - top });
    // The name tag sits above the outline, at the left end of its top.
    const highest = shape.points.reduce((a, p) => (p.y < a.y || (p.y === a.y && p.x < a.x) ? p : a));
    return [
      {
        id: boundNodeId(b.id),
        type: "bound",
        position: { x: left, y: top },
        width: right - left,
        height: bottom - top,
        style: { width: right - left, height: bottom - top },
        zIndex: -1,
        selected: props.selectedBound === b.id,
        draggable: false,
        selectable: !readOnly,
        focusable: false,
        deletable: !readOnly,
        connectable: false,
        data: {
          label: b.name,
          width: right - left,
          height: bottom - top,
          labelAt: local({ x: highest.x, y: highest.y - BOUND_PAD - BOUND_LABEL_ROOM + 4 }),
          points: shape.points.map(local),
        },
      },
    ];
  });
  const stepNodes: Node<StepNodeData>[] = workflow.steps.map((s) => ({
    id: s.id,
    type: "step",
    position: positions[s.id]!,
    measured: sizes[s.id],
    selected: (props.selectedSteps ?? [props.selectedStep]).includes(s.id),
    data: {
      label: s.id,
      instruction: s.instruction,
      model: resolveModel(profiles, s.model)?.model ?? (typeof s.model === "string" ? s.model : ""),
      skills: [...s.skills.required, ...s.skills.available.map((name) => `${name} (available)`)],
      tools: toolLabels(s),
      problems: problems.filter((p) => p.step === s.id).map((p) => p.message),
      status: props.stepStatus?.[s.id],
      waitingLabel: props.waitingLabel,
      questions: !!s.questions,
      asking: props.askingStep === s.id,
      collapsed: collapsed.has(s.id),
      onToggleCollapsed: () =>
        setCollapsed((was) => {
          const next = new Set(was);
          if (!next.delete(s.id)) next.add(s.id);
          return next;
        }),
    },
  }));
  const nodes: Node<StepNodeData | BoundNodeData>[] = [...boundNodes, ...stepNodes];
  // Every Transition is routed around every Step, from where the Steps are now and the sizes they were drawn at.
  // The routes last drawn, so a Transition keeps its side of a Step while that Step is dragged across it.
  const [lastRoutes, setLastRoutes] = useState(new Map<string, Point[]>());
  const { routes, hops } = useMemo(() => {
    const rects = new Map<string, Rect>(
      workflow.steps.map((s) => [s.id, { ...positions[s.id]!, ...(sizes[s.id] ?? UNMEASURED) }]),
    );
    const all = [...rects.values()];
    // Each Transition is routed knowing the ones before it, so it keeps clear of them where it can.
    const drawn = new Map<string, Point[]>();
    for (const t of workflow.transitions) {
      if (!rects.has(t.from) || !rects.has(t.to)) continue;
      const id = edgeId(t.from, t.to);
      drawn.set(
        id,
        routeTransition(rects.get(t.from)!, rects.get(t.to)!, all, lastRoutes.get(id), [...drawn.values()]),
      );
    }
    const next = spreadLanes(drawn);
    return { routes: next, hops: findHops(next) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lastRoutes is only the previous result of this memo
  }, [workflow.steps, workflow.transitions, positions, sizes]);
  if (routes !== lastRoutes) setLastRoutes(routes);
  const edges: Edge<RoutedEdgeData>[] = workflow.transitions.map((t) => {
    const id = edgeId(t.from, t.to);
    const issues = problems.filter((p) => p.transition?.from === t.from && p.transition.to === t.to);
    const branch = routeLabel(workflow, t);
    const lines = [
      startsFreshContext(workflow, t) ? "Starts a fresh context" : "",
      branch.text,
      t.guard ? "Needs approval" : "",
    ].filter(Boolean);
    return {
      id,
      type: "routed",
      source: t.from,
      target: t.to,
      data: {
        points: routes.get(id) ?? [],
        hops: hops.get(id) ?? [],
        lines,
        hint: branch.field && `Decided by ${branch.field}`,
        invalid: issues.length > 0,
      },
      selected: props.selectedTransition === id,
      markerEnd: { type: MarkerType.Arrow, width: 14, height: 14, strokeWidth: 1.5, color: "var(--edge)" },
      className: issues.length ? "has-problems" : undefined,
    };
  });

  /** The Workflow with its Steps moved clear of one another and of Context Bounds they are not in, `first` moving first. */
  const settled = (wf: Workflow, first: string[] = []): Workflow => {
    const { positions: at, moved } = settle(wf, { ...autoLayout(wf), ...wf.layout }, sizes, first);
    return moved.length ? withLayout(wf, Object.fromEntries(moved.map((id) => [id, at[id]!]))) : wf;
  };
  // When a Workflow is opened, and when its Steps or bounds change (a Step dropped from the palette, a bound made),
  // the Steps are settled once their sizes are known.
  const settleKey = JSON.stringify([workflow.steps.map((s) => s.id), workflow.contextBounds ?? []]);
  const measured = workflow.steps.every((s) => sizes[s.id]);
  const settledKey = useRef("");
  useEffect(() => {
    if (readOnly || !onChange || !measured || settledKey.current === settleKey) return;
    settledKey.current = settleKey;
    const next = settled(workflow);
    if (next !== workflow) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of Steps or bounds settles them
  }, [readOnly, measured, settleKey]);

  const onNodesChange = (changes: Parameters<OnNodesChange<Node<StepNodeData | BoundNodeData>>>[0]) => {
    for (const c of changes) {
      if (c.type !== "dimensions" || boundIdOf(c.id) !== undefined || !c.dimensions) continue;
      const size = c.dimensions;
      setSizes((all) => ({ ...all, [c.id]: size }));
    }
    if (readOnly || !onChange) return;
    let next = workflow;
    const removedSteps: string[] = [];
    // Selecting more Steps with a modifier key or a drag box arrives as a batch of changes to one set of Steps.
    const picked = new Set(props.selectedSteps ?? (props.selectedStep ? [props.selectedStep] : []));
    let stepSelect = false;
    let boundSelect: string | undefined;
    const dropped: string[] = [];
    for (const c of changes) {
      const boundId = boundIdOf(c.id);
      if (boundId !== undefined) {
        if (c.type === "select" && c.selected) boundSelect = boundId;
        else if (c.type === "remove") next = deleteBound(next, boundId);
      } else if (c.type === "position") {
        // The change that ends a drag carries no position: the Step is where the last change put it.
        if (c.position) next = { ...next, layout: { ...positions, ...next.layout, [c.id]: c.position } };
        if (c.dragging === false) dropped.push(c.id);
      } else if (c.type === "remove") {
        removedSteps.push(c.id);
      } else if (c.type === "select") {
        if (c.selected) {
          picked.add(c.id);
          stepSelect = true;
        } else picked.delete(c.id);
      }
    }
    // A Step let go on top of another, or inside a Context Bound it is not in, goes to the nearest free spot.
    if (dropped.length) next = settled(next, dropped);
    if (removedSteps.length) {
      const edited = deleteSteps(next, removedSteps);
      next = edited.workflow;
      if (edited.notes.length) onNotice?.(edited.notes);
    }
    if (stepSelect && !removedSteps.length) {
      const steps = [...picked];
      onSelect?.(steps.length === 1 ? { step: steps[0] } : { steps });
    } else if (boundSelect && !stepSelect) onSelect?.({ bound: boundSelect });
    if (next !== workflow) onChange(next);
  };
  const onEdgesChange = (changes: Parameters<OnEdgesChange>[0]) => {
    if (readOnly || !onChange) return;
    let next = workflow;
    const removed: TransitionRef[] = [];
    for (const c of changes) {
      if (c.type === "remove") {
        removed.push(...workflow.transitions.filter((t) => edgeId(t.from, t.to) === c.id));
      } else if (c.type === "select" && c.selected) {
        onSelect?.({ transition: c.id });
      }
    }
    if (removed.length) {
      const edited = deleteTransitions(next, removed);
      next = edited.workflow;
      if (edited.notes.length) onNotice?.(edited.notes);
    }
    if (next !== workflow) onChange(next);
  };
  const onConnect = (c: Connection) => {
    if (readOnly || !onChange || !c.source || !c.target) return;
    if (workflow.transitions.some((t) => t.from === c.source && t.to === c.target)) return;
    onChange({ ...workflow, transitions: [...workflow.transitions, { from: c.source, to: c.target }] });
  };

  const onDragOver = (e: DragEvent) => {
    if (readOnly || !onChange || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  // Dropped on a Step, a skill or tool is granted to it (a skill the way the half it lands on says); dropped on empty
  // canvas, it makes a new Step there.
  const onDrop = (e: DragEvent) => {
    endDrag();
    const dropped = readDropped(e.dataTransfer.getData(DRAG_TYPE));
    if (readOnly || !onChange || !flow || !dropped) return;
    e.preventDefault();
    const on = e.target as Element;
    const target = on.closest(".react-flow__node")?.getAttribute("data-id");
    if (target && dropped.kind !== "step") {
      const kind = on.closest("[data-skill-kind]")?.getAttribute("data-skill-kind") as SkillKind | null;
      onChange(addResource(workflow, target, dropped, kind ?? "required"));
      return;
    }
    const added = addStepWithDefault(workflow);
    if (!added) return;
    const id = added.steps.at(-1)!.id;
    const placedAt = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const at = { x: snap(placedAt.x), y: snap(placedAt.y) };
    onChange(addResource({ ...added, layout: { ...positions, ...added.layout, [id]: at } }, id, dropped));
  };

  return (
    <div
      ref={box}
      className="canvas"
      aria-label="Workflow canvas"
      data-readonly={readOnly}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        // Raising a selected node would put a selected Context Bound's box over its own Steps.
        elevateNodesOnSelect={false}
        onInit={setFlow}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onPaneClick={() => onSelect?.(null)}
        onNodeClick={readOnly ? (_, node) => onSelect?.({ step: node.id }) : undefined}
        snapToGrid
        snapGrid={[GRID, GRID]}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable={!readOnly}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
        multiSelectionKeyCode={["Shift", "Meta", "Control"]}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
      >
        <Background gap={GRID} />
        {/* Drawn over the Steps, in the top right corner of each bound's box: the box itself is behind them. */}
        <ViewportPortal>
          {(workflow.contextBounds ?? []).map((b) => {
            const node = boundNodes.find((n) => n.id === boundNodeId(b.id));
            const own = warningsOf(b.steps);
            if (!node || own.length === 0) return null;
            return (
              <BoundWarnings
                key={b.id}
                boundId={b.id}
                x={node.position.x + node.width!}
                y={node.position.y}
                warnings={own}
                onSelectStep={onSelect && ((step) => onSelect({ step }))}
              />
            );
          })}
        </ViewportPortal>
        <Controls showInteractive={false}>
          <ControlButton
            onClick={() =>
              setCollapsed(
                collapsed.size < workflow.steps.length ? new Set(workflow.steps.map((s) => s.id)) : new Set(),
              )
            }
            aria-label={
              collapsed.size < workflow.steps.length
                ? "Hide skills and tools of every Step"
                : "Show skills and tools of every Step"
            }
            title={
              collapsed.size < workflow.steps.length
                ? "Hide skills and tools of every Step"
                : "Show skills and tools of every Step"
            }
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={collapsed.size < workflow.steps.length ? "M4 8h16M4 16h16" : "M4 5h16M4 12h16M4 19h16"} />
            </svg>
          </ControlButton>
        </Controls>
      </ReactFlow>
    </div>
  );
}
