/**
 * Writing a Benchmark on its branch: its settings, and adding, changing and deleting its Benchmark Cases. Each change
 * is one commit on `telemachus/benchmarks`, made without touching the working copy (benchmark-branch.ts).
 */
import { parseDocument, stringify } from "yaml";
import { z } from "zod";
import { benchmarkFolder } from "./benchmark-branch.js";
import {
  BenchmarkSchema,
  CASE_FILE,
  caseProblems,
  CaseSchema,
  ID_PATTERN,
  judgeProblems,
  parseAs,
  readSettings,
  startProblems,
  SETTINGS_FILE,
  type BenchmarkSource,
} from "./benchmarks.js";
import { withoutDefaults } from "./grader-kinds.js";
import { findModelProfile, type ModelProfile } from "./model-profile.js";
import { loadModelProfiles } from "./model-profiles-file.js";
import type { RunInputDecl } from "./workflow-schema.js";
import { EngineError, validateInputs, type RunInputValue, type RunRecord } from "./runs.js";

/** Hidden files to write (new ones, or in place of those there) and to remove, by path inside a Trial repository. */
export const HiddenFileChangesSchema = z.strictObject({
  write: z.array(z.strictObject({ path: z.string(), content: z.base64() })).default([]),
  remove: z.array(z.string()).default([]),
});

export type HiddenFileChanges = z.input<typeof HiddenFileChangesSchema>;

/** A Benchmark Case as it is given to be written. Its `commit` may be any name git knows; the id is what is kept. */
export type BenchmarkCaseDoc = z.input<typeof CaseSchema> & {
  /** The hidden files its Grader reads, such as tests, made as the Case is saved. */
  hiddenFileChanges?: HiddenFileChanges;
};

/** A Benchmark Case as the branch has it. */
export interface BenchmarkCaseDraft {
  id: string;
  commit?: string;
  inputs: Record<string, RunInputValue>;
  grader?: z.infer<typeof CaseSchema>["grader"];
  reference?: z.infer<typeof CaseSchema>["reference"];
  /** Its hidden files, by path inside the Trial repository. */
  hidden: string[];
  /** Why a Benchmark Run would refuse it. */
  problems: string[];
  /** Its start commit is not in this Workspace, so it is left out of a Benchmark Run until the commit is fetched. */
  unavailable?: boolean;
  /** Whether the Reference Run's last commit is kept on this machine; a teammate's is not. */
  referenceResult?: "here" | "not-on-this-machine";
  /** Its file can't be read, so it is put right by hand: what is above is not what the file says. */
  unreadable?: true;
}

export interface BenchmarkDraft {
  /** Its Workflow's id. */
  id: string;
  /** The Model Profiles that grade its Judge Grader Cases, as its settings name them. */
  judges: string[];
  /** What Trial Confinement holds its Trials to, each as its default where the settings say nothing. */
  allowedHosts: string[];
  allowedEnv: string[];
  timeLimitMinutes: number;
  /** The Model Profile that answers its Trials' Operator Questions, as its settings name it. */
  simulatedOperator?: string;
  cases: BenchmarkCaseDraft[];
}

const SettingsSchema = BenchmarkSchema.pick({
  allowedHosts: true,
  allowedEnv: true,
  timeLimitMinutes: true,
  simulatedOperator: true,
});

/** A Benchmark's Trial Confinement settings as they are given to be written: one left out is its default. */
export type BenchmarkSettingsDoc = z.input<typeof SettingsSchema>;

/** The Model Profiles a judge can be: those in the file, which can be committed. */
const savedProfiles = async (workspaceDir: string): Promise<ModelProfile[]> =>
  (await loadModelProfiles(workspaceDir)).profiles.filter((p) => p.saved);

const CONTROL = /\p{Cc}/u;

/** Why a path can't name one of a Case's hidden files. */
function pathProblem(path: string): string | undefined {
  const parts = path.split("/");
  const outside = /^([A-Za-z]:|\/)/.test(path) || path.includes("\\") || CONTROL.test(path);
  if (outside || parts.some((p) => p === "" || p === "." || p === ".."))
    return `"${path}" can't name a hidden file: give a path inside the Trial repository, such as src/index.js`;
  if (parts.some((p) => p.toLowerCase() === ".git"))
    return `"${path}" can't name a hidden file: git can't commit what is in a .git folder`;
}

