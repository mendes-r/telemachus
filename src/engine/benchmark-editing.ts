/**
 * Writing Benchmarks in the working copy: creating one, and adding, changing and deleting its Benchmark Cases, as the
 * plain YAML a Designer could write by hand. Nothing here commits; `readBenchmark` reads only what the Designer did.
 */
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { parseDocument, stringify } from "yaml";
import { z } from "zod";
import {
  BENCHMARKS_DIR,
  BenchmarkSchema,
  CASE_FILE,
  caseProblems,
  CaseSchema,
  ID_PATTERN,
  judgeProblems,
  parseAs,
  startingFilesFolder,
  startProblems,
} from "./benchmarks.js";
import { withoutDefaults } from "./grader-kinds.js";
import { findModelProfile, type ModelProfile } from "./model-profile.js";
import { loadModelProfiles } from "./model-profiles-file.js";
import {
  filesUnder,
  hiddenFilesFolder,
  planHiddenFiles,
  planStartingFiles,
  planStartingFilesCopy,
  StartingFileChangesSchema,
  type PlannedStartingFiles,
  type StartingFileChanges,
} from "./starting-files.js";
import { EngineError, validateInputs, type RunInputValue, type RunRecord } from "./runs.js";
import { carriedIntoTrials } from "./trial-repository.js";
import type { RunInputDecl } from "./workflow-schema.js";
import type { WorkspaceGit } from "./workspace-git.js";

/** A Benchmark Case as it is given to be written. Its `commit` may be any name git knows; the id is what is kept. */
export type BenchmarkCaseDoc = z.input<typeof CaseSchema> & {
  /** Made as the Case is saved, so that neither is written without the other. */
  startingFileChanges?: StartingFileChanges;
  /** The same, for the hidden files its Grader reads, such as tests. */
  hiddenFileChanges?: StartingFileChanges;
};

/** A Benchmark Case as the working copy has it. */
export interface BenchmarkCaseDraft {
  id: string;
  /** Absent for a Case that starts from Starting Files. */
  commit?: string;
  inputs: Record<string, RunInputValue>;
  grader?: z.infer<typeof CaseSchema>["grader"];
  reference?: z.infer<typeof CaseSchema>["reference"];
  /** Its hidden files, by path inside the Trial repository. */
  hidden: string[];
  /** Its Starting Files, by path inside the Trial repository. */
  startingFiles: string[];
  /** Why a Benchmark Run would refuse it. */
  problems: string[];
  /** Its file can't be read, so it is put right by hand: what is above is not what the file says. */
  unreadable?: true;
}

