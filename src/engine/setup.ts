/**
 * A Setup (ADR 0018): the Workflow file, the whole folder of each skill its Steps declare and the Model Profiles they
 * name, as the working copy has them, identified by a hash of their content. A Measurement keeps it, so
 * what was measured can be opened later and no edit made while it runs reaches its Trials. One read from a commit is
 * kept as that commit's id; one read from the working copy is kept in git as a tree under `refs/telemachus/setups`.
 */
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { findModelProfile, type ModelProfile } from "./model-profile.js";
import { MODEL_PROFILES_FILE, parseModelProfiles } from "./model-profiles-file.js";
import { parseWorkflow, type WorkflowEntry } from "./workflows.js";
import { KNOWN_SKILL_LOCATIONS } from "./skill-editing.js";
import {
  declaredBy,
  skillFilesByName,
  skillFolder,
  workflowVersions,
  type VersionHistory,
} from "./workflow-versions.js";
import type { WorkspaceGit } from "./workspace-git.js";

/** A file of a Setup, by its path relative to the Workspace root. */
export interface SetupFile {
  path: string;
  /** As git has it: 100644, 100755 or 120000 (a symbolic link, whose content is its target). */
  mode: string;
  content: Buffer;
}

export interface Setup {
  /** The Workflow file, relative to the Workspace root. */
  workflowFile: string;
  /** By path. */
  files: SetupFile[];
  /** A hash of the content of what a Run of it reads. */
  hash: string;
}

/** A Setup as it can be shown: its files as text. */
export interface StoredSetup {
  workflowFile: string;
  hash: string;
  /** The Workflow Version it matches, if it matches one. */
  version?: string;
  files: { path: string; mode: string; content: string }[];
}

/** The Workflow a stored Setup holds, read with the Model Profiles it holds; undefined if its file can't be read. */
export function storedWorkflow(stored: StoredSetup): WorkflowEntry | undefined {
  const files = stored.files.map((f): SetupFile => ({ ...f, content: Buffer.from(f.content) }));
  const { source, profiles } = workflowOf(files, stored.workflowFile);
  if (source === undefined) return undefined;
  return parseWorkflow(basename(stored.workflowFile).replace(/\.[^.]+$/, ""), source, profiles);
}

const SYMLINK = "120000";

/** Where a Setup's files can be had from: the working copy, a commit or the tree a Measurement kept. */
type Source = Map<string, { mode: string; read(): Promise<Buffer> }>;

/** The text of a file of a Setup, or undefined if it has none such. */
export const textOf = (files: readonly SetupFile[], path: string) =>
  files.find((f) => f.path === path)?.content.toString("utf8");

/** The Workflow's source and the Model Profiles of a Setup, as a Run of it would read them. */
export function workflowOf(files: readonly SetupFile[], workflowFile: string) {
  return {
    source: textOf(files, workflowFile),
    profiles: parseModelProfiles(textOf(files, MODEL_PROFILES_FILE) ?? "").profiles,
  };
}

/** What of `source` a Setup holds: the Workflow file, the Model Profiles file, and the folder of each declared skill. */
async function pick(source: Source, workflowFile: string) {
  const chosen = new Set<string>();
  const workflow = source.get(workflowFile);
  if (!workflow) throw new Error(`There is no Workflow file ${workflowFile}`);
  chosen.add(workflowFile);
  if (source.has(MODEL_PROFILES_FILE)) chosen.add(MODEL_PROFILES_FILE);
  const { skills } = declaredBy((await workflow.read()).toString("utf8"));
  const byName = await skillFilesByName(source.keys(), async (path) =>
    (await source.get(path)!.read()).toString("utf8"),
  );
  for (const name of skills) {
    const [first] = byName.get(name) ?? [];
    if (!first) continue;
    const folder = `${skillFolder(first)}/`;
    for (const path of source.keys()) if (path.startsWith(folder)) chosen.add(path);
  }
  const files: SetupFile[] = [];
  for (const path of [...chosen].sort()) {
    const { mode, read } = source.get(path)!;
    files.push({ path, mode, content: await read() });
  }
  return files;
}

const sha = (content: Buffer | string) => createHash("sha256").update(content).digest("hex");

/**
 * The hash of the content a Run reads: the Workflow file, every file of the declared skills' folders, and the
 * Provider and model of each Model Profile the Steps name. Another entry of the Model Profiles file is not part of it.
 */
