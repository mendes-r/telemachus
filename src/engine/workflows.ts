import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse, stringify } from "yaml";
import { upgradeModels, upgradeWorkflow } from "./legacy-workflow.js";
import { inlineModel, type ModelProfile } from "./model-profile.js";
import { keepModelProfiles } from "./model-profiles-edit.js";
import { loadModelProfiles, stepsOf, WORKFLOWS_DIR } from "./model-profiles-file.js";
import { EngineError } from "./runs.js";
import { copyOfWorkflowTemplate } from "./workflow-templates.js";
import { validateWorkflow, type WorkflowProblem } from "./validation.js";
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_TURNS,
  WorkflowSchema,
  type OutputField,
  type Workflow,
} from "./workflow-schema.js";

export interface WorkflowEntry {
  /** File name without extension. */
  id: string;
  valid: boolean;
  workflow?: Workflow;
  problems?: string[];
  /** The same problems, tied to the Step, Transition or Run Input concerned. */
  issues?: WorkflowProblem[];
  /** Path of the Workflow file relative to the Workspace root, POSIX separators. */
  file?: string;
}

export { WORKFLOWS_DIR };

/** Reads a Workflow file's text. `profiles` are the Workspace's Model Profiles, which inline models are matched to. */
export function parseWorkflow(id: string, source: string, profiles: readonly ModelProfile[] = []): WorkflowEntry {
  let raw: unknown;
  try {
    raw = parse(source);
  } catch (e) {
    return { id, valid: false, problems: [`Not valid YAML: ${(e as Error).message.split("\n")[0]}`] };
  }
  const upgraded = upgradeWorkflow(raw);
  if (upgraded.problems.length > 0) return { id, valid: false, problems: upgraded.problems };
  const known = [...profiles];
  const result = WorkflowSchema.safeParse(upgradeModels(upgraded.doc, known));
  if (result.success) {
    const issues = validateWorkflow(result.data, undefined, known);
    if (issues.length === 0) return { id, valid: true, workflow: result.data };
    return { id, valid: false, workflow: result.data, problems: issues.map((i) => i.message), issues };
  }
  return {
    id,
    valid: false,
    problems: result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
  };
}

