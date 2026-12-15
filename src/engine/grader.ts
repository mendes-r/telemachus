/** What turns one finished Trial into a grade from 0 to 1, from what it left in its Trial repository. */
import { spawn } from "node:child_process";
import { lstat, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BenchmarkCase, CommandGrader, Grader } from "./benchmarks.js";
import type { Confinement } from "./confinement.js";
import { gradeByOutputField } from "./output-field-grader.js";
import type { RunEvent } from "./runs.js";
import { trialLaunch } from "./trial-repository.js";
import type { WorkspaceGit } from "./workspace-git.js";

export interface GraderResult {
  /** From 0, a fail, to 1, a pass. */
  grade: number;
  /** What the Grader printed, or what it read. Kept with the Trial. */
  output: string;
  /**
   * Why it never got as far as judging: a setup that failed, a command that could not be run, a timeout. The grade is 0,
   * which a Trial takes; the Grader check does not take it for a fail.
   */
  unjudged?: string;
}

export interface HiddenFile {
  path: string;
  mode: string;
  content: Buffer;
}

/** A Benchmark Case's hidden files, read from the Workspace's repository. */
export const readHiddenFiles = (git: WorkspaceGit, benchmarkCase: BenchmarkCase): Promise<HiddenFile[]> =>
  Promise.all(
    benchmarkCase.hidden.map(async (f) => ({ path: f.path, mode: f.mode, content: await git.blobBytes(f.id) })),
  );

/** What a Grader is given of one finished Trial. */
export interface Graded {
  /** The Trial repository. */
  directory: string;
  /** The Case's hidden files, copied in before anything runs. */
  hidden: HiddenFile[];
  /** A POSIX shell. */
  shell: string;
  /** Confines the Grader's commands to the Trial repository. Absent in an unconfined Benchmark Run. */
  confine?(directory: string): Promise<Confinement>;
  /** What happened in the Trial's Run, oldest first. */
  events: RunEvent[];
}

export async function grade(grader: Grader, trial: Graded): Promise<GraderResult> {
  switch (grader.type) {
    case "command":
      await copyIn(trial.directory, trial.hidden);
      return gradeByCommand(grader, trial);
    case "output-field":
      return gradeByOutputField(grader, trial.events);
    case "judge":
      // A judge is a model call, with retries, limits and a cost of its own: benchmark-judging.ts asks it.
      throw new Error("A Judge Grader is asked, not run");
  }
}

/** Puts the hidden files into the Trial repository, over whatever the Trial left in their places. */
async function copyIn(directory: string, files: HiddenFile[]) {
  for (const { path, mode, content } of files) {
    const parts = path.split("/");
    // A link or file the Trial left where a folder belongs must not send a hidden file elsewhere.
    for (let i = 1; i < parts.length; i++) {
      const folder = join(directory, ...parts.slice(0, i));
      const found = await lstat(folder).catch(() => undefined);
      if (found && !found.isDirectory()) await rm(folder, { force: true });
    }
    const target = join(directory, ...parts);
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { recursive: true, force: true });
    if (mode === "120000") await symlink(content.toString("utf8"), target);
    else await writeFile(target, content, { mode: mode === "100755" ? 0o755 : 0o644 });
  }
}

/** The end of what a command printed is kept: it holds the score and what went wrong. */
const MAX_OUTPUT = 30_000;
const tail = (text: string) => (text.length > MAX_OUTPUT ? text.slice(-MAX_OUTPUT) : text);

/** Runs a command in its own process group, so that a timeout ends everything it started. */
function runCommand(launch: Confinement["wrap"], shell: string, command: string, cwd: string, timeoutMs: number) {
  return new Promise<{ exit: number | "timeout" | string; stdout: string; output: string }>((done) => {
    const grouped = process.platform !== "win32";
    const launched = launch(shell, ["-c", command], { cwd });
    const child = spawn(launched.command, launched.args, {
      cwd,
      env: launched.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: grouped,
    });
    let stdout = "";
    let output = "";
    child.stdout.on("data", (b: Buffer) => {
      stdout = tail(stdout + b.toString("utf8"));
      output = tail(output + b.toString("utf8"));
    });
    child.stderr.on("data", (b: Buffer) => (output = tail(output + b.toString("utf8"))));
    let timedOut = false;
    const kill = () => {
      try {
        if (grouped && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const finish = (exit: number | string) => {
      clearTimeout(timer);
      done({ exit: timedOut ? "timeout" : exit, stdout, output });
    };
    child.on("error", (e) => finish(e.message));
    // Not "close": a process the command left behind would hold the pipes open.
    child.on("exit", (code, signal) => {
      kill();
      setImmediate(() => finish(code ?? signal ?? "unknown"));
    });
  });
}

/** The score a command's last line of output states, `{"score": x}` with x from 0 to 1, if it does. */
function printedScore(stdout: string): number | undefined {
  const last = stdout.trimEnd().split("\n").at(-1) ?? "";
  try {
    const { score } = JSON.parse(last) as { score?: unknown };
    return typeof score === "number" && score >= 0 && score <= 1 ? score : undefined;
  } catch {
    return undefined;
  }
}

/** How a shell exits when it can't run a command: not executable, and not found. */
const NOT_RUNNABLE = [126, 127];

/** Exit code 0 passes and any other fails, unless the last line of output states a score. */
async function gradeByCommand(grader: CommandGrader, { directory, shell, confine }: Graded): Promise<GraderResult> {
  const confinement = await confine?.(directory);
  try {
    return await gradeConfined(grader, directory, shell, trialLaunch(confinement));
  } finally {
    await confinement?.close();
  }
}

async function gradeConfined(
  grader: CommandGrader,
  directory: string,
  shell: string,
  launch: Confinement["wrap"],
): Promise<GraderResult> {
  const deadline = Date.now() + grader.timeoutSeconds * 1000;
  const run = (command: string) => runCommand(launch, shell, command, directory, Math.max(0, deadline - Date.now()));
  const unjudged = (output: string, why: string) => ({ grade: 0, output: `${output}\n${why}.`, unjudged: why });
  const timedOut = (output: string) => unjudged(output, `The Grader timed out after ${grader.timeoutSeconds}s`);
  let before = "";
  if (grader.setup) {
    const setup = await run(grader.setup);
    before = setup.output;
    if (setup.exit === "timeout") return timedOut(before);
    if (setup.exit !== 0) return unjudged(before, `The Grader's setup failed: exit ${setup.exit}`);
  }
  const { exit, stdout, output } = await run(grader.run);
  if (exit === "timeout") return timedOut(before + output);
  const said = tail(before + output);
  const score = printedScore(stdout);
  if (score === undefined && (typeof exit !== "number" || NOT_RUNNABLE.includes(exit)))
    return unjudged(said, `The Grader's command could not be run: exit ${exit}`);
  return { grade: score ?? (exit === 0 ? 1 : 0), output: said };
}
