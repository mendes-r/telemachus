/** The New Benchmark Run band: what to compare, how often, and the Grader check. */
import { useState, type FormEvent } from "react";
import type { BenchmarkCheck, BenchmarkSide, GuardrailName, WorkflowVersion } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { calibrationLines, estimateOf, LIMIT_NAMES, setupOf } from "./benchmark-report-model.js";
import { when } from "./format.js";
import { useFetched } from "./use-fetched.js";
import { useWorkflows } from "./use-live-data.js";

const sideOf = ({ workflowId, version }: BenchmarkSide) => ({ workflowId, version });

export const short = (commit: string) => commit.slice(0, 7);

/** One side of the comparison: a Workflow, and one of its Workflow Versions. */
function usePickedSide() {
  const workflows = useWorkflows();
  const [picked, setPicked] = useState({ workflowId: "", version: "" });
  const workflowId = picked.workflowId || workflows[0]?.id || "";
  const versions = useFetched<WorkflowVersion[]>(workflowId, () =>
    workflowId ? api.workflows.versions(workflowId) : Promise.resolve([]),
  );
  /** Empty while there is none to pick. */
  const version = picked.version || versions.value?.[0]?.commit || "";
  return { workflows, workflowId, version, versions, setPicked };
}

function SidePicker({ label, side }: { label: string; side: ReturnType<typeof usePickedSide> }) {
  const { workflows, workflowId, version, versions, setPicked } = side;
  return (
    <fieldset>
      <legend>{label}</legend>
      <label>
        {label} Workflow
        <select value={workflowId} onChange={(e) => setPicked({ workflowId: e.target.value, version: "" })}>
          {workflows.map((w) => (
            <option key={w.id} value={w.id}>
              {w.workflow?.name ?? w.id}
            </option>
          ))}
        </select>
      </label>
      <label>
        {label} Workflow Version
        <select value={version} onChange={(e) => setPicked({ workflowId, version: e.target.value })}>
          {versions.value?.map((v) => (
            <option key={v.commit} value={v.commit}>
              {short(v.commit)} {v.message} ({when(v.date)})
            </option>
          ))}
        </select>
      </label>
      {versions.value?.length === 0 && workflowId && (
        <p role="status">This Workflow has no Workflow Version. Commit it first.</p>
      )}
      {versions.error && <p role="alert">{versions.error}</p>}
    </fieldset>
  );
}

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
          <p>A Benchmark Run of these sides would be refused:</p>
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