export async function listWorkflows(workspaceDir: string): Promise<WorkflowEntry[]> {
  const { profiles, workflows } = await loadModelProfiles(workspaceDir);
  return workflows.map(({ id, file, source }) => ({ ...parseWorkflow(id, source, profiles), file }));
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Finds the file holding a Workflow, or undefined. Rejects ids that could point outside the workflows directory. */
async function findFile(workspaceDir: string, id: string): Promise<string | undefined> {
  if (!ID_PATTERN.test(id)) return undefined;
  for (const ext of ["yaml", "yml"]) {
    const path = join(workspaceDir, WORKFLOWS_DIR, `${id}.${ext}`);
    try {
      await readFile(path);
      return path;
    } catch {
      // try the next extension
    }
  }
  return undefined;
}

/** An Output field as written: `required` only when it is not. */
function fieldForm({ required, ...field }: OutputField): Record<string, unknown> {
  const { fields, ...rest } = field;
  return { ...rest, ...(required ? {} : { required }), ...(fields ? { fields: fields.map(fieldForm) } : {}) };
}

/** The Workflow as it is written to disk: readable, ordered, and without values equal to the schema defaults. */
export function toFileForm(wf: Workflow): Record<string, unknown> {
  const step = (s: Workflow["steps"][number]) => {
    const out: Record<string, unknown> = { id: s.id, instruction: s.instruction };
    out.model = s.model;
    if (s.files) out.files = s.files;
    if (s.shell) out.shell = true;
    if (s.questions) out.questions = true;
    if (s.keepsContext) out.keepsContext = true;
    if (s.skills.required.length || s.skills.available.length) out.skills = s.skills;
    if (s.mcpTools.length) out.mcpTools = s.mcpTools;
    if (s.output.fields.length) out.output = { fields: s.output.fields.map(fieldForm) };
    if (s.decidedBy !== undefined) out.decidedBy = s.decidedBy;
    return out;
  };
  const out: Record<string, unknown> = { name: wf.name };
  if (wf.inputs.length) out.inputs = wf.inputs.map(({ required, ...i }) => (required ? i : { ...i, required }));
  if (wf.maxAttempts !== DEFAULT_MAX_ATTEMPTS) out.maxAttempts = wf.maxAttempts;
  if (wf.maxTurns !== DEFAULT_MAX_TURNS) out.maxTurns = wf.maxTurns;
  if (wf.layout && Object.keys(wf.layout).length) out.layout = wf.layout;
  out.steps = wf.steps.map(step);
  if (wf.transitions.length) out.transitions = wf.transitions;
  if (wf.contextBounds?.length)
    out.contextBounds = wf.contextBounds.map(({ keepsContext, ...b }) => (keepsContext ? { ...b, keepsContext } : b));
  return out;
}

/** What a Workflow `doc` would be as the entry of a saved file, without saving it: read back from what Save writes. */
export function draftEntry(id: string, doc: unknown, profiles: readonly ModelProfile[]): WorkflowEntry {
  const parsed = WorkflowSchema.safeParse(doc);
  return parseWorkflow(id, stringify(parsed.success ? toFileForm(parsed.data) : doc), profiles);
}

/**
 * Writes a Workflow to its file, creating it if new. Invalid Workflows are saved too: the Designer
 * may be half-way through an edit. A Workflow that means the same as what is on disk is not rewritten,
 * unless the file still has a Provider and model on a Step: saving is what writes their Model Profiles.
 */
export async function saveWorkflow(workspaceDir: string, id: string, doc: unknown): Promise<WorkflowEntry> {
  if (!ID_PATTERN.test(id)) throw new EngineError("unknown-workflow", `"${id}" is not a valid Workflow id`);
  const existing = await findFile(workspaceDir, id);
  const path = existing ?? join(workspaceDir, WORKFLOWS_DIR, `${id}.yaml`);
  const loaded = await loadModelProfiles(workspaceDir);
  const profiles: ModelProfile[] = [...loaded.profiles];
  const named = upgradeModels(doc, profiles);
  const parsed = WorkflowSchema.safeParse(named);
  const next = parsed.success ? parsed.data : undefined;
  let unchanged = false;
  if (existing && next) {
    const source = await readFile(existing, "utf8");
    const current = parseWorkflow(id, source, profiles).workflow;
    const inline = stepsOf(source).steps.some((s) => inlineModel(s.model));
    unchanged = !inline && current !== undefined && isDeepStrictEqual(current, next);
  }
  if (!unchanged) {
    if (next) {
      // A name the Workflow now uses may so far exist only because some Step has that model inline.
      const all = profiles.map((p) => ({ ...p, saved: loaded.profiles.some((l) => l.saved && l.name === p.name) }));
      const names = next.steps.map((s) => s.model);
      await keepModelProfiles(workspaceDir, { ...loaded, profiles: all }, names);
    }
    await mkdir(join(workspaceDir, WORKFLOWS_DIR), { recursive: true });
    await writeFile(path, stringify(next ? toFileForm(next) : named));
  }
  const saved = parseWorkflow(id, await readFile(path, "utf8"), (await loadModelProfiles(workspaceDir)).profiles);
  return { ...saved, file: `${WORKFLOWS_DIR}/${path.split(/[\\/]/).pop()}` };
}

/**
 * Creates a Workflow named `name`, in a file named after it: a copy of a Workflow Template when `options.template`
 * names one, else one with a single Step, as the editor's Blank. A blank `name` takes the Workflow Template's name.
 */
export async function createWorkflow(
  workspaceDir: string,
  name: string,
  options: { template?: string } = {},
): Promise<WorkflowEntry> {
  const model = (await loadModelProfiles(workspaceDir)).default ?? "";
  const copy = options.template === undefined ? undefined : await copyOfWorkflowTemplate(options.template, model);
  const chosen = name.trim() || copy?.name;
  const title = chosen || "Untitled";
  const base =
    (chosen || name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "workflow";
  let id = base;
  for (let n = 2; await findFile(workspaceDir, id); n++) id = `${base}-${n}`;
  return saveWorkflow(
    workspaceDir,
    id,
    copy
      ? { ...copy, name: title }
      : { name: title, steps: [{ id: "step-1", instruction: "Describe what this Step should do.", model }] },
  );
}

export async function deleteWorkflow(workspaceDir: string, id: string): Promise<void> {
  const path = await findFile(workspaceDir, id);
  if (!path) throw new EngineError("unknown-workflow", `No Workflow "${id}"`);
  await rm(path);
}
