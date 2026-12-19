/**
 * A Workflow's Benchmark page in Benchmark mode: its Benchmark Cases at a glance, its settings, and the editor of one
 * Case in a panel beside it. Every change is one commit on the branch `telemachus/benchmarks`.
 */
import { useState } from "react";
import type { BenchmarkCaseDraft, BenchmarkDraft, Commit } from "../engine/index.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { api } from "./api.js";
import { CaseEditor } from "./benchmark-case-editor.js";
import { GRADER_KINDS } from "./benchmark-case-form.js";
import { BenchmarkSettingsForm, JudgesForm, SimulatedOperatorForm } from "./benchmark-settings.js";
import { failureOf } from "./model-profile-refusal.js";
import { SidePanel } from "./side-panel.js";
import { benchmarksChanged } from "./use-fetched.js";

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
      {error && <p role="alert">{error}</p>}
    </>
  );
}

/** What a Case starts from, in a few words. */
function startOf(found: BenchmarkCaseDraft, commits: Commit[]) {
  if (!found.commit) return "–";
  const from = commits.find((c) => c.commit === found.commit);
  return (
    <>
      <code>{found.commit.slice(0, 7)}</code>
      {from && <small> {from.message}</small>}
    </>
  );
}

function CaseRow({
  found,
  commits,
  open,
  onEdit,
}: {
  found: BenchmarkCaseDraft;
  commits: Commit[];
  open: boolean;
  onEdit(): void;
}) {
  const ready = found.problems.length === 0 && !found.unavailable;
  return (
    <tr aria-label={`Benchmark Case ${found.id}`} aria-current={open || undefined}>
      <th scope="row">
        <button type="button" className="link" onClick={onEdit}>
          {found.id}
        </button>
      </th>
      <td>{startOf(found, commits)}</td>
      <td>
        {found.grader ? GRADER_KINDS[found.grader.type].label : "–"}
        {found.hidden.length > 0 && <small>{filesText(found.hidden.length, "hidden file")}</small>}
        {found.reference && <small>with a reference</small>}
      </td>
      <td>
        <span className="case-state" data-ready={ready}>
          {ready
            ? "Ready"
            : found.unavailable
              ? "Unavailable"
              : found.unreadable
                ? `Fix cases/${found.id}.yaml on the branch by hand`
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

export function BenchmarkPage({
  benchmark,
  name,
  inputs,
  commits,
  editing,
  onEdit,
  onDeleted,
}: {
  benchmark: BenchmarkDraft;
  /** Its Workflow's name. */
  name: string;
  /** Its Workflow's Run Inputs, which are the Benchmark's. */
  inputs: RunInputDecl[];
  commits: Commit[];
  /** The Case open in the editor: an id, "" for a new one, or undefined for none. */
  editing?: string;
  /** Opens a Case in the editor, a new one without an id. */
  onEdit(caseId?: string): void;
  /** The Benchmark was deleted: leave its page. */
  onDeleted(): void;
}) {
  const { cases } = benchmark;
  const needWork = cases.filter((c) => c.problems.length > 0).length;
  return (
    <article className="benchmark-page" aria-label={`Benchmark of ${name}`}>
      <header>
        <h2>Benchmark of {name}</h2>
        <p className="field-note">
          {casesText(cases.length)}
          {needWork > 0 && ` · ${needWork} ${needWork === 1 ? "needs" : "need"} work`} · Run Inputs, the
          Workflow&apos;s: {inputs.length === 0 ? "none" : inputs.map((i) => `${i.name} (${i.type})`).join(", ")}
        </p>
        <p className="field-note">
          Kept on the branch <code>telemachus/benchmarks</code>: saving a change here makes one commit there, and your
          working copy is not touched.
        </p>
        <p className="page-actions">
          <button type="button" className="primary" onClick={() => onEdit()}>
            Add Benchmark Case
          </button>
        </p>
      </header>
      <section aria-label="Benchmark Cases">
        <h3>Benchmark Cases</h3>
        {cases.length === 0 ? (
          <p className="field-note" role="status">
            No Benchmark Cases yet. Add one here, or make one from a finished Run in Run mode with{" "}
            <em>Make a Benchmark Case from this Run</em>.
          </p>
        ) : (
          <table className="case-table">
            <thead>
              <tr>
                <th scope="col">Benchmark Case</th>
                <th scope="col">Starts from</th>
                <th scope="col">Grader</th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              {cases.map((found) => (
                <CaseRow
                  key={found.id}
                  found={found}
                  commits={commits}
                  open={editing === found.id}
                  onEdit={() => onEdit(found.id)}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>
      <details className="benchmark-settings">
        <summary>
          <h3>Settings</h3>
          <small>Judges, Simulated Operator and Trial Confinement</small>
        </summary>
        <JudgesForm key={JSON.stringify(benchmark.judges)} benchmark={benchmark} />
        <SimulatedOperatorForm key={benchmark.simulatedOperator ?? ""} benchmark={benchmark} />
        <BenchmarkSettingsForm benchmark={benchmark} />
      </details>
      <p className="page-footer">
        <ConfirmDelete
          label="Delete Benchmark"
          question={`Delete the Benchmark of ${name}, with its Benchmark Cases, Calibration Labels and Benchmark Run summaries?`}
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

/** The editor of one Benchmark Case, in a panel beside the Benchmark's page. */
export function CasePanel({
  benchmark,
  inputs,
  caseId,
  commits,
  onClose,
}: {
  benchmark: BenchmarkDraft;
  inputs: RunInputDecl[];
  /** The Case to change; "" for a new one. */
  caseId: string;
  commits: Commit[];
  onClose(): void;
}) {
  const stored = benchmark.cases.find((c) => c.id === caseId);
  const title = stored ? stored.id : "New Benchmark Case";
  return (
    <SidePanel
      name="Benchmark Case editor"
      title={title}
      widthKey="telemachus.case-panel-width"
      defaultWidth={440}
      hidden={false}
      onHidden={onClose}
    >
      <div className="case-panel">
        {stored?.unreadable ? (
          <p>
            Its file can&apos;t be read, so it can&apos;t be edited here. Fix <code>cases/{stored.id}.yaml</code> on the
            branch by hand.
          </p>
        ) : (
          <CaseEditor
            key={caseId}
            benchmark={benchmark}
            inputs={inputs}
            stored={stored}
            commits={commits}
            onSaved={() => {
              benchmarksChanged();
              onClose();
            }}
            onCancel={onClose}
          />
        )}
        {stored && (
          <p className="page-footer">
            <ConfirmDelete
              label="Delete Benchmark Case"
              question="Delete this Benchmark Case and its hidden files?"
              onDelete={async () => {
                await api.benchmarks.removeCase(benchmark.id, stored.id);
                benchmarksChanged();
                onClose();
              }}
            />
          </p>
        )}
      </div>
    </SidePanel>
  );
}
