import { useCallback, useEffect, useRef, useState } from "react";
import { ActionBar, ActionCircle } from "./action-bar.js";
import { useBandSize } from "./band-size.js";
import { Dock } from "./dock.js";
import { WorkflowCanvas } from "./editor/canvas.js";
import { withLayout } from "./editor/geometry.js";
import { approvalsLabel } from "./mode-toggle.js";
import { failureOf, OpenSettingsButton, UnusableModelProfiles, type Failure } from "./model-profile-refusal.js";
import { Notice } from "./notice.js";
import { RunDetails } from "./run-details.js";
import { WorkflowProblems } from "./workflow-problems.js";
import type { PickedStep } from "./run-panel.js";
import { RunView } from "./run-view.js";
import type { PendingApproval, RunRecord, WorkflowEntry } from "../engine/index.js";
import { isFinished, isWaitingToBeFrozen } from "../engine/run-state.js";
import type { Workflow } from "../engine/workflow-schema.js";
import { api, errorMessage } from "./api.js";
import { GraderFieldset } from "./grader-fields.js";
import { graderForm, graderOf } from "./grader-form.js";
import { typedInputs } from "./run-inputs.js";
import { when } from "./format.js";
import { allParallelPaths } from "../engine/parallel-paths.js";
import { useFetched } from "./use-fetched.js";
import { useLoadedRuns, useLoadedWorkflows } from "./use-live-data.js";
import { onWorkflowChosen } from "./workflow-switcher.js";

/**
 * The green triangle beside the Workflow's name. It starts the Run at once, or first asks, under the name, for the Run
 * Inputs the Workflow declares, and whether the Run is a Reference Run, with the criteria its result is graded by.
 */
