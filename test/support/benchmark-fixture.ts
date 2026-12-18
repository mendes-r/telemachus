import { execFileSync } from "node:child_process";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { openEngine, type EngineOptions, type MeasureRequest, type Sandbox } from "../../src/engine/index.js";
import { sealedEnv } from "../../src/engine/trial-repository.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "./fixture-workspace.js";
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
  /** The Case's YAML, without its `commit`, which is the Workspace's first commit unless it has Starting Files. */
  yaml: string;
  /** The Case's hidden files, by path inside the Trial repository. */
  hidden?: Record<string, string>;
  /** The Case's Starting Files, by path inside the Trial repository. */
  start?: Record<string, string>;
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

export const BENCHMARK = "name: Answers\ninputs:\n  - { name: text, type: string }\n";

/** The files of a Benchmark whose Cases start at `commit`, or from their own Starting Files. */
export function benchmarkFiles(
  commit: string,
  cases: Record<string, CaseFiles>,
  name = "answers",
  benchmark = BENCHMARK,
) {
  const root = `.telemachus/benchmarks/${name}`;
  const files: Record<string, string> = { [`${root}/benchmark.yaml`]: benchmark };
  for (const [id, { yaml, hidden = {}, start }] of Object.entries(cases)) {
    files[`${root}/cases/${id}.yaml`] = start ? yaml : `commit: ${commit}\n${yaml}`;
    for (const [path, content] of Object.entries(start ?? {})) files[`${root}/cases/${id}.start/${path}`] = content;
    for (const [path, content] of Object.entries(hidden)) files[`${root}/cases/${id}/${path}`] = content;
  }
  return files;
}

/**
 * Committed Calibration Labels of a Benchmark, each of another result, by how the Designer and the judge graded them:
 * both a pass, only the Designer, only the judge, neither. By default enough, agreeing, for a fully calibrated judge.
 */
export function labelFiles(
  [both, onlyYou, onlyJudge, neither]: [number, number, number, number] = [50, 0, 0, 50],
  { provider = "anthropic", model = "m-judge" } = {},
  name = "answers",
) {
  const kinds = [
    ...Array<[string, number]>(both).fill(["pass", 1]),
    ...Array<[string, number]>(onlyYou).fill(["pass", 0]),
    ...Array<[string, number]>(onlyJudge).fill(["fail", 1]),
    ...Array<[string, number]>(neither).fill(["fail", 0]),
  ];
  return Object.fromEntries(
    kinds.map(([label, grade], i) => [
      `.telemachus/benchmarks/${name}/labels/forty-two-${i}.yaml`,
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
  files?: Record<string, string>;
  cases?: Record<string, CaseFiles>;
  /** The Benchmark's `benchmark.yaml`. */
  benchmark?: string;
  /** A new script for every model the engine makes. */
  script?: () => ScriptItem[];
  options?: Partial<EngineOptions>;
}

/** A Workspace with Workflows and, committed after them, a Benchmark named "answers", and an engine opened on it. */
export async function benchmarkWorkspace({
  workflows = { writer: WRITER },
  files = {},
  cases = { "forty-two": ANSWER_CASE },
  script = writesAnswer,
  benchmark = BENCHMARK,
  options = {},
}: BenchmarkSetup = {}) {
  const ws = createFixtureWorkspace({
    "README.md": "hello\n",
    ...Object.fromEntries(Object.entries(workflows).map(([id, yaml]) => [`.telemachus/workflows/${id}.yaml`, yaml])),
    ...files,
  });
  const base = git(ws.dir, "rev-parse", "HEAD");
  commit(ws, benchmarkFiles(base, cases, "answers", benchmark), "benchmark");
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
  /** A Workflow, as one side of a Benchmark Run: it is measured as its files are now. */
  const side = async (workflowId = "writer") => ({ workflowId });
  return { ws, engine, base, side, models };
}

/** What `measureOne` takes: a Benchmark Run's settings, and the Workflow by `workflowId` or as a `setup`. */
export type MeasureOneRequest = Omit<MeasureRequest, "workflowId"> & {
  workflowId?: string;
  setup?: { workflowId: string };
};

/** Starts a Benchmark Run of one Setup: the Workflow `setup` or `workflowId` names, or "writer". */
export function measureOne(
  engine: Pick<Awaited<ReturnType<typeof openEngine>>, "measureBenchmark">,
  { setup, workflowId, ...rest }: MeasureOneRequest,
) {
  return engine.measureBenchmark({ ...rest, workflowId: workflowId ?? setup?.workflowId ?? "writer" });
}
