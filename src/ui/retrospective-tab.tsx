import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Retrospective, RetrospectiveFinding, RetrospectiveProgress, RunRecord } from "../engine/index.js";
import { findModelProfile, PROVIDER_LABELS } from "../engine/model-profile.js";
import { Composer } from "./composer.js";
import { duration, modelLabel, when } from "./format.js";
import { OpenSettingsButton } from "./model-profile-refusal.js";
import { ModelProfileSelect } from "./model-profile-select.js";
import { Notice } from "./notice.js";
import { CodeBlock, Markdown } from "./readable.js";
import {
  belongsTo,
  CAUSED_FAILURE,
  CERTAINTY,
  costInWords,
  nothingToChange,
  notesOf,
  replacementTexts,
  reportMarkdown,
  spentOn,
} from "./retrospective-text.js";
import { READY } from "./retrospective-view.js";
import { useLoadedModelProfiles } from "./use-live-data.js";
import type { useRetrospectives } from "./use-retrospectives.js";

type Retrospectives = ReturnType<typeof useRetrospectives>;

const WHAT_IT_IS =
  "A Retrospective looks into why this Run went as it did, and proposes what to change. It changes nothing itself.";

/** Why none can be started, when no Model Profile can be used. */
function useNoModel(choice: string): string | undefined {
  const loaded = useLoadedModelProfiles();
  if (choice) return undefined;
  if (!loaded) return "Loading the Model Profiles…";
  if (loaded.problem) return "The Model Profiles can't be read. The settings say why.";
  return loaded.profiles.length === 0
    ? "The Workspace has no Model Profile yet. Add one in the settings."
    : "No Model Profile can be used on this machine. The settings say why.";
}

function Form({ retrospectives }: { retrospectives: Retrospectives }) {
  const { choice, choose, question, setQuestion, starting, start } = retrospectives;
  const loaded = useLoadedModelProfiles();
  const profile = findModelProfile(loaded?.profiles ?? [], choice);
  const noModel = useNoModel(choice);
  const why = useId();
  return (
    <form
      className="retrospective-form"
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <ModelProfileSelect label="Model Profile" value={choice} onChange={choose} usableOnly />
      {profile && (
        <p className="field-note">
          What this Run read and wrote, and the Workspace files the model looks up, go to{" "}
          {PROVIDER_LABELS[profile.provider]}.
        </p>
      )}
      <Composer
        label="What do you want to know?"
        placeholder="What do you want to know? (optional)"
        value={question}
        onChange={setQuestion}
      >
        <button
          type="submit"
          className="primary"
          disabled={starting || !!noModel}
          aria-describedby={noModel ? why : undefined}
        >
          {starting ? "Starting…" : "Start Retrospective"}
        </button>
      </Composer>
      {noModel && (
        <div className="retrospective-row">
          <p id={why} className="field-note">
            {noModel}
          </p>
          {loaded && <OpenSettingsButton />}
        </div>
      )}
    </form>
  );
}

/** How long something has been going on, counted on in whole seconds. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <>{duration(Math.max(0, Math.floor((now - Date.parse(since)) / 1000)) * 1000)}</>;
}

function Progress({ making, onCancel }: { making: RetrospectiveProgress; onCancel: () => Promise<void> }) {
  const [cancelling, setCancelling] = useState(false);
  return (
    <div className="retrospective-progress">
      <h3>Looking into this Run…</h3>
      {making.question && <p className="retrospective-question">{making.question}</p>}
      <p>
        <Elapsed since={making.startedAt} />
        {making.turns > 0 && ` · Turn ${making.turns}`}
      </p>
      <p className="field-note">{modelLabel(making.model)}</p>
      <p className="field-note">It goes on if you close this band.</p>
      <button
        type="button"
        disabled={cancelling}
        onClick={() => {
          setCancelling(true);
          void onCancel().finally(() => setCancelling(false));
        }}
      >
        {cancelling ? "Cancelling…" : "Cancel Retrospective"}
      </button>
    </div>
  );
}

const visitName = ({ step, visit = 1 }: { step?: string; visit?: number }) =>
  !step ? "the Run" : visit > 1 ? `${step} (visit ${visit})` : step;

/** How much evidence is shown before the rest is folded. */
const EVIDENCE_SHOWN = 5;