/** Checks a change to a Case's hidden files as a whole, and says what it comes to on the branch. */
function planHiddenFiles(root: string, existing: string[], given: HiddenFileChanges | undefined) {
  const changes = HiddenFileChangesSchema.safeParse(given ?? {});
  if (!changes.success) throw unsaved(changes.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const { write, remove } = changes.data;
  const after = new Set(existing);
  const problems: string[] = [];
  for (const path of remove) if (!after.delete(path)) problems.push(`there is no hidden file "${path}" to remove`);
  for (const { path } of write) {
    const problem = pathProblem(path);
    if (problem) problems.push(problem);
    else after.add(path);
  }
  for (const path of after) {
    const parts = path.split("/");
    const file = parts.map((_, i) => parts.slice(0, i).join("/")).find((above) => after.has(above));
    if (file) problems.push(`"${file}" is a hidden file, so "${path}" can't be one under it`);
  }
  if (problems.length > 0) throw unsaved([...new Set(problems)]);
  return {
    put: Object.fromEntries(write.map(({ path, content }) => [`${root}/${path}`, Buffer.from(content, "base64")])),
    remove: remove.filter((path) => !write.some((w) => w.path === path)).map((path) => `${root}/${path}`),
  };
}

const unsaved = (problems: string[]) =>
  new EngineError("invalid-benchmark", `The Benchmark Case can't be saved: ${problems.join("; ")}`, problems);

/** What a Case is checked against: its Workflow's Run Inputs, and its Benchmark's judges. */
interface Header {
  inputs: RunInputDecl[] | undefined;
  judges?: string[];
}

/** The Cases of a Benchmark and their files, by Case id. */
async function caseFiles(source: BenchmarkSource, workflowId: string) {
  const root = benchmarkFolder(workflowId);
  const files = await source.branch.files(`${root}/`);
  const cases = new Map<string, string>();
  const hidden = new Map<string, string[]>();
  for (const f of files) {
    const path = f.path.slice(root.length + 1);
    const id = CASE_FILE.exec(path)?.[1];
    if (id) cases.set(id, f.id);
    const own = /^cases\/([A-Za-z0-9][A-Za-z0-9_-]*)\/(.+)$/.exec(path);
    if (own) hidden.set(own[1]!, [...(hidden.get(own[1]!) ?? []), own[2]!]);
  }
  return { root, cases: new Map([...cases].sort(([a], [b]) => a.localeCompare(b))), hidden, files };
}

async function readCase(
  source: BenchmarkSource,
  { inputs: declared, judges }: Header,
  id: string,
  blob: string,
  hidden: string[],
): Promise<BenchmarkCaseDraft> {
  let parsed;
  try {
    parsed = parseAs(CaseSchema, await source.branch.text(blob), `cases/${id}.yaml`);
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    return { id, inputs: {}, hidden, problems: e.problems, unreadable: true };
  }
  const from = parsed.commit ? await source.git.resolveCommit(parsed.commit) : undefined;
  const unavailable = !!parsed.commit && !from;
  const problems = [
    ...caseProblems(declared, parsed, from).filter(
      (p) => !(unavailable && p === startProblems(parsed.commit, from)[0]),
    ),
    ...(parsed.grader?.type === "judge" ? judgeProblems(judges, await savedProfiles(source.workspaceDir)) : []),
  ];
  const result = await source.git.resolveCommit(`refs/telemachus/cases/${id}/result`);
  return {
    ...parsed,
    id,
    hidden: hidden.sort(),
    problems,
    unavailable,
    referenceResult: result ? "here" : "not-on-this-machine",
  };
}

/** A Workflow's Benchmark as the branch has it; with no Cases and every setting its default while it has none. */
export async function readBenchmarkDraft(source: BenchmarkSource, id: string): Promise<BenchmarkDraft> {
  const found = await caseFiles(source, id);
  const {
    judges = [],
    allowedHosts,
    allowedEnv,
    timeLimitMinutes,
    simulatedOperator,
  } = await readSettings(source.branch, id);
  const header = { inputs: await source.inputsOf(id), judges };
  const cases = await Promise.all(
    [...found.cases].map(([caseId, blob]) => readCase(source, header, caseId, blob, found.hidden.get(caseId) ?? [])),
  );
  return {
    id,
    judges,
    allowedHosts,
    allowedEnv,
    timeLimitMinutes,
    ...(simulatedOperator ? { simulatedOperator } : {}),
    cases,
  };
}

/** Writes a Benchmark's settings file, leaving the rest of the file as it is. */
async function changeSettings(
  source: BenchmarkSource,
  id: string,
  change: (doc: ReturnType<typeof parseDocument>) => void,
  message: string,
): Promise<BenchmarkDraft> {
  const root = benchmarkFolder(id);
  const doc = parseDocument((await source.branch.read(`${root}/${SETTINGS_FILE}`)) ?? "");
  // A file with only comments has no map to change yet.
  if (doc.contents === null) doc.contents = doc.createNode({}) as unknown as null;
  change(doc);
  await source.branch.write({ put: { [`${root}/${SETTINGS_FILE}`]: doc.toString() } }, message);
  return readBenchmarkDraft(source, id);
}

/** Writes a Benchmark's Trial Confinement settings. */
export async function setBenchmarkSettings(
  source: BenchmarkSource,
  id: string,
  settings: BenchmarkSettingsDoc,
): Promise<BenchmarkDraft> {
  const parsed = SettingsSchema.safeParse(settings);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new EngineError("invalid-benchmark", `The settings can't be saved: ${problems.join("; ")}`, problems);
  }
  const { simulatedOperator } = parsed.data;
  if (simulatedOperator && !findModelProfile(await savedProfiles(source.workspaceDir), simulatedOperator)) {
    const problems = [`there is no Model Profile "${simulatedOperator}" for its Simulated Operator`];
    throw new EngineError("invalid-benchmark", `The settings can't be saved: ${problems.join("; ")}`, problems);
  }
  const defaults = SettingsSchema.parse({});
  return changeSettings(
    source,
    id,
    (doc) => {
      for (const key of Object.keys(SettingsSchema.shape) as (keyof typeof defaults)[]) {
        const value = parsed.data[key];
        // What is only the default, or left out, is left out of the file.
        if (JSON.stringify(value) === JSON.stringify(defaults[key])) doc.delete(key);
        else doc.set(key, doc.createNode(value));
      }
    },
    `Settings of ${id}`,
  );
}

