import { useState } from "react";
import { api } from "./api.js";
import { joined } from "../engine/text.js";
import { when } from "./format.js";
import { UnusableModelProfiles } from "./model-profile-refusal.js";
import { Notice } from "./notice.js";
import { ReferenceRunNote } from "./reference-run.js";
import { RetrospectiveTab } from "./retrospective-tab.js";
import { placeOfEvent, runFeed } from "./run-feed.js";
import { RunFigures } from "./run-figures.js";
import { resumable } from "./run-model.js";
import type { PathChanges } from "./run-follower.js";
import { RunPanel, type PickedStep } from "./run-panel.js";
import { RunTimeline } from "./run-timeline.js";
import { useRetrospectives } from "./use-retrospectives.js";
import { useRun } from "./use-run.js";

type Tab = "steps" | "figures" | "retrospective";
const TABS: [Tab, string][] = [
  ["steps", "Steps"],
  ["figures", "Figures"],
  ["retrospective", "Retrospective"],
];

/** What the Run panel says after the Steps: what is worth knowing about the Run, and what it changed. */
function RunNotes({ run: { model, run, workflow, changedSince, branch } }: { run: ReturnType<typeof useRun> }) {
  const { finished } = model;
  // An approval, a question, or anything of a Parallel Path says for itself, at the foot of the panel, why the Run waits.
  const wait = model.waits.flatMap((w) => resumable(w) ?? []).find((w) => !w.inPath);
  const stopped = wait?.pause;
  return (
    <>
      {changedSince && (
        <p role="status">
          The Workflow file has changed since this Run started. The graph shows the Workflow the Run used.
        </p>
      )}
      {workflow === null && (
        <p>The Workflow this Run used can't be read back from the Workspace, so its graph is not shown.</p>
      )}
      {stopped && (
        <p role="status" className="run-paused-note">
          Paused at {stopped.step}: {stopped.reason}
          {stopped.kind === "limit" && stopped.resetsAt && ` (the limit resets ${when(stopped.resetsAt)})`}
        </p>
      )}
      {run?.reference && <ReferenceRunNote run={run} />}
      {finished && run?.trial && (
        <p>This Run is a Trial of a Measurement. Its changes are kept with the Measurement.</p>
      )}
      {finished && !run?.trial && (
        <section aria-label="Run changes">
          {!branch.discarded && !!branch.diff && run?.branch && (
            <p>
              This Run's changes are on branch <code>{run.branch}</code>. Telemachus never merges it: merge it yourself
              with git.
            </p>
          )}
          {branch.discarded ? (
            <p>Branch discarded.</p>
          ) : (
            <details>
              <summary>Changes</summary>
              {branch.diff !== undefined && (
                <pre aria-label="Run diff">{branch.diff === "" ? "This Run changed no files." : branch.diff}</pre>
              )}
            </details>
          )}
          {branch.error && <Notice level="error">{branch.error}</Notice>}
          {!branch.discarded && branch.paths && <PathsKept paths={branch.paths} />}
        </section>
      )}
    </>
  );
}

/** What each Parallel Path changed, of a Run that ended before they joined: it is on branches of their own. */
export function PathsKept({ paths }: { paths: PathChanges[] }) {
  return (
    <>
      <p>
        This Run ended before its Parallel Paths joined, so what they changed is not on the Run's branch. It is on{" "}
        {paths.length === 1 ? "a branch of its own" : "a branch for each path"}, until you discard the Run's branch.
      </p>
      {paths.map(({ first, branch, worktree, onlyInWorktree, diff, error }) => (
        <div key={first}>
          <details>
            <summary>
              Changes of the path from {first}, on <code>{branch}</code>
            </summary>
            {diff !== undefined && <pre aria-label={`Diff of the path from ${first}`}>{diff}</pre>}
          </details>
          {onlyInWorktree && (
            <p>
              What it changed in {joined(onlyInWorktree)} is not on that branch, because git keeps no files of a
              repository in another. It is in <code>{worktree}</code>.
            </p>
          )}
          {error && <Notice level="error">{error}</Notice>}
        </div>
      ))}
    </>
  );
}

