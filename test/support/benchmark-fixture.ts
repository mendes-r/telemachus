import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { BenchmarkBranch } from "../../src/engine/benchmark-branch.js";
import { openEngine, type EngineOptions, type MeasureRequest, type Sandbox } from "../../src/engine/index.js";
import { sealedEnv } from "../../src/engine/trial-repository.js";
import { builtOnce, initialise, type FixtureWorkspace } from "./fixture-workspace.js";
import { ScriptedChatModel, type ScriptItem } from "./scripted-chat-model.js";

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

export const toolCall = (name: string, args: Record<string, unknown>) =>
  new AIMessage({ content: "", tool_calls: [{ id: `${name}-${Math.random()}`, name, args, type: "tool_call" }] });

export const WRITER = `
name: Writer
inputs:
  - { name: text, type: string }
steps:
  - id: write
    instruction: Write the file.
    model: { name: m }
    files: { write: true }
`;

/** A model that writes the Run Input to answer.txt. */
export const writesAnswer = (): ScriptItem[] => [
  (messages: BaseMessage[]) =>
    toolCall("write_file", { path: "answer.txt", content: /text: (.*)/.exec(String(messages.at(-1)!.content))![1] }),
  new AIMessage("done"),
];

/** A sandbox that says it is there and holds nothing back. */
export const UNCONFINING: Sandbox = {
  unavailable: async () => undefined,
  confine: async () => ({
    wrap: (command, args, { env }) => ({
      command,
      args,
      env: { ...(sealedEnv(process.env) as Record<string, string>), ...env },
    }),
    allowed: (env) => env,
    fetch,
    close: async () => {},
  }),
};

export interface CaseFiles {
  /** The Case's YAML, without its `commit`, which is the Workspace's first commit. */
  yaml: string;
  /** The Case's hidden files, by path inside the Trial repository. */
  hidden?: Record<string, string>;
}

export const ANSWER_CASE: CaseFiles = {
  yaml: `
inputs: { text: "42" }
grader:
  type: command
  run: sh check/answer.sh
`,
  hidden: { "check/answer.sh": 'test "$(cat answer.txt)" = 42\n' },
};

/** The settings of the Benchmark of "writer", which has none beyond what its Workflow gives it. */
export const BENCHMARK = "# Settings of a Benchmark.\n";

/** The files of a Workflow's Benchmark on its branch, whose Cases start at `commit`, by path from the branch's root. */
export function benchmarkFiles(
  commit: string,
  cases: Record<string, CaseFiles>,
  workflow = "writer",
  benchmark = BENCHMARK,
) {
  const files: Record<string, string> = { [`${workflow}/settings.yaml`]: benchmark };
  for (const [id, { yaml, hidden = {} }] of Object.entries(cases)) {
    files[`${workflow}/cases/${id}.yaml`] = `commit: ${commit}\n${yaml}`;
    for (const [path, content] of Object.entries(hidden)) files[`${workflow}/cases/${id}/${path}`] = content;
  }
  return files;
}

/** Writes files onto the Benchmarks branch as one commit, without touching the Workspace's working copy. */
export async function onBranch(ws: FixtureWorkspace, files: Record<string, string>, message = "benchmark") {
  await new BenchmarkBranch(ws.dir).write({ put: files }, message);
}

/**
 * Calibration Labels of a Benchmark, each of another result, by how the Designer and the judge graded them:
 * both a pass, only the Designer, only the judge, neither. By default enough, agreeing, for a fully calibrated judge.
 * They go on the Benchmarks branch with `onBranch`.
 */
export function labelFiles(
  [both, onlyYou, onlyJudge, neither]: [number, number, number, number] = [50, 0, 0, 50],
  { provider = "anthropic", model = "m-judge" } = {},
  workflow = "writer",
) {
  const kinds = [
    ...Array<[string, number]>(both).fill(["pass", 1]),
    ...Array<[string, number]>(onlyYou).fill(["pass", 0]),
    ...Array<[string, number]>(onlyJudge).fill(["fail", 1]),
    ...Array<[string, number]>(neither).fill(["fail", 0]),
  ];
  return Object.fromEntries(
    kinds.map(([label, grade], i) => [
      `${workflow}/labels/forty-two-${i}.yaml`,
      `case: forty-two\nlabel: ${label}\njudged: [{ provider: ${provider}, model: ${model}, grade: ${grade} }]\nshown: result ${i}\n`,
    ]),
  );
}

