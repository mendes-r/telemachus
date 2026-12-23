/**
 * Benchmarks, kept on the branch `telemachus/benchmarks` (ADR 0019), one folder per Workflow:
 *
 *     <workflow>/settings.yaml        its settings, and the judges of its Judge Grader Cases
 *     <workflow>/cases/<case>.yaml    one Benchmark Case
 *     <workflow>/cases/<case>/...     its hidden files, at the paths the Grader finds them in the Trial repository
 *     <workflow>/labels/<label>.yaml  one Calibration Label: the Designer's grade of a result, with a copy of it
 *
 * A Benchmark has no name or Run Inputs of its own: it is its Workflow's.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { benchmarkFolder, type BenchmarkBranch } from "./benchmark-branch.js";
import { parseHost } from "./confinement-proxy.js";
import { DEFAULT_THRESHOLDS, type CalibrationThresholds } from "./calibration.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS, DEFAULT_TIME_LIMIT_MINUTES } from "./grader-kinds.js";
import { PANEL } from "./judge-panel.js";
import { findModelProfile, resolvedProfile, samePair, type ModelProfile, type ResolvedModel } from "./model-profile.js";
import { MODEL_PROFILES_FILE, parseModelProfiles } from "./model-profiles-file.js";
import { EngineError, validateInputs, type RunInputValue } from "./runs.js";
import { PROVIDERS, type RunInputDecl } from "./workflow-schema.js";
import type { TreeFile, WorkspaceGit } from "./workspace-git.js";
/** A calibration threshold of a Benchmark: the default, or stricter. */
const raised = (number: z.ZodNumber, least: number) =>
  number.min(least, `can be raised above ${least}, never lowered`).optional();

const ThresholdsSchema = z.strictObject({
  minLabels: raised(z.number().int(), DEFAULT_THRESHOLDS.minLabels),
  minKappa: raised(z.number().max(1), DEFAULT_THRESHOLDS.minKappa),
  trustedLabels: raised(z.number().int(), DEFAULT_THRESHOLDS.trustedLabels),
  trustedKappa: raised(z.number().max(1), DEFAULT_THRESHOLDS.trustedKappa),
});

const GradeSchema = z.number().min(0).max(1);

export const LabelSchema = z.strictObject({
  case: z.string().min(1),
  label: z.union([z.literal("pass"), z.literal("fail"), GradeSchema]),
  /** What judges made of the result, so that their agreement can be measured wherever the Benchmark is. */
  judged: z.array(z.strictObject({ provider: z.enum(PROVIDERS), model: z.string(), grade: GradeSchema })).default([]),
  /** The copy of the result: what a judge is shown of it. */
  shown: z.string().min(1),
});

export type CalibrationLabelFile = z.infer<typeof LabelSchema>;

export const LABEL_FILE = /^labels\/[^/]+\.ya?ml$/;

export const thresholdsOf = (raisedTo: z.infer<typeof ThresholdsSchema> | undefined): CalibrationThresholds => ({
  ...DEFAULT_THRESHOLDS,
  ...(raisedTo as Partial<CalibrationThresholds> | undefined),
});

export const BenchmarkSchema = z.strictObject({
  /** The hosts a confined Trial can reach, `name` or `name:port`. None by default. */
  allowedHosts: z
    .array(z.string().refine((h) => !!parseHost(h), "must be a host name or address, `name` or `name:port`"))
    .default([]),
  /** The environment variables a confined Trial sees, besides `PATH`, `HOME` and `LANG`. */
  allowedEnv: z
    .array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "must be the name of an environment variable"))
    .default([]),
  /** How long a Trial's Run may take before it is cancelled and graded as the Workflow's failure. */
  timeLimitMinutes: z.number().positive().default(DEFAULT_TIME_LIMIT_MINUTES),
  /** The Model Profiles, by name, that grade every Case with a Judge Grader: one judge, or a Judge Panel. */
  judges: z.array(z.string().min(1)).min(1).optional(),
  /** The Model Profile, by name, that answers the Operator Questions of a Trial: the Simulated Operator. */
  simulatedOperator: z.string().min(1).optional(),
  /** How far its judges must agree with its Calibration Labels, when stricter than the defaults. */
  calibration: ThresholdsSchema.optional(),
});

