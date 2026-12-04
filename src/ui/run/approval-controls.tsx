import type { RunActions } from "../use-run.js";

/** The comment field with Approve and Reject, for the Step Output a paused Run waits on. */
export function ApprovalControls({
  actions,
  comment,
  onComment,
}: {
  actions: RunActions;
  /** Held above the panel, so collapsing it doesn't lose what was typed. */
  comment: string;
  onComment: (comment: string) => void;
}) {
  const decide = (decision: Promise<boolean>) => void decision.then((ok) => ok && onComment(""));
  return (
    <div className="approval-controls">
      <input
        type="text"
        aria-label="Comment (required to reject)"
        placeholder="Comment (required to reject)"
        value={comment}
        onChange={(e) => onComment(e.target.value)}
      />
      <button type="button" onClick={() => decide(actions.approve())}>
        Approve
      </button>
      <button type="button" onClick={() => decide(actions.reject(comment))} disabled={comment.trim() === ""}>
        Reject
      </button>
    </div>
  );
}
