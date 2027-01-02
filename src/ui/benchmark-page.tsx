/**
 * A Workflow's Benchmark Cases in Benchmark mode's Benchmark Cases band: a list when the band is narrow, a table when it
 * takes the full width, and one Case open in place of either. A Case is made by freezing a Reference Run in Run mode.
 * Every change is one commit on the branch `telemachus/benchmarks`.
 */
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { BenchmarkCaseDraft, BenchmarkDraft, Grader } from "../engine/index.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { api } from "./api.js";
import { GraderFieldset } from "./grader-fields.js";
import { criteriaSummary, graderForm, graderOf, GRADER_KINDS } from "./grader-form.js";
import { gradeText } from "./reference-run.js";
import { UnverifiedJudge } from "./unverified-judge.js";
import { failureOf, type Failure } from "./model-profile-refusal.js";
import { caseRunRows } from "./benchmark-case-model.js";
import { when } from "./format.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";
import { useMeasurements } from "./use-live-data.js";
import { Notice } from "./notice.js";

const casesText = (n: number) => `${n} ${n === 1 ? "Benchmark Case" : "Benchmark Cases"}`;
const filesText = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Asks before deleting, in place of the button that deletes. */
function ConfirmDelete({
  label,
  question,
  onDelete,
}: {
  /** The button's text, and the name of the group that asks. */
  label: string;
  question: string;
  onDelete(): Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      {confirming ? (
        <span
          role="group"
          aria-label={`Confirm ${label.toLowerCase()}`}
          className="confirm-delete"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            setConfirming(false);
          }}
        >
          <span>{question}</span>
          <button
            type="button"
            className="danger"
            onClick={() =>
              void onDelete().catch((e) => {
                setConfirming(false);
                setError(failureOf(e).message);
              })
            }
          >
            Delete
          </button>
          <button type="button" autoFocus onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" className="quiet-danger" onClick={() => setConfirming(true)}>
          {label}
        </button>
      )}
      {error && <Notice level="error">{error}</Notice>}
    </>
  );
}

/** What a Case starts from, in a few words. */
const startOf = (found: BenchmarkCaseDraft) => (found.commit ? <code>{found.commit.slice(0, 7)}</code> : "–");

/** One line of how a Case is graded, cut short by the layout, whole as a tooltip. */
function Criteria({ grader }: { grader: Grader }) {
  const text = criteriaSummary(grader);
  return (
    <small className="case-criteria" title={text}>
      {text}
    </small>
  );
}

function CaseRow({ found, onEdit }: { found: BenchmarkCaseDraft; onEdit(): void }) {
  const ready = found.problems.length === 0 && !found.unavailable;
  const reference = found.referenceRun;
  return (
    <tr aria-label={`Benchmark Case ${found.id}`}>
      <th scope="row">
        <button type="button" className="link" onClick={onEdit}>
          {found.id}
        </button>
      </th>
      <td>{startOf(found)}</td>
      <td>
        {found.grader ? GRADER_KINDS[found.grader.type].label : "–"}
        {found.grader && <Criteria grader={found.grader} />}
        {found.hidden.length > 0 && <small>{filesText(found.hidden.length, "hidden file")}</small>}
        {found.reference && <small>with a reference solution</small>}
      </td>
      <td>
        {reference?.grade === undefined ? "–" : gradeText(reference.grade)}
        {reference?.label !== undefined && <small>you graded it {String(reference.label)}</small>}
      </td>
      <td>
        <span className="case-state" data-ready={ready}>
          {ready
            ? "Ready"
            : found.unavailable
              ? "Unavailable"
              : found.unreadable
                ? `Can't be read: fix cases/${found.id}.yaml on telemachus/benchmarks by hand`
                : "Needs work"}
        </span>
        {found.unavailable && <small>its start commit is not on this machine: fetch it, then measure</small>}
        {found.referenceResult === "not-on-this-machine" && <small>reference result not on this machine</small>}
        {found.problems.map((problem) => (
          <small key={problem}>{problem}</small>
        ))}
      </td>
    </tr>
  );
}

/** Whether a Case can be measured, or what it still needs, in a few words. */
const stateText = (found: BenchmarkCaseDraft) =>
  found.problems.length === 0 && !found.unavailable
    ? "Ready"
    : found.unavailable
      ? "Unavailable"
      : found.unreadable
        ? "Can't be read"
        : "Needs work";

