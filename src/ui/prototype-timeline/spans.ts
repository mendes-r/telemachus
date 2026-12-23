// PROTOTYPE, throwaway. When each Visit of a Run worked and waited, from events that carry `at`.
// Real Run events have no time of their own: runs.ts adds it only under TELEMACHUS_PROTOTYPE_TIMES.
import type { RunEvent } from "../../engine/index.js";
import type { StepStatus } from "../../engine/run-state.js";
import type { RunModel } from "../run-model.js";

export interface Part {
  kind: "work" | "wait";
  start: number;
  /** Absent while it is still going on. */
  end?: number;
}
export interface Span {
  /** The same key as the Visit's section in the Run panel. */
  key: string;
  step: string;
  visit: number;
  status: StepStatus | "stopped";
  parts: Part[];
}
export interface Timeline {
  start: number;
  end: number;
  live: boolean;
  spans: Span[];
}

export function timelineOf(model: RunModel, now: number): Timeline | null {
  const spans: Span[] = [];
  const timeOf = (e: RunEvent) => Date.parse((e as { at?: string }).at ?? "");
  const first = model.events[0];
  if (!first || Number.isNaN(timeOf(first))) return null;
  let last = timeOf(first);
  const stop = (span: Span | undefined, at: number) => {
    const part = span?.parts.at(-1);
    if (part && part.end === undefined) part.end = at;
  };
  const go = (span: Span | undefined, kind: Part["kind"], at: number) => {
    const part = span?.parts.at(-1);
    if (!span || (part && part.end === undefined && part.kind === kind)) return;
    stop(span, at);
    span.parts.push({ kind, start: at });
  };
  for (const e of model.events) {
    const at = timeOf(e);
    if (Number.isNaN(at)) continue;
    last = at;
    const span = spans.at(-1);
    if (e.type === "step-started") {
      stop(span, at);
      const v = model.visits[spans.length]!;
      const status =
        v.state === "done"
          ? "succeeded"
          : v.state === "active"
            ? "running"
            : model.finished?.status === "failed"
              ? "failed"
              : "stopped";
      spans.push({
        key: `${v.id}:${v.visit}`,
        step: v.id,
        visit: v.visit,
        status,
        parts: [{ kind: "work", start: at }],
      });
    } else if (e.type === "step-output") stop(span, at);
    else if (e.type === "question-asked" || e.type === "run-paused") go(span, "wait", at);
    else if (e.type === "question-answered" || e.type === "run-resumed") go(span, "work", at);
    else if (e.type === "approval-decided") {
      if (e.decision === "rejected") go(span, "work", at);
      else stop(span, at);
    } else if (e.type === "run-finished") stop(span, at);
  }
  const newest = spans.at(-1);
  if (newest && (model.question || model.pause)) newest.status = "waiting";
  return { start: timeOf(first), end: model.finished ? last : Math.max(now, last), live: !model.finished, spans };
}

/** Round times to mark along an axis of `length` ms, about `wanted` of them. */
export function ticks(length: number, wanted: number): number[] {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].map((s) => s * 1000);
  const step = steps.find((s) => length / s <= wanted) ?? 28_800_000;
  return Array.from({ length: Math.floor(length / step) + 1 }, (_, i) => i * step);
}

export const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return s < 3600
    ? `${Math.floor(s / 60)}:${pad(s % 60)}`
    : `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)} h`;
};

export const lengthOf = (span: Span, end: number, kind: Part["kind"]) =>
  span.parts.filter((p) => p.kind === kind).reduce((ms, p) => ms + (p.end ?? end) - p.start, 0);
