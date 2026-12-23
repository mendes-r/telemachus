import { useEffect, useState } from "react";
import { duration } from "./format.js";
import { visitLabel, type RunModel } from "./run-model.js";
import { partLength, partShares, runTimeline, visitLength, type TimelineVisit } from "./run-timeline-model.js";

/** How far into the Run something was: 1:05, or 2:03:09 once it takes hours. */
function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** The time, kept up to date while `going`. */
function useNow(going: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [going]);
  return now;
}

function described(visit: TimelineVisit, now: number): string {
  const waited = visitLength(visit, "wait", now);
  const worked = `${visitLabel({ id: visit.step, visit: visit.visit })}: worked ${duration(visitLength(visit, "work", now))}`;
  return waited > 0 ? `${worked}, waited for you ${duration(waited)}` : worked;
}

/** A visit that was picked: its Step, and the key of its section in the Run panel. */
export interface PickedVisit {
  step: string;
  key: string;
}

/**
 * A Run from top to bottom: a block for each visit, as tall as it took, that grows while the Step is at work. Nothing
 * until the first Step starts, and for a Run recorded before events had times.
 */
export function RunTimeline({ model, onPick }: { model: RunModel; onPick: (visit: PickedVisit) => void }) {
  const timeline = runTimeline(model);
  const going = !!timeline && timeline.end === undefined;
  const ticking = useNow(going);
  if (!timeline || timeline.visits.length === 0) return null;
  const now = timeline.end ?? ticking;
  const shares = partShares(timeline, now);
  return (
    <section aria-label="Timeline" className="visit-timeline">
      <header>
        <h3>Timeline</h3>
        <span>{duration(Math.max(0, now - timeline.start))}</span>
      </header>
      <ol>
        {timeline.visits.map((v, at) => (
          <li key={v.key}>
            <span className="visit-timeline-clock">{clock(v.parts[0]!.start - timeline.start)}</span>
            <button
              type="button"
              aria-label={described(v, now)}
              title={described(v, now)}
              onClick={() => onPick({ step: v.step, key: v.key })}
            >
              {v.parts.map((part, i) => (
                <span
                  key={i}
                  className="visit-timeline-part"
                  data-kind={part.kind}
                  data-status={v.status}
                  style={{ height: `calc(var(--timeline-room) * ${shares[at]![i]!.toFixed(4)})` }}
                >
                  <strong>{part.kind === "wait" ? "Waiting" : v.step}</strong>
                  {i === 0 && v.visit > 1 && <small>visit {v.visit}</small>}
                  <span className="visit-timeline-length">{duration(partLength(part, now))}</span>
                </span>
              ))}
            </button>
          </li>
        ))}
      </ol>
      <p className="visit-timeline-clock">
        {clock(now - timeline.start)} {going ? "now" : "finished"}
      </p>
    </section>
  );
}