/** Writes and commits files in the Workspace, and returns the commit. */
export function commit(ws: FixtureWorkspace, files: Record<string, string>, message = "change") {
  ws.write(files);
  git(ws.dir, "add", "-A");
  git(ws.dir, "commit", "-q", "-m", message);
  return git(ws.dir, "rev-parse", "HEAD");
}

export interface BenchmarkSetup {
  workflows?: Record<string, string>;
  /** Files committed to the Workspace beside the Workflows. The files of `labelFiles` go on the Benchmarks branch. */
  files?: Record<string, string>;
  cases?: Record<string, CaseFiles>;
  /** The settings of the Benchmark of every Workflow. */
  benchmark?: string;
  /** A new script for every model the engine makes. */
  script?: () => ScriptItem[];
  options?: Partial<EngineOptions>;
}

/** A Workspace with Workflows, a Benchmark of each on the Benchmarks branch, and an engine opened on it. */
export async function benchmarkWorkspace({
  workflows = { writer: WRITER },
  files = {},
  cases = { "forty-two": ANSWER_CASE },
  script = writesAnswer,
  benchmark = BENCHMARK,
  options = {},
}: BenchmarkSetup = {}) {
  const isLabel = (path: string) => /^[\w-]+\/labels\/[^/]+\.yaml$/.test(path);
  const entries = Object.entries(files);
  const ws = await builtOnce(["benchmark", workflows, files, cases, benchmark], async (made) => {
    initialise(made, {
      "README.md": "hello\n",
      ...Object.fromEntries(Object.entries(workflows).map(([id, yaml]) => [`.telemachus/workflows/${id}.yaml`, yaml])),
      ...Object.fromEntries(entries.filter(([path]) => !isLabel(path))),
    });
    const commit = git(made.dir, "rev-parse", "HEAD");
    await onBranch(made, {
      ...Object.assign({}, ...Object.keys(workflows).map((id) => benchmarkFiles(commit, cases, id, benchmark))),
      ...Object.fromEntries(entries.filter(([path]) => isLabel(path))),
    });
  });
  const base = readFileSync(join(ws.dir, ".git/refs/heads/main"), "utf8").trim();
  const models: ScriptedChatModel[] = [];
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => {
      const model = new ScriptedChatModel(script());
      models.push(model);
      return model;
    },
    // Keeps the Trials in the order they are planned: by Case, the baseline first.
    random: () => 0.999999,
    // Nothing is confined, so these tests run wherever there is a shell; benchmark-confinement.test.ts confines.
    sandbox: UNCONFINING,
    ...options,
  });
  /** A Workflow, as the Setup of a Measurement: it is measured as its files are now. */
  const side = async (workflowId = "writer") => ({ workflowId });
  return { ws, engine, base, side, models };
}

/** What `measureOne` takes: a Measurement's settings, and the Workflow by `workflowId` or as a `setup`. */
export type MeasureOneRequest = Omit<MeasureRequest, "workflowId"> & {
  workflowId?: string;
  setup?: { workflowId: string };
};

/** Starts a Measurement of one Setup: the Workflow `setup` or `workflowId` names, or "writer". */
export function measureOne(
  engine: Pick<Awaited<ReturnType<typeof openEngine>>, "measureBenchmark">,
  { setup, workflowId, ...rest }: MeasureOneRequest,
) {
  return engine.measureBenchmark({ ...rest, workflowId: workflowId ?? setup?.workflowId ?? "writer" });
}

/** A file of the Benchmarks branch, or undefined. */
export const readOnBranch = (ws: FixtureWorkspace, path: string) => new BenchmarkBranch(ws.dir).read(path);

/** The paths on the Benchmarks branch at or under a folder, in order. */
export async function listOnBranch(ws: FixtureWorkspace, folder: string) {
  return (await new BenchmarkBranch(ws.dir).files(`${folder}/`)).map((f) => f.path).sort();
}
