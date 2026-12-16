/** The Measure sheet: three steps to start a Benchmark Run of the open Workflow's Setup. */
import { useEffect, useRef, useState } from "react";
import type { BenchmarkCheck } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { calibrationLines, estimateOfSetup, setupOf } from "./benchmark-report-model.js";
import { useFetched } from "./use-fetched.js";

const STEPS = ["Benchmark", "Effort", "Review"] as const;

function CheckResults({ check }: { check: BenchmarkCheck }) {
  return (
    <>
      {check.unconfinable && (
        <div role="alert">
          <p>Trials can&apos;t be confined on this machine, so a start needs Run unconfined. {check.unconfinable}</p>
        </div>
      )}
      {check.mismatches.length > 0 && (
        <div role="alert">
          <p>A Benchmark Run of this Setup would be refused:</p>
          <ul aria-label="Mismatches">
            {check.mismatches.map((mismatch) => (
              <li key={mismatch}>{mismatch}</li>
            ))}
          </ul>
        </div>
      )}
      <ul aria-label="Grader check" className="grader-check">
        {check.cases.map((c) => (
          <li key={c.case}>
            <strong>{c.case}</strong>: {c.problems.length > 0 ? "can't be used" : c.untried ? "not checked" : "ready"}
            {c.problems.map((problem) => (
              <p key={problem} role="alert">
                {problem}
              </p>
            ))}
            {c.untried ? (
              <p>Its Grader was not run: it could only run unconfined. Tick Run unconfined to check it.</p>
            ) : c.unchecked ? (
              <p>Its Grader reads what a Trial leaves behind, so nothing is tried before the Trials run.</p>
            ) : (
              !c.referenced && <p>Warning: without a reference, nothing shows that it can be solved.</p>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

export function MeasureWizard({
  workflowId,
  onStarted,
  onClose,
}: {
  workflowId: string;
  onStarted(runId: string): void;
  onClose(): void;
}) {
  const [step, setStep] = useState(0);
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  const [chosen, setChosen] = useState("");
  const benchmark = benchmarks.value?.find((b) => b.id === chosen) ?? benchmarks.value?.[0];
  const [k, setK] = useState("5");
  const [concurrency, setConcurrency] = useState("2");
  /** In USD; empty for none. */
  const [budget, setBudget] = useState("");
  const [keep, setKeep] = useState(false);
  const [unconfined, setUnconfined] = useState(false);
  const [collect, setCollect] = useState(false);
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

  const picked = JSON.stringify([benchmark?.id, workflowId, unconfined]);
  const check = checked?.of === picked ? checked.check : null;
  const checkFailure = checkFailed?.of === picked ? checkFailed.message : null;
  const reviewing = step === STEPS.length - 1;

  // Reviewing asks the Benchmark what of the Setup is not committed, and tries its Graders.
  useEffect(() => {
    if (!reviewing || !benchmark || check) return;
    let current = true;
    api.benchmarks
      .check(benchmark.id, { setup: { workflowId } }, unconfined)
      .then((result) => current && setChecked({ of: picked, check: result }))
      .catch((e) => current && setCheckFailed({ of: picked, message: errorMessage(e) }));
    return () => {
      current = false;
    };
    // `picked` says what the check is of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewing, picked]);

  const trials = Number(k) * (benchmark?.cases.length ?? 0);
  const uncommitted = check?.uncommitted.setup ?? [];
  const stepValid = step === 0 ? !!benchmark : step === 1 ? Number(k) >= 1 && Number(concurrency) >= 1 : true;

  async function start() {
    if (!benchmark) return;
    setStarting(true);
    setFailure(null);
    try {
      const { id } = await api.benchmarkRuns.measure({
        benchmark: benchmark.id,
        workflowId,
        k: Number(k),
        concurrency: Number(concurrency),
        ...(budget === "" ? {} : { budget: Number(budget) }),
        keepTrialRepositories: keep,
        unconfined,
        ...(judged && collect ? { collectLabels: true } : {}),
      });
      onStarted(id);
    } catch (e) {
      setFailure(errorMessage(e));
      setStarting(false);
    }
  }

  return (
    <div
      ref={sheet}
      className="measure-sheet"
      role="dialog"
      aria-label="Measure"
      tabIndex={-1}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <ol className="measure-steps" aria-label="Steps of measuring">
        {STEPS.map((name, i) => (
          <li key={name} aria-current={i === step ? "step" : undefined}>
            {name}
          </li>
        ))}
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!reviewing) setStep(step + 1);
          else void start();
        }}
      >
        {benchmarks.error && <p role="alert">{benchmarks.error}</p>}
        {step === 0 &&
          (benchmarks.value?.length === 0 ? (
            <p>No Benchmarks yet. Create one under Benchmarks, then commit it.</p>
          ) : (
            <>
              <label>
                Benchmark
                <select value={benchmark?.id ?? ""} onChange={(e) => setChosen(e.target.value)}>
                  {benchmarks.value?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.cases.length} {b.cases.length === 1 ? "Benchmark Case" : "Benchmark Cases"})
                    </option>
                  ))}
                </select>
              </label>
              <p className="field-note">The open Workflow is measured as its files are now, committed or not.</p>
              {!!benchmark?.uncommitted.length && (
                <div role="status">
                  <p>Commit these files before starting:</p>
                  <ul>
                    {benchmark.uncommitted.map((file) => (
                      <li key={file}>
                        <code>{file}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ))}
        {step === 1 && (
          <>
            <label>
              Trials per Benchmark Case
              <input type="number" min={1} step={1} required value={k} onChange={(e) => setK(e.target.value)} />
            </label>
            <label>
              Budget, in USD (optional)
              <input type="number" min={0} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} />
            </label>
            <p className="field-note">
              Once more than this is spent, no more Trials start. It counts money and a subscription&apos;s
              API-equivalent estimate. It is refused when a Step&apos;s cost can&apos;t be counted.
            </p>
            <details>
              <summary>Judge Panel</summary>
              {calibration.error && <p role="alert">{calibration.error}</p>}
              {judged ? (
                <>
                  {calibrationLines(calibration.value!).map((line) => (
                    <p key={line} className="field-note">
                      {line}
                    </p>
                  ))}
                  <label>
                    <input type="checkbox" checked={collect} onChange={(e) => setCollect(e.target.checked)} />
                    Only collect results to label
                  </label>
                  <p className="field-note">
                    Runs the Trials however little the judge is calibrated, and gives no verdict. Label its results in
                    the report, then commit the labels.
                  </p>
                </>
              ) : (
                <p className="field-note">This Benchmark has no Judge Grader.</p>
              )}
            </details>
            <details>
              <summary>More</summary>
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
              <label>
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                Keep Trial repositories
              </label>
              <label>
                <input type="checkbox" checked={unconfined} onChange={(e) => setUnconfined(e.target.checked)} />
                Run unconfined
              </label>
              <p className="field-note">
                Trial Confinement holds Trials and their Graders to their Trial repository and to the hosts and
                environment variables the Benchmark lists. Unconfined, their shells, MCP servers and Graders can read
                this machine, use the network and see Telemachus&apos;s environment, and the Benchmark Run is marked so.
              </p>
            </details>
          </>
        )}
        {reviewing && benchmark && (
          <>
            <dl className="measure-summary">
              <dt>Workflow</dt>
              <dd>{workflowId}</dd>
              <dt>Benchmark</dt>
              <dd>{benchmark.name}</dd>
              <dt>Trials</dt>
              <dd>
                {k} per Benchmark Case, {trials} in all
              </dd>
            </dl>
            <p className="field-note">
              Compared later with a run of the same Benchmark and Trials:{" "}
              {setupOf(benchmark.cases.length, Number(k)).replace(/^\d+ Trials?\. /, "")}
            </p>
            {past.value && versions.value && (
              <p className="field-note">
                {estimateOfSetup(past.value, { workflowId, version: versions.value[0]?.commit }, trials)}
              </p>
            )}
            {uncommitted.length > 0 && (
              <div role="status">
                <p>
                  This Setup has changes that are not committed, so its Benchmark Run is marked draft. It is measured as
                  the files are now:
                </p>
                <ul>
                  {uncommitted.map((file) => (
                    <li key={file}>
                      <code>{file}</code>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!check && !checkFailure && <p role="status">Checking Graders…</p>}
            {check && <CheckResults check={check} />}
            {checkFailure && <p role="alert">{checkFailure}</p>}
            {failure && <p role="alert">{failure}</p>}
          </>
        )}
        <div className="measure-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={step === 0 || starting} onClick={() => setStep(step - 1)}>
            Back
          </button>
          {reviewing ? (
            <button type="submit" disabled={starting || !benchmark}>
              {starting ? "Starting…" : "Start"}
            </button>
          ) : (
            <button type="submit" disabled={!stepValid}>
              Next
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
