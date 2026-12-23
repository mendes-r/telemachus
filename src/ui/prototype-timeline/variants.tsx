// PROTOTYPE, throwaway. Question: where does a Run's timeline live, and which way does time run?
// Four variants inside the real Run view, switched by `?variant=`:
// Start it with `npm run prototype:timeline`. In every variant the share bar is gone from Performance.
//   A  a chart under the graph: a row for each Step, time across (closest to the reference picture)
//   B  a column beside the graph: time runs down, a block for each Visit, as tall as it took
//   C  in the Run panel: each Visit's heading carries its bar, so the closed headings form the chart
//   D  B's column in the Performance band, left of the figures. Asked for after seeing A to C.
import "./timeline.css";
import { useEffect, useRef, useState, type ReactNode, useSyncExternalStore } from "react";
import type { Workflow } from "../../engine/workflow-schema.js";
import { duration } from "../format.js";
import type { RunModel } from "../run-model.js";
import { clock, lengthOf, ticks, timelineOf, type Span, type Timeline } from "./spans.js";

const VARIANTS = {
  A: "Chart under the graph",
  B: "Time runs down",
  C: "In the Run panel",
  D: "In Performance",
} as const;
export type Variant = keyof typeof VARIANTS;
const KEYS = Object.keys(VARIANTS) as Variant[];

