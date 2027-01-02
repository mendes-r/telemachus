/**
 * The Measure sheet: one screen to start a Measurement of the open Workflow's Setup. The choices are on the left; on
 * the right, what would be run and anything that stops it, checked as the choices change.
 */
import { useEffect, useRef, useState } from "react";
import type { BenchmarkCheck } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { calibrationLines, estimateOfSetup, setupOf } from "./benchmark-report-model.js";
import { useFetched } from "./use-fetched.js";
import { Notice } from "./notice.js";

const casesText = (n: number) => `${n} ${n === 1 ? "Benchmark Case" : "Benchmark Cases"}`;

function CheckResults({ check }: { check: BenchmarkCheck }) {
  const unusable = check.cases.filter((c) => c.problems.length > 0);
  return (
    <>
      {check.unconfinable && (
        <Notice level="error">
          Trials can&apos;t be confined on this machine: tick Run unconfined to start. {check.unconfinable}
        </Notice>
      )}
      {check.mismatches.length > 0 && (
        <Notice level="error">
          <p>This Workflow can&apos;t be measured on this Benchmark:</p>
          <ul aria-label="Mismatches">
            {check.mismatches.map((mismatch) => (
              <li key={mismatch}>{mismatch}</li>
            ))}
          </ul>
        </Notice>
      )}
      {check.excluded.length > 0 && (
        <Notice level="info">
          <p>
            {check.excluded.length === 1 ? "1 Benchmark Case is" : `${check.excluded.length} Benchmark Cases are`} left
            out of this Measurement: this Workflow can&apos;t be given {check.excluded.length === 1 ? "its" : "their"}{" "}
            Run Inputs.
          </p>
          <ul aria-label="Excluded Benchmark Cases">
            {check.excluded.map((e) => (
              <li key={e.case}>
                {e.case}: {e.problems.join("; ")}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <details open={unusable.length > 0}>
        <summary>
          Graders: {unusable.length ? `${unusable.length} can't be used` : `${check.cases.length} checked`}
        </summary>
        <ul aria-label="Grader check" className="grader-check">
          {check.cases.map((c) => (
            <li key={c.case}>
              <strong>{c.case}</strong>: {c.problems.length > 0 ? "can't be used" : c.untried ? "not checked" : "ready"}
              {c.problems.map((problem) => (
                <Notice key={problem} level="error">
                  {problem}
                </Notice>
              ))}
              {c.untried ? (
                <p>Its Grader could only run unconfined. Tick Run unconfined to check it.</p>
              ) : c.unchecked ? (
                <p>Its Grader reads what a Trial leaves behind, so nothing is tried before the Trials run.</p>
              ) : (
                !c.referenced && <p>It has no reference solution, so nothing shows that it can be solved.</p>
              )}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

export function MeasureSheet({
  workflowId,
  dirty,
  onSave,
  onStarted,
  onClose,
}: {
  workflowId: string;
  /** The open Workflow has edits that are not saved: a Measurement measures only what is on disk. */
  dirty?: boolean;
  /** Saves the open Workflow, resolving to why it was refused, if it was. */
  onSave?(): Promise<string | undefined>;
  onStarted(runId: string): void;
  onClose(): void;
}) {
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  // The Workflow's own Benchmark: a Workflow has at most one.
  const benchmark = benchmarks.value?.find((b) => b.id === workflowId && b.cases.length > 0);
  const [k, setK] = useState("5");
  const [concurrency, setConcurrency] = useState("2");
  /** In USD; empty for none. */
  const [budget, setBudget] = useState("");
  const [keep, setKeep] = useState(false);
  const [unconfined, setUnconfined] = useState(false);
  const [collect, setCollect] = useState(false);
  const [unverified, setUnverified] = useState(false);
  /** The commit the Setup is read from; empty for the working copy. */
  const [commit, setCommit] = useState("");
  const commits = useFetched("commits", api.benchmarks.commits);
  const past = useFetched("performance", api.performance.get);
  const versions = useFetched(`versions ${workflowId}`, () => api.workflows.versions(workflowId));
  /** Empty of judges while the Benchmark has no Judge Grader. */
  const calibration = useFetched(`calibration ${benchmark?.id}`, () =>
    benchmark ? api.benchmarks.calibration(benchmark.id) : Promise.resolve(undefined),
  );
  const judged = !!calibration.value?.judges.length;
  const [checked, setChecked] = useState<{ of: string; check: BenchmarkCheck } | null>(null);
  const [checkFailed, setCheckFailed] = useState<{ of: string; message: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => sheet.current?.focus(), []);
  // Escape closes the sheet wherever focus is, unless a control inside took it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const picked = JSON.stringify([benchmark?.id, workflowId, unconfined, commit]);
  const check = checked?.of === picked ? checked.check : null;
  const checkFailure = checkFailed?.of === picked ? checkFailed.message : null;

  // The Graders are tried, and the Setup read, whenever what is measured on changes. It spends nothing.
  useEffect(() => {
    if (!benchmark || check) return;
    let current = true;
    api.benchmarks
      .check(benchmark.id, { workflowId, ...(commit ? { commit } : {}) }, unconfined)
      .then((result) => current && setChecked({ of: picked, check: result }))
      .catch((e) => current && setCheckFailed({ of: picked, message: errorMessage(e) }));
    return () => {
      current = false;
    };
    // `picked` says what the check is of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  const trials = Number(k) * (benchmark?.cases.length ?? 0);
  const uncommitted = check?.uncommitted ?? [];
  const valid = !!benchmark && Number(k) >= 1 && Number(concurrency) >= 1;

  async function start() {
    if (!benchmark) return;
    setStarting(true);
    setFailure(null);
    try {
      const refused = dirty && !commit && onSave ? await onSave() : undefined;
      if (refused) throw new Error(`The Workflow can't be saved, so it can't be measured: ${refused}`);
      const { id } = await api.measurements.measure({
        workflowId,
        ...(commit ? { commit } : {}),
        k: Number(k),
        concurrency: Number(concurrency),
        ...(budget === "" ? {} : { budget: Number(budget) }),
        keepTrialRepositories: keep,
        unconfined,
        ...(judged && collect ? { collectLabels: true } : {}),
        ...(judged && unverified ? { allowUnverifiedJudge: true } : {}),
      });
      onStarted(id);
    } catch (e) {
      setFailure(errorMessage(e));
      setStarting(false);
    }
  }

  return (
    <div ref={sheet} className="measure-sheet" role="dialog" aria-label="Measure" tabIndex={-1}>
      <header>
        <h2>Measure {workflowId}</h2>
        <button type="button" className="icon-only" aria-label="Close Measure" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      {benchmarks.error && <Notice level="error">{benchmarks.error}</Notice>}
      {benchmarks.value && !benchmark ? (
        <p role="status">
          This Workflow has no Benchmark Case yet. To make one, start a Run in Run mode as a Reference Run, and freeze
          it when it ends.
        </p>
      ) : (
        <form
          className="measure-columns"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <div className="measure-choices">
            <label>
              Setup from
              <select aria-label="Setup from" value={commit} onChange={(e) => setCommit(e.target.value)}>
                <option value="">Working copy</option>
                {commits.value?.map((c) => (
                  <option key={c.commit} value={c.commit}>
                    {c.commit.slice(0, 7)} {c.message}
                  </option>
                ))}
              </select>
              <small>
                What is measured: the Workflow, its skills and its Model Profiles, as the files are now or as a commit
                has them. The commit is not checked out.
              </small>
            </label>
            <label>
              Trials per Benchmark Case
              <input type="number" min={1} step={1} required value={k} onChange={(e) => setK(e.target.value)} />
            </label>
            <label>
              Budget, in USD (optional)
              <input type="number" min={0} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} />
              <small>
                No more Trials start once this is spent. Subscription use counts at its estimated API price. With a
                budget, the Measurement can&apos;t start if a Step&apos;s cost can&apos;t be counted.
              </small>
            </label>
            {judged && (
              <details>
                <summary>Judges</summary>
                {calibrationLines(calibration.value!).map((line) => (
                  <p key={line} className="field-note">
                    {line}
                  </p>
                ))}
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={collect}
                    disabled={unverified}
                    onChange={(e) => setCollect(e.target.checked)}
                  />
                  Only collect results to label
                </label>
                <p className="field-note">
                  Runs the Trials even when the judge has too few labels, or agrees with them too little, to measure
                  with. Label the results in the report to calibrate it.
                </p>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={unverified}
                    disabled={collect}
                    onChange={(e) => setUnverified(e.target.checked)}
                  />
                  Measure without requiring labels
                </label>
                <p className="field-note">
                  Measures even when the judge has too few labels, or agrees with them too little. The Measurement can
                  be compared, and it and its Comparisons are marked unverified judge.
                </p>
              </details>
            )}
            {calibration.error && <Notice level="error">{calibration.error}</Notice>}
            <details>
              <summary>Advanced</summary>
              <label>
                Trials at once
                <input
                  type="number"
                  min={1}
                  max={8}
                  step={1}
                  required
                  value={concurrency}
                  onChange={(e) => setConcurrency(e.target.value)}
                />
              </label>
              <label className="checkbox">
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                Keep Trial detail
              </label>
              <p className="field-note">
                Keeps each Trial&apos;s Run and Trial repository, to open from the report. Otherwise only a summary of
                each graded Trial is kept.
              </p>
              <label className="checkbox">
                <input type="checkbox" checked={unconfined} onChange={(e) => setUnconfined(e.target.checked)} />
                Run unconfined
              </label>
              <p className="field-note">
                Trial Confinement holds Trials and their Graders to their Trial repository and to the hosts and
                environment variables the Benchmark lists. Unconfined, they can read this machine, use the network and
                see Telemachus&apos;s environment, and the Measurement is marked so.
              </p>
            </details>
          </div>
          <section className="measure-summary" aria-label="What is measured">
            {benchmark && (
              <p className="measure-total">
                <strong>{trials} Trials</strong> · {k} on each of {casesText(benchmark.cases.length)}
              </p>
            )}
            {benchmark && Number(k) >= 1 && (
              <p className="field-note">
                {setupOf(benchmark.cases.length, Number(k))
                  .replace(/^\d+ Trials?\. /, "")
                  .replace("The smallest gain", "Compared later with a Measurement like it, the smallest gain")}
              </p>
            )}
            {past.value && versions.value && (
              <p className="field-note">
                {estimateOfSetup(past.value, { workflowId, version: versions.value[0]?.commit }, trials)}
              </p>
            )}
            {dirty && !commit && (
              <p role="status">This Workflow has unsaved edits. Starting saves them first, so they are measured.</p>
            )}
            {!commit && uncommitted.length > 0 && (
              <p role="status">
                These have uncommitted changes, which are measured too, so the Measurement is marked draft:{" "}
                {uncommitted.map((file, i) => (
                  <span key={file}>
                    {i > 0 && ", "}
                    <code>{file}</code>
                  </span>
                ))}
              </p>
            )}
            {benchmark && !check && !checkFailure && <p role="status">Checking Graders…</p>}
            {check && <CheckResults check={check} />}
            {checkFailure && <Notice level="error">{checkFailure}</Notice>}
            {failure && <Notice level="error">{failure}</Notice>}
            <div className="measure-buttons">
              <button type="button" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={!valid || starting}>
                {starting ? "Starting…" : dirty && !commit ? "Save and start" : "Start"}
              </button>
            </div>
          </section>
        </form>
      )}
    </div>
  );
}
