import { useState } from "react";
import type { RunActions } from "../use-run.js";

/** The action bar's comment field with Approve and Reject pills, for the Step Output a paused Run waits on. */
export function ApprovalControls({ actions }: { actions: RunActions }) {
  const [comment, setComment] = useState("");
  return (
    <>
      <input
        type="text"
        aria-label="Comment (required to reject)"
        placeholder="Comment (required to reject)"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <button
        type="button"
        className="action-pill"
        onClick={() => void actions.approve().then((ok) => ok && setComment(""))}
      >
        Approve
      </button>
      <button
        type="button"
        className="action-pill"
        onClick={() => void actions.reject(comment).then((ok) => ok && setComment(""))}
        disabled={comment.trim() === ""}
      >
        Reject
      </button>
    </>
  );
}
