import type { RunRecord } from "../engine/index.js";

type Run = Pick<RunRecord, "draft" | "draftReason" | "draftSkill" | "draftModelProfile" | "workflowVersion">;

/** What had uncommitted changes, by the reason the Run is a Draft. Records from before reasons were kept have none. */
const UNCOMMITTED: Record<NonNullable<Run["draftReason"]>, (run: Run) => string> = {
  workflow: () => "The Workflow file",
  skill: (run) => `The skill "${run.draftSkill}"`,
  "model-profile": (run) => `The Model Profile "${run.draftModelProfile}"`,
};

/** Draft Runs used an uncommitted Workflow file, skill or Model Profile and have no Workflow Version. */
export function VersionBadge({ run }: { run: Run }) {
  if (run.draft) {
    const title = `${UNCOMMITTED[run.draftReason ?? "workflow"](run)} had uncommitted changes`;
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
