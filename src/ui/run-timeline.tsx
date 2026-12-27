import { duration } from "./format.js";
import { visitLabel, type RunModel } from "./run-model.js";
import {
  partLength,
  runTimeline,
  timelineGroups,
  visitLength,
  type TimelineGroup,
  type TimelinePart,
  type TimelineVisit,
} from "./run-timeline-model.js";
import { useNow } from "./use-now.js";

/** How far into the Run something was: 1:05, or 2:03:09 once it takes hours. */
function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

function described(visit: TimelineVisit, now: number): string {
  const waited = visitLength(visit, "wait", now);
  const worked = `${visitLabel({ id: visit.step, visit: visit.visit })}: worked ${duration(visitLength(visit, "work", now))}`;
  return waited > 0 ? `${worked}, waited for you ${duration(waited)}` : worked;
}

const PART_NAMES: Partial<Record<TimelinePart["kind"], string>> = { wait: "Waiting", held: "Decided" };

/** A visit that was picked: its Step, and the key of its section in the Run panel. */
export interface PickedVisit {
  step: string;
  key: string;
}

/**
 * Visits drawn together. Several share a grid: a row is as tall as it took, or as its blocks need, and each visit keeps
 * to one column.
 */
function Visits({
  group: { rows, visits, columns },
  now,
  start,
  onPick,
}: {
  group: TimelineGroup;
  now: number;
  /** When the Run started. */
  start: number;
  onPick: (visit: PickedVisit) => void;
}) {
  const height = (share: number) => `calc(var(--timeline-room) * ${share.toFixed(4)})`;
  const alone = visits.length === 1;
  const drawn = visits.map(({ visit: v, column, parts }) => {
    const from = parts[0]!.from;
    const name = alone ? described(v, now) : `${described(v, now)}, from ${clock(v.parts[0]!.start - start)}`;
    return (
      <button
        key={v.key}
        type="button"
        aria-label={name}
        title={name}
        style={alone ? undefined : { gridColumn: column + 1, gridRow: `${from + 1} / ${parts.at(-1)!.to + 1}` }}
        onClick={() => onPick({ step: v.step, key: v.key })}
      >
        {parts.map(({ part, ...at }, i) => (
          <span
            key={i}
            className="visit-timeline-part"
            data-kind={part.kind}
            data-status={v.status}
            style={
              alone ? { height: height(rows[at.from]!) } : { gridRow: `${at.from - from + 1} / ${at.to - from + 1}` }
            }
          >
            <strong>{PART_NAMES[part.kind] ?? v.step}</strong>
            {i === 0 && v.visit > 1 && <small>visit {v.visit}</small>}
            <span className="visit-timeline-length">{duration(partLength(part, now))}</span>
          </span>
        ))}
      </button>
    );
  });
  return alone ? (
    drawn
  ) : (
    <div
      className="visit-timeline-columns"
      role="group"
      aria-label="At the same time"
      style={{
        gridTemplateRows: rows.map((share) => `minmax(${height(share)}, auto)`).join(" "),
        gridTemplateColumns: `repeat(${columns}, minmax(4.75rem, 1fr))`,
      }}
    >
      {drawn}
    </div>
  );
}

/**
 * A Run from top to bottom: a block for each visit, as tall as it took, that grows while the Step is at work. Visits of
 * Parallel Paths that overlap stand side by side. Nothing until the first Step starts, and for a Run recorded before events had times.
 */
export function RunTimeline({ model, onPick }: { model: RunModel; onPick: (visit: PickedVisit) => void }) {
  const timeline = runTimeline(model);
  const going = !!timeline && timeline.end === undefined;
  const ticking = useNow(going);
  if (!timeline || timeline.visits.length === 0) return null;
  const now = timeline.end ?? ticking;
  const groups = timelineGroups(timeline, now);
  return (
    <section
      aria-label="Timeline"
      className="visit-timeline"
      data-columns={groups.some((g) => g.columns > 1) || undefined}
    >
      <header>
        <h3>Timeline</h3>
        <span>{duration(Math.max(0, now - timeline.start))}</span>
      </header>
      <ol>
        {groups.map((group) => {
          const { visit } = group.visits[0]!;
          return (
            <li key={visit.key}>
              <span className="visit-timeline-clock">{clock(visit.parts[0]!.start - timeline.start)}</span>
              <Visits group={group} now={now} start={timeline.start} onPick={onPick} />
            </li>
          );
        })}
      </ol>
      <p className="visit-timeline-clock">
        {clock(now - timeline.start)} {going ? "now" : "finished"}
      </p>
    </section>
  );
}
