import type { RunRecord } from "../engine/index.js";

/** Draft Runs used an uncommitted Workflow file, skill or Model Profile and have no Workflow Version. */
export function VersionBadge({
  run,
}: {
  run: Pick<RunRecord, "draft" | "draftReason" | "draftSkill" | "draftModelProfile" | "workflowVersion">;
}) {
  if (run.draft) {
    const title =
      run.draftReason === "skill"
        ? `The skill "${run.draftSkill}" had uncommitted changes`
        : run.draftReason === "model-profile"
          ? `The Model Profile "${run.draftModelProfile}" had uncommitted changes`
          : "The Workflow file had uncommitted changes";
    return <strong title={title}>Draft Run</strong>;
  }
  if (run.workflowVersion)
    return (
      <span title="Workflow Version">
        Version <code>{run.workflowVersion.slice(0, 7)}</code>
      </span>
    );
  return null;
}