function Evidence({
  evidence,
  onEvidence,
}: {
  evidence: RetrospectiveFinding["evidence"];
  onEvidence: (event: number) => void;
}) {
  const items = evidence.map((e, i) => (
    <li key={i}>
      <button type="button" className="link" title="Show it in Steps" onClick={() => onEvidence(e.event)}>
        {e.shows.trim() || `Event ${e.event}`}
      </button>{" "}
      <small>in {visitName(e)}</small>
    </li>
  ));
  const more = items.length - EVIDENCE_SHOWN;
  // One more is as quick to read as the line that would hide it.
  const shown = more <= 1 ? items : items.slice(0, EVIDENCE_SHOWN);
  return (
    <div className="retrospective-evidence">
      <ul>{shown}</ul>
      {more > 1 && (
        <details>
          <summary>{more} more</summary>
          <ul>{items.slice(EVIDENCE_SHOWN)}</ul>
        </details>
      )}
    </div>
  );
}

const Part = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

function Finding({ finding, onEvidence }: { finding: RetrospectiveFinding; onEvidence: (event: number) => void }) {
  return (
    <li>
      <h4>{finding.title}</h4>
      {finding.effect === "failure" && <p className="retrospective-failure">{CAUSED_FAILURE}</p>}
      <dl className="fields">
        <Part name="Cost">{costInWords(finding.cost)}</Part>
        <Part name="Cause">
          <p className="retrospective-certainty" data-certainty={finding.certainty}>
            {CERTAINTY[finding.certainty]}
          </p>
          <Markdown text={finding.cause} />
        </Part>
        <Part name="Where the change belongs">In {belongsTo(finding)}</Part>
        <Part name="Proposed change">
          <Markdown text={finding.change} />
          {replacementTexts(finding).map(([name, text]) => (
            <figure key={name} className="retrospective-text">
              <figcaption>{name}</figcaption>
              <CodeBlock>
                <code>{text}</code>
              </CodeBlock>
            </figure>
          ))}
        </Part>
        <Part name="Evidence">
          <Evidence evidence={finding.evidence} onEvidence={onEvidence} />
        </Part>
      </dl>
    </li>
  );
}

function Report({
  report,
  run,
  onEvidence,
  onDelete,
}: {
  report: Retrospective;
  run?: RunRecord;
  onEvidence: (event: number) => void;
  onDelete: () => Promise<void>;
}) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const keep = () => {
    setConfirming(false);
    deleteButton.current?.focus();
  };
  useEffect(() => {
    if (copied !== "yes") return;
    const timer = setTimeout(() => setCopied(null), 4000);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(reportMarkdown(report, run!));
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }
  const { question, answer, findings, model } = report;
  const notes = notesOf(report);
  return (
    <article aria-label={`Report of ${when(report.startedAt)}`} className="retrospective-report">
      <h3>Report of {when(report.startedAt)}</h3>
      <div className="retrospective-row">
        <button type="button" disabled={!run} onClick={() => void copy()}>
          Copy as Markdown
        </button>
        <button ref={deleteButton} type="button" onClick={() => setConfirming(true)}>
          Delete…
        </button>
        <span role="status">{copied === "yes" && "Copied"}</span>
      </div>
      {copied === "no" && (
        <Notice level="error" onDismiss={() => setCopied(null)}>
          The report couldn't be copied: the browser didn't allow it.
        </Notice>
      )}
      {confirming && (
        <div
          className="run-history-confirm"
          role="group"
          aria-label="Confirm delete"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            keep();
          }}
        >
          <span>Delete this report? The Run and its other reports are kept.</span>
          <button type="button" className="danger" onClick={() => void onDelete().finally(() => setConfirming(false))}>
            Delete
          </button>
          <button type="button" autoFocus onClick={keep}>
            Cancel
          </button>
        </div>
      )}
      {question && <p className="retrospective-question">{question}</p>}
      {answer && <Markdown text={answer} />}
      {findings.length > 0 ? (
        <ol aria-label="Findings">
          {findings.map((finding, i) => (
            <Finding key={i} finding={finding} onEvidence={onEvidence} />
          ))}
        </ol>
      ) : (
        <p>{nothingToChange(report)}</p>
      )}
      <footer>
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        <p className="field-note">
          Made through {modelLabel(model)}. It took {spentOn(report)}, which is no part of the Run's figures.
        </p>
      </footer>
    </article>
  );
}

