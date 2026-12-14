/**
 * Whether a Run's Workflow is a Workflow Version or a Draft Run, and why. A Run reads the Workflow file, the skills its
 * Steps declare and the Model Profiles from the working copy, so any of them being uncommitted makes it a Draft Run.
 */
import { findModelProfile, inlineModel, profileNamedBy, samePair } from "./model-profile.js";
import { MODEL_PROFILES_FILE, parseModelProfiles, stepsOf, type WorkspaceProfiles } from "./model-profiles-file.js";
import { KNOWN_SKILL_LOCATIONS, type SkillResource } from "./resources.js";
import type { Workflow } from "./workflow-schema.js";
import {
  declaredBy,
  skillFilesByName,
  skillFolder,
  workflowVersions,
  type VersionHistory,
} from "./workflow-versions.js";
import type { WorkspaceGit } from "./workspace-git.js";

/** What detection asks of the Workspace: what git says of a file, and where the skills are. */
export interface DraftEvidence {
  git: Pick<WorkspaceGit, "fileVersion" | "fileAt"> & VersionHistory;
  /** Every skill in the Inventory, with its path, to find a Step's declared skills on disk. */
  skillResources(): Promise<SkillResource[]>;
}

/** Where a Run's Workflow can be read back from: its Workflow Version, or a snapshot when it is a Draft Run. */
export type RunVersion =
  | { draft: false; workflowVersion: string }
  | {
      draft: true;
      draftWorkflow: Workflow;
      draftReason: "workflow" | "skill" | "model-profile";
      /** The declared skill whose SKILL.md was uncommitted or untracked, when `draftReason` is "skill". */
      draftSkill?: string;
      /** The Model Profile with an uncommitted change, when `draftReason` is "model-profile". */
      draftModelProfile?: string;
    };

/** `file` is the Workflow's file, relative to the Workspace; none when the Workflow has never been saved. */
export async function versionOf(
  evidence: DraftEvidence,
  { file, workflow, profiles }: { file: string | undefined; workflow: Workflow; profiles: WorkspaceProfiles },
): Promise<RunVersion> {
  const version = file ? await evidence.git.fileVersion(file) : { draft: true as const };
  if (version.draft) return { draft: true, draftWorkflow: workflow, draftReason: "workflow" };
  const draftSkill = await firstUncommittedDeclaredSkill(evidence, workflow);
  if (draftSkill !== undefined) return { draft: true, draftWorkflow: workflow, draftReason: "skill", draftSkill };
  const [draftModelProfile] = await uncommittedModelProfiles(evidence, file!, profiles);
  if (draftModelProfile !== undefined)
    return { draft: true, draftWorkflow: workflow, draftReason: "model-profile", draftModelProfile };
  return { draft: false, workflowVersion: (await latestVersion(evidence, file!)) ?? version.version };
}

/** The newest commit that made a Workflow Version of this Workflow, which may not have touched its file. */
async function latestVersion(evidence: DraftEvidence, file: string): Promise<string | undefined> {
  for await (const { commit } of workflowVersions(evidence.git, file)) return commit;
  return undefined;
}

/**
 * The name of the first declared skill (Required or Available, of any Step) whose SKILL.md is uncommitted or
 * untracked, since a Run reads skills from the working copy, not from a commit. Skills a Step doesn't declare,
 * and other files in a skill's folder, don't count. Undefined when every declared skill is committed.
 */
async function firstUncommittedDeclaredSkill(evidence: DraftEvidence, workflow: Workflow): Promise<string | undefined> {
  const names = [...new Set(workflow.steps.flatMap((s) => [...s.skills.required, ...s.skills.available]))];
  if (names.length === 0) return undefined;
  const resources = await evidence.skillResources();
  for (const name of names) {
    const resource = resources.find((r) => r.name === name);
    // Not in the Inventory: validation reports this, Draft detection has nothing to check.
    if (!resource) continue;
    const status = await evidence.git.fileVersion(resource.path);
    if (status.draft) return name;
  }
  return undefined;
}

/**
 * The names of the Model Profiles the Steps of the Workflow file use whose Provider or model differs from what is
 * committed, since a Run reads them from the working copy. A model written inline is committed with the file itself,
 * so it differs only once a change not saved yet points it elsewhere. Which Model Profile is the default changes
 * nothing about a Run.
 */
async function uncommittedModelProfiles(
  evidence: { git: Pick<WorkspaceGit, "fileAt"> },
  file: string,
  current: WorkspaceProfiles,
): Promise<string[]> {
  const source = current.workflows.find((w) => w.file === file)?.source ?? "";
  const committed = parseModelProfiles((await evidence.git.fileAt("HEAD", MODEL_PROFILES_FILE)) ?? "").profiles;
  const names: string[] = [];
  for (const { model } of stepsOf(source).steps) {
    const now = profileNamedBy(current.profiles, model);
    if (!now) continue;
    const then = inlineModel(model) ?? findModelProfile(committed, now.name);
    if (!then || !samePair(then, now)) names.push(now.name);
  }
  return [...new Set(names)];
}

/**
 * What is not committed of a Workflow, among the parts a Workflow Version covers (ADR 0016): its file, the whole folder
 * of each skill its Steps declare, and the Model Profiles they name. Empty when all of it is committed. Stricter than
 * Draft detection, which counts only what a Run reads from the working copy: a Trial takes all of these from a commit.
 */
export async function uncommittedParts(
  evidence: {
    git: Pick<WorkspaceGit, "uncommitted" | "fileAt" | "filesAt" | "blob">;
    skillResources: DraftEvidence["skillResources"];
  },
  file: string,
  current: WorkspaceProfiles,
): Promise<string[]> {
  const { git } = evidence;
  const { skills, profiles } = declaredBy(current.workflows.find((w) => w.file === file)?.source ?? "");
  const paths = new Set(await git.uncommitted(file));
  if (skills.length > 0) {
    // Where each skill is now and where HEAD has it: a SKILL.md deleted and not committed is only in the latter.
    const committed = new Map((await git.filesAt("HEAD", KNOWN_SKILL_LOCATIONS)).map((f) => [f.path, f.id]));
    const atHead = await skillFilesByName(committed.keys(), (path) => git.blob(committed.get(path)!));
    const resources = await evidence.skillResources();
    for (const name of skills) {
      const found = [resources.find((r) => r.name === name)?.path, atHead.get(name)?.[0]];
      for (const path of new Set(found.flatMap((p) => (p ? [skillFolder(p)] : []))))
        for (const changed of await git.uncommitted(path)) paths.add(changed);
    }
  }
  const named = profiles.length > 0 ? await uncommittedModelProfiles(evidence, file, current) : [];
  return [...paths, ...named.map((name) => `Model Profile "${name}"`)];
}