export function BenchmarkCases({
  benchmark,
  name,
  inputs,
  wide,
  onEdit,
  onDeleted,
}: {
  benchmark: BenchmarkDraft;
  /** Its Workflow's name. */
  name: string;
  /** Its Workflow's Run Inputs, which are the Benchmark's. */
  inputs: RunInputDecl[];
  /** The band has room for a table, with every column. */
  wide: boolean;
  /** Opens a Case, in place of the list. */
  onEdit(caseId: string): void;
  /** The Benchmark was deleted. */
  onDeleted(): void;
}) {
  const { cases } = benchmark;
  const needWork = cases.filter((c) => c.problems.length > 0).length;
  return (
    <article className="benchmark-cases" aria-label={`Benchmark of ${name}`}>
      <p className="field-note">
        {casesText(cases.length)}
        {needWork > 0 && ` · ${needWork} ${needWork === 1 ? "needs" : "need"} work`}
        {wide && (
          <>
            {" "}
            · Run Inputs, the Workflow&apos;s:{" "}
            {inputs.length === 0 ? "none" : inputs.map((i) => `${i.name} (${i.type})`).join(", ")}
          </>
        )}
      </p>
      {cases.length === 0 ? (
        <p className="field-note" role="status">
          No Benchmark Cases yet. A Benchmark Case is made from a Reference Run: in Run mode, switch on{" "}
          <em>Reference Run</em> when you start a Run, write what a good result is, and freeze the Run when it ends.
        </p>
      ) : wide ? (
        <table className="case-table">
          <thead>
            <tr>
              <th scope="col">Benchmark Case</th>
              <th scope="col">Starts from</th>
              <th scope="col">Grader</th>
              <th scope="col">Reference Run</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {cases.map((found) => (
              <CaseRow key={found.id} found={found} onEdit={() => onEdit(found.id)} />
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="band-list">
          {cases.map((found) => (
            <li key={found.id} aria-label={`Benchmark Case ${found.id}`}>
              <button type="button" onClick={() => onEdit(found.id)}>
                <strong>{found.id}</strong>
                <small>
                  {found.grader ? GRADER_KINDS[found.grader.type].label : "No Grader"} ·{" "}
                  <span className="case-state" data-ready={found.problems.length === 0 && !found.unavailable}>
                    {stateText(found)}
                  </span>
                </small>
                {found.grader && <Criteria grader={found.grader} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="field-note">
        Kept on the branch <code>telemachus/benchmarks</code>: saving a change here makes one commit there, and your
        working copy is not touched.
      </p>
      <p className="page-footer">
        <ConfirmDelete
          label="Delete Benchmark"
          question={`Delete the Benchmark of ${name}, with its Benchmark Cases, Calibration Labels and Measurement summaries?`}
          onDelete={async () => {
            await api.benchmarks.remove(benchmark.id);
            benchmarksChanged();
            onDeleted();
          }}
        />
      </p>
    </article>
  );
}

/** What a Case's Reference Run left, to read beside the Measurements: never the baseline of a Comparison. */
function ReferenceResult({ found }: { found: BenchmarkCaseDraft }) {
  const reference = found.referenceRun;
  if (!reference) return null;
  const m = reference.measurements;
  return (
    <section aria-label="Reference Run">
      <h3>Reference Run</h3>
      <p className="field-note">One Run, kept as a reference. A verdict never rests on it.</p>
      <dl>
        {reference.grade !== undefined && (
          <>
            <dt>Grade</dt>
            <dd>{gradeText(reference.grade)}</dd>
          </>
        )}
        {reference.label !== undefined && (
          <>
            <dt>Your grade</dt>
            <dd>{String(reference.label)}</dd>
          </>
        )}
        {m && (
          <>
            <dt>Turns</dt>
            <dd>{m.turns}</dd>
            <dt>Duration</dt>
            <dd>{(m.latencyMs / 1000).toFixed(1)} s</dd>
            <dt>Visits</dt>
            <dd>{m.visits}</dd>
            {m.costUsd ? (
              <>
                <dt>Cost</dt>
                <dd>${m.costUsd.toFixed(4)}</dd>
              </>
            ) : null}
          </>
        )}
      </dl>
      {reference.reasoning && (
        <details>
          <summary>What the Grader said</summary>
          <pre>{reference.reasoning}</pre>
        </details>
      )}
      {reference.questions.length > 0 && (
        <details>
          <summary>Operator Questions and Answers</summary>
          <ul>
            {reference.questions.map((q, i) => (
              <li key={i}>
                <strong>{q.question}</strong> {q.answer}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** Every Measurement's Trials on the Case, beside the Reference Run's numbers: one task followed across versions. */
function CaseRuns({ benchmarkId, caseId }: { benchmarkId: string; caseId: string }) {
  const runs = useMeasurements();
  // A Measurement that starts, progresses or ends changes what is shown.
  const key = `${benchmarkId}/${caseId}:${runs.map((r) => `${r.id}${r.status}${r.trials.filter((t) => t.status === "graded").length}`).join()}`;
  const fetched = useFetched(key, () => api.benchmarks.caseView(benchmarkId, caseId));
  const rows = caseRunRows(fetched.value?.runs ?? []);
  return (
    <section aria-label="Measurements on this Benchmark Case">
      <h3>Measurements</h3>
      {fetched.error && <Notice level="error">{fetched.error}</Notice>}
      {fetched.value && rows.length === 0 && (
        <p className="field-note" role="status">
          No Measurement has measured this Benchmark Case yet. Measure the Workflow, then come back to follow it across
          versions.
        </p>
      )}
      <ul>
        {rows.map((row) => (
          <li key={row.id} aria-label={`Measurement ${row.id.slice(0, 8)}`}>
            <strong>{row.measured}</strong> <small>{when(row.startedAt)}</small>
            {row.unverifiedJudge && (
              <>
                {" "}
                <UnverifiedJudge />
              </>
            )}
            <div>{row.summary}</div>
            {row.trials.length > 0 && (
              <small>
                {row.trials
                  .map(
                    (t) =>
                      `Trial ${t.number}: ${t.grade === undefined ? (t.errorKind ?? t.status) : gradeText(t.grade)}`,
                  )
                  .join(" · ")}
              </small>
            )}
            {row.note && <small role="note">{row.note}</small>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The criteria of a frozen Case, which can be changed. */
function CriteriaForm({
  benchmark,
  found,
  onSaved,
}: {
  benchmark: BenchmarkDraft;
  found: BenchmarkCaseDraft;
  onSaved(): void;
}) {
  const [form, setForm] = useState(() => graderForm(found.grader));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    const grader = graderOf(form);
    if (!grader) return setFailure({ message: "Say what a good result is first." });
    setSaving(true);
    setFailure(null);
    try {
      await api.benchmarks.setCaseCriteria(benchmark.id, found.id, grader);
      onSaved();
    } catch (e) {
      setFailure(failureOf(e));
    }
    setSaving(false);
  }
  return (
    <form aria-label={`Criteria of Benchmark Case ${found.id}`} onSubmit={save}>
      <GraderFieldset form={form} onChange={setForm} />
      {form.kind === "judge" &&
        (benchmark.judges.length === 0 ? (
          <Notice level="warning">
            This Benchmark has no judge yet, so a judge Grader can't grade this Benchmark Case. Name one in the Settings
            band.
          </Notice>
        ) : (
          <p className="field-note">
            Graded by this Benchmark's {benchmark.judges.length === 1 ? "judge" : "Judge Panel"}:{" "}
            {benchmark.judges.join(", ")}.
          </p>
        ))}
      <p className="field-note">
        Changing the criteria leaves the Measurements made before out of Comparisons on this Benchmark Case.
      </p>
      <button type="submit" disabled={saving}>
        Save criteria
      </button>
      {failure && <Notice level="error">{failure.message}</Notice>}
    </form>
  );
}

/** One Benchmark Case, in the Benchmark Cases band in place of the list. */
export function CasePanel({
  benchmark,
  inputs,
  caseId,
  onClose,
}: {
  benchmark: BenchmarkDraft;
  inputs: RunInputDecl[];
  caseId: string;
  onClose(): void;
}) {
  const found = benchmark.cases.find((c) => c.id === caseId);
  const ref = useRef<HTMLElement>(null);
  // The band keeps its scroll position from the list: a Case is read from its top.
  useLayoutEffect(() => {
    const band = ref.current?.closest(".dock-panel");
    if (band) band.scrollTop = 0;
  }, []);
  return (
    <section ref={ref} aria-label="Benchmark Case" className="case-panel">
      <h2>{caseId}</h2>
      {!found ? (
        <p>There is no Benchmark Case {caseId}.</p>
      ) : found.unreadable ? (
        <p>
          Its file can&apos;t be read, so it can&apos;t be shown here. Fix <code>cases/{found.id}.yaml</code> by hand on
          the branch <code>telemachus/benchmarks</code>.
        </p>
      ) : (
        <>
          <p>
            Starts from <code>{found.commit?.slice(0, 7)}</code>
            {inputs.length > 0 && (
              <>, given {inputs.map((i) => `${i.name}: ${String(found.inputs[i.name] ?? "")}`).join("; ")}</>
            )}
            .
          </p>
          <ReferenceResult found={found} />
          <CaseRuns benchmarkId={benchmark.id} caseId={found.id} />
          <CriteriaForm
            key={JSON.stringify(found.grader)}
            benchmark={benchmark}
            found={found}
            onSaved={benchmarksChanged}
          />
        </>
      )}
      {found && (
        <p className="page-footer">
          <ConfirmDelete
            label="Delete Benchmark Case"
            question="Delete this Benchmark Case and its hidden files? Later Measurements won't include it."
            onDelete={async () => {
              await api.benchmarks.removeCase(benchmark.id, found.id);
              benchmarksChanged();
              onClose();
            }}
          />
        </p>
      )}
    </section>
  );
}
