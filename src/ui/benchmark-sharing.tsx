/**
 * The status line at the top of Benchmark mode: where the Benchmarks are kept, how many Cases are not shared and how
 * many came from teammates, and the Share button. Opening Benchmark mode fetches the branch; Share pushes it, and
 * nothing else, only when clicked. Cases changed on both copies open a sheet to choose which copy to keep.
 */
import { useEffect, useRef, useState } from "react";
import type { SharingConflict, SharingPick, SharingStatus } from "../engine/index.js";
import { api, errorMessage } from "./api.js";
import { canShare, SHARING_DOCS, sharingLines } from "./benchmark-sharing-model.js";
import { benchmarksChanged } from "./use-fetched.js";
import { Notice } from "./notice.js";

function ConflictSheet({
  conflicts,
  onResolve,
  onClose,
  busy,
}: {
  conflicts: SharingConflict[];
  onResolve(picks: Record<string, SharingPick>): void;
  onClose(): void;
  busy: boolean;
}) {
  const [picks, setPicks] = useState<Record<string, SharingPick>>({});
  const sheet = useRef<HTMLFormElement>(null);
  useEffect(() => sheet.current?.focus(), []);
  const done = conflicts.every((c) => picks[c.key]);
  return (
    <form
      ref={sheet}
      className="measure-sheet"
      role="dialog"
      aria-label="Choose which copy to keep"
      tabIndex={-1}
      onSubmit={(e) => {
        e.preventDefault();
        if (done) onResolve(picks);
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <header>
        <h2>Choose which copy to keep</h2>
        <button type="button" className="icon-only" aria-label="Close without choosing" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <p className="field-note">
        These were changed both on this machine and by a teammate. For each, choose the copy to keep: the other
        one&apos;s changes are dropped.
      </p>
      {conflicts.map((c) => (
        <fieldset key={c.key} className="sharing-conflict">
          <legend>{c.case ? `Benchmark Case ${c.case} of ${c.workflow}` : c.key}</legend>
          {(["mine", "theirs"] as const).map((side) => (
            <label key={side} className="block">
              <input
                type="radio"
                name={c.key}
                checked={picks[c.key] === side}
                onChange={() => setPicks({ ...picks, [c.key]: side })}
              />{" "}
              {side === "mine" ? "This machine's" : "The team's"}
              <pre>{c[side] ?? "(deleted)"}</pre>
            </label>
          ))}
        </fieldset>
      ))}
      <div className="measure-buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!done || busy}>
          Keep chosen copies
        </button>
      </div>
    </form>
  );
}

export function SharingNotice() {
  const [status, setStatus] = useState<SharingStatus>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);

  // Fetched when Benchmark mode opens, and never again by itself.
  useEffect(() => {
    let current = true;
    api.benchmarkBranch
      .fetch()
      .then((s) => {
        if (!current) return;
        setStatus(s);
        benchmarksChanged();
      })
      .catch((e) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, []);

  async function act(run: () => Promise<SharingStatus>) {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await run());
      benchmarksChanged();
      setPicking(false);
    } catch (e) {
      setError(errorMessage(e));
      // What Share refused may have changed what is on screen.
      api.benchmarkBranch.status().then(setStatus, () => {});
    } finally {
      setBusy(false);
    }
  }

  if (!status) return error ? <Notice level="error">{error}</Notice> : null;
  // What is shared is a message like any other, in the Notice sign: a warning while there is a copy to choose.
  const conflicted = status.conflicts.length > 0;
  return (
    <>
      <Notice
        id="benchmark-sharing"
        level={conflicted ? "warning" : "info"}
        action={
          conflicted ? (
            <button type="button" onClick={() => setPicking(true)}>
              Choose copies
            </button>
          ) : (
            <button type="button" disabled={busy || !canShare(status)} onClick={() => act(api.benchmarkBranch.share)}>
              Share
            </button>
          )
        }
      >
        {conflicted &&
          "Some changes were made both on this machine and by a teammate. Choose which to keep before you share. "}
        {sharingLines(status).join(" · ")}{" "}
        <a href={SHARING_DOCS} target="_blank" rel="noreferrer">
          How sharing works
        </a>
      </Notice>
      {picking && (
        <ConflictSheet
          conflicts={status.conflicts}
          busy={busy}
          onClose={() => setPicking(false)}
          onResolve={(picks) => act(() => api.benchmarkBranch.resolve(picks))}
        />
      )}
      {status.problem && (
        <Notice level="error">
          Could not reach {status.remote}: {status.problem}
        </Notice>
      )}
      {error && <Notice level="error">{error}</Notice>}
    </>
  );
}