function isRegExp(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

/** One kind of Grader. Another kind is another member of this union, told apart by `type`. */
export const GraderSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("command"),
    /** Run before `run`, in the same shell and directory. */
    setup: z.string().min(1).optional(),
    run: z.string().min(1),
    /** For `setup` and `run` together. */
    timeoutSeconds: z.number().positive().default(DEFAULT_GRADER_TIMEOUT_SECONDS),
  }),
  z
    .strictObject({
      type: z.literal("output-field"),
      /** A field of the Output of the Step the Trial ended on. */
      field: z.string().min(1),
      /** The value the field has to hold, exactly. */
      equals: z.union([z.string(), z.number(), z.boolean()]).optional(),
      /** A regular expression a text field has to match somewhere, instead of `equals`. */
      pattern: z.string().min(1).refine(isRegExp, "is not a valid regular expression").optional(),
    })
    .refine(
      (g) => (g.equals === undefined) !== (g.pattern === undefined),
      "give `equals` or `pattern`, one of the two",
    ),
  z.strictObject({
    type: z.literal("judge"),
    /** What the Benchmark's judge grades a Trial's result against. */
    rubric: z.string().min(1),
    scale: z.enum(["pass-fail", "score"]).default("pass-fail"),
  }),
]);

/** What a Reference Run left, kept in the Case it was frozen as: a reference to read, never a baseline. */
export const ReferenceRunSchema = z.strictObject({
  /** The grade its Grader gave the result, from 0 to 1, with the Grader's reasoning for it. */
  grade: GradeSchema.optional(),
  reasoning: z.string().optional(),
  /** The Designer's own grade of the result. */
  label: z.union([z.literal("pass"), z.literal("fail"), GradeSchema]).optional(),
  /** What the Run spent: costs in their own units, Turns, duration in milliseconds and Visits. */
  measurements: z
    .strictObject({
      costUsd: z.number().optional(),
      estimatedCostUsd: z.number().optional(),
      credits: z.number().optional(),
      turns: z.number(),
      latencyMs: z.number(),
      visits: z.number(),
    })
    .optional(),
  /** The Operator Questions its Steps asked and the Answers it was given. */
  questions: z.array(z.strictObject({ question: z.string(), answer: z.string() })).default([]),
});

export type ReferenceRunFile = z.infer<typeof ReferenceRunSchema>;

export const CaseSchema = z.strictObject({
  // A commit id, never a branch or HEAD: the Case is one fixed problem.
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/i, "must be a commit id")
    .optional(),
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  /** A Case made from a Run has none until the Designer writes it: a Measurement is refused until then. */
  grader: GraderSchema.optional(),
  /** A known solution of the Case: a commit, or a patch against what the Case starts from. */
  reference: z.union([z.strictObject({ commit: z.string() }), z.strictObject({ patch: z.string() })]).optional(),
  /** The Reference Run the Case was frozen from. A hand-made Case has none. */
  referenceRun: ReferenceRunSchema.optional(),
});

export type Grader = z.infer<typeof GraderSchema>;
export type CommandGrader = Extract<Grader, { type: "command" }>;
export type OutputFieldGrader = Extract<Grader, { type: "output-field" }>;
export type JudgeGrader = Extract<Grader, { type: "judge" }>;

/** What a Case starts from: a commit of the Workspace. */
export interface CaseStart {
  commit: string;
}

export interface BenchmarkCase {
  /** The Case file's name without extension. */
  id: string;
  start: CaseStart;
  inputs: Record<string, RunInputValue>;
  grader: Grader;
  reference?: z.infer<typeof CaseSchema>["reference"];
  /** What its Reference Run left; its Questions and Answers brief the Simulated Operator. */
  referenceRun?: ReferenceRunFile;
  /** Its hidden files, each with its path inside a Trial repository. */
  hidden: TreeFile[];
}

