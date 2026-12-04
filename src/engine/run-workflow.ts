import type { RunRecord } from "./runs.js";
import { WorkflowSchema, type Workflow } from "./workflow-schema.js";
import type { WorkspaceGit } from "./workspace-git.js";
import { parseWorkflow, WORKFLOWS_DIR } from "./workflows.js";

/** `file` is where the Workflow Version was read from; a Draft Run's snapshot has none. */
export type ReadBack = { workflow: Workflow; file?: string } | { workflow: null; reason: string; file?: string };

/**
 * The Workflow a Run started with: its Workflow Version, or the snapshot kept for a Draft Run. Never the file as it
 * is now. Both go through the schema, so a record from before a setting existed gets that setting's default.
 */
export async function readRunWorkflow(git: WorkspaceGit, record: RunRecord): Promise<ReadBack> {
  if (record.draft) {
    const parsed = WorkflowSchema.safeParse(record.draftWorkflow);
    return parsed.success
      ? { workflow: parsed.data }
      : { workflow: null, reason: "no readable snapshot of this Draft Run's Workflow was kept" };
  }
  const version = record.workflowVersion;
  if (!version) return { workflow: null, reason: "this Run has no recorded Workflow Version" };
  const named = `Workflow Version ${version.slice(0, 7)}`;
  // A Run recorded before its file was kept: look for the file by the Workflow's id.
  const candidates = record.workflowFile
    ? [record.workflowFile]
    : [`${WORKFLOWS_DIR}/${record.workflowId}.yaml`, `${WORKFLOWS_DIR}/${record.workflowId}.yml`];
  for (const file of candidates) {
    const source = await git.fileAt(version, file);
    if (source === undefined) continue;
    const { workflow, problems } = parseWorkflow(record.workflowId, source);
    return workflow
      ? { workflow, file }
      : { workflow: null, file, reason: `${named} no longer parses: ${problems?.join("; ")}` };
  }
  return { workflow: null, reason: `${named} is not in the Workspace's git history` };
}
