/** Draft Runs used an uncommitted Workflow and have no Workflow Version. */
export function VersionBadge({ run }: { run: { draft?: boolean; workflowVersion?: string } }) {
  if (run.draft) return <strong title="The Workflow file had uncommitted changes">Draft</strong>;
  if (run.workflowVersion) return <code title="Workflow Version">{run.workflowVersion.slice(0, 7)}</code>;
  return null;
}
