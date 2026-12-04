import type { Measure } from "../../engine/index.js";
import { usd } from "../format.js";
import type { RunDetails } from "../run-model.js";

/** Figures, one row per Step or total. */
export function Measurements({ rows }: { rows: { label: string; measure: Measure }[] }) {
  return (
    <table aria-label="Measurements">
      <thead>
        <tr>
          <th>Step</th>
          <th>Tokens in/out</th>
          <th>Cost</th>
          <th>Latency</th>
          <th>Attempts</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, measure: m }, i) => (
          <tr key={i}>
            <th scope="row">{label}</th>
            <td>
              {m.inputTokens} / {m.outputTokens}
            </td>
            <td>{usd(m.costUsd)}</td>
            <td>{m.latencyMs} ms</td>
            <td>{m.attempts}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function EvalScores({ scores }: { scores: RunDetails["scores"] }) {
  return (
    <table aria-label="Eval scores">
      <thead>
        <tr>
          <th>Step</th>
          <th>Eval</th>
          <th>Score</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {scores.map((e, i) => (
          <tr key={i}>
            <th scope="row">{e.step}</th>
            <td>{e.result.id}</td>
            <td>{e.result.error ? "error" : e.result.score}</td>
            <td>{e.result.error ?? e.result.reason}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
