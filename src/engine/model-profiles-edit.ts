/** What a Designer does to the Model Profiles: add, change, delete, and keep the ones a saved Workflow needs. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse, type Document } from "yaml";
import { findModelProfile, inlineModel, isProvider, sameName, type ModelProfile } from "./model-profile.js";
import {
  loadModelProfiles,
  stepsOf,
  writeModelProfiles,
  type WorkflowSource,
  type WorkspaceProfile,
  type WorkspaceProfiles,
} from "./model-profiles-file.js";
import { EngineError } from "./runs.js";

/** A Step that names a Model Profile. */
export interface ModelProfileUse {
  workflowId: string;
  workflowName: string;
  step: string;
}

export interface NewModelProfile {
  name: string;
  provider: string;
  model: string;
  /** Make it the Workspace default. */
  default?: boolean;
}

/** What changes about a Model Profile; what is left out stays. */
export type ModelProfileChanges = Partial<NewModelProfile>;

/** The Model Profile a Step's `model`, as written in its file, stands for. */
function profileOfStep(profiles: WorkspaceProfile[], model: unknown): WorkspaceProfile | undefined {
  if (typeof model === "string") return findModelProfile(profiles, model);
  const inline = inlineModel(model);
  return inline && profiles.find((p) => p.provider === inline.provider && p.model === inline.model);
}

export function usesOf({ profiles, workflows }: WorkspaceProfiles, profile: ModelProfile): ModelProfileUse[] {
  return workflows.flatMap((w) => {
    const { name, steps } = stepsOf(w.source);
    return steps
      .filter((s) => profileOfStep(profiles, s.model)?.name === profile.name)
      .map((s) => ({ workflowId: w.id, workflowName: name || w.id, step: s.id }));
  });
}

async function loadForWriting(workspaceDir: string): Promise<WorkspaceProfiles> {
  const loaded = await loadModelProfiles(workspaceDir);
  if (loaded.problem) throw new EngineError("model-profiles-unreadable", `${loaded.problem}. Fix the file first.`);
  return loaded;
}

function existing(loaded: WorkspaceProfiles, name: string): WorkspaceProfile {
  const found = findModelProfile(loaded.profiles, name);
  if (!found) throw new EngineError("unknown-model-profile", `No Model Profile "${name}"`);
  return found;
}

function checked(name: string, provider: string, model: string): ModelProfile {
  const profile = { name: name.trim(), model: model.trim() };
  const invalid = (why: string) => new EngineError("invalid-model-profile", why);
  // "." and ".." can't be named in a URL.
  if (!profile.name || profile.name === "." || profile.name === "..") throw invalid("A Model Profile needs a name.");
  if (!isProvider(provider)) throw invalid(`Provider "${provider}" is not supported.`);
  if (!profile.model) throw invalid("A Model Profile needs a model.");
  return { name: profile.name, provider, model: profile.model };
}

function refuseTaken(profiles: ModelProfile[], name: string): void {
  const taken = findModelProfile(profiles, name);
  if (taken) throw new EngineError("model-profile-exists", `There is already a Model Profile named "${taken.name}".`);
}

/** Writes `profiles`, marking the one named `preferred` the default, or the first of them if it isn't among them. */
function write(workspaceDir: string, profiles: ModelProfile[], preferred: string | undefined): Promise<void> {
  const chosen = (preferred && findModelProfile(profiles, preferred)) || profiles[0];
  return writeModelProfiles(workspaceDir, {
    ...(chosen ? { default: chosen.name } : {}),
    profiles: profiles.map(({ name, provider, model }) => ({ name, provider, model })),
  });
}

export async function addModelProfile(workspaceDir: string, profile: NewModelProfile): Promise<void> {
  const loaded = await loadForWriting(workspaceDir);
  const added = checked(profile.name, profile.provider, profile.model);
  refuseTaken(loaded.profiles, added.name);
  const saved = loaded.profiles.filter((p) => p.saved);
  await write(workspaceDir, [...saved, added], profile.default ? added.name : loaded.default);
}