export function NewBenchmarkRun({ onStarted }: { onStarted(id: string): void }) {
  const benchmarks = useFetched("benchmarks", api.benchmarks.list);
  const [chosen, setChosen] = useState("");
  const benchmark = benchmarks.value?.find((b) => b.id === chosen) ?? benchmarks.value?.[0];
  const baseline = usePickedSide();
  const candidate = usePickedSide();
  const [k, setK] = useState("5");
  /** In pairs out of 100: 10 is a margin of 0.1. */
  const [margin, setMargin] = useState("10");
  const [concurrency, setConcurrency] = useState("2");
  /** In USD; empty for none. */
  const [budget, setBudget] = useState("");
  const [keep, setKeep] = useState(false);
  const [unconfined, setUnconfined] = useState(false);
  const [collect, setCollect] = useState(false);
  /** Guardrail limits in percent, by name; an empty one is none. */
  const [limits, setLimits] = useState<Partial<Record<GuardrailName, string>>>({});
  const past = useFetched("performance", api.performance.get);
  /** Empty of judges while the Benchmark has no Judge Grader. */
  const calibration = useFetched(`calibration ${benchmark?.id}`, () =>
    benchmark ? api.benchmarks.calibration(benchmark.id) : Promise.resolve(undefined),
  );
  const judged = !!calibration.value?.judges.length;
  const [busy, setBusy] = useState<"checking" | "starting" | null>(null);
  /** The last check, and what was picked when it was asked for: it says nothing of another pick. */
  const [checked, setChecked] = useState<{ of: string; check: BenchmarkCheck } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const picked = JSON.stringify([benchmark?.id, sideOf(baseline), sideOf(candidate), unconfined]);
  const check = checked?.of === picked ? checked.check : null;

  /** A side is asked about once there is a version to pick, or once it is known that there is none. */
  const asked = (side: ReturnType<typeof usePickedSide>) =>
    side.workflowId && (side.version || side.versions.value) ? sideOf(side) : undefined;

  async function runCheck(id: string) {
    const sides = { baseline: asked(baseline), candidate: asked(candidate) };
    setChecked({ of: picked, check: await api.benchmarks.check(id, sides, unconfined) });
  }

  async function attempt(doing: "checking" | "starting", work: () => Promise<void>) {
    setBusy(doing);
    setFailure(null);
    try {
      await work();
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  /** The guardrail limits as shares, without the ones left empty. */
  const guardrails = () =>
    Object.fromEntries(Object.entries(limits).flatMap(([name, v]) => (v ? [[name, Number(v) / 100]] : [])));

  function start(event: FormEvent) {
    event.preventDefault();
    if (!benchmark) return;
    void attempt("starting", async () => {
      const { id } = await api.benchmarkRuns.start({
        benchmark: benchmark.id,
        baseline: sideOf(baseline),
        candidate: sideOf(candidate),
        k: Number(k),
        margin: Number(margin) / 100,
        concurrency: Number(concurrency),
        ...(budget === "" ? {} : { budget: Number(budget) }),
        keepTrialRepositories: keep,
        unconfined,
        ...(judged && collect ? { collectLabels: true } : {}),
        guardrails: guardrails(),
      });
      onStarted(id);
    });
  }

  return (
    <section aria-label="New Benchmark Run">
      {benchmarks.error && <p role="alert">{benchmarks.error}</p>}
      {benchmarks.value?.length === 0 ? (
        <p>No Benchmarks yet. Create one under Benchmarks, then commit it.</p>
      ) : (
        <form onSubmit={start}>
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
          <SidePicker label="Baseline" side={baseline} />
          <SidePicker label="Candidate" side={candidate} />
          <label>
            Trials per side per Benchmark Case (K)
            <input type="number" min={1} step={1} required value={k} onChange={(e) => setK(e.target.value)} />
          </label>
          <label>
            Margin, in pairs out of 100
            <input
              type="number"
              min={0}
              max={100}
              step="any"
              required
              value={margin}
              onChange={(e) => setMargin(e.target.value)}
            />
          </label>
          <p className="field-note">
            How many more pairs of Trials on the same Benchmark Case the candidate must win than lose, out of 100, to be
            better by the Margin.
          </p>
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
          <fieldset>
            <legend>Guardrails (optional)</legend>
            <p className="field-note">The most the candidate may cost or take above the baseline, in percent.</p>
            {(Object.keys(LIMIT_NAMES) as GuardrailName[]).map((name) => (
              <label key={name}>
                At most % more {LIMIT_NAMES[name]}
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={limits[name] ?? ""}
                  onChange={(e) => setLimits({ ...limits, [name]: e.target.value })}
                />
              </label>
            ))}
          </fieldset>
          <label>
            Budget, in USD (optional)
            <input type="number" min={0} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </label>
          <p className="field-note">
            Once more than this is spent, no more Trials start. It counts money and a subscription&apos;s API-equivalent
            estimate. It is refused when a Step&apos;s cost can&apos;t be counted.
          </p>
          <label>
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            Keep Trial repositories
          </label>
          <label>
            <input type="checkbox" checked={unconfined} onChange={(e) => setUnconfined(e.target.checked)} />
            Run unconfined
          </label>
          <p className="field-note">
            Trials and their Graders run in your operating system&apos;s sandbox, held to their Trial repository and to
            the hosts and environment variables the Benchmark lists. Unconfined, their shells, MCP servers and Graders
            can read this machine, use the network and see Telemachus&apos;s environment, and the Benchmark Run is
            marked so.
          </p>
          {calibration.error && <p role="alert">{calibration.error}</p>}
          {judged && (
            <fieldset>
              <legend>Judge calibration</legend>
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
                Runs the Trials however little the judge is calibrated, and gives no verdict. Label its results in the
                report, then commit the labels.
              </p>
            </fieldset>
          )}
          {benchmark && Number(k) >= 1 && (
            <>
              <p className="field-note">{setupOf(benchmark.cases.length, Number(k))}</p>
              {past.value && baseline.version && candidate.version && (
                <p className="field-note">
                  {estimateOf(
                    past.value,
                    { baseline: sideOf(baseline), candidate: sideOf(candidate) },
                    benchmark.cases.length * Number(k),
                  )}
                </p>
              )}
              {past.error && <p role="alert">{past.error}</p>}
            </>
          )}
          <button
            type="button"
            disabled={!!busy || !benchmark}
            onClick={() => void attempt("checking", () => runCheck(benchmark!.id))}
          >
            {busy === "checking" ? "Checking Graders…" : "Check Graders"}
          </button>{" "}
          <button type="submit" disabled={!!busy || !benchmark || !baseline.version || !candidate.version}>
            {busy === "starting" ? "Checking Graders and starting…" : "Start Benchmark Run"}
          </button>
          {check && <CheckResults check={check} />}
          {failure && <p role="alert">{failure}</p>}
        </form>
      )}
    </section>
  );
}
