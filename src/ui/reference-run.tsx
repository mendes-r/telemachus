/**
 * A Reference Run in the Run view: its grade once it has ended, and the dialog to freeze it into a Benchmark Case or
 * discard it. Whatever the Run's model sees is the same as for any Run: this is only what the Designer sees.
 */
import { useState, type FormEvent } from "react";
import type { Grader, LabelGrade, RunRecord } from "../engine/index.js";
import { isWaitingToBeFrozen } from "../engine/run-state.js";
import { api } from "./api.js";
import { showInBenchmarkMode } from "./benchmark-view.js";
import { GraderFieldset } from "./grader-fields.js";
import { GRADER_KINDS, graderForm, graderOf } from "./grader-form.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { useRuns } from "./use-live-data.js";
import { Notice } from "./notice.js";

export const gradeText = (grade: number) => `${Math.round(grade * 100)}%`;

function FreezeDialog({ run, onClose }: { run: RunRecord; onClose(): void }) {
  const reference = run.reference!;
  const [form, setForm] = useState(() => graderForm(reference.grader));
  const [label, setLabel] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [acting, setBusy] = useState(false);
  // The engine refuses a change while the Run is graded: it would leave the Benchmark Case without its grade.
  const busy = acting || (!reference.graded && !reference.gradeError);
  const scored = reference.grader.type === "judge" && reference.grader.scale === "score";
  const labelGrade = (): LabelGrade | undefined =>
    label === "" ? undefined : label === "pass" || label === "fail" ? label : Number(label);

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      return true;
    } catch (e) {
      setFailure(failureOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function gradeAgain() {
    const grader = graderOf(form);
    if (!grader) return setFailure({ message: "Say what a good result is first." });
    await act(() => api.runs.setReferenceCriteria(run.id, grader));
  }
  async function freeze(event: FormEvent) {
    event.preventDefault();
    if (await act(() => api.runs.freezeReference(run.id, labelGrade()))) onClose();
  }

  return (
    <form aria-label="Freeze Reference Run" className="case-panel freeze-dialog" onSubmit={freeze}>
      {reference.graded ? (
        <section aria-label="Grade">
          <p>
            Graded <strong>{gradeText(reference.graded.grade)}</strong> by its criteria.
          </p>
          <details open>
            <summary>What the Grader said</summary>
            <pre>{reference.graded.reasoning}</pre>
          </details>
        </section>
      ) : (
        <p role="status">
          {reference.gradeError ? `It could not be graded: ${reference.gradeError}` : "It is being graded…"}
        </p>
      )}
      <GraderFieldset form={form} onChange={setForm} />
      <button type="button" disabled={busy} onClick={() => void gradeAgain()}>
        Grade again with these criteria
      </button>
      <label>
        Your grade (Calibration Label)
        {scored ? (
          <input
            type="number"
            min="0"
            max="1"
            step="any"
            placeholder="0 to 1"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        ) : (
          <select value={label} onChange={(e) => setLabel(e.target.value)}>
            <option value="">None</option>
            <option value="pass">Pass</option>
            <option value="fail">Fail</option>
          </select>
        )}
      </label>
      <p className="field-note">
        Freezing makes this Run a Benchmark Case. Discarding keeps the Run in the history, but it can no longer become
        one.
      </p>
      <div className="freeze-actions">
        <button type="submit" className="primary" disabled={busy}>
          Freeze
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(() => api.runs.discardReference(run.id)).then((ok) => ok && onClose())}
        >
          Discard
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {failure && <Notice level="error">{failure.message}</Notice>}
    </form>
  );
}

/** The criteria a Reference Run was frozen with, whole. */
const criteriaText = (grader: Grader) =>
  grader.type === "judge"
    ? grader.rubric
    : grader.type === "command"
      ? grader.run
      : `${grader.field} ${grader.pattern === undefined ? "equals" : "matches"} ${grader.pattern ?? grader.equals}`;

/** What a Reference Run says of itself in its Run view; nothing for any other Run. */
export function ReferenceRunNote({ run: seen }: { run: RunRecord }) {
  // The list is live: it carries the grade, which comes after the Run has ended.
  const run = useRuns().find((r) => r.id === seen.id) ?? seen;
  const [open, setOpen] = useState(false);
  const { reference } = run;
  if (!reference) return null;
  if (reference.state === "frozen")
    return (
      <section aria-label="Reference Run">
        <p role="status">
          Frozen as Benchmark Case <code>{reference.caseId}</code> of {run.workflowName}.
        </p>
        <p className="field-note">
          It was frozen with these criteria. The Benchmark Case's current criteria are changed in Benchmark mode.
        </p>
        <dl>
          <dt>{GRADER_KINDS[reference.grader.type].label}</dt>
          <dd>
            <pre>{criteriaText(reference.grader)}</pre>
          </dd>
        </dl>
        <button
          type="button"
          onClick={() =>
            showInBenchmarkMode({ kind: "benchmark", id: run.workflowId, editing: { case: reference.caseId! } })
          }
        >
          Open it in Benchmark mode
        </button>
      </section>
    );
  if (reference.state === "discarded")
    return (
      <section aria-label="Reference Run">
        <p role="status">Discarded: this Run is not kept as a Benchmark Case.</p>
      </section>
    );
  const over = isWaitingToBeFrozen(run);
  return (
    <section aria-label="Reference Run">
      <p role="status">
        {over
          ? reference.graded
            ? `Reference Run, graded ${gradeText(reference.graded.grade)}. Freeze it into a Benchmark Case, or discard it.`
            : reference.gradeError
              ? `Reference Run that could not be graded: ${reference.gradeError}`
              : "Reference Run, being graded…"
          : run.status === "cancelled"
            ? "A cancelled Reference Run is not graded and can't be frozen."
            : "Reference Run: it is graded when it ends, and then yours to freeze or discard."}
      </p>
      {over && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          Freeze or discard…
        </button>
      )}
      {over && open && <FreezeDialog run={run} onClose={() => setOpen(false)} />}
    </section>
  );
}
