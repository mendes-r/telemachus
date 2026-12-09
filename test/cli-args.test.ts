import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parseCliArgs, workspaceProblem } from "../src/cli-args.js";
import { createFixtureWorkspace } from "./support/fixture-workspace.js";

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "telemachus-cli-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

it("starts on the current folder, or on the folder named, resolved against it", () => {
  expect(parseCliArgs([], "/work/repo")).toEqual({ kind: "start", workspaceDir: "/work/repo" });
  expect(parseCliArgs(["../other"], "/work/repo")).toEqual({ kind: "start", workspaceDir: "/work/other" });
});

it("shows help or the version instead of starting", () => {
  expect(parseCliArgs(["--help"], "/w")).toEqual({ kind: "help" });
  expect(parseCliArgs(["-h"], "/w")).toEqual({ kind: "help" });
  expect(parseCliArgs(["--version"], "/w")).toEqual({ kind: "version" });
  expect(parseCliArgs(["-v"], "/w")).toEqual({ kind: "version" });
});

it("refuses an unknown option or a second folder", () => {
  expect(parseCliArgs(["--nope"], "/w").kind).toBe("error");
  expect(parseCliArgs(["a", "b"], "/w").kind).toBe("error");
});

it("accepts a git repository with a commit as a Workspace", () => {
  const ws = createFixtureWorkspace();
  cleanups.push(ws.cleanup);
  expect(workspaceProblem(ws.dir)).toBeUndefined();
});

it("says why a folder can't be a Workspace", () => {
  const plain = tempDir();
  expect(workspaceProblem(plain)).toMatch(/is not a git repository/);
  const empty = tempDir();
  execFileSync("git", ["init", "-q"], { cwd: empty });
  expect(workspaceProblem(empty)).toMatch(/has no commit yet/);
  expect(workspaceProblem(join(plain, "missing"))).toMatch(/is not a folder/);
});