/** A name as YAML reads it back, in a block or between braces. */
function scalar(name: string): string {
  const plain = /^[\p{L}_](?:[\p{L}\p{N}_ .·()/-]*[\p{L}\p{N}_.·()/-])?$/u.test(name) && parse(name) === name;
  return plain ? name : JSON.stringify(name);
}

/** The file with the `model` of the Steps at `indexes` replaced by `name`, and every other byte as it was. */
function renamedSource(source: string, doc: Document, indexes: number[], name: string): string {
  let out = source;
  for (const i of [...indexes].reverse()) {
    const [from, to] = (doc.getIn(["steps", i, "model"], true) as { range: [number, number, number] }).range;
    // A model written as an indented block ends with its line break.
    const newline = source.slice(from, to).endsWith("\n") ? "\n" : "";
    out = out.slice(0, from) + scalar(name) + newline + out.slice(to);
  }
  return out;
}

/** The Workflow files that must change for the Steps using `before` to name `after`, with their new contents. */
function rewrites(loaded: WorkspaceProfiles, before: WorkspaceProfile, after: ModelProfile) {
  const renamed = before.name !== after.name;
  const repointed = before.provider !== after.provider || before.model !== after.model;
  return loaded.workflows.flatMap((workflow: WorkflowSource) => {
    const { steps, doc } = stepsOf(workflow.source);
    const indexes = steps.flatMap(({ model }, i) => {
      if (profileOfStep(loaded.profiles, model)?.name !== before.name) return [];
      // An inline model would stop standing for this Model Profile once it points elsewhere, so it is named too.
      const stale = typeof model === "string" ? renamed : renamed || repointed;
      return stale ? [i] : [];
    });
    if (!doc || indexes.length === 0) return [];
    return [{ file: workflow.file, source: renamedSource(workflow.source, doc, indexes, after.name) }];
  });
}

/** Changes a Model Profile. A new name is written into every Step that names it, in the same save. */
export async function updateModelProfile(
  workspaceDir: string,
  name: string,
  changes: ModelProfileChanges,
): Promise<void> {
  const loaded = await loadForWriting(workspaceDir);
  const before = existing(loaded, name);
  const after = checked(
    changes.name ?? before.name,
    changes.provider ?? before.provider,
    changes.model ?? before.model,
  );
  refuseTaken(
    loaded.profiles.filter((p) => p !== before),
    after.name,
  );
  const files = rewrites(loaded, before, after);
  const kept = loaded.profiles.flatMap((p) => (p === before ? [after] : p.saved ? [p] : []));
  const wasDefault = loaded.default !== undefined && sameName(loaded.default, before.name);
  await write(workspaceDir, kept, changes.default || wasDefault ? after.name : loaded.default);
  await Promise.all(files.map((f) => writeFile(join(workspaceDir, f.file), f.source)));
}

export async function deleteModelProfile(workspaceDir: string, name: string): Promise<void> {
  const loaded = await loadForWriting(workspaceDir);
  const target = existing(loaded, name);
  const uses = usesOf(loaded, target);
  if (uses.length > 0) {
    const steps = uses.map((u) => `Workflow "${u.workflowName}", Step "${u.step}"`);
    throw new EngineError(
      "model-profile-in-use",
      `Model Profile "${target.name}" is in use, so it can't be deleted: ${steps.join("; ")}`,
      steps,
    );
  }
  await write(
    workspaceDir,
    loaded.profiles.filter((p) => p.saved && p !== target),
    loaded.default,
  );
}

/** Writes the Model Profiles among `names` that only exist because of an inline model, before a Workflow names them. */
export async function keepModelProfiles(
  workspaceDir: string,
  loaded: WorkspaceProfiles,
  names: string[],
): Promise<void> {
  const used = (p: ModelProfile) => names.some((n) => sameName(n, p.name));
  if (!loaded.profiles.some((p) => !p.saved && used(p))) return;
  if (loaded.problem) throw new EngineError("model-profiles-unreadable", `${loaded.problem}. Fix the file first.`);
  await write(
    workspaceDir,
    loaded.profiles.filter((p) => p.saved || used(p)),
    loaded.default,
  );
}
