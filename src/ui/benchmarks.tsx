/** The Benchmarks band: the Workspace's Benchmarks, each opening its page, and creating one. Telemachus never commits. */
import { useState, type FormEvent } from "react";
import type { BenchmarkSummary } from "../engine/index.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { api } from "./api.js";
import { failureOf } from "./model-profile-refusal.js";
import { RunInputsFields } from "./run-inputs-fields.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";

function NewBenchmark({ onCreated, onCancel }: { onCreated(id: string): void; onCancel?(): void }) {
  const [name, setName] = useState("");
  const [inputs, setInputs] = useState<RunInputDecl[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function create(event: FormEvent) {
    event.preventDefault();
    try {
      const { id } = await api.benchmarks.create({ name, inputs });
      setName("");
      setInputs([]);
      setError(null);
      benchmarksChanged();
      onCreated(id);
    } catch (e) {
      setError(failureOf(e).message);
    }
  }

  return (
    <form aria-label="New Benchmark" onSubmit={create}>
      <label>
        New Benchmark name
        <input type="text" required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="field-note">
        Run Inputs are what each Benchmark Case gives the Workflow, such as the task to do. You can change them later.
      </p>
      <RunInputsFields inputs={inputs} onChange={setInputs} />
      <p className="form-buttons">
        <button type="submit" className="primary">
          Create Benchmark
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

const casesText = (n: number) => `${n} ${n === 1 ? "Benchmark Case" : "Benchmark Cases"}`;

export function Benchmarks({
  openId,
  creating,
  onCreating,
  onOpen,
}: {
  /** The Benchmark whose page is open. */
  openId?: string;
  /** The form for a new Benchmark is open. */
  creating: boolean;
  onCreating(creating: boolean): void;
  onOpen(id: string): void;
}) {
  const list = useFetched<BenchmarkSummary[]>("benchmarks", api.benchmarks.list);
  const none = list.value?.length === 0;
  return (
    <section aria-label="Benchmarks">
      {list.error && <p role="alert">{list.error}</p>}
      {none && (
        <p className="field-note" role="status">
          No Benchmarks yet. A Benchmark is a set of fixed problems, its Benchmark Cases, to measure Workflows on.
        </p>
      )}
      <ul className="run-history">
        {list.value?.map((b) => (
          <li key={b.id}>
            <div className="run-history-row">
              <button
                type="button"
                className="run-history-open"
                aria-current={b.id === openId}
                onClick={() => onOpen(b.id)}
              >
                <strong>{b.name}</strong>
                <small>
                  {casesText(b.cases.length)}
                  {b.uncommitted.length > 0 && " · not committed"}
                </small>
              </button>
            </div>
          </li>
        ))}
      </ul>
      {creating || none ? (
        <NewBenchmark
          onCreated={(id) => {
            onCreating(false);
            onOpen(id);
          }}
          onCancel={none ? undefined : () => onCreating(false)}
        />
      ) : (
        <button type="button" onClick={() => onCreating(true)}>
          New Benchmark
        </button>
      )}
    </section>
  );
}
