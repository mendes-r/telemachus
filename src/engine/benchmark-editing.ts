/**
 * Writing a Benchmark on its branch: its settings, a Benchmark Case's criteria, and deleting its Benchmark Cases. Each
 * change is one commit on `telemachus/benchmarks`, made without touching the working copy (benchmark-branch.ts). A Case
 * is made only by freezing a Reference Run (reference-runs.ts).
 */
import { parseDocument } from "yaml";
import { z } from "zod";
import { benchmarkFolder } from "./benchmark-branch.js";
import {
  BenchmarkSchema,
  CASE_FILE,
  caseProblems,
  CaseSchema,
  GraderSchema,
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
import { EngineError, type RunInputValue } from "./runs.js";

/** A Benchmark Case as the branch has it. */
export interface BenchmarkCaseDraft {
  id: string;
  commit?: string;
  inputs: Record<string, RunInputValue>;
  grader?: z.infer<typeof CaseSchema>["grader"];
  reference?: z.infer<typeof CaseSchema>["reference"];
  /** What the Reference Run it was frozen from left. */
  referenceRun?: z.infer<typeof CaseSchema>["referenceRun"];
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

export const draftOf = async (source: BenchmarkSource, workflowId: string, id: string) => {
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

/**
 * Changes the criteria of a frozen Case, leaving the rest of its file as it is. Benchmark Runs made before are then
 * excluded from Comparisons on the Case, whose Grader hash has changed.
 */
export async function setCaseCriteria(
  source: BenchmarkSource,
  workflowId: string,
  caseId: string,
  grader: unknown,
): Promise<BenchmarkCaseDraft> {
  const found = await caseFiles(source, workflowId);
  const blob = found.cases.get(caseId);
  if (!blob)
    throw new EngineError(
      "unknown-benchmark-case",
      `The Benchmark of "${workflowId}" has no Benchmark Case "${caseId}"`,
    );
  const parsed = GraderSchema.safeParse(grader);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => ["grader", ...i.path].join(".") + `: ${i.message}`);
    throw new EngineError("invalid-benchmark", `The criteria can't be saved: ${problems.join("; ")}`, problems);
  }
  const doc = parseDocument(await source.branch.text(blob));
  doc.set("grader", doc.createNode(withoutDefaults(parsed.data)));
  await source.branch.write(
    { put: { [`${found.root}/cases/${caseId}.yaml`]: doc.toString() } },
    `Change the criteria of case ${caseId} of ${workflowId}`,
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
