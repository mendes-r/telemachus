import { api } from "../api.js";
import { useFetched } from "../use-fetched.js";

/**
 * Asks before a Workflow is deleted. A Workflow that has a Benchmark also asks whether its Benchmark stays on the
 * branch `telemachus/benchmarks` (a Workflow of the same id made later takes it up again) or goes with it.
 */
export function DeleteConfirm({
  workflowId,
  name,
  onDelete,
  onCancel,
}: {
  workflowId: string;
  name: string;
  onDelete(benchmark?: "keep" | "delete"): void;
  onCancel(): void;
}) {
  const benchmarks = useFetched(`benchmarks:${workflowId}`, () => api.benchmarks.list());
  const found = benchmarks.value?.find((b) => b.id === workflowId);
  return (
    <div
      className="delete-confirm"
      role="group"
      aria-label="Confirm delete"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onCancel();
      }}
    >
      <span>
        Delete {name} and its file?
        {found && ` It has a Benchmark of ${found.cases.length} ${found.cases.length === 1 ? "Case" : "Cases"}.`}
      </span>
      {found ? (
        <>
          <button type="button" className="danger" onClick={() => onDelete("keep")}>
            Delete, keep its Benchmark
          </button>
          <button type="button" className="danger" onClick={() => onDelete("delete")}>
            Delete with its Benchmark
          </button>
        </>
      ) : (
        <button
          type="button"
          className="danger"
          disabled={!benchmarks.value && !benchmarks.error}
          onClick={() => onDelete()}
        >
          Delete
        </button>
      )}
      <button type="button" autoFocus onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