export function hashOf(files: readonly SetupFile[], workflowFile: string): string {
  const { source, profiles } = workflowOf(files, workflowFile);
  const named = declaredBy(source ?? "").profiles.map((name) => {
    const found: ModelProfile | undefined = findModelProfile(profiles, name);
    return found ? [name, found.provider, found.model] : [name, null];
  });
  const held = files.filter((f) => f.path !== MODEL_PROFILES_FILE).map((f) => [f.path, f.mode, sha(f.content)]);
  return sha(JSON.stringify({ files: held, profiles: named }));
}

const made = async (workflowFile: string, source: Source): Promise<Setup> => {
  const files = await pick(source, workflowFile);
  return { workflowFile, files, hash: hashOf(files, workflowFile) };
};

/** Every file under `folder` of `root`, by path relative to `root`, links not followed. */
async function walk(root: string, folder: string, into: string[]): Promise<void> {
  const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) await walk(root, path, into);
    else if (entry.isFile() || entry.isSymbolicLink()) into.push(path);
  }
}

async function diskSource(root: string, paths: string[]): Promise<Source> {
  const source: Source = new Map();
  for (const path of paths) {
    const stat = await lstat(join(root, path)).catch(() => undefined);
    if (!stat) continue;
    const link = stat.isSymbolicLink();
    source.set(path, {
      mode: link ? SYMLINK : stat.mode & 0o111 ? "100755" : "100644",
      read: async () => (link ? Buffer.from(await readlink(join(root, path))) : readFile(join(root, path))),
    });
  }
  return source;
}

/** The Setup of a Workflow as the working copy has it now. */
export async function readSetup(workspaceDir: string, workflowFile: string): Promise<Setup> {
  const skills: string[] = [];
  for (const location of KNOWN_SKILL_LOCATIONS) await walk(workspaceDir, location, skills);
  return made(workflowFile, await diskSource(workspaceDir, [workflowFile, MODEL_PROFILES_FILE, ...skills]));
}

/** Reads contents by id, each from git only once: what an id names never changes. */
function readOnce(git: Pick<WorkspaceGit, "blobBytes">) {
  const contents = new Map<string, Promise<Buffer>>();
  return (id: string) => contents.get(id) ?? contents.set(id, git.blobBytes(id)).get(id)!;
}

/** The Setup of a Workflow as a commit has it. */
export async function setupAt(
  git: Pick<WorkspaceGit, "filesAt" | "blobBytes">,
  commit: string,
  workflowFile: string,
): Promise<Setup> {
  const tree = await git.filesAt(commit, [workflowFile, MODEL_PROFILES_FILE, ...KNOWN_SKILL_LOCATIONS]);
  const read = readOnce(git);
  const source: Source = new Map(tree.map((f) => [f.path, { mode: f.mode, read: () => read(f.id) }] as const));
  return made(workflowFile, source);
}

/** The newest Workflow Version whose commit has exactly this Setup, if any commit has. */
export async function matchingVersion(
  git: VersionHistory & Pick<WorkspaceGit, "blobBytes">,
  setup: Setup,
): Promise<string | undefined> {
  // Versions mostly share their files, and are told apart by the same ones that are hashed.
  const blobBytes = readOnce(git);
  const sharing: typeof git = {
    commitsTouching: (...args) => git.commitsTouching(...args),
    filesAt: (...args) => git.filesAt(...args),
    blobBytes,
    blob: async (id) => (await blobBytes(id)).toString("utf8"),
  };
  for await (const { commit } of workflowVersions(sharing, setup.workflowFile))
    if ((await setupAt(sharing, commit, setup.workflowFile)).hash === setup.hash) return commit;
  return undefined;
}

/** The ref that keeps the git tree of a Setup read from the working copy. */
export const setupRef = (hash: string) => `refs/telemachus/setups/${hash}`;

/** Writes a Setup read from the working copy into git as a tree under its ref, so that it can be opened later. */
export async function keepSetup(git: Pick<WorkspaceGit, "keepTree">, setup: Setup): Promise<void> {
  await git.keepTree(setup.files, setupRef(setup.hash));
}

/** A Setup kept by `keepSetup`, or undefined when there is none. */
export async function keptSetup(
  git: Pick<WorkspaceGit, "filesAt" | "blobBytes" | "resolveObject">,
  hash: string,
  workflowFile: string,
): Promise<Setup | undefined> {
  const tree = await git.resolveObject(setupRef(hash));
  return tree ? setupAt(git, tree, workflowFile).catch(() => undefined) : undefined;
}