function useStartRun(entry: WorkflowEntry | undefined, onStarted: (id: string) => void) {
  const decls = entry?.workflow?.inputs ?? [];
  const [asking, setAsking] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  // A Reference Run: its criteria are asked for, and written before the Run starts.
  const [reference, setReference] = useState(false);
  const [criteria, setCriteria] = useState(graderForm());
  // Why the last start failed, and of which Workflow: another one doesn't show it.
  const [failure, setFailure] = useState<(Failure & { id: string }) | null>(null);
  // A start takes a moment, and a second press would start a second Run.
  const [starting, setStarting] = useState(false);
  const open = !!entry && asking === entry.id;
  const error = failure && failure.id === entry?.id ? failure : null;
  // A judge Grader needs one of the Benchmark's judges. Until they are known, nothing is held back; a Benchmark that
  // can't be read names none.
  const judges = useFetched(entry ? `judges:${entry.id}` : "", () =>
    entry ? api.benchmarks.get(entry.id).then((b) => b.judges ?? []) : Promise.resolve(undefined),
  );
  const noJudge = !!entry && (judges.error !== undefined || judges.value?.length === 0);

  async function start() {
    if (starting) return;
    setStarting(true);
    try {
      const grader = reference ? graderOf(criteria) : undefined;
      if (reference && !grader) {
        setFailure({ id: entry!.id, message: "Say what a good result is, or switch Reference Run off." });
        setStarting(false);
        return;
      }
      const { id } = await api.runs.start(entry!.id, typedInputs(decls, values), grader && { grader });
      setAsking(null);
      setFailure(null);
      onStarted(id);
    } catch (e) {
      setFailure({ id: entry!.id, ...failureOf(e) });
    }
    setStarting(false);
  }

  function press() {
    setFailure(null);
    if (decls.length === 0) return void start();
    setValues({});
    setReference(false);
    setAsking(open ? null : entry!.id);
  }

  /** The same sheet, with the Reference Run switch on: how a Workflow with no Run Inputs is made one. */
  function pressReference() {
    setFailure(null);
    setValues({});
    setReference(true);
    setAsking(open ? null : entry!.id);
  }

  const form = open && (
    <div className="start-popup" onKeyDown={(e) => e.key === "Escape" && setAsking(null)}>
      {open && (
        <form
          aria-label={decls.length > 0 ? "Run Inputs" : "Reference Run"}
          className="reference-start"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          {decls.map((d, i) => (
            <label key={d.name}>
              <span>
                {d.name}
                {d.required ? " *" : ""}
              </span>
              {d.type === "boolean" ? (
                <input
                  type="checkbox"
                  autoFocus={i === 0}
                  onChange={(e) => setValues({ ...values, [d.name]: e.target.checked })}
                />
              ) : (
                <input
                  type={d.type === "number" ? "number" : "text"}
                  step="any"
                  autoFocus={i === 0}
                  required={d.required}
                  onChange={(e) => setValues({ ...values, [d.name]: e.target.value })}
                />
              )}
              {d.description && <small>{d.description}</small>}
            </label>
          ))}
          <label className="checkbox">
            <input type="checkbox" checked={reference} onChange={(e) => setReference(e.target.checked)} />
            Reference Run
          </label>
          {reference && (
            <>
              <p className="field-note">
                When it ends it is graded by these criteria, and you can freeze it into a Benchmark Case. It runs like
                any other Run.
              </p>
              {entry?.workflow && allParallelPaths(entry.workflow).length > 0 && (
                <Notice level="warning">
                  This Workflow starts Parallel Paths, which a Measurement can't run yet. You can still freeze this Run
                  into a Benchmark Case, and measure a version of the Workflow without them on it.
                </Notice>
              )}
              {noJudge && (
                <Notice level="warning">
                  This Benchmark names no judge, so a judge Grader can't grade this Run. Name one under Settings in
                  Benchmark mode.
                </Notice>
              )}
              <GraderFieldset form={criteria} onChange={setCriteria} noJudge={noJudge} />
            </>
          )}
          <button type="submit" disabled={starting}>
            {starting ? "Starting…" : "Start Run"}
          </button>
        </form>
      )}
    </div>
  );
  // A failed start is shown in the page's flow, at the top of the Run view, so that it is in view without scrolling.
  const notice =
    error &&
    (error.unusable ? (
      <UnusableModelProfiles problems={error.unusable} />
    ) : (
      <Notice level="error" onDismiss={() => setFailure(null)}>
        {error.message}
      </Notice>
    ));
  return { press, pressReference, form, notice, starting };
}

