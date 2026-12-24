/**
 * The Workflow, skills and AGENTS.md files a Run used, read back for a Retrospective. A Run reads them from the working
 * copy, so what was committed can be read from git; what wasn't is lost, but for a Draft Run's Workflow.
 */
import { stringify } from "yaml";
import { SKIPPED_FOLDERS } from "./resources.js";
import type { RunRecord } from "./runs.js";
import { declaredBy, skillFilesByName, skillFolder } from "./workflow-versions.js";
import { WORKFLOWS_DIR } from "./workflows.js";
import type { WorkspaceGit } from "./workspace-git.js";
import { KNOWN_SKILL_LOCATIONS } from "./skill-editing.js";

type History = Pick<WorkspaceGit, "fileAt" | "filesAt" | "blob">;

/** Where a Run's Workflow Version has its Workflow file, and its text. Undefined when it can't be read back. */
export async function workflowSource(
  git: Pick<WorkspaceGit, "fileAt">,
  record: RunRecord,
): Promise<{ file: string; source: string } | undefined> {
  if (!record.workflowVersion) return undefined;
  // A Run recorded before its file was kept: look for the file by the Workflow's id.
  const candidates = record.workflowFile
    ? [record.workflowFile]
    : [`${WORKFLOWS_DIR}/${record.workflowId}.yaml`, `${WORKFLOWS_DIR}/${record.workflowId}.yml`];
  for (const file of candidates) {
    const source = await git.fileAt(record.workflowVersion, file);
    if (source !== undefined) return { file, source };
  }
  return undefined;
}

export interface RunSourceFile {
  path: string;
  text: string;
  /** What it is, and what is not certain about it. */
  what: string;
}

export interface RunSources {
  workflow?: { file?: string; text: string };
  files: RunSourceFile[];
  /** What can't be read back, or may not be what the Run read. */
  missing: string[];
}

/** How many files of a skill's folder are named. */
const NAMED = 10;

/** `agentsMdToday` are the AGENTS.md files of the working copy as it is now. */
export async function runSources(git: History, record: RunRecord, agentsMdToday: string[]): Promise<RunSources> {
  const missing: string[] = [];
  let workflow: RunSources["workflow"];
  if (record.draft && record.draftWorkflow) {
    // Where the canvas draws each Step says nothing about the Workflow.
    const { layout: _layout, ...rest } = record.draftWorkflow;
    workflow = { ...(record.workflowFile ? { file: record.workflowFile } : {}), text: stringify(rest) };
  } else if (!record.draft) {
    const found = await workflowSource(git, record);
    if (found) workflow = { file: found.file, text: found.source };
  }
  if (!workflow) missing.push("The Workflow the Run used can't be read back.");
  else if (record.events.some((e) => e.type === "run-resumed" || e.type === "approval-decided"))
    missing.push(
      "The Run was paused. If the Workflow or a skill was changed before it went on, the Steps after the pause used the changed one, which is not recorded.",
    );

  const declared = declaredBy(workflow?.text ?? "").skills;
  // The commit the Run started from holds all that was committed then. An old Workflow Version may leave out skills.
  const commit = record.baseCommit ?? record.workflowVersion;
  const tree = commit ? await git.filesAt(commit).catch(() => undefined) : undefined;
  if (!commit || !tree) {
    missing.push("The skills and AGENTS.md files can't be read back: the commit the Run started from is not there.");
    return { ...(workflow ? { workflow } : {}), files: [], missing };
  }
  const ids = new Map(tree.map((f) => [f.path, f.id]));
  const read = (path: string) => git.blob(ids.get(path)!);
  const inSkills = tree.map((f) => f.path).filter((p) => KNOWN_SKILL_LOCATIONS.some((l) => p.startsWith(`${l}/`)));
  const skills = await skillFilesByName(inSkills, read);
  // Detection stops at the first thing it finds uncommitted: what comes after it was not looked at. Model Profiles last.
  const unsure = record.draft && record.draftReason !== "model-profile";
  const files: RunSourceFile[] = [];
  for (const skill of declared) {
    const [path] = skills.get(skill) ?? [];
    if (skill === record.draftSkill)
      missing.push(
        `The skill "${skill}" had uncommitted changes, so what the Run read can't be read back, nor the rest of its folder.`,
      );
    else if (!path)
      missing.push(`The skill "${skill}" can't be read back, nor the rest of its folder: it was not committed.`);
    else {
      files.push({
        path,
        text: await read(path),
        what: `skill "${skill}"${unsure ? ", as committed: it is not recorded whether it had uncommitted changes" : ""}`,
      });
      const folder = `${skillFolder(path)}/`;
      const others = tree.map((f) => f.path).filter((p) => p !== path && p.startsWith(folder));
      if (others.length > 0)
        missing.push(
          `The other files in the folder of the skill "${skill}" are not given as the Run had them, only as they are today: ${[
            ...others.slice(0, NAMED),
            ...(others.length > NAMED ? [`and ${others.length - NAMED} more`] : []),
          ].join(", ")}.`,
        );
    }
  }
  // As a Run finds them, but for those git doesn't have.
  const isSkipped = (path: string) => path.split("/").some((folder) => SKIPPED_FOLDERS.has(folder));
  for (const { path, mode } of tree)
    if (/(^|\/)AGENTS\.md$/.test(path) && !isSkipped(path) && mode !== "120000")
      files.push({
        path,
        text: await read(path),
        what: "read by every Step, as committed: it is not recorded whether it had uncommitted changes",
      });
  missing.push(
    "Every Step also reads AGENTS.md files that are not committed (untracked or ignored by git): whether there were any is not recorded.",
    ...agentsMdToday
      .filter((path) => !ids.has(path))
      .map(
        (path) =>
          `${path} is there today and was not committed when the Run started: the Run may have read it, and what it said then can't be read back.`,
      ),
  );
  return { ...(workflow ? { workflow } : {}), files, missing };
}
