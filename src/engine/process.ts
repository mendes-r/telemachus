import { spawn } from "node:child_process";

const TIMEOUT_MS = 120_000;
const MAX_OUTPUT = 30_000;

/**
 * Runs one process for a Tool, with no standard input and no shell of its own. Resolves, never rejects once
 * started, with the combined output (capped) followed by the exit code, or by what stopped the process.
 */
export function runProcess(file: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }) {
  return new Promise<string>((done) => {
    const child = spawn(file, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const collect = (b: Buffer) => {
      if (output.length <= MAX_OUTPUT) output += b.toString("utf8");
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      // Whatever the process started may still hold the pipes; stop waiting for it.
      child.stdout.destroy();
      child.stderr.destroy();
    }, TIMEOUT_MS);
    const finish = (note: string) => {
      clearTimeout(timer);
      const text = output.length > MAX_OUTPUT ? `${output.slice(0, MAX_OUTPUT)}\n[output truncated]` : output;
      done(`${text}${text && !text.endsWith("\n") ? "\n" : ""}${note}`);
    };
    child.on("error", (e) => finish(`Error: ${e.message}`));
    child.on("close", (code, signal) =>
      finish(signal ? `Killed by ${signal} (timeout ${TIMEOUT_MS / 1000}s)` : `Exit code: ${code}`),
    );
  });
}
