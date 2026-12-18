/**
 * Benchmarks, committed in the Workspace:
 *
 *     .telemachus/benchmarks/<benchmark>/
 *       benchmark.yaml        its name and Run Inputs, and the judges of its Judge Grader Cases
 *       cases/<case>.yaml     one Benchmark Case
 *       cases/<case>/...      its hidden files, at the paths the Grader finds them in the Trial repository
 *       cases/<case>.start/...  its Starting Files, for a Case that starts from them instead of a commit
 *       labels/<label>.yaml   one Calibration Label: the Designer's grade of a result, with a copy of it
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { parseHost } from "./confinement-proxy.js";
import { DEFAULT_THRESHOLDS, type CalibrationThresholds } from "./calibration.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS, DEFAULT_TIME_LIMIT_MINUTES } from "./grader-kinds.js";
import { PANEL } from "./judge-panel.js";
import { findModelProfile, resolvedProfile, samePair, type ModelProfile, type ResolvedModel } from "./model-profile.js";
import { MODEL_PROFILES_FILE, parseModelProfiles } from "./model-profiles-file.js";
import { EngineError, validateInputs, type RunInputValue } from "./runs.js";
import { PROVIDERS, RunInputSchema, type RunInputDecl } from "./workflow-schema.js";
import type { TreeFile, WorkspaceGit } from "./workspace-git.js";

export const BENCHMARKS_DIR = ".telemachus/benchmarks";
export const BENCHMARK_RUNS_DIR = ".telemachus/benchmark-runs";
/** Where the summaries of Benchmark Runs and the Comparisons of them are kept, by Workflow. */
export const BENCHMARK_RESULTS_DIR = ".telemachus/benchmark-results";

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
  name: z.string().min(1),
  inputs: z.array(RunInputSchema).default([]),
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
const GraderSchema = z.discriminatedUnion("type", [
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

export const CaseSchema = z.strictObject({
  // A commit id, never a branch or HEAD: the Case is one fixed problem. A Case with Starting Files has none.
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/i, "must be a commit id")
    .optional(),
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  /** A Case made from a Run has none until the Designer writes it: a Benchmark Run is refused until then. */
  grader: GraderSchema.optional(),
  /** A known solution of the Case: a commit, or a patch against what the Case starts from. */
  reference: z.union([z.strictObject({ commit: z.string() }), z.strictObject({ patch: z.string() })]).optional(),
});

export type Grader = z.infer<typeof GraderSchema>;
export type CommandGrader = Extract<Grader, { type: "command" }>;
export type OutputFieldGrader = Extract<Grader, { type: "output-field" }>;
export type JudgeGrader = Extract<Grader, { type: "judge" }>;

/** What a Case starts from: a commit of the Workspace, or the Starting Files kept in its Benchmark. */
export type CaseStart = { commit: string } | { files: TreeFile[] };

export interface BenchmarkCase {
  /** The Case file's name without extension. */
  id: string;
  /** A commit by its full id, or Starting Files, each with its path inside a Trial repository. */
  start: CaseStart;
  inputs: Record<string, RunInputValue>;
  grader: Grader;
  reference?: z.infer<typeof CaseSchema>["reference"];
  /** Its hidden files, each with its path inside a Trial repository. */
  hidden: TreeFile[];
}

export interface Benchmark {
  /** Its folder's name. */
  id: string;
  name: string;
  inputs: RunInputDecl[];
  allowedHosts: string[];
  allowedEnv: string[];
  timeLimitMinutes: number;
  /** The Workspace commit it was read at. */
  commit: string;
  cases: BenchmarkCase[];
  /** The judges of its Judge Grader Cases, as their Model Profiles were at `commit`; empty when no Case has one. */
  judges: ResolvedModel[];
  /** The Simulated Operator, as its Model Profile was at `commit`; absent when the Benchmark names none. */
  simulatedOperator?: ResolvedModel;
  /** Its Calibration Labels, when a Case has a Judge Grader. */
  labels: CalibrationLabelFile[];
  thresholds: CalibrationThresholds;
}

/** A Benchmark as the working copy has it, for picking one. */
export interface BenchmarkSummary {
  id: string;
  name: string;
  cases: string[];
  /** Its files that are not committed. A Benchmark Run is refused while there are any. */
  uncommitted: string[];
}

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const CASE_FILE = /^cases\/([A-Za-z0-9][A-Za-z0-9_-]*)\.ya?ml$/;

/** The folder of a Case's Starting Files, inside its Benchmark. A Case id has no ".", so it is no Case's hidden files. */
export const startingFilesFolder = (caseId: string) => `cases/${caseId}.start`;

const IN_STARTING_FILES = /^cases\/[A-Za-z0-9][A-Za-z0-9_-]*\.start\//;

/**
 * The files of a Benchmark folder that are not committed. A Starting File that git ignores here counts too: the Trials
 * would silently start without it, as after copying the Benchmark into a Workspace with another `.gitignore`.
 */
async function notCommitted(git: WorkspaceGit, root: string): Promise<{ files: string[]; ignored: boolean }> {
  const [changed, all] = await Promise.all([git.uncommitted(root), git.ignored(root)]);
  const ignored = all.filter((p) => IN_STARTING_FILES.test(p.slice(root.length + 1)) && !p.endsWith("/.DS_Store"));
  return { files: [...changed, ...ignored].sort(), ignored: ignored.length > 0 };
}

export async function listBenchmarks(workspaceDir: string, git: WorkspaceGit): Promise<BenchmarkSummary[]> {
  const names = async (path: string) =>
    (await readdir(join(workspaceDir, path), { withFileTypes: true }).catch(() => [])).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  const folders = (await names(BENCHMARKS_DIR)).filter((e) => e.isDirectory() && ID_PATTERN.test(e.name));
  return Promise.all(
    folders.map(async ({ name: id }) => {
      const root = `${BENCHMARKS_DIR}/${id}`;
      const source = await readFile(join(workspaceDir, root, "benchmark.yaml"), "utf8").catch(() => "");
      let name = id;
      try {
        name = BenchmarkSchema.parse(parse(source)).name;
      } catch {
        // Starting a Benchmark Run on it says what is wrong.
      }
      const cases = (await names(`${root}/cases`)).flatMap((e) => CASE_FILE.exec(`cases/${e.name}`)?.[1] ?? []);
      return { id, name, cases, uncommitted: (await notCommitted(git, root)).files };
    }),
  );
}

/** A file of a Benchmark, parsed and checked against its schema. */
export function parseAs<T extends z.ZodType>(schema: T, source: string, file: string): z.infer<T> {
  const invalid = (why: string[]) =>
    new EngineError("invalid-benchmark", `${file} can't be read: ${why.join("; ")}`, why);
  let raw: unknown;
  try {
    raw = parse(source);
  } catch (e) {
    throw invalid([`it is not valid YAML: ${(e as Error).message.split("\n")[0]}`]);
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw invalid(result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  return result.data;
}

/** Why what a Case declares to start from, a commit or Starting Files, can't be used. */
export function startProblems(
  id: string,
  { commit, reference }: z.infer<typeof CaseSchema>,
  from: string | undefined,
  startingFiles: boolean,
): string[] {
  const either = `Starting Files in ${startingFilesFolder(id)}/`;
  if (commit && startingFiles) return [`it declares both a commit and ${either}: keep one of the two`];
  if (commit) return from ? [] : [`there is no commit "${commit}" in this Workspace`];
  if (!startingFiles) return [`it declares neither a commit nor ${either}: give it one of the two`];
  return reference && "commit" in reference
    ? ["a Case with Starting Files takes its reference as a patch, not a commit"]
    : [];
}

/** Why the judges a Benchmark names can't grade, by the Model Profiles given; empty when they can. */
export function judgeProblems(judges: readonly string[] | undefined, profiles: readonly ModelProfile[]): string[] {
  if (!judges) return ["its Benchmark names no judge"];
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
 * The judges as committed at `commit`. Refused while a judge's Model Profile differs in the working copy: the Designer
 * would be judged by another model than the one they see.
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

/** Why a Benchmark Run would refuse a Case, given the commit its `commit` resolves to. */
export function caseProblems(
  declared: RunInputDecl[],
  id: string,
  parsed: z.infer<typeof CaseSchema>,
  from: string | undefined,
  startingFiles: boolean,
): string[] {
  const { inputs, grader } = parsed;
  return [
    ...startProblems(id, parsed, from, startingFiles),
    ...validateInputs(declared, inputs, "Benchmark"),
    ...(grader ? [] : ["it has no Grader yet"]),
  ];
}

/** A Benchmark as committed at HEAD. Refused while any of its files is not committed, so a verdict can be repeated. */
export async function readBenchmark(workspaceDir: string, git: WorkspaceGit, id: string): Promise<Benchmark> {
  const unknown = () => new EngineError("unknown-benchmark", `No Benchmark "${id}" in this Workspace`);
  if (!ID_PATTERN.test(id)) throw unknown();
  const root = `${BENCHMARKS_DIR}/${id}`;
  const { files: uncommitted, ignored } = await notCommitted(git, root);
  if (uncommitted.length > 0) {
    const how = ignored ? " (git ignores some of them: add those with `git add -f`)" : "";
    throw new EngineError(
      "uncommitted-benchmark",
      `Benchmark "${id}" has uncommitted files. Commit them${how}, then start again: ${uncommitted.join(", ")}`,
      uncommitted,
    );
  }
  const commit = (await git.resolveCommit("HEAD"))!;
  const files = new Map((await git.filesAt(commit, [root])).map((f) => [f.path.slice(root.length + 1), f]));
  if (files.size === 0) throw unknown();
  const text = async (path: string) => {
    const file = files.get(path);
    if (!file) throw new EngineError("invalid-benchmark", `${root}/${path} is missing`);
    return git.blob(file.id);
  };
  const {
    judges: named,
    simulatedOperator: operatorName,
    calibration,
    ...settings
  } = parseAs(BenchmarkSchema, await text("benchmark.yaml"), `${root}/benchmark.yaml`);
  const { inputs } = settings;

  const cases: BenchmarkCase[] = [];
  for (const path of [...files.keys()].sort()) {
    const caseId = CASE_FILE.exec(path)?.[1];
    if (!caseId) continue;
    const file = `${root}/${path}`;
    const parsed = parseAs(CaseSchema, await text(path), file);
    const from = parsed.commit ? await git.resolveCommit(parsed.commit) : undefined;
    const under = (folder: string) =>
      [...files].flatMap(([p, f]) => (p.startsWith(`${folder}/`) ? [{ ...f, path: p.slice(folder.length + 1) }] : []));
    const startingFiles = under(startingFilesFolder(caseId));
    const { reference } = parsed;
    const solved = reference && "commit" in reference ? await git.resolveCommit(reference.commit) : undefined;
    const { grader } = parsed;
    const problems = [
      ...caseProblems(inputs, caseId, parsed, from, startingFiles.length > 0),
      ...(reference && "commit" in reference && !solved
        ? [`there is no commit "${reference.commit}" in this Workspace`]
        : []),
    ];
    if (problems.length > 0 || !grader)
      throw new EngineError("invalid-benchmark", `${file}: ${problems.join("; ")}`, problems);
    cases.push({
      id: caseId,
      start: from ? { commit: from } : { files: startingFiles },
      inputs: parsed.inputs,
      grader,
      ...(solved ? { reference: { commit: solved } } : reference ? { reference } : {}),
      hidden: under(`cases/${caseId}`),
    });
  }
  if (cases.length === 0) throw new EngineError("invalid-benchmark", `Benchmark "${id}" has no Benchmark Cases`);
  const judged = cases.some((c) => c.grader.type === "judge");
  const judges = judged ? await readJudges(workspaceDir, git, commit, named) : [];
  const labels: CalibrationLabelFile[] = [];
  for (const path of judged ? [...files.keys()].filter((p) => LABEL_FILE.test(p)).sort() : [])
    labels.push(parseAs(LabelSchema, await text(path), `${root}/${path}`));
  const simulatedOperator = operatorName
    ? await readSimulatedOperator(workspaceDir, git, commit, operatorName)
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