export interface BenchmarkDraft {
  id: string;
  name: string;
  inputs: RunInputDecl[];
  /** The Model Profiles that grade its Judge Grader Cases, as `benchmark.yaml` names them. */
  judges: string[];
  /** What Trial Confinement holds its Trials to, each as its default where `benchmark.yaml` says nothing. */
  allowedHosts: string[];
  allowedEnv: string[];
  timeLimitMinutes: number;
  /** The Model Profile that answers its Trials' Operator Questions, as `benchmark.yaml` names it. */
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

export interface NewBenchmark {
  name: string;
  inputs?: z.input<typeof BenchmarkSchema>["inputs"];
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const entries = (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);

/** The folder of a Benchmark. Refuses an id that could point outside the Benchmarks folder. */
function folderOf(workspaceDir: string, id: string): string {
  if (!ID_PATTERN.test(id)) throw new EngineError("unknown-benchmark", `No Benchmark "${id}" in this Workspace`);
  return join(workspaceDir, BENCHMARKS_DIR, id);
}

/** The `benchmark.yaml` of a Benchmark of the working copy, and its folder. */
export async function readBenchmarkFile(workspaceDir: string, id: string) {
  const folder = folderOf(workspaceDir, id);
  const source = await readFile(join(folder, "benchmark.yaml"), "utf8").catch(() => {
    throw new EngineError("unknown-benchmark", `No Benchmark "${id}" in this Workspace`);
  });
  return { folder, ...parseAs(BenchmarkSchema, source, `${BENCHMARKS_DIR}/${id}/benchmark.yaml`) };
}

/** The Case files of a Benchmark, by Case id. */
async function caseFiles(folder: string): Promise<Map<string, string>> {
  const found = (await entries(join(folder, "cases"))).flatMap((e) => {
    const id = CASE_FILE.exec(`cases/${e.name}`)?.[1];
    return e.isFile() && id ? [[id, join(folder, "cases", e.name)] as const] : [];
  });
  return new Map(found.sort(([a], [b]) => a.localeCompare(b)));
}

/** What a Case is checked against: its Benchmark's Run Inputs and judges. */
interface Header {
  folder: string;
  inputs: RunInputDecl[];
  judges?: string[];
}

/** The Model Profiles a judge can be: those in the file, which can be committed. */
const savedProfiles = async (workspaceDir: string): Promise<ModelProfile[]> =>
  (await loadModelProfiles(workspaceDir)).profiles.filter((p) => p.saved);

async function readCase(
  git: WorkspaceGit,
  workspaceDir: string,
  { folder, inputs: declared, judges }: Header,
  id: string,
  path: string,
): Promise<BenchmarkCaseDraft> {
  const hidden = await filesUnder(join(folder, hiddenFilesFolder(id)));
  const startingFiles = await filesUnder(join(folder, startingFilesFolder(id)));
  let parsed;
  try {
    parsed = parseAs(CaseSchema, await readFile(path, "utf8"), relative(folder, path).split(sep).join("/"));
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    return { id, inputs: {}, hidden, startingFiles, problems: e.problems, unreadable: true };
  }
  const from = parsed.commit ? await git.resolveCommit(parsed.commit) : undefined;
  const problems = [
    ...caseProblems(declared, id, parsed, from, startingFiles.length > 0),
    ...(parsed.grader?.type === "judge" ? judgeProblems(judges, await savedProfiles(workspaceDir)) : []),
  ];
  return { ...parsed, id, hidden, startingFiles, problems };
}

export async function readBenchmarkDraft(workspaceDir: string, git: WorkspaceGit, id: string): Promise<BenchmarkDraft> {
  const found = await readBenchmarkFile(workspaceDir, id);
  const cases = await Promise.all(
    [...(await caseFiles(found.folder))].map(([caseId, path]) => readCase(git, workspaceDir, found, caseId, path)),
  );
  const { name, inputs, judges = [], allowedHosts, allowedEnv, timeLimitMinutes, simulatedOperator } = found;
  return {
    id,
    name,
    inputs,
    judges,
    allowedHosts,
    allowedEnv,
    timeLimitMinutes,
    ...(simulatedOperator ? { simulatedOperator } : {}),
    cases,
  };
}

/** Writes a Benchmark's Trial Confinement settings in its `benchmark.yaml`, leaving the rest of the file as it is. */
export async function setBenchmarkSettings(
  workspaceDir: string,
  git: WorkspaceGit,
  id: string,
  settings: BenchmarkSettingsDoc,
): Promise<BenchmarkDraft> {
  const { folder } = await readBenchmarkFile(workspaceDir, id);
  const parsed = SettingsSchema.safeParse(settings);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new EngineError("invalid-benchmark", `The settings can't be saved: ${problems.join("; ")}`, problems);
  }
  const { simulatedOperator } = parsed.data;
  if (simulatedOperator && !findModelProfile(await savedProfiles(workspaceDir), simulatedOperator)) {
    const problems = [`there is no Model Profile "${simulatedOperator}" for its Simulated Operator`];
    throw new EngineError("invalid-benchmark", `The settings can't be saved: ${problems.join("; ")}`, problems);
  }
  const path = join(folder, "benchmark.yaml");
  const doc = parseDocument(await readFile(path, "utf8"));
  const defaults = SettingsSchema.parse({});
  for (const key of Object.keys(SettingsSchema.shape) as (keyof typeof defaults)[]) {
    const value = parsed.data[key];
    // What is only the default, or left out, is left out of the file.
    if (JSON.stringify(value) === JSON.stringify(defaults[key])) doc.delete(key);
    else doc.set(key, doc.createNode(value));
  }
  await writeFile(path, doc.toString());
  return readBenchmarkDraft(workspaceDir, git, id);
}

/** Names the judges of a Benchmark in its `benchmark.yaml`, leaving the rest of the file as it is. */
export async function setBenchmarkJudges(
  workspaceDir: string,
  git: WorkspaceGit,
  id: string,
  judges: string[],
): Promise<BenchmarkDraft> {
  const { folder } = await readBenchmarkFile(workspaceDir, id);
  const invalid = (problems: string[]) =>
    new EngineError("invalid-benchmark", `The judge can't be saved: ${problems.join("; ")}`, problems);
  const parsed = BenchmarkSchema.shape.judges.unwrap().safeParse(judges);
  if (!parsed.success) throw invalid(parsed.error.issues.map((i) => i.message));
  const profiles = await savedProfiles(workspaceDir);
  const problems = judgeProblems(parsed.data, profiles);
  if (problems.length > 0) throw invalid(problems);
  const path = join(folder, "benchmark.yaml");
  const doc = parseDocument(await readFile(path, "utf8"));
  doc.set("judges", doc.createNode(parsed.data.map((name) => findModelProfile(profiles, name)!.name)));
  await writeFile(path, doc.toString());
  return readBenchmarkDraft(workspaceDir, git, id);
}

/** Why Run Inputs can't be declared together. */
const twice = (inputs: RunInputDecl[]) =>
  inputs.flatMap((input, i, all) =>
    all.findIndex((other) => other.name === input.name) < i ? [`Run Input "${input.name}" is declared twice`] : [],
  );

/** Run Inputs as `benchmark.yaml` has them: one that is required, the default, doesn't say so. */
const asWritten = (inputs: RunInputDecl[]) => inputs.map(({ required, ...i }) => (required ? i : { ...i, required }));

/**
 * Declares a Benchmark's Run Inputs in its `benchmark.yaml`, leaving the rest of the file as it is. Its Cases are left
 * as they are: one whose Run Inputs no longer match says so, until it is changed too.
 */
export async function setBenchmarkInputs(
  workspaceDir: string,
  git: WorkspaceGit,
  id: string,
  inputs: z.input<typeof BenchmarkSchema>["inputs"],
): Promise<BenchmarkDraft> {
  const { folder } = await readBenchmarkFile(workspaceDir, id);
  const parsed = BenchmarkSchema.shape.inputs.safeParse(inputs);
  const problems = parsed.success
    ? twice(parsed.data)
    : parsed.error.issues.map((i) => `inputs.${i.path.join(".")}: ${i.message}`);
  if (!parsed.success || problems.length > 0)
    throw new EngineError("invalid-benchmark", `The Run Inputs can't be saved: ${problems.join("; ")}`, problems);
  const path = join(folder, "benchmark.yaml");
  const doc = parseDocument(await readFile(path, "utf8"));
  if (parsed.data.length === 0) doc.delete("inputs");
  else doc.set("inputs", doc.createNode(asWritten(parsed.data)));
  await writeFile(path, doc.toString());
  return readBenchmarkDraft(workspaceDir, git, id);
}

export async function createBenchmark(
  workspaceDir: string,
  git: WorkspaceGit,
  { name, inputs = [] }: NewBenchmark,
): Promise<BenchmarkDraft> {
  const parsed = BenchmarkSchema.safeParse({ name: name.trim(), inputs });
  const problems = parsed.success
    ? twice(parsed.data.inputs)
    : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  if (!parsed.success || problems.length > 0)
    throw new EngineError("invalid-benchmark", `The Benchmark can't be created: ${problems.join("; ")}`, problems);
  const base =
    parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "benchmark";
  let id = base;
  for (let n = 2; await exists(folderOf(workspaceDir, id)); n++) id = `${base}-${n}`;
  const folder = folderOf(workspaceDir, id);
  await mkdir(folder, { recursive: true });
  const form = {
    name: parsed.data.name,
    ...(parsed.data.inputs.length ? { inputs: asWritten(parsed.data.inputs) } : {}),
  };
  await writeFile(join(folder, "benchmark.yaml"), stringify(form));
  return readBenchmarkDraft(workspaceDir, git, id);
}

const unsaved = (problems: string[]) =>
  new EngineError("invalid-benchmark", `The Benchmark Case can't be saved: ${problems.join("; ")}`, problems);

/** The changes to its Starting Files and hidden files a given Case asks for, checked, and the Case without them. */
async function planned(
  folder: string,
  id: string,
  { startingFileChanges, hiddenFileChanges, ...doc }: BenchmarkCaseDoc,
) {
  const parse = (given: StartingFileChanges | undefined) => {
    const changes = StartingFileChangesSchema.safeParse(given ?? {});
    if (!changes.success) throw unsaved(changes.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    return changes.data;
  };
  const files = await planStartingFiles(folder, id, parse(startingFileChanges));
  const hidden = await planHiddenFiles(folder, id, parse(hiddenFileChanges));
  const problems = [...files.problems, ...hidden.problems];
  if (problems.length > 0) throw unsaved(problems);
  return { doc, files, hidden };
}

/** Checks a Case, then changes its Starting Files and writes its file, readable and without what is only the default. */
async function writeCase(
  git: WorkspaceGit,
  declared: RunInputDecl[],
  id: string,
  path: string,
  doc: z.input<typeof CaseSchema>,
  files: PlannedStartingFiles,
  hidden?: PlannedStartingFiles,
) {
  // A branch or HEAD is pinned here: the Case file holds a commit id.
  const pin = async (ref: string) => {
    const commit = await git.resolveCommit(ref);
    if (!commit) throw unsaved([`there is no commit "${ref}" in this Workspace`]);
    return commit;
  };
  const { reference } = doc;
  const result = CaseSchema.safeParse({
    ...doc,
    // An empty one is none: a Case with Starting Files has no commit.
    commit: doc.commit ? await pin(String(doc.commit)) : undefined,
    ...(reference && "commit" in reference ? { reference: { commit: await pin(reference.commit) } } : {}),
    // git applies a patch only when its last line ends.
    ...(reference && "patch" in reference ? { reference: { patch: reference.patch.replace(/\n?$/, "\n") } } : {}),
  });
  if (!result.success) throw unsaved(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const { commit, inputs, grader } = result.data;
  const problems = [
    ...startProblems(id, result.data, commit, files.after.length > 0),
    ...validateInputs(declared, inputs, "Benchmark"),
  ];
  if (problems.length > 0) throw unsaved(problems);
  const form = {
    ...(commit ? { commit } : {}),
    ...(Object.keys(inputs).length ? { inputs } : {}),
    ...(grader ? { grader: withoutDefaults(grader) } : {}),
    ...(result.data.reference ? { reference: result.data.reference } : {}),
  };
  await files.apply();
  await hidden?.apply();
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, stringify(form));
}

export async function addBenchmarkCase(
  workspaceDir: string,
  git: WorkspaceGit,
  benchmarkId: string,
  { id, ...given }: BenchmarkCaseDoc & { id: string },
): Promise<BenchmarkCaseDraft> {
  const found = await readBenchmarkFile(workspaceDir, benchmarkId);
  const { folder, inputs } = found;
  if (!ID_PATTERN.test(id))
    throw new EngineError(
      "invalid-benchmark",
      `"${id}" can't name a Benchmark Case: use letters, digits, "-" and "_", starting with a letter or digit`,
    );
  // Its hidden files may have been put there first, so only a Case file makes the name taken.
  if ((await caseFiles(folder)).has(id))
    throw new EngineError("benchmark-case-exists", `Benchmark "${benchmarkId}" already has a Benchmark Case "${id}"`);
  const path = join(folder, "cases", `${id}.yaml`);
  const { doc, files, hidden } = await planned(folder, id, given);
  await writeCase(git, inputs, id, path, doc, files, hidden);
  return readCase(git, workspaceDir, found, id, path);
}

/** The file of a Benchmark Case that exists. */
async function caseFile(folder: string, benchmarkId: string, caseId: string): Promise<string> {
  const path = (await caseFiles(folder)).get(caseId);
  if (!path)
    throw new EngineError("unknown-benchmark-case", `Benchmark "${benchmarkId}" has no Benchmark Case "${caseId}"`);
  return path;
}

export async function saveBenchmarkCase(
  workspaceDir: string,
  git: WorkspaceGit,
  benchmarkId: string,
  caseId: string,
  given: BenchmarkCaseDoc,
): Promise<BenchmarkCaseDraft> {
  const found = await readBenchmarkFile(workspaceDir, benchmarkId);
  const path = await caseFile(found.folder, benchmarkId, caseId);
  const { doc, files, hidden } = await planned(found.folder, caseId, given);
  await writeCase(git, found.inputs, caseId, path, doc, files, hidden);
  return readCase(git, workspaceDir, found, caseId, path);
}

/** Deletes a Benchmark's folder: its Cases, Starting Files, hidden files and Calibration Labels. Nothing is committed. */
export async function deleteBenchmark(workspaceDir: string, benchmarkId: string): Promise<void> {
  const { folder } = await readBenchmarkFile(workspaceDir, benchmarkId);
  await rm(folder, { recursive: true });
}

export async function deleteBenchmarkCase(workspaceDir: string, benchmarkId: string, caseId: string): Promise<void> {
  const folder = folderOf(workspaceDir, benchmarkId);
  await rm(await caseFile(folder, benchmarkId, caseId));
  for (const own of [`cases/${caseId}`, startingFilesFolder(caseId)])
    await rm(join(folder, own), { recursive: true, force: true });
}

/** The Run a Case can be made of, with the commit it started from. */
function startOf(run: RunRecord | undefined, runId: string): RunRecord & { baseCommit: string } {
  if (!run) throw new EngineError("unknown-run", `No Run "${runId}"`);
  if (run.trial) throw new EngineError("run-is-trial", `Run "${runId}" is a Trial: its Benchmark Case already exists`);
  if (!run.baseCommit)
    throw new EngineError("invalid-benchmark", "This Run has no commit it started from, so no Case can be made of it");
  return run as RunRecord & { baseCommit: string };
}

/** The tracked files of a Run's base commit that a portable Case would carry. */
const carriedBy = async (git: WorkspaceGit, commit: string) =>
  (await git.sizedFilesAt(commit)).filter(carriedIntoTrials);

export async function startingFilesFromRun(
  git: WorkspaceGit,
  run: RunRecord | undefined,
  runId: string,
): Promise<{ files: number; bytes: number }> {
  const files = await carriedBy(git, startOf(run, runId).baseCommit);
  return { files: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0) };
}

export async function caseFromRun(
  workspaceDir: string,
  git: WorkspaceGit,
  benchmarkId: string,
  run: RunRecord | undefined,
  runId: string,
  { startingFiles = false }: { startingFiles?: boolean } = {},
): Promise<BenchmarkCaseDraft> {
  const from = startOf(run, runId);
  const found = await readBenchmarkFile(workspaceDir, benchmarkId);
  const { folder, inputs } = found;
  const taken = await caseFiles(folder);
  const base = `run-${from.id.slice(0, 8)}`;
  let id = base;
  // A copy goes into a folder that holds nothing: what is there already would be taken for part of the Case.
  const used = async (id: string) =>
    taken.has(id) ||
    (startingFiles &&
      ((await exists(join(folder, "cases", id))) || (await exists(join(folder, startingFilesFolder(id))))));
  for (let n = 2; await used(id); n++) id = `${base}-${n}`;
  if (!startingFiles)
    return addBenchmarkCase(workspaceDir, git, benchmarkId, { id, commit: from.baseCommit, inputs: from.inputs });

  const files = planStartingFilesCopy(folder, id, git, await carriedBy(git, from.baseCommit));
  if (files.problems.length > 0) throw unsaved(files.problems);
  const path = join(folder, "cases", `${id}.yaml`);
  await writeCase(git, inputs, id, path, { inputs: from.inputs }, files);
  return readCase(git, workspaceDir, found, id, path);
}
