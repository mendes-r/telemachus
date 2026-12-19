/**
 * The status line at the top of Benchmark mode: where the Benchmarks are kept, how many Cases are not shared and how
 * many came from teammates, and the Share button. Opening Benchmark mode fetches the branch; Share pushes it, and
 * nothing else, only when clicked. Cases changed on both copies open a sheet to pick a side.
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
      aria-label="Pick a side"
      tabIndex={-1}
      onSubmit={(e) => {
        e.preventDefault();
        if (done) onResolve(picks);
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <header>
        <h2>Pick a side</h2>
        <button type="button" className="icon-only" aria-label="Close pick a side" onClick={onClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <p className="field-note">
        These were changed on this machine and by a teammate. Pick the one to keep for each; the other is dropped.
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
              <pre>{c[side] ?? "(removed)"}</pre>
            </label>
          ))}
        </fieldset>
      ))}
      <div className="measure-buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!done || busy}>
          Combine
        </button>
      </div>
    </form>
  );
}

export function SharingLine() {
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

  if (!status)
    return error ? (
      <Notice level="error">{error}</Notice>
    ) : (
      <p className="field-note sharing-line" role="status">
        Looking for what the team has shared…
      </p>
    );
  return (
    <>
      <div className="sharing-line" role="status" aria-label="Shared Benchmarks">
        <span>{sharingLines(status).join(" · ")}</span>
        {status.conflicts.length > 0 ? (
          <button type="button" className="action-pill" onClick={() => setPicking(true)}>
            Pick a side
          </button>
        ) : (
          <button
            type="button"
            className="action-pill"
            disabled={busy || !canShare(status)}
            onClick={() => act(api.benchmarkBranch.share)}
          >
            Share
          </button>
        )}{" "}
        <a href={SHARING_DOCS} target="_blank" rel="noreferrer">
          How sharing works
        </a>
        {picking && (
          <ConflictSheet
            conflicts={status.conflicts}
            busy={busy}
            onClose={() => setPicking(false)}
            onResolve={(picks) => act(() => api.benchmarkBranch.resolve(picks))}
          />
        )}
      </div>
      {status.problem && (
        <Notice level="error">
          Could not reach {status.remote}: {status.problem}
        </Notice>
      )}
      {error && <Notice level="error">{error}</Notice>}
    </>
  );
}
