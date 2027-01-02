/** The Compare sheet: two stored Measurements of one Benchmark, set side by side later. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BenchmarkResult, GuardrailName, StoredComparison } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { LIMIT_NAMES } from "./benchmark-report-model.js";
import { baselinesFor, defaultPair, withCandidate, type Pair } from "./compare-pairing.js";
import { when } from "./format.js";
import { useFetched } from "./use-fetched.js";
import { Notice } from "./notice.js";
import { UNVERIFIED_JUDGE } from "./unverified-judge.js";

const labelOf = (r: BenchmarkResult) =>
  `${r.benchmark} · ${when(r.startedAt)} · ${r.workflowId} ${r.version ? r.version.slice(0, 7) : "draft"}${r.unverifiedJudge ? ` · ${UNVERIFIED_JUDGE}` : ""}`;

export interface CompareSheetProps {
  /** The open Workflow, whose results are offered. */
  workflowId: string | null;
  /** Measurements ticked in the Measurements band: with two, they are preselected. */
  preselected?: string[];
  /** A Comparison was made and kept. */
  onCompared(comparison: StoredComparison): void;
  onClose(): void;
}

export function CompareSheet({ workflowId, preselected, onCompared, onClose }: CompareSheetProps) {
  const [others, setOthers] = useState(false);
  const fetched = useFetched(`${others ? "*" : workflowId}`, () =>
    api.measurements.results(others ? undefined : (workflowId ?? undefined)),
  );
  const results = fetched.value;
  const [pair, setPair] = useState<Pair>({});
  const [chosen, setChosen] = useState(false);
  // Until the Designer picks, the newest and the previous are the pair.
  useEffect(() => {
    if (results && !chosen) setPair(defaultPair(results, preselected));
  }, [results, chosen, preselected]);
  const [margin, setMargin] = useState("10");
  const [limits, setLimits] = useState<Partial<Record<GuardrailName, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const sheet = useRef<HTMLFormElement>(null);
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

  const all = results ?? [];
  const candidate = all.find((r) => r.id === pair.candidate);
  const baselines = baselinesFor(all, candidate);
  const ready = Boolean(candidate && pair.baseline && baselines.some((r) => r.id === pair.baseline));
  /** Some two results can be paired: two of the same Benchmark. */
  const pairable = all.some((r) => baselinesFor(all, r).length > 0);

  function compare(event: FormEvent) {
    event.preventDefault();
    if (!ready || !pair.baseline || !pair.candidate) return;
    const guardrails = Object.fromEntries(
      Object.entries(limits).flatMap(([name, v]) => (v ? [[name, Number(v) / 100]] : [])),
    );
    setBusy(true);
    setError(undefined);
    api.measurements
      .compare({
        baseline: pair.baseline,
        candidate: pair.candidate,
        margin: Number(margin) / 100,
        ...(Object.keys(guardrails).length > 0 ? { guardrails } : {}),
      })
      .then((stored) => {
        onCompared(stored);
        onClose();
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }

  return (
    <form
      ref={sheet}
      className="measure-sheet compare-sheet"
      role="dialog"
      aria-label="Compare Measurements"
      tabIndex={-1}
      onSubmit={compare}
    >
      <header>
        <h2>Compare</h2>
        <button type="button" className="icon-only" aria-label="Close Compare" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      {fetched.error && <Notice level="error">{fetched.error}</Notice>}
      {results && !pairable && (
        <p className="field-note" role="status">
          {all.length === 0
            ? `No finished Measurement${others ? "" : " of this Workflow"} yet. Measure it, change it, and measure it again: then compare the two.`
            : `Only one Measurement of each Benchmark${others ? "" : " for this Workflow"} so far. Measure it again on the same Benchmark to compare the two.`}{" "}
          A Measurement made with Only collect results to label can&apos;t be compared.
        </p>
      )}
      {pairable && (
        <>
          <label>
            Candidate
            <select
              value={pair.candidate ?? ""}
              onChange={(e) => {
                setChosen(true);
                setPair(withCandidate(all, pair.baseline, e.target.value));
              }}
            >
              {all.map((r) => (
                <option key={r.id} value={r.id}>
                  {labelOf(r)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Baseline
            <select
              value={pair.baseline ?? ""}
              disabled={baselines.length === 0}
              onChange={(e) => {
                setChosen(true);
                setPair({ ...pair, baseline: e.target.value });
              }}
            >
              {baselines.map((r) => (
                <option key={r.id} value={r.id}>
                  {labelOf(r)}
                </option>
              ))}
            </select>
          </label>
          {candidate && baselines.length === 0 && (
            <p className="field-note" role="status">
              No other Measurement of {candidate.benchmark} to compare it with. Only Measurements of the same Benchmark
              can be compared.
            </p>
          )}
        </>
      )}
      <label className="inline-check">
        <input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />
        Include Measurements of other Workflows
      </label>
      {pairable && (
        <details>
          <summary>Advanced</summary>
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
            <small>
              The smallest gain worth having: how many more pairs of Trials the candidate must win than lose.
            </small>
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
          <p className="field-note">The Margin and Guardrails are kept with the Comparison.</p>
        </details>
      )}
      {error && <Notice level="error">{error}</Notice>}
      {pairable && (
        <button type="submit" className="primary" disabled={!ready || busy}>
          {busy ? "Comparing…" : "Compare"}
        </button>
      )}
    </form>
  );
}