// Shared, as the Performance band and the Run view are not inside one another.
const asked = new URLSearchParams(location.search).get("variant") as Variant;
let chosen: Variant = KEYS.includes(asked) ? asked : "D";
const listeners = new Set<() => void>();
export const currentVariant = () => chosen;
function choose(next: Variant) {
  const url = new URL(location.href);
  url.searchParams.set("variant", next);
  history.replaceState(null, "", url);
  chosen = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useVariant = () => [useSyncExternalStore(subscribe, currentVariant), choose] as const;

/** The Run's timeline, moving on while the Run does. */
export function useTimeline(model: RunModel): Timeline | null {
  const [now, setNow] = useState(() => Date.now());
  const over = !!model.finished;
  useEffect(() => {
    if (over) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [over]);
  return timelineOf(model, now);
}

const pct = (n: number) => `${n}%`;
const described = (s: Span, end: number) => {
  const waited = lengthOf(s, end, "wait");
  return `${s.step}${s.visit > 1 ? ` (visit ${s.visit})` : ""}: worked ${duration(lengthOf(s, end, "work"))}${
    waited ? `, waited for you ${duration(waited)}` : ""
  }`;
};
type Pick = (step: string, key: string) => void;

/** A Visit's bar, placed along the Run's time. */
function Bar({ span, line }: { span: Span; line: Timeline }) {
  const total = Math.max(1, line.end - line.start);
  return span.parts.map((p, i) => (
    <span
      key={i}
      className="tl-bar"
      data-kind={p.kind}
      data-status={span.status}
      style={{
        left: pct((100 * (p.start - line.start)) / total),
        width: pct((100 * ((p.end ?? line.end) - p.start)) / total),
      }}
    />
  ));
}

export function VariantA({ line, workflow, onPick }: { line: Timeline; workflow?: Workflow | null; onPick: Pick }) {
  const total = Math.max(1, line.end - line.start);
  const steps = workflow?.steps.map((s) => s.id) ?? [...new Set(line.spans.map((s) => s.step))];
  const marks = ticks(total, 8);
  return (
    <section className="tl-chart" aria-label="Timeline">
      <div className="tl-chart-grid" aria-hidden="true">
        {marks.map((t) => (
          <span key={t} style={{ left: pct((100 * t) / total) }}>
            {t / total < 0.96 && clock(t)}
          </span>
        ))}
      </div>
      <ul>
        {steps.map((step) => {
          const spans = line.spans.filter((s) => s.step === step);
          const worked = spans.reduce((ms, s) => ms + lengthOf(s, line.end, "work"), 0);
          return (
            <li key={step} data-idle={spans.length === 0 || undefined}>
              <span className="tl-name">{step}</span>
              <span className="tl-track">
                {spans.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className="tl-hit"
                    aria-label={described(s, line.end)}
                    title={described(s, line.end)}
                    onClick={() => onPick(s.step, s.key)}
                  >
                    <Bar span={s} line={line} />
                  </button>
                ))}
              </span>
              <span className="tl-time">{spans.length > 0 ? duration(worked) : "–"}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The least a block can be and still hold its name: shorter Visits are drawn taller than they took. */
const LEAST = 30;

export function VariantB({ line, onPick, spare = 150 }: { line: Timeline; onPick: Pick; spare?: number }) {
  const total = Math.max(1, line.end - line.start);
  const room = Math.max(300, window.innerHeight - spare);
  return (
    <section className="tl-column" aria-label="Timeline">
      <header>
        <h3>Timeline</h3>
        <span>{duration(total)}</span>
      </header>
      <ol>
        {line.spans.map((s) => (
          <li key={s.key}>
            <span className="tl-clock">{clock(s.parts[0]!.start - line.start)}</span>
            <button
              type="button"
              title={described(s, line.end)}
              aria-label={described(s, line.end)}
              onClick={() => onPick(s.step, s.key)}
            >
              {s.parts.map((p, i) => {
                const ms = (p.end ?? line.end) - p.start;
                return (
                  <span
                    key={i}
                    className="tl-block"
                    data-kind={p.kind}
                    data-status={s.status}
                    style={{ minHeight: Math.max(LEAST, (room * ms) / total) }}
                  >
                    <strong>{p.kind === "wait" ? "Waiting for you" : i === 0 ? s.step : `${s.step}, again`}</strong>
                    {i === 0 && s.visit > 1 && <small>visit {s.visit}</small>}
                    <span className="tl-time">{duration(ms)}</span>
                  </span>
                );
              })}
            </button>
          </li>
        ))}
      </ol>
      <p className="tl-clock tl-end">
        {clock(total)} {line.live ? "now" : "finished"}
      </p>
    </section>
  );
}

/** D: B's column, to the left of the figures it is given. A block leads to its Step's figures. */
export function VariantD({ model, children }: { model: RunModel; children: ReactNode }) {
  const line = useTimeline(model);
  const figures = useRef<HTMLDivElement>(null);
  const show = (step: string) => {
    const li = figures.current?.querySelector(`[data-step="${CSS.escape(step)}"]`);
    li?.scrollIntoView({ block: "start" });
    li?.animate([{ background: "var(--frame-muted)" }, { background: "transparent" }], 1200);
  };
  return (
    <div className="tl-band">
      {line && line.spans.length > 0 && <VariantB line={line} onPick={show} spare={190} />}
      <div className="tl-figures" ref={figures}>
        {children}
      </div>
    </div>
  );
}

/** For the Run panel: what goes under a Visit's name in its heading. */
export function VariantCBar({ line, sectionKey }: { line: Timeline; sectionKey: string }) {
  const span = line.spans.find((s) => s.key === sectionKey);
  return (
    span && (
      <span className="tl-heading" title={described(span, line.end)}>
        <span className="tl-track">
          <Bar span={span} line={line} />
        </span>
        <span className="tl-time">{duration(lengthOf(span, line.end, "work"))}</span>
      </span>
    )
  );
}

export function PrototypeSwitcher({ current, onChange }: { current: Variant; onChange: (v: Variant) => void }) {
  const go = (by: number) => onChange(KEYS[(KEYS.indexOf(current) + by + KEYS.length) % KEYS.length]!);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      const on = e.target as HTMLElement;
      if (!by || e.defaultPrevented || on.closest?.("input, textarea, select, [contenteditable]")) return;
      go(by);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="tl-switcher" role="group" aria-label="Prototype variants">
      <button type="button" aria-label="Previous variant" onClick={() => go(-1)}>
        ←
      </button>
      <span>
        {current} ({VARIANTS[current]})
      </span>
      <button type="button" aria-label="Next variant" onClick={() => go(1)}>
        →
      </button>
    </div>
  );
}

/** Off unless built by `npm run prototype:timeline`, so that a stray merge shows nothing. */
export const PROTOTYPE = (import.meta as { env?: Record<string, string> }).env?.VITE_PROTOTYPE_TIMELINE === "1";