export interface Benchmark {
  /** Its Workflow's id. */
  id: string;
  allowedHosts: string[];
  allowedEnv: string[];
  timeLimitMinutes: number;
  /** The commit of the branch it was read at. */
  commit: string;
  cases: BenchmarkCase[];
  /** The judges of its Judge Grader Cases, as their Model Profiles were at HEAD; empty when no Case has one. */
  judges: ResolvedModel[];
  /** The Simulated Operator, as its Model Profile was at `commit`; absent when the Benchmark names none. */
  simulatedOperator?: ResolvedModel;
  /** Its Calibration Labels, when a Case has a Judge Grader. */
  labels: CalibrationLabelFile[];
  thresholds: CalibrationThresholds;
}

/** A Benchmark as the branch has it, for picking one. */
export interface BenchmarkSummary {
  /** Its Workflow's id. */
  id: string;
  cases: string[];
}

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const CASE_FILE = /^cases\/([A-Za-z0-9][A-Za-z0-9_-]*)\.ya?ml$/;
export const SETTINGS_FILE = "settings.yaml";

/** What a Benchmark's settings and Cases are read against: the branch, and the Workspace for what they refer to. */
export interface BenchmarkSource {
  workspaceDir: string;
  git: WorkspaceGit;
  branch: BenchmarkBranch;
  /** The Run Inputs a Workflow declares as the working copy has it; undefined when it can't be read. */
  inputsOf(workflowId: string): Promise<RunInputDecl[] | undefined>;
}

/** The Workflows that have a Benchmark, each with its Cases. */
export async function listBenchmarks({ branch }: BenchmarkSource): Promise<BenchmarkSummary[]> {
  const found: BenchmarkSummary[] = [];
  for (const id of (await branch.folders()).sort()) {
    const files = await branch.files(`${id}/cases/`);
    const cases = files.flatMap((f) => CASE_FILE.exec(f.path.slice(id.length + 1))?.[1] ?? []).sort();
    found.push({ id, cases });
  }
  return found;
}

