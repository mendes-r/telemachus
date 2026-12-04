import type { Step } from "../../engine/workflow-schema.js";
import { ScriptsMarker } from "../editor/canvas.js";
import { count } from "../format.js";
import { LOADING_LABELS } from "../editor/step-box.js";
import type { RunDetails } from "../run-model.js";
import { skillRows, toolRows } from "./anatomy-marks.js";
import type { SkillDetails } from "./skill-details.js";

/**
 * What a Step is made of, read-only: its model and instruction, then its Skills and Tools. With a Visit, each says what
 * that Visit did with it.
 */
export function StepAnatomy({
  step,
  skills,
  unrecorded,
  visit,
}: {
  /** Absent when the Run's Workflow can't be read back: only what the Visit used is then known. */
  step: Step | undefined;
  skills: SkillDetails | undefined;
  /** The Run is older than the record of skill details. */
  unrecorded?: boolean;
  visit?: RunDetails;
}) {
  const skillList = skillRows(
    step,
    visit && {
      loaded: visit.skillsLoaded.map((e) => e.skill),
      refused: visit.skillsRefused.map((e) => e.skill),
      refusedScripts: visit.toolCalls.flatMap((c) => (c.refused && c.script ? [c.script.skill] : [])),
    },
  );
  const tools = toolRows(step, visit?.toolCalls);
  return (
    <>
      {step && (
        <>
          <h3>Model</h3>
          <p>
            {step.model.provider} / {step.model.name}
          </p>
          <h3>Instruction</h3>
          <pre className="output" tabIndex={0} aria-label="Instruction">
            {step.instruction}
          </pre>
        </>
      )}
      <section aria-label="Skills" className="step-part">
        <h3>Skills</h3>
        {skillList.length === 0 && <p>None</p>}
        {unrecorded && skillList.length > 0 && (
          <p>
            <small>skill details not recorded</small>
          </p>
        )}
        <ul className="rows">
          {skillList.map(({ name, loading, mark, refusedScripts }) => {
            const known = skills?.[name];
            return (
              <li key={name}>
                {name} {known && known.scripts.length > 0 && <ScriptsMarker />}{" "}
                {loading && <small>{LOADING_LABELS[loading]}</small>}{" "}
                {mark && <strong className={mark === "Refused" ? "status-failed" : undefined}>{mark}</strong>}{" "}
                {refusedScripts && (
                  <strong className="status-failed">{count(refusedScripts, "script call")} refused</strong>
                )}
                {known?.description && (
                  <div>
                    <small>{known.description}</small>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-label="Tools" className="step-part">
        <h3>Tools</h3>
        {tools.length === 0 && <p>None</p>}
        <ul className="rows">
          {tools.map(({ label, calls, refused }) => (
            <li key={label}>
              {label} {calls !== undefined && <small>{count(calls, "call")}</small>}{" "}
              {!!refused && <strong className="status-failed">{refused} refused</strong>}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
