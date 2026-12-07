/** Draft Runs used an uncommitted Workflow file or skill and have no Workflow Version. */
export function VersionBadge({
  run,
}: {
  run: { draft?: boolean; draftReason?: "workflow" | "skill"; draftSkill?: string; workflowVersion?: string };
}) {
  if (run.draft) {
    const title =
      run.draftReason === "skill"
        ? `The skill "${run.draftSkill}" had uncommitted changes`
        : "The Workflow file had uncommitted changes";
    return <strong title={title}>Draft</strong>;
  }
  if (run.workflowVersion) return <code title="Workflow Version">{run.workflowVersion.slice(0, 7)}</code>;
  return null;
}