/** A file of a Benchmark, parsed and checked against its schema. */
export function parseAs<T extends z.ZodType>(schema: T, source: string, file: string): z.infer<T> {
  const invalid = (why: string[]) =>
    new EngineError("invalid-benchmark", `${file} can't be read: ${why.join("; ")}`, why);
  let raw: unknown;
  try {
    raw = parse(source) ?? {};
  } catch (e) {
    throw invalid([`it is not valid YAML: ${(e as Error).message.split("\n")[0]}`]);
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw invalid(result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  return result.data;
}

/** Why what a Case declares to start from can't be used. */
export function startProblems(commit: string | undefined, from: string | undefined): string[] {
  if (!commit) return ["it declares no commit: give it one"];
  return from ? [] : [`there is no commit "${commit}" in this Workspace`];
}

/** Why the judges a Benchmark names can't grade, by the Model Profiles given; empty when they can. */
export function judgeProblems(judges: readonly string[] | undefined, profiles: readonly ModelProfile[]): string[] {
  if (!judges?.length) return ["its Benchmark names no judge"];
  const found = judges.map((name) => findModelProfile(profiles, name));
  const unknown = judges.flatMap((name, i) => (found[i] ? [] : [`there is no Model Profile "${name}" for its judge`]));
  if (judges.length === 1) return unknown;
  const size =
    judges.length < PANEL.smallest || judges.length > PANEL.largest
      ? [
          `its Benchmark names ${judges.length} judges: name one, or a Judge Panel of ${PANEL.smallest} to ${PANEL.largest}`,
        ]
      : [];
  return [...size, ...unknown, ...(size.length || unknown.length ? [] : panelProblems(found as ModelProfile[]))];
}

/** Why judges of a Judge Panel's size can't be one. */
function panelProblems(members: ModelProfile[]): string[] {
  const twice = members.find((m, i) => members.indexOf(m) !== i);
  if (twice) return [`its Judge Panel names "${twice.name}" twice`];
  const same = members.flatMap((m, i) => {
    const first = members.findIndex((other) => samePair(other, m));
    return first === i
      ? []
      : [
          `judges "${members[first]!.name}" and "${m.name}" are the same model, ${m.model} on ${m.provider}: each member needs its own`,
        ];
  });
  if (same.length > 0) return same;
  const providers = [...new Set(members.map((m) => m.provider))];
  return providers.length < PANEL.providers
    ? [
        `its Judge Panel has judges from ${providers.length} ${providers.length === 1 ? "Provider" : "Providers"} (${providers.join(", ")}): name judges from at least ${PANEL.providers}`,
      ]
    : [];
}

/** The Model Profiles as committed at `commit`, and which of `names` the working copy has changed. */
async function committedProfiles(
  workspaceDir: string,
  git: WorkspaceGit,
  commit: string,
  names: readonly string[],
): Promise<{ committed: ModelProfile[]; changed: string[] }> {
  const committed = parseModelProfiles((await git.fileAt(commit, MODEL_PROFILES_FILE)) ?? "").profiles;
  const current = parseModelProfiles(
    await readFile(join(workspaceDir, MODEL_PROFILES_FILE), "utf8").catch(() => ""),
  ).profiles;
  const same = (name: string) => {
    const [a, b] = [findModelProfile(committed, name), findModelProfile(current, name)];
    return a?.provider === b?.provider && a?.model === b?.model;
  };
  return { committed, changed: names.filter((name) => !same(name)) };
}

/**
 * The judges as committed at `commit`, the Workspace's HEAD. Refused while a judge's Model Profile differs in the
 * working copy: the Designer would be judged by another model than the one they see.
 */
async function readJudges(
  workspaceDir: string,
  git: WorkspaceGit,
  commit: string,
  names: readonly string[] | undefined,
): Promise<ResolvedModel[]> {
  const { committed, changed } = await committedProfiles(workspaceDir, git, commit, names ?? []);
  if (changed.length > 0) {
    const problems = changed.map((name) => `the judge's Model Profile "${name}" has uncommitted changes`);
    throw new EngineError(
      "uncommitted-benchmark",
      `Commit ${MODEL_PROFILES_FILE}, then start again: ${problems.join("; ")}`,
      problems,
    );
  }
  const problems = judgeProblems(names, committed);
  if (problems.length > 0)
    throw new EngineError("invalid-benchmark", `The Judge Grader can't be used: ${problems.join("; ")}`, problems);
  return names!.map((name) => resolvedProfile(findModelProfile(committed, name)!));
}

/** The Simulated Operator's Model Profile as committed at `commit`, refused for the same reasons as a judge's. */
async function readSimulatedOperator(
  workspaceDir: string,
  git: WorkspaceGit,
  commit: string,
  name: string,
): Promise<ResolvedModel> {
  const { committed, changed } = await committedProfiles(workspaceDir, git, commit, [name]);
  if (changed.length > 0) {
    const problems = [`the Simulated Operator's Model Profile "${name}" has uncommitted changes`];
    throw new EngineError(
      "uncommitted-benchmark",
      `Commit ${MODEL_PROFILES_FILE}, then start again: ${problems.join("; ")}`,
      problems,
    );
  }
  const profile = findModelProfile(committed, name);
  if (!profile) {
    const problems = [`there is no Model Profile "${name}" for its Simulated Operator`];
    throw new EngineError(
      "invalid-benchmark",
      `The Simulated Operator can't be used: ${problems.join("; ")}`,
      problems,
    );
  }
  return resolvedProfile(profile);
}

/** Why a Measurement would refuse a Case, given the commit its `commit` resolves to. */
export function caseProblems(
  declared: RunInputDecl[] | undefined,
  parsed: z.infer<typeof CaseSchema>,
  from: string | undefined,
): string[] {
  const { inputs, grader } = parsed;
  return [
    ...startProblems(parsed.commit, from),
    ...(declared ? validateInputs(declared, inputs, "Workflow") : []),
    ...(grader ? [] : ["it has no Grader yet"]),
  ];
}

/** The settings file of a Workflow's Benchmark, read; its defaults when it has none. */
export async function readSettings(branch: BenchmarkBranch, workflowId: string) {
  const root = benchmarkFolder(workflowId);
  const source = await branch.read(`${root}/${SETTINGS_FILE}`);
  return parseAs(BenchmarkSchema, source ?? "", `${root}/${SETTINGS_FILE}`);
}

/**
 * A Workflow's Benchmark as the branch has it now. Its Cases' Run Inputs are not checked here: which of them a Setup
 * can be given is for `fitting` to say, since the Setup measured may not be the working copy's.
 */
export async function readBenchmark(source: BenchmarkSource, id: string): Promise<Benchmark> {
  const { workspaceDir, git, branch } = source;
  const unknown = () => new EngineError("unknown-benchmark", `No Benchmark for Workflow "${id}" in this Workspace`);
  const root = benchmarkFolder(id);
  const commit = await branch.head();
  if (!commit) throw unknown();
  const files = new Map((await branch.files(`${root}/`, commit)).map((f) => [f.path.slice(root.length + 1), f]));
  if (files.size === 0) throw unknown();
  const casePaths = [...files.keys()].filter((path) => CASE_FILE.test(path)).sort();
  const wanted = [...(files.has(SETTINGS_FILE) ? [SETTINGS_FILE] : []), ...casePaths];
  const read = await branch.texts(wanted.map((path) => files.get(path)!.id));
  const texts = new Map(wanted.map((path, i) => [path, read[i]!]));
  const {
    judges: named,
    simulatedOperator: operatorName,
    calibration,
    ...settings
  } = parseAs(BenchmarkSchema, texts.get(SETTINGS_FILE) ?? "", `${root}/${SETTINGS_FILE}`);

  const cases: BenchmarkCase[] = [];
  for (const path of casePaths) {
    const caseId = CASE_FILE.exec(path)![1]!;
    const file = `${root}/${path}`;
    const parsed = parseAs(CaseSchema, texts.get(path)!, file);
    const from = parsed.commit ? await git.resolveCommit(parsed.commit) : undefined;
    // A teammate's Case whose commit this machine does not have is not measured, and not an error either.
    if (parsed.commit && !from) continue;
    const hiddenFolder = `cases/${caseId}/`;
    const hidden = [...files].flatMap(([p, f]) =>
      p.startsWith(hiddenFolder) ? [{ ...f, path: p.slice(hiddenFolder.length) }] : [],
    );
    const { reference, grader } = parsed;
    const solved = reference && "commit" in reference ? await git.resolveCommit(reference.commit) : undefined;
    const problems = [
      ...caseProblems(undefined, parsed, from),
      ...(reference && "commit" in reference && !solved
        ? [`there is no commit "${reference.commit}" in this Workspace`]
        : []),
    ];
    if (problems.length > 0 || !grader || !from)
      throw new EngineError("invalid-benchmark", `${file}: ${problems.join("; ")}`, problems);
    cases.push({
      id: caseId,
      start: { commit: from },
      inputs: parsed.inputs,
      grader,
      ...(solved ? { reference: { commit: solved } } : reference ? { reference } : {}),
      ...(parsed.referenceRun ? { referenceRun: parsed.referenceRun } : {}),
      hidden,
    });
  }
  if (cases.length === 0) throw new EngineError("invalid-benchmark", `The Benchmark of "${id}" has no Benchmark Cases`);
  const judged = cases.some((c) => c.grader.type === "judge");
  const head = (await git.resolveCommit("HEAD")) ?? "HEAD";
  const judges = judged ? await readJudges(workspaceDir, git, head, named) : [];
  const labelPaths = judged ? [...files.keys()].filter((p) => LABEL_FILE.test(p)).sort() : [];
  const labelTexts = await branch.texts(labelPaths.map((path) => files.get(path)!.id));
  const labels = labelPaths.map((path, i) => parseAs(LabelSchema, labelTexts[i]!, `${root}/${path}`));
  const simulatedOperator = operatorName
    ? await readSimulatedOperator(workspaceDir, git, head, operatorName)
    : undefined;
  return {
    id,
    ...settings,
    commit,
    cases,
    judges,
    ...(simulatedOperator ? { simulatedOperator } : {}),
    labels,
    thresholds: thresholdsOf(calibration),
  };
}