/** Names the judges of a Benchmark in its settings. */
export async function setBenchmarkJudges(
  source: BenchmarkSource,
  id: string,
  judges: string[],
): Promise<BenchmarkDraft> {
  const invalid = (problems: string[]) =>
    new EngineError("invalid-benchmark", `The judge can't be saved: ${problems.join("; ")}`, problems);
  const parsed = BenchmarkSchema.shape.judges.unwrap().safeParse(judges);
  if (!parsed.success) throw invalid(parsed.error.issues.map((i) => i.message));
  const profiles = await savedProfiles(source.workspaceDir);
  const problems = judgeProblems(parsed.data, profiles);
  if (problems.length > 0) throw invalid(problems);
  return changeSettings(
    source,
    id,
    (doc) => doc.set("judges", doc.createNode(parsed.data.map((name) => findModelProfile(profiles, name)!.name))),
    `Judges of ${id}`,
  );
}

/** Checks a Case, then writes its file, readable and without what is only the default, and its hidden files. */
async function writeCase(
  source: BenchmarkSource,
  workflowId: string,
  id: string,
  { hiddenFileChanges, ...doc }: BenchmarkCaseDoc,
  existingHidden: string[],
  message: string,
) {
  const { git } = source;
  // A branch or HEAD is pinned here: the Case file holds a commit id.
  const pin = async (ref: string) => {
    const commit = await git.resolveCommit(ref);
    if (!commit) throw unsaved([`there is no commit "${ref}" in this Workspace`]);
    return commit;
  };
  const { reference } = doc;
  const result = CaseSchema.safeParse({
    ...doc,
    commit: doc.commit ? await pin(String(doc.commit)) : undefined,
    ...(reference && "commit" in reference ? { reference: { commit: await pin(reference.commit) } } : {}),
    // git applies a patch only when its last line ends.
    ...(reference && "patch" in reference ? { reference: { patch: reference.patch.replace(/\n?$/, "\n") } } : {}),
  });
  if (!result.success) throw unsaved(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const { commit, inputs, grader } = result.data;
  const declared = await source.inputsOf(workflowId);
  const problems = [
    ...(commit ? [] : ["it declares no commit: give it one"]),
    ...(declared ? validateInputs(declared, inputs, "Workflow") : []),
  ];
  if (problems.length > 0) throw unsaved(problems);
  const root = benchmarkFolder(workflowId);
  const hidden = planHiddenFiles(`${root}/cases/${id}`, existingHidden, hiddenFileChanges);
  const form = {
    ...(commit ? { commit } : {}),
    ...(Object.keys(inputs).length ? { inputs } : {}),
    ...(grader ? { grader: withoutDefaults(grader) } : {}),
    ...(result.data.reference ? { reference: result.data.reference } : {}),
  };
  await source.branch.write(
    { put: { ...hidden.put, [`${root}/cases/${id}.yaml`]: stringify(form) }, remove: hidden.remove },
    message,
  );
}

const draftOf = async (source: BenchmarkSource, workflowId: string, id: string) => {
  const found = await caseFiles(source, workflowId);
  const { judges = [] } = await readSettings(source.branch, workflowId);
  return readCase(
    source,
    { inputs: await source.inputsOf(workflowId), judges },
    id,
    found.cases.get(id)!,
    found.hidden.get(id) ?? [],
  );
};

export async function addBenchmarkCase(
  source: BenchmarkSource,
  workflowId: string,
  { id, ...given }: BenchmarkCaseDoc & { id: string },
): Promise<BenchmarkCaseDraft> {
  if (!ID_PATTERN.test(id))
    throw new EngineError(
      "invalid-benchmark",
      `"${id}" can't name a Benchmark Case: use letters, digits, "-" and "_", starting with a letter or digit`,
    );
  const found = await caseFiles(source, workflowId);
  // Its hidden files may have been put there first, so only a Case file makes the name taken.
  if (found.cases.has(id))
    throw new EngineError(
      "benchmark-case-exists",
      `The Benchmark of "${workflowId}" already has a Benchmark Case "${id}"`,
    );
  await writeCase(source, workflowId, id, given, found.hidden.get(id) ?? [], `Add case ${id} to ${workflowId}`);
  return draftOf(source, workflowId, id);
}

export async function saveBenchmarkCase(
  source: BenchmarkSource,
  workflowId: string,
  caseId: string,
  given: BenchmarkCaseDoc,
): Promise<BenchmarkCaseDraft> {
  const found = await caseFiles(source, workflowId);
  if (!found.cases.has(caseId))
    throw new EngineError(
      "unknown-benchmark-case",
      `The Benchmark of "${workflowId}" has no Benchmark Case "${caseId}"`,
    );
  await writeCase(
    source,
    workflowId,
    caseId,
    given,
    found.hidden.get(caseId) ?? [],
    `Change case ${caseId} of ${workflowId}`,
  );
  return draftOf(source, workflowId, caseId);
}

/** Deletes a Benchmark with all its Cases, hidden files, Calibration Labels and Benchmark Run summaries. */
export async function deleteBenchmark(source: BenchmarkSource, workflowId: string): Promise<void> {
  const root = benchmarkFolder(workflowId);
  if ((await source.branch.files(`${root}/`)).length === 0)
    throw new EngineError("unknown-benchmark", `No Benchmark for Workflow "${workflowId}" in this Workspace`);
  await source.branch.write({ removeFolders: [root] }, `Delete the Benchmark of ${workflowId}`);
}

export async function deleteBenchmarkCase(source: BenchmarkSource, workflowId: string, caseId: string): Promise<void> {
  const root = benchmarkFolder(workflowId);
  const found = await caseFiles(source, workflowId);
  if (!found.cases.has(caseId))
    throw new EngineError(
      "unknown-benchmark-case",
      `The Benchmark of "${workflowId}" has no Benchmark Case "${caseId}"`,
    );
  await source.branch.write(
    { remove: [`${root}/cases/${caseId}.yaml`], removeFolders: [`${root}/cases/${caseId}`] },
    `Delete case ${caseId} of ${workflowId}`,
  );
}

/** Adds a Case with a Run's base commit and Run Inputs, and no Grader yet. */
export async function caseFromRun(
  source: BenchmarkSource,
  workflowId: string,
  run: RunRecord | undefined,
  runId: string,
): Promise<BenchmarkCaseDraft> {
  if (!run) throw new EngineError("unknown-run", `No Run "${runId}"`);
  if (run.trial) throw new EngineError("run-is-trial", `Run "${runId}" is a Trial: its Benchmark Case already exists`);
  if (!run.baseCommit)
    throw new EngineError("invalid-benchmark", "This Run has no commit it started from, so no Case can be made of it");
  const taken = (await caseFiles(source, workflowId)).cases;
  const base = `run-${run.id.slice(0, 8)}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return addBenchmarkCase(source, workflowId, { id, commit: run.baseCommit, inputs: run.inputs });
}
