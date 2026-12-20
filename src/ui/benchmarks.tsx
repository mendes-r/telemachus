/**
 * The Benchmarks band: the open Workflow's Benchmark, which opens its page. A Workflow has at most one, kept on the
 * branch `telemachus/benchmarks`.
 */
import type { BenchmarkSummary } from "../engine/index.js";
import { api } from "./api.js";
import { useFetched } from "./use-fetched.js";
import { Notice } from "./notice.js";

const casesText = (n: number) => `${n} ${n === 1 ? "Benchmark Case" : "Benchmark Cases"}`;

export function Benchmarks({
  workflowId,
  workflowName,
  open,
  onOpen,
}: {
  /** The open Workflow, whose Benchmark this is; none while no Workflow is open. */
  workflowId: string | null;
  workflowName?: string;
  /** Its Benchmark's page is open. */
  open: boolean;
  onOpen(id: string): void;
}) {
  const list = useFetched<BenchmarkSummary[]>("benchmarks", api.benchmarks.list);
  const mine = list.value?.find((b) => b.id === workflowId);
  return (
    <section aria-label="Benchmarks">
      {list.error && <Notice level="error">{list.error}</Notice>}
      {workflowId === null ? (
        <p className="field-note" role="status">
          No Workflow is open. Open one with the Workflow switcher, beside the mode switch, to see its Benchmark.
        </p>
      ) : (
        <>
          <ul className="run-history">
            <li>
              <div className="run-history-row">
                <button
                  type="button"
                  className="run-history-open"
                  aria-current={open}
                  onClick={() => onOpen(workflowId)}
                >
                  <strong>{workflowName ?? workflowId}</strong>
                  <small>{casesText(mine?.cases.length ?? 0)}</small>
                </button>
              </div>
            </li>
          </ul>
          {mine === undefined && list.value && (
            <p className="field-note" role="status">
              This Workflow has no Benchmark Cases yet. In Run mode, start a Run as a Reference Run and freeze it when
              it ends.
            </p>
          )}
        </>
      )}
    </section>
  );
}
