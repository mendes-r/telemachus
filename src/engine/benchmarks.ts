/**
 * Benchmarks, committed in the Workspace:
 *
 *     .telemachus/benchmarks/<benchmark>/
 *       benchmark.yaml        its name and Run Inputs
 *       cases/<case>.yaml     one Benchmark Case
 *       cases/<case>/...      its hidden files, at the paths the Grader finds them in the Trial repository
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { parseHost } from "./confinement-proxy.js";
import { DEFAULT_GRADER_TIMEOUT_SECONDS } from "./grader-kinds.js";
import { EngineError, validateInputs, type RunInputValue } from "./runs.js";
import { RunInputSchema, type RunInputDecl } from "./workflow-schema.js";
import type { TreeFile, WorkspaceGit } from "./workspace-git.js";

export const BENCHMARKS_DIR = ".telemachus/benchmarks";
export const BENCHMARK_RUNS_DIR = ".telemachus/benchmark-runs";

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
  timeLimitMinutes: z.number().positive().default(60),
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
]);

export const CaseSchema = z.strictObject({
  // A commit id, never a branch or HEAD: the Case is one fixed problem.
  commit: z.string().regex(/^[0-9a-f]{7,64}$/i, "must be a commit id"),
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  /** A Case made from a Run has none until the Designer writes it: a Benchmark Run is refused until then. */
  grader: GraderSchema.optional(),
  /** A known solution of the Case: a commit, or a patch against the Case commit. */
  reference: z.union([z.strictObject({ commit: z.string() }), z.strictObject({ patch: z.string() })]).optional(),
});

export type Grader = z.infer<typeof GraderSchema>;
export type CommandGrader = Extract<Grader, { type: "command" }>;
export type OutputFieldGrader = Extract<Grader, { type: "output-field" }>;

export interface BenchmarkCase {
  /** The Case file's name without extension. */
  id: string;
  /** The full id of the Workspace commit the Case starts from. */
  commit: string;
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
      return { id, name, cases, uncommitted: await git.uncommitted(root) };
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

/** Why a Benchmark Run would refuse a Case, given the commit its `commit` resolves to. */
export function caseProblems(
  declared: RunInputDecl[],
  { commit, inputs, grader }: z.infer<typeof CaseSchema>,
  from: string | undefined,
): string[] {
  return [
    ...(from ? [] : [`there is no commit "${commit}" in this Workspace`]),
    ...validateInputs(declared, inputs, "Benchmark"),
    ...(grader ? [] : ["it has no Grader yet"]),
  ];
}

/** A Benchmark as committed at HEAD. Refused while any of its files is not committed, so a verdict can be repeated. */
export async function readBenchmark(git: WorkspaceGit, id: string): Promise<Benchmark> {
  const unknown = () => new EngineError("unknown-benchmark", `No Benchmark "${id}" in this Workspace`);
  if (!ID_PATTERN.test(id)) throw unknown();
  const root = `${BENCHMARKS_DIR}/${id}`;
  const uncommitted = await git.uncommitted(root);
  if (uncommitted.length > 0)
    throw new EngineError(
      "uncommitted-benchmark",
      `Benchmark "${id}" has uncommitted files. Commit them, then start again: ${uncommitted.join(", ")}`,
      uncommitted,
    );
  const commit = (await git.resolveCommit("HEAD"))!;
  const files = new Map((await git.filesAt(commit, [root])).map((f) => [f.path.slice(root.length + 1), f]));
  if (files.size === 0) throw unknown();
  const text = async (path: string) => {
    const file = files.get(path);
    if (!file) throw new EngineError("invalid-benchmark", `${root}/${path} is missing`);
    return git.blob(file.id);
  };
  const settings = parseAs(BenchmarkSchema, await text("benchmark.yaml"), `${root}/benchmark.yaml`);
  const { inputs } = settings;

  const cases: BenchmarkCase[] = [];
  for (const path of [...files.keys()].sort()) {
    const caseId = CASE_FILE.exec(path)?.[1];
    if (!caseId) continue;
    const file = `${root}/${path}`;
    const parsed = parseAs(CaseSchema, await text(path), file);
    const from = await git.resolveCommit(parsed.commit);
    const { reference } = parsed;
    const solved = reference && "commit" in reference ? await git.resolveCommit(reference.commit) : undefined;
    const { grader } = parsed;
    const problems = [
      ...caseProblems(inputs, parsed, from),
      ...(reference && "commit" in reference && !solved
        ? [`there is no commit "${reference.commit}" in this Workspace`]
        : []),
    ];
    if (problems.length > 0 || !grader)
      throw new EngineError("invalid-benchmark", `${file}: ${problems.join("; ")}`, problems);
    const folder = `cases/${caseId}/`;
    const hidden = [...files].flatMap(([p, f]) =>
      p.startsWith(folder) ? [{ ...f, path: p.slice(folder.length) }] : [],
    );
    cases.push({
      ...parsed,
      grader,
      id: caseId,
      commit: from!,
      ...(solved ? { reference: { commit: solved } } : {}),
      hidden,
    });
  }
  if (cases.length === 0) throw new EngineError("invalid-benchmark", `Benchmark "${id}" has no Benchmark Cases`);
  return { id, ...settings, commit, cases };
}
