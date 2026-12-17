/** Keeping Benchmarks: creating one, and adding, changing and deleting its Benchmark Cases. Telemachus never commits. */
import { useState, type FormEvent } from "react";
import type { BenchmarkCaseDraft, BenchmarkDraft, BenchmarkSummary, Commit } from "../engine/index.js";
import type { RunInputDecl } from "../engine/workflow-schema.js";
import { api } from "./api.js";
import { CaseEditor } from "./benchmark-case-editor.js";
import { BenchmarkSettingsForm } from "./benchmark-settings.js";
import { listed, when } from "./format.js";
import { failureOf } from "./model-profile-refusal.js";
import { benchmarksChanged, useFetched } from "./use-fetched.js";

const NEW_INPUT: RunInputDecl = { name: "", type: "string", required: true };

function NewBenchmark({ onCreated }: { onCreated(id: string): void }) {
  const [name, setName] = useState("");
  const [inputs, setInputs] = useState<RunInputDecl[]>([]);
  const [error, setError] = useState<string | null>(null);
  const change = (at: number, changes: Partial<RunInputDecl>) =>
    setInputs(inputs.map((input, i) => (i === at ? { ...input, ...changes } : input)));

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
        <input type="text" required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {inputs.map((input, i) => (
        <fieldset key={i}>
          <legend>Run Input {i + 1}</legend>
          <label>
            Run Input name
            <input type="text" required value={input.name} onChange={(e) => change(i, { name: e.target.value })} />
          </label>
          <label>
            Run Input type
            <select value={input.type} onChange={(e) => change(i, { type: e.target.value as RunInputDecl["type"] })}>
              <option value="string">string</option>
              <option value="number">number</option>
              <option value="boolean">boolean</option>
            </select>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={input.required}
              onChange={(e) => change(i, { required: e.target.checked })}
            />
            Required
          </label>
          <button type="button" onClick={() => setInputs(inputs.filter((_, at) => at !== i))}>
            Remove Run Input
          </button>
        </fieldset>
      ))}
      <button type="button" onClick={() => setInputs([...inputs, NEW_INPUT])}>
        Add Run Input
      </button>
      <button type="submit">Create Benchmark</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

/** One Benchmark Case: what it says, what is wrong with it, and the ways to change it. */
function CaseItem({
  benchmark,
  found,
  commits,
  onChanged,
}: {
  benchmark: BenchmarkDraft;
  found: BenchmarkCaseDraft;
  commits: Commit[];
  onChanged(): void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const from = commits.find((c) => c.commit === found.commit);

  async function remove() {
    try {
      await api.benchmarks.removeCase(benchmark.id, found.id);
      onChanged();
    } catch (e) {
      setError(failureOf(e).message);
    }
  }

  return (
    <li aria-label={`Benchmark Case ${found.id}`}>
      <h4>{found.id}</h4>
      {found.commit && (
        <p>
          Starts at <code>{found.commit.slice(0, 7)}</code>
          {from && ` ${from.message} (${when(from.date)})`}
        </p>
      )}
      {found.startingFiles.length > 0 && <p>Starts from Starting Files: {listed(found.startingFiles)}</p>}
      {found.problems.map((problem) => (
        <p key={problem} role="status">
          {problem}
        </p>
      ))}
      {found.hidden.length > 0 && <p>Hidden files: {listed(found.hidden)}</p>}
      {found.unreadable ? (
        <p>
          Fix <code>cases/{found.id}.yaml</code> by hand.
        </p>
      ) : (
        <button type="button" onClick={() => setEditing(!editing)}>
          {editing ? "Close" : "Edit Benchmark Case"}
        </button>
      )}
      {confirming ? (
        <span role="group" aria-label="Confirm delete">
          <span>
            {found.startingFiles.length > 0
              ? "Delete this Benchmark Case, its hidden files and its Starting Files?"
              : "Delete this Benchmark Case and its hidden files?"}
          </span>
          <button type="button" className="danger" onClick={() => void remove()}>
            Delete
          </button>
          <button type="button" autoFocus onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}>
          Delete Benchmark Case
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {editing && (
        <CaseEditor
          benchmark={benchmark}
          stored={found}
          commits={commits}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      )}
    </li>
  );
}

/** Deletes the open Benchmark, after asking: its Cases and labels go with it, its Benchmark Runs stay. */
function DeleteBenchmark({ benchmark }: { benchmark: BenchmarkDraft }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    try {
      await api.benchmarks.remove(benchmark.id);
      benchmarksChanged();
    } catch (e) {
      setConfirming(false);
      setError(failureOf(e).message);
    }
  }

  return (
    <>
      {confirming ? (
        <span role="group" aria-label="Confirm delete Benchmark">
          <span>
            Delete {benchmark.name}, its Benchmark Cases and its Calibration Labels? Its Benchmark Runs are kept.
          </span>
          <button type="button" className="danger" onClick={() => void remove()}>
            Delete
          </button>
          <button type="button" autoFocus onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}>
          Delete Benchmark
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function OpenBenchmark({ id, uncommitted }: { id: string; uncommitted: string[] }) {
  const benchmark = useFetched<BenchmarkDraft>(id, () => api.benchmarks.get(id));
  const commits = useFetched<Commit[]>("commits", api.benchmarks.commits).value ?? [];
  const [adding, setAdding] = useState(false);
  if (benchmark.error) return <p role="alert">{benchmark.error}</p>;
  const draft = benchmark.value;
  if (!draft) return null;
  return (
    <section aria-label={`Benchmark ${draft.name}`}>
      <h3>{draft.name}</h3>
      <p>
        Run Inputs: {draft.inputs.length === 0 ? "none" : draft.inputs.map((i) => `${i.name} (${i.type})`).join(", ")}
      </p>
      {uncommitted.length > 0 && (
        <p role="status">Commit this Benchmark's files yourself before a Benchmark Run: {listed(uncommitted)}</p>
      )}
      <BenchmarkSettingsForm benchmark={draft} />
      <ul>
        {draft.cases.map((found) => (
          <CaseItem key={found.id} benchmark={draft} found={found} commits={commits} onChanged={benchmarksChanged} />
        ))}
      </ul>
      {adding ? (
        <CaseEditor
          benchmark={draft}
          commits={commits}
          onSaved={() => {
            setAdding(false);
            benchmarksChanged();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          Add Benchmark Case
        </button>
      )}
      <DeleteBenchmark benchmark={draft} />
    </section>
  );
}

export function Benchmarks() {
  const list = useFetched<BenchmarkSummary[]>("benchmarks", api.benchmarks.list);
  const [chosen, setChosen] = useState("");
  const open = list.value?.find((b) => b.id === chosen) ?? list.value?.[0];
  return (
    <section aria-label="Benchmarks">
      {list.error && <p role="alert">{list.error}</p>}
      <ul className="benchmark-list">
        {list.value?.map((b) => (
          <li key={b.id}>
            <button type="button" aria-pressed={b.id === open?.id} onClick={() => setChosen(b.id)}>
              {b.name}
            </button>
          </li>
        ))}
      </ul>
      {open && <OpenBenchmark key={open.id} id={open.id} uncommitted={open.uncommitted} />}
      <NewBenchmark onCreated={setChosen} />
    </section>
  );
}
