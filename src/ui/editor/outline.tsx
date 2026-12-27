import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Workflow } from "../../engine/workflow-schema.js";
import { edgeId } from "./geometry.js";

/** What is open in the Outline. `steps` is more than one Step selected together. */
export type OutlineSubject =
  | { kind: "workflow" }
  | { kind: "step" | "transition" | "bound"; id: string }
  | { kind: "steps"; count: number }
  | { kind: "skill"; name: string };
type Kind = OutlineSubject["kind"];

const KINDS: Record<Kind, { label: string; icon: string }> = {
  workflow: { label: "Workflow", icon: "M4 5h6v5H4zM14 14h6v5h-6zM10 7.5h7V14" },
  step: { label: "Step", icon: "M4 7h16v10H4z" },
  steps: { label: "Selected together", icon: "M3 9h13v10H3zM8 9V5h13v10h-5" },
  transition: { label: "Transition", icon: "M3 12h17M14 6l6 6-6 6" },
  bound: { label: "Context Bound", icon: "M4 4h4M11 4h3M17 4h3v4M20 11v3M20 17v3h-4M13 20h-3M7 20H4v-4M4 13v-3" },
  skill: { label: "Skill", icon: "M5 4h11l3 3v13H5zM8 10h8M8 14h8" },
};

/** How much of the list stays in view above what is open, so it still reads as one item of it. */
const ABOVE = 130;

function Row({
  kind,
  name,
  open,
  nested = false,
  onToggle,
  children,
}: {
  kind: Kind;
  name: string;
  open: boolean;
  nested?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className={`outline-row${open ? " open" : ""}${nested ? " nested" : ""}`}>
      <button type="button" aria-expanded={open} onClick={onToggle}>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d={KINDS[kind].icon} />
        </svg>
        <span>{name}</span> <small>{KINDS[kind].label}</small>
      </button>
      {open && <div className="details-form outline-settings">{children}</div>}
    </div>
  );
}

/**
 * Everything in the open Workflow, as a list. What is selected, here or on the canvas, is open in its place with its
 * settings under its name, so it is always plain what the settings are of. `workflow` is absent when the open file
 * can't be shown: a skill can still be open then.
 */
export function Outline({
  workflow,
  subject,
  onSelect,
  onClose,
  children,
}: {
  workflow?: Workflow | null;
  /** What is open, or null when nothing is. */
  subject: OutlineSubject | null;
  onSelect: (subject: { kind: "workflow" } | { kind: "step" | "transition" | "bound"; id: string }) => void;
  onClose: () => void;
  /** The settings of `subject`. */
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const openId = subject && JSON.stringify(subject);
  // Something opened far down the list, usually from the canvas, is brought into view.
  useLayoutEffect(() => {
    const panel = root.current?.closest(".dock-panel");
    const open = root.current?.querySelector(".outline-row.open");
    if (!panel || !open) return;
    const top = open.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    if (top < 0 || top > panel.clientHeight / 2) panel.scrollTop += top - ABOVE;
  }, [openId]);

  const isOpen = (kind: Kind, id?: string) => subject?.kind === kind && (!("id" in subject) || subject.id === id);
  // Keyed by place in the Workflow, not by name: a Step being renamed must keep the field being typed in.
  const row = (key: string, kind: "step" | "transition" | "bound", id: string, name: string) => (
    <Row
      key={key}
      kind={kind}
      name={name}
      open={isOpen(kind, id)}
      nested={kind === "transition"}
      onToggle={() => (isOpen(kind, id) ? onClose() : onSelect({ kind, id }))}
    >
      {children}
    </Row>
  );

  return (
    <div className="outline" ref={root}>
      {/* What has no place of its own in the list comes first. */}
      {(subject?.kind === "skill" || subject?.kind === "steps") && (
        <Row
          kind={subject.kind}
          name={subject.kind === "skill" ? subject.name : `${subject.count} Steps`}
          open
          onToggle={onClose}
        >
          {children}
        </Row>
      )}
      {workflow && (
        <>
          <Row
            kind="workflow"
            name={workflow.name}
            open={isOpen("workflow")}
            onToggle={() => (isOpen("workflow") ? onClose() : onSelect({ kind: "workflow" }))}
          >
            {children}
          </Row>
          {workflow.steps.length > 0 && <h4>Steps and Transitions</h4>}
          {workflow.steps.map((s, i) => [
            row(`step:${i}`, "step", s.id, s.id),
            ...workflow.transitions
              .filter((t) => t.from === s.id)
              .map((t, j) => {
                // Kept in the file while nothing decides, when they have no effect.
                const when = t.when?.length && s.decidedBy !== undefined ? ` when ${t.when.join(", ")}` : "";
                return row(`transition:${i}:${j}`, "transition", edgeId(t.from, t.to), `to ${t.to}${when}`);
              }),
          ])}
          {!!workflow.contextBounds?.length && <h4>Context Bounds</h4>}
          {workflow.contextBounds?.map((b) => row(`bound:${b.id}`, "bound", b.id, b.name || b.id))}
        </>
      )}
    </div>
  );
}