/** Keeps the focus in a part of the page whose focused control is replaced when `key` changes. */
function useKeptFocus(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  const within = useRef(false);
  useLayoutEffect(() => {
    if (within.current && document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, [key]);
  return {
    ref,
    tabIndex: -1,
    onFocus: () => void (within.current = true),
    // Without another element that takes it, the focus may be lost to a control that went.
    onBlur: (e: { relatedTarget: EventTarget | null }) => {
      if (e.relatedTarget) within.current = false;
    },
  };
}

/** The Retrospectives of the open Run: starting one, how it stands, and the reports. */
export function RetrospectiveTab({
  run,
  finished,
  retrospectives,
  onEvidence,
}: {
  run?: RunRecord;
  finished: boolean;
  retrospectives: Retrospectives;
  /** Shows an event of the Run in Steps. */
  onEvidence: (event: number) => void;
}) {
  const { shown, question, refused, failed } = retrospectives;
  /** Whether the form was opened or closed by hand, until the next one is started. */
  const [asking, setAsking] = useState<boolean | null>(null);
  if (shown?.making && asking !== null) setAsking(null);
  const focus = useKeptFocus(`${shown?.making?.id} ${shown?.open} ${shown?.ended?.id}`);
  if (!finished)
    return (
      <div className="retrospective">
        <p>{WHAT_IT_IS}</p>
        <p>You can start one once the Run is finished.</p>
      </div>
    );
  if (!shown)
    return (
      <div className="retrospective">
        <p>Loading the Retrospectives…</p>
      </div>
    );
  const { reports, making, ended, open, ready, said } = shown;
  const report = reports.find((r) => r.id === open);
  const formOpen = asking ?? (reports.length === 0 || !!ended || question !== "");
  return (
    <div className="retrospective" {...focus}>
      {making ? (
        <Progress making={making} onCancel={retrospectives.cancel} />
      ) : (
        <>
          {reports.length === 0 && <p>{WHAT_IT_IS}</p>}
          {/* That it was cancelled or lost. A failure is told by its Notice, and a report by itself. */}
          {said && said !== READY && <p>{said}</p>}
          {reports.length > 0 && (
            <button type="button" aria-expanded={formOpen} onClick={() => setAsking(!formOpen)}>
              New Retrospective
            </button>
          )}
          {formOpen && <Form retrospectives={retrospectives} />}
        </>
      )}
      {ready && (
        <div className="retrospective-row">
          <p>A new report is ready.</p>
          <button type="button" onClick={() => retrospectives.open(ready)}>
            Open it
          </button>
        </div>
      )}
      {(reports.length > 1 || (making && reports.length > 0)) && (
        <label>
          Report
          <select value={open ?? ""} onChange={(e) => retrospectives.open(e.target.value || null)}>
            {making && <option value="">The one being made</option>}
            {reports.map((r) => (
              <option key={r.id} value={r.id}>
                {when(r.startedAt)} · {r.model.profile}
              </option>
            ))}
          </select>
        </label>
      )}
      {report && (
        <Report
          key={report.id}
          report={report}
          run={run}
          onEvidence={onEvidence}
          onDelete={() => retrospectives.remove(report.id)}
        />
      )}
      {failed && (
        <Notice id={`retrospective:${failed.id}`} level="error" onDismiss={retrospectives.dismissFailed}>
          <p>
            The Retrospective failed. Nothing was kept{failed.question && ", and your question is still in the form"}.
          </p>
          <p>{failed.error}</p>
        </Notice>
      )}
      {refused && (
        <Notice
          level="error"
          onDismiss={retrospectives.dismissRefused}
          action={refused.unusable && <OpenSettingsButton />}
        >
          {refused.message}
        </Notice>
      )}
    </div>
  );
}
