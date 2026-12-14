/**
 * The Workflow Versions of a Workflow (ADR 0016): the commits that changed its file, a skill its Steps declare, or a
 * Model Profile they name. A Run's Workflow Version is the newest of them, so it is one of those listed here.
 */
import { findModelProfile } from "./model-profile.js";
import { MODEL_PROFILES_FILE, parseModelProfiles, stepsOf } from "./model-profiles-file.js";
import { parseSkill } from "./resources.js";
import { KNOWN_SKILL_LOCATIONS } from "./skill-editing.js";
import type { TreeFile, WorkspaceGit } from "./workspace-git.js";

export type VersionHistory = Pick<WorkspaceGit, "commitsTouching" | "filesAt" | "blob">;

export type WorkflowChange = "workflow" | "skills" | "model-profiles";

export interface WorkflowVersion {
  commit: string;
  /** The committer date, ISO 8601. */
  date: string;
  /** The subject line of the commit message. */
  message: string;
  /** Which of them this commit changed. */
  changed: WorkflowChange[];
}

/** What a Run at one commit would read, as far as versions are told apart by it. */
type State = Record<WorkflowChange, string>;

const SKILL_FILE = new RegExp(`^(${KNOWN_SKILL_LOCATIONS.join("|").replaceAll(".", "\\.")})/[^/]+/SKILL\\.md$`);

/** The folder a skill has to itself: all of it is part of the skill. */
export const skillFolder = (skillFile: string) => skillFile.slice(0, skillFile.lastIndexOf("/"));

/**
 * The skills a Workflow file's Steps declare and the Model Profiles they name, as far as it can be read. A model written
 * inline is part of the file itself, and no Model Profile can point it elsewhere.
 */
export function declaredBy(source: string): { skills: string[]; profiles: string[] } {
  type Skills = { required?: unknown; available?: unknown } | null | undefined;
  const { steps } = stepsOf(source);
  const unique = (values: unknown[]) => [...new Set(values.filter((v): v is string => typeof v === "string"))].sort();
  return {
    skills: unique(steps.flatMap(({ skills }) => [(skills as Skills)?.required, (skills as Skills)?.available].flat())),
    profiles: unique(steps.map((s) => s.model)),
  };
}

/** A Workflow's file, if it had one, and the Model Profiles, both as a commit has them. */
export async function readAtVersion(git: Pick<WorkspaceGit, "fileAt">, commit: string, file: string) {
  const [source, profiles] = await Promise.all([git.fileAt(commit, file), git.fileAt(commit, MODEL_PROFILES_FILE)]);
  return { source, profiles: parseModelProfiles(profiles ?? "").profiles };
}

/**
 * The SKILL.md of every skill among `files` (paths relative to the Workspace), by the name in its frontmatter: of the
 * files naming one skill, the first by path, as a Run picks it.
 */
export async function skillFilesByName(
  files: Iterable<string>,
  read: (path: string) => Promise<string>,
): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  for (const path of [...files].filter((p) => SKILL_FILE.test(p)).sort((a, b) => a.localeCompare(b))) {
    const skill = parseSkill(await read(path));
    if ("name" in skill) found.set(skill.name, [...(found.get(skill.name) ?? []), path]);
  }
  return found;
}

/** `file` is the Workflow's file, relative to the Workspace. Newest first. */
export async function* workflowVersions(git: VersionHistory, file: string): AsyncGenerator<WorkflowVersion> {
  const paths = [file, MODEL_PROFILES_FILE, ...KNOWN_SKILL_LOCATIONS];
  const texts = new Map<string, Promise<string>>();
  const text = (id: string) => texts.get(id) ?? texts.set(id, git.blob(id)).get(id)!;
  const trees = new Map<string, Promise<Map<string, TreeFile>>>();
  const tree = (commit: string) =>
    trees.get(commit) ??
    trees
      .set(
        commit,
        git.filesAt(commit, paths).then((files) => new Map(files.map((f) => [f.path, f]))),
      )
      .get(commit)!;

  /** Every file of each declared skill's folder at a commit: of its first SKILL.md by path, as a Run picks it. */
  const skillsAt = async (files: Map<string, TreeFile>, names: string[]) => {
    const found = await skillFilesByName(files.keys(), (path) => text(files.get(path)!.id));
    return JSON.stringify(
      names.map((name) => {
        const [first] = found.get(name) ?? [];
        if (!first) return null;
        const folder = `${skillFolder(first)}/`;
        return [...files.values()].filter((f) => f.path.startsWith(folder)).map((f) => [f.path, f.mode, f.id]);
      }),
    );
  };

  /** The Provider and model each named Model Profile stands for at a commit. */
  const profilesAt = async (files: Map<string, TreeFile>, names: string[]) => {
    const id = files.get(MODEL_PROFILES_FILE)?.id;
    const { profiles } = parseModelProfiles(id ? await text(id) : "");
    return JSON.stringify(
      names.map((name) => {
        const found = findModelProfile(profiles, name);
        return found ? [found.provider, found.model] : null;
      }),
    );
  };

  const stateOf = async (files: Map<string, TreeFile>, declared: ReturnType<typeof declaredBy>): Promise<State> => ({
    workflow: files.get(file)?.id ?? "",
    skills: await skillsAt(files, declared.skills),
    "model-profiles": await profilesAt(files, declared.profiles),
  });

  const differing = (a: State, b: State) => (Object.keys(a) as WorkflowChange[]).filter((kind) => a[kind] !== b[kind]);

  for (const { commit, parents, date, message } of await git.commitsTouching(paths)) {
    const source = (await tree(commit)).get(file)?.id;
    // Before the Workflow was written, or the commit that deleted it: there is nothing to run.
    if (source === undefined) continue;
    const declared = declaredBy(await text(source));
    const now = await stateOf(await tree(commit), declared);
    const before = await Promise.all(parents.map(async (p) => stateOf(await tree(p), declared)));
    // A merge that only brings in one side's state is not a new version: that side's commit is.
    if (before.some((b) => differing(now, b).length === 0)) continue;
    // The first commit is compared with having nothing at all.
    yield { commit, date, message, changed: differing(now, before[0] ?? (await stateOf(new Map(), declared))) };
  }
}

export async function listWorkflowVersions(git: VersionHistory, file: string): Promise<WorkflowVersion[]> {
  const versions: WorkflowVersion[] = [];
  for await (const version of workflowVersions(git, file)) versions.push(version);
  return versions;
}
