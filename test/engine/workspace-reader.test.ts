import { linkSync, symlinkSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkspaceReader } from "../../src/engine/workspace-reader.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

const SECRET = "TOKEN=hunter2";
let outside: FixtureWorkspace;
let ws: FixtureWorkspace;
let reader: WorkspaceReader;
beforeEach(() => {
  outside = createFixtureWorkspace({ "secret.txt": SECRET });
  ws = createFixtureWorkspace({
    "AGENTS.md": "Run the checks.\n",
    "src/a.ts": "const a = 1;\nconst Needle = 2;\n",
    "src/env.ts": "needle\n",
    ".env": SECRET,
    ".env.local": SECRET,
    "packages/x/.env.production": SECRET,
    ".ENV.Old": SECRET,
    ".telemachus/workflows/w.yaml": "name: W\n",
    ".telemachus/runs/other.json": SECRET,
    ".telemachus/worktrees/run-1/file.txt": SECRET,
    ".telemachus/retrospectives/r/x.json": SECRET,
    "node_modules/p/index.js": "needle",
  });
  symlinkSync("AGENTS.md", join(ws.dir, "CLAUDE.md"));
  symlinkSync(".env", join(ws.dir, "settings.txt"));
  symlinkSync("settings.txt", join(ws.dir, "again.txt"));
  symlinkSync("packages/x", join(ws.dir, "linked"));
  symlinkSync(".telemachus/runs", join(ws.dir, "history"));
  symlinkSync(".git", join(ws.dir, "gitdir"));
  symlinkSync(join(outside.dir, "secret.txt"), join(ws.dir, "out.txt"));
  symlinkSync(outside.dir, join(ws.dir, "outdir"));
  linkSync(join(ws.dir, ".env"), join(ws.dir, "hard.txt"));
  reader = new WorkspaceReader(ws.dir);
});
afterEach(() => {
  ws.cleanup();
  outside.cleanup();
});

it("reads a file, whole or in part, through a link within the Workspace too", async () => {
  expect(await reader.read("src/a.ts", {})).toContain("const Needle = 2;");
  expect(await reader.read("CLAUDE.md", {})).toContain("Run the checks.");
  expect(await reader.read(".telemachus/workflows/w.yaml", {})).toContain("name: W");
  const part = await reader.read("src/a.ts", { offset: 6, limit: 5 });
  expect(part).toContain("a = 1");
  expect(part).not.toContain("const");
});

describe("what it refuses", () => {
  it.each([
    ".env",
    ".env.local",
    "./src/../.env",
    "packages/x/.env.production",
    ".ENV",
    ".Env.Local",
    ".ENV.Old",
    "settings.txt",
    "again.txt",
    "linked/.env.production",
    "hard.txt",
    ".git/config",
    ".GIT/config",
    "gitdir/config",
    ".telemachus/runs/other.json",
    ".Telemachus/Runs/other.json",
    // Folded to the same file by a file system that ignores case.
    ".telemachuſ/runs/other.json",
    ".telemachus/worktrees/run-1/file.txt",
    ".telemachus/retrospectives/r/x.json",
    "history/other.json",
    "out.txt",
    "outdir/secret.txt",
    "../secret.txt",
    "/etc/hosts",
    "a\0b",
  ])("does not read %s", async (path) => {
    const answer = await reader.read(path, {});
    expect(answer).toMatch(/^(Refused|Error): /);
    expect(answer).not.toContain("hunter2");
    expect(await reader.text(path)).toBeUndefined();
  });

  it.each([".git", "gitdir", ".telemachus/runs", "history", "outdir", "..", "/"])("does not list %s", async (path) => {
    expect(await reader.list(path)).toMatch(/^Refused: /);
  });
});

it("lists a folder without what it refuses", async () => {
  const all = (await reader.list("")).split("\n");
  expect(all).toEqual(
    expect.arrayContaining(["AGENTS.md", "src/", "packages/", "node_modules/", "CLAUDE.md -> AGENTS.md"]),
  );
  expect(all.join("\n")).not.toMatch(/\.env|\.git|settings|again|hard|history|out/i);
  expect(await reader.list("linked")).toBe("Nothing to show.");
  expect(await reader.list(".telemachus")).toBe("workflows/");
  expect(await reader.list("src")).toBe("a.ts\nenv.ts");
});

it("searches file contents without looking where it may not read", async () => {
  expect(await reader.search("needle", {})).toBe("src/a.ts:2: const Needle = 2;\nsrc/env.ts:1: needle");
  expect(await reader.search("hunter2", {})).toBe("No matches.");
  expect(await reader.search("needle", { path: "src/env.ts" })).toBe("src/env.ts:1: needle");
  expect(await reader.search("hunter2", { path: ".telemachus/runs" })).toMatch(/^Refused/);
  // Asked for by name, an installed package can be searched.
  expect(await reader.search("needle", { path: "node_modules/p" })).toContain("node_modules/p/index.js:1");
});

it("bounds what it gives", async () => {
  ws.write({
    "wide.txt": `needle${"x".repeat(50_000)}\n`.repeat(3),
    "bin.dat": "a\0b",
    "many.txt": "needle\n".repeat(5000),
    "huge.log": "",
    ...Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`many/${i}.txt`, ""])),
  });
  truncateSync(join(ws.dir, "huge.log"), 100 * 1024 * 1024);
  expect((await reader.read("wide.txt", { limit: 1e9 })).length).toBeLessThan(21_000);
  expect(await reader.read("bin.dat", {})).toMatch(/not text/);
  expect(await reader.read("huge.log", {})).toMatch(/too large/);
  expect((await reader.search("needle", {})).length).toBeLessThan(70_000);
  expect((await reader.list("many")).split("\n").at(-1)).toMatch(/600/);
});
