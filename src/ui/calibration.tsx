/** Calibration Labels in a Measurement's report: how far its judges are to be trusted, and labelling a result. */
import { useState, type FormEvent } from "react";
import type { Calibration, LabelGrade, TrialRecord } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { calibrationLines, labelledSoFar } from "./benchmark-report-model.js";
import { benchmarksChanged } from "./use-fetched.js";
import { Notice } from "./notice.js";

export function CalibrationSummary({ calibration, error }: { calibration?: Calibration; error?: string }) {
  return (
    <section aria-label="Calibration">
      <h3>Calibration</h3>
      {error && <Notice level="error">{error}</Notice>}
      {calibration && (
        <>
          {calibrationLines(calibration).map((line) => (
            <p key={line}>{line}</p>
          ))}
          <p>{labelledSoFar(calibration)}</p>
          <p className="field-note">
            Label a result under Every Trial: each label is saved to the Benchmark at once. κ is how far a judge agrees
            with your labels: 1 is full agreement, 0 is no better than chance.
          </p>
        </>
      )}
    </section>
  );
}

/** What a Trial's judges were shown, and the Designer's own grade of it. */
export function LabelTrial({
  runId,
  trial,
  calibration,
}: {
  runId: string;
  trial: TrialRecord;
  calibration?: Calibration;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [score, setScore] = useState("");
  const [labelled, setLabelled] = useState<LabelGrade | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = (work: () => Promise<void>) => {
    setFailure(null);
    void work().catch((e) => setFailure(errorMessage(e)));
  };
  const label = (grade: LabelGrade) =>
    attempt(async () => {
      await api.measurements.label(runId, trial, grade);
      setLabelled(grade);
      // The label is committed to the Benchmarks branch: the counts are read again.
      benchmarksChanged();
    });
  const scored = (event: FormEvent) => {
    event.preventDefault();
    label(Number(score));
  };

  return (
    <>
      {shown === null ? (
        <button
          type="button"
          onClick={() => attempt(async () => setShown((await api.measurements.shown(runId, trial)).shown))}
        >
          Label this result
        </button>
      ) : (
        <div role="group" aria-label="Your label">
          <pre>{shown}</pre>
          {calibration && <p className="field-note">{labelledSoFar(calibration)}</p>}
          {trial.judgeScale === "score" ? (
            <form onSubmit={scored}>
              <label>
                Your score, from 0 to 1
                <input
                  type="number"
                  min={0}
                  max={1}
                  step="any"
                  required
                  value={score}
                  onChange={(e) => setScore(e.target.value)}
                />
              </label>{" "}
              <button type="submit">Save label</button>
            </form>
          ) : (
            <p>
              <button type="button" onClick={() => label("pass")}>
                Pass
              </button>{" "}
              <button type="button" onClick={() => label("fail")}>
                Fail
              </button>
            </p>
          )}
        </div>
      )}
      {labelled !== null && <p role="status">Labelled {labelled}. Trials with the same result share one label.</p>}
      {failure && <Notice level="error">{failure}</Notice>}
    </>
  );
}