/** The Run history, with a way to take a finished Run out of it. */
export function History({
  runs,
  openId,
  onOpen,
  onDeleted,
}: {
  /** Undefined until the history has arrived. */
  runs: RunRecord[] | undefined;
  openId: string | null;
  onOpen: (id: string) => void;
  onDeleted: (id: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function remove(id: string) {
    try {
      await api.runs.remove(id);
      setError(null);
      onDeleted(id);
    } catch (e) {
      setError(errorMessage(e));
    }
    setConfirming(null);
  }
  return (
    <section aria-label="Run history">
      <h3>Run history</h3>
      {!runs?.length && (
        <p className="field-note" role="status">
          {runs ? "No Runs yet." : "Loading Runs…"}
        </p>
      )}
      {error && (
        <Notice level="error" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <ul className="run-history">
        {runs?.map((r) => (
          <li key={r.id}>
            <div className="run-history-row">
              <button
                type="button"
                className="run-history-open"
                aria-current={r.id === openId}
                onClick={() => onOpen(r.id)}
              >
                <strong>{r.workflowName}</strong>
                <small>
                  {when(r.startedAt)} ·{" "}
                  <span className="run-status" data-status={r.status}>
                    {r.status}
                  </span>
                  {r.reference && r.reference.state !== "discarded" && (
                    <>
                      {" · "}Reference Run{r.reference.state === "frozen" ? ", frozen" : ""}
                    </>
                  )}
                </small>
              </button>
              {isFinished(r.status) && (
                <button
                  type="button"
                  className="icon-only run-history-delete"
                  aria-label={`Delete ${r.workflowName} Run of ${when(r.startedAt)}`}
                  title="Delete from history"
                  onClick={() => setConfirming(r.id)}
                >
                  {DeleteIcon}
                </button>
              )}
            </div>

            {confirming === r.id && (
              <div
                className="run-history-confirm"
                role="group"
                aria-label="Confirm delete"
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  setConfirming(null);
                }}
              >
                <span>
                  {isWaitingToBeFrozen(r)
                    ? "This Reference Run isn't frozen yet: once deleted, it can't become a Benchmark Case. Delete it from history?"
                    : "Delete this Run from history?"}
                  {r.branch && !r.discarded ? ` Its branch ${r.branch} is kept.` : ""}
                </span>
                <button type="button" className="danger" onClick={() => void remove(r.id)}>
                  Delete
                </button>
                <button type="button" autoFocus onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const svgIcon = (path: string) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={path} />
  </svg>
);
const StartIcon = svgIcon("M7 4l13 8-13 8z");
const DeleteIcon = svgIcon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13");
const RunsIcon = svgIcon("M4 6h16M4 12h16M4 18h16");
const DetailsIcon = svgIcon("M4 20V10M10 20V4M16 20v-8M22 20H2");

type RunBand = "runs" | "details";

/** Run mode: start Runs, and follow and review them, in the same dock as Builder mode. */
export function RunMode({
  approvals,
  openWorkflowId = null,
  openLayout,
  openRunId = null,
}: {
  approvals: PendingApproval[];
  /** The Workflow open in Builder mode, already selected here. */
  openWorkflowId?: string | null;
  /** Where Builder mode has its Steps, saved or not. Positions have no effect on Runs. */
  openLayout?: Workflow["layout"];
  /** A Run to show at once, such as a Trial opened from Benchmark mode. */
  openRunId?: string | null;
}) {
  const loadedWorkflows = useLoadedWorkflows();
  const workflows = loadedWorkflows ?? [];
  const history = useLoadedRuns();
  // The Workflow open is the one shared by every mode.
  const selected = openWorkflowId;
  // `nth` counts the openings, so a Run opened again is read afresh: a finished one then shows all its details.
  const [opened, setOpened] = useState<{
    id: string;
    nth: number;
    waitsAt?: string;
    picked?: PickedStep | null;
  } | null>(openRunId ? { id: openRunId, nth: 1 } : null);
  const [band, setBand] = useState<RunBand | null>(openRunId ? "details" : null);
  const size = useBandSize("run", band);
  /** What the open Run was last known to wait on the Operator for, by key. */
  const known = useRef<string[]>([]);
  /** Shows a Run: its graph, and everything about it in the Run details band. `waitsAt` is the Step to decide first. */
  const open = (id: string, waitsAt?: string) => {
    known.current = [];
    setOpened((o) => ({ id, nth: (o?.nth ?? 0) + 1, waitsAt }));
    setBand("details");
  };
  const pick = (picked: PickedStep | null) => {
    setOpened((o) => o && { ...o, picked });
    if (picked) setBand("details");
  };
  /** How many Steps of the open Run wait on the Operator. */
  const [waitsOnYou, setWaitsOnYou] = useState(0);
  // Something new to answer, approve or resume opens the band, at that rather than at what was picked before.
  const onWaiting = useCallback((waiting: string[]) => {
    setWaitsOnYou(waiting.length);
    const more = waiting.some((key) => !known.current.includes(key));
    known.current = waiting;
    if (!more) return;
    setOpened((o) => o && { ...o, picked: null });
    setBand("details");
  }, []);
  const entry = workflows.find((w) => w.id === selected);
  const shown = entry?.workflow && withLayout(entry.workflow, entry.id === openWorkflowId ? openLayout : undefined);

  const start = useStartRun(entry?.valid ? entry : undefined, open);
  const modelProfileProblem = entry?.issues?.some(
    (i) => i.rule === "unusable-model-profile" || i.rule === "unknown-model-profile",
  );

  // A Workflow chosen in the switcher, the open one too: back to the Workflow itself, where its start button is.
  useEffect(() => onWorkflowChosen(() => setOpened(null)), []);

  const waiting = (history ?? []).filter(isWaitingToBeFrozen);
  const runsPanel = (
    <>
      {waiting.length > 0 && (
        <section aria-label="Reference Runs waiting" className="pinned">
          <h3>Reference Runs waiting</h3>
          <ul className="run-approvals">
            {waiting.map((r) => (
              <li key={r.id}>
                <button onClick={() => open(r.id)}>
                  {r.workflowName}: freeze or discard
                  <small>
                    Started {when(r.startedAt)}
                    {r.reference?.graded ? ` · graded ${Math.round(r.reference.graded.grade * 100)}%` : ""}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {approvals.length > 0 && (
        <section aria-label="Pending approvals" className="pinned">
          <h3>Pending approvals</h3>
          <ul className="run-approvals">
            {approvals.map((a) => (
              <li key={`${a.runId}:${a.step}`}>
                <button onClick={() => open(a.runId, a.step)}>
                  {a.workflowName}: approve {a.step}
                  <small>Started {when(a.startedAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <History
        runs={history}
        openId={opened?.id ?? null}
        onOpen={open}
        onDeleted={(id) => setOpened((o) => (o?.id === id ? null : o))}
      />
    </>
  );

  return (
    <div className="dock-layout">
      <Dock
        bands={[
          {
            id: "runs",
            label: "Runs",
            icon: RunsIcon,
            badge: approvals.length,
            badgeLabel: approvalsLabel(approvals.length),
            panel: runsPanel,
          },
          {
            id: "details",
            label: "Run details",
            icon: DetailsIcon,
            badge: opened ? waitsOnYou : 0,
            badgeLabel: "waiting for you",
            panel: opened ? (
              <RunDetails
                key={opened.nth}
                runId={opened.id}
                waitsAt={opened.waitsAt}
                picked={opened.picked ?? null}
                onPick={pick}
              />
            ) : (
              <p>Start a Run, or open one from Runs, to follow it here.</p>
            ),
          },
        ]}
        openId={band}
        onChange={setBand}
        size={size}
      />
      {/* Builder mode has one band more. Keeping its width means the graph does not move on a mode switch. */}
      <div className={band ? "dock-spare closed" : "dock-spare"} aria-hidden="true" />
      <div className="dock-content">
        {opened ? (
          <RunView
            key={opened.nth}
            runId={opened.id}
            openWorkflowId={openWorkflowId}
            openLayout={openLayout}
            picked={opened.picked ?? null}
            onPick={pick}
            onWaiting={onWaiting}
          />
        ) : (
          <section aria-label="Run view">
            {entry && shown && <WorkflowCanvas key={entry.id} workflow={shown} readOnly />}
            {entry && !entry.valid && (
              <WorkflowProblems
                key={entry.id}
                defaultOpen={!entry.workflow}
                problems={entry.issues ?? (entry.problems ?? []).map((message) => ({ message }))}
                heading={
                  entry.workflow
                    ? "this Workflow can't run until they are fixed in Builder mode"
                    : "this file can't be shown or run"
                }
                action={modelProfileProblem && <OpenSettingsButton />}
              />
            )}
            {start.notice}
            <ActionBar label="Run actions" title={shown?.name}>
              {entry?.valid ? (
                <>
                  <ActionCircle
                    className="start"
                    label="Start Run"
                    icon={StartIcon}
                    onClick={start.press}
                    disabled={start.starting}
                  />
                  <button type="button" onClick={start.pressReference} disabled={start.starting}>
                    Start as Reference Run
                  </button>
                </>
              ) : null}
            </ActionBar>
            {start.form}
          </section>
        )}
      </div>
    </div>
  );
}
