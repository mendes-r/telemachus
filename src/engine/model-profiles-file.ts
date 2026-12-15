/** `.telemachus/model-profiles.yaml`, committed beside the Workflows. */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse, parseDocument, stringify, type Document } from "yaml";
import { z } from "zod";
import { findModelProfile, inlineModel, profileFor, type InlineModel, type ModelProfile } from "./model-profile.js";
import { PROVIDERS } from "./workflow-schema.js";

export const MODEL_PROFILES_FILE = ".telemachus/model-profiles.yaml";
export const WORKFLOWS_DIR = ".telemachus/workflows";

const FileSchema = z.object({
  default: z.string().optional(),
  profiles: z.array(z.object({ name: z.string().min(1), provider: z.enum(PROVIDERS), model: z.string().min(1) })),
});

export type ModelProfilesDoc = z.infer<typeof FileSchema>;

/** The file's contents, or why it can't be read. An empty or missing file has no Model Profiles. */
export function parseModelProfiles(source: string): ModelProfilesDoc & { problem?: string } {
  const unreadable = (why: string) => ({ profiles: [], problem: `${MODEL_PROFILES_FILE} can't be read: ${why}` });
  let raw: unknown;
  try {
    raw = parse(source);
  } catch (e) {
    return unreadable(`it is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
  }
  if (raw === null || raw === undefined) return { profiles: [] };
  const result = FileSchema.safeParse(raw);
  if (!result.success)
    return unreadable(result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; "));
  const { profiles } = result.data;
  const twice = profiles.find((p, i) => findModelProfile(profiles.slice(0, i), p.name));
  return twice ? unreadable(`two Model Profiles are named "${twice.name}"`) : result.data;
}

export async function writeModelProfiles(workspaceDir: string, doc: ModelProfilesDoc): Promise<void> {
  await mkdir(join(workspaceDir, ".telemachus"), { recursive: true });
  await writeFile(
    join(workspaceDir, MODEL_PROFILES_FILE),
    stringify({ ...(doc.default ? { default: doc.default } : {}), profiles: doc.profiles }),
  );
}

/** A Workflow file as YAML, whether or not it is a valid Workflow. */
export interface WorkflowSource {
  /** File name without extension. */
  id: string;
  /** Relative to the Workspace root, POSIX separators. */
  file: string;
  source: string;
}

export async function readWorkflowSources(workspaceDir: string): Promise<WorkflowSource[]> {
  let names: string[];
  try {
    names = await readdir(join(workspaceDir, WORKFLOWS_DIR));
  } catch {
    return [];
  }
  const files = names.filter((n) => /\.ya?ml$/.test(n)).sort();
  return Promise.all(
    files.map(async (f) => ({
      id: f.replace(/\.ya?ml$/, ""),
      file: `${WORKFLOWS_DIR}/${f}`,
      source: await readFile(join(workspaceDir, WORKFLOWS_DIR, f), "utf8"),
    })),
  );
}

/**
 * The Steps of a Workflow file, as far as they can be read: each with its id, and its `model` and `skills` as written.
 * A file that isn't YAML (a merge conflict, say) has no `doc`, and what its Steps use can't be told.
 */
export function stepsOf(source: string): {
  name: string;
  steps: { id: string; model: unknown; skills: unknown }[];
  doc?: Document;
} {
  const doc = parseDocument(source);
  if (doc.errors.length > 0) return { name: "", steps: [] };
  const raw = doc.toJS() as { name?: unknown; steps?: unknown } | null;
  type RawStep = { id?: unknown; model?: unknown; skills?: unknown } | null;
  const steps = Array.isArray(raw?.steps) ? (raw.steps as RawStep[]) : [];
  return {
    name: String(raw?.name ?? ""),
    steps: steps.map((s) => ({ id: String(s?.id ?? ""), model: s?.model, skills: s?.skills })),
    doc,
  };
}

/**
 * A Model Profile of the Workspace. `saved` is false for one made from a Step's inline model and not yet written;
 * `from` is that inline model, once the Designer has changed the Model Profile made from it.
 */
export type WorkspaceProfile = ModelProfile & { saved: boolean; from?: InlineModel };

/**
 * What the Designer changed about Model Profiles made from inline models, by Workspace and inline model. Nothing is
 * written for them until a Workflow that uses one is saved, so until then the change is only remembered here.
 */
const unsavedChanges = new Map<string, Map<string, ModelProfile>>();
const pairKey = ({ provider, model }: InlineModel) => JSON.stringify([provider, model]);

export function holdChange(workspaceDir: string, from: InlineModel, to: ModelProfile): void {
  const changes = unsavedChanges.get(workspaceDir) ?? new Map<string, ModelProfile>();
  unsavedChanges.set(workspaceDir, changes.set(pairKey(from), to));
}

/** Drops the held changes whose Model Profile is among `names`, now that it is written; all of them without `names`. */
export function forgetChanges(workspaceDir: string, names?: string[]): void {
  if (!names) return void unsavedChanges.delete(workspaceDir);
  const changes = unsavedChanges.get(workspaceDir);
  for (const [key, { name }] of changes ?? []) if (names.includes(name)) changes!.delete(key);
}

export interface WorkspaceProfiles {
  /** The file's Model Profiles, then those the Workflows' inline models stand for. */
  profiles: WorkspaceProfile[];
  /** The name of the default one; undefined when there are none. */
  default?: string;
  /** Why the file can't be read. It is never written over while this is set. */
  problem?: string;
  /** The Workflow files they were gathered from. */
  workflows: WorkflowSource[];
}

export async function loadModelProfiles(workspaceDir: string): Promise<WorkspaceProfiles> {
  const source = await readFile(join(workspaceDir, MODEL_PROFILES_FILE), "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return "";
    throw e;
  });
  const file = parseModelProfiles(source);
  const profiles: WorkspaceProfile[] = file.profiles.map((p) => ({ ...p, saved: true }));
  const workflows = await readWorkflowSources(workspaceDir);
  for (const workflow of workflows)
    for (const { model } of stepsOf(workflow.source).steps) {
      const inline = inlineModel(model);
      if (!inline?.model) continue;
      profileFor(profiles, inline, (made) => {
        const changed = unsavedChanges.get(workspaceDir)?.get(pairKey(inline));
        return changed && !findModelProfile(profiles, changed.name)
          ? { ...changed, from: inline, saved: false }
          : { ...made, saved: false };
      });
    }
  const chosen = (file.default && findModelProfile(profiles, file.default)) || profiles[0];
  return {
    profiles,
    ...(chosen ? { default: chosen.name } : {}),
    ...(file.problem ? { problem: file.problem } : {}),
    workflows,
  };
}