interface RunDetailsProps {
  runId: string;
  /** The Step whose wait is shown first, when several wait. */
  waitsAt?: string;
  /** The latest Step or visit picked: a new object each time, so the same one jumps again. */
  picked: PickedStep | null;
  onPick: (picked: PickedStep) => void;
}

/**
 * Run mode's Run details band: everything about the open Run in one place. Its timeline, and beside it the Run panel,
 * the figures or its Retrospectives. What is picked, here or on the graph, is shown in the Run panel or the figures.
 */
export const RunDetails = (props: RunDetailsProps) => <Details key={props.runId} {...props} />;

function Details({ runId, waitsAt, picked, onPick }: RunDetailsProps) {
  const followed = useRun(runId);
  const { model, run, workflow, actions, actionError } = followed;
  const [tab, setTab] = useState<Tab>("steps");
  // What waits on the Operator is in the Run panel. Adjusted while rendering, as for any state that follows a prop.
  const waiting = model.waits.map((w) => w.key);
  const [seen, setSeen] = useState(waiting);
  if (waiting.join() !== seen.join()) {
    setSeen(waiting);
    if (waiting.some((key) => !seen.includes(key))) setTab("steps");
  }
  // A Retrospective has no part for each Step, so what is picked while it is in view is shown in the Run panel.
  const [seenPick, setSeenPick] = useState(picked);
  if (picked !== seenPick) {
    setSeenPick(picked);
    if (picked && tab === "retrospective") setTab("steps");
  }
  const finished = !!model.finished;
  // Only the record tells a Trial, which has none.
  const mayHaveOne = !!run && !run.trial;
  const retrospectives = useRetrospectives(runId, mayHaveOne && finished);
  function showEvidence(event: number) {
    const sections = runFeed(model);
    const key = placeOfEvent(sections, event)?.key;
    const step = sections.find((s) => s.key === key)?.step;
    if (step) onPick({ step, key, event });
    else setTab("steps");
  }
  return (
    <div
      className="run-details"
      // Esc closes a band, and would take an answer that is being written with it.
      onKeyDown={(e) => e.key === "Escape" && e.target instanceof HTMLTextAreaElement && e.stopPropagation()}
    >
      <RunTimeline model={model} onPick={onPick} />
      <div className="run-details-side">
        <div className="run-details-tabs" role="group" aria-label="Show">
          {TABS.filter(([id]) => id !== "retrospective" || mayHaveOne).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {/* All stay rendered, so that what is half written is still there after a look at another. */}
        <div className="run-details-tab" hidden={tab !== "steps"}>
          <RunPanel
            model={model}
            picked={picked}
            shown={tab === "steps"}
            waitsAt={waitsAt}
            actions={actions}
            workflow={workflow}
            models={run?.models}
            imageUrl={(image) => api.runs.imageUrl(runId, image)}
          >
            <RunNotes run={followed} />
          </RunPanel>
        </div>
        <div className="run-details-tab" hidden={tab !== "figures"}>
          <RunFigures model={model} run={run} picked={picked} shown={tab === "figures"} />
        </div>
        {mayHaveOne && (
          <div className="run-details-tab" hidden={tab !== "retrospective"}>
            <RetrospectiveTab run={run} finished={finished} retrospectives={retrospectives} onEvidence={showEvidence} />
          </div>
        )}
        {/* Outside the tab, so that the end of a long wait is announced whichever is in view. */}
        <p role="status" className="visually-hidden">
          {retrospectives.shown?.said}
        </p>
      </div>
      {actionError &&
        (actionError.unusable ? (
          <UnusableModelProfiles problems={actionError.unusable} />
        ) : (
          <Notice level="error">{actionError.message}</Notice>
        ))}
    </div>
  );
}
