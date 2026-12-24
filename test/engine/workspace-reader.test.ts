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
    ".envrc": SECRET,
    ".env-prod": SECRET,
    "packages/x/.Env~": SECRET,
    "packages/.environment/a.txt": SECRET,
    ".telemachus/workflows/w.yaml": "name: W\n",
    ".telemachus/runs/other.json": SECRET,
    ".telemachus/worktrees/run-1/file.txt": SECRET,
    ".telemachus/retrospectives/r/x.json": SECRET,
    "node_modules/p/index.js": "needle",
  });
  symlinkSync("AGENTS.md", join(ws.dir, "CLAUDE.md"));
  symlinkSync(".env", join(ws.dir, "settings.txt"));
  symlinkSync(".envrc", join(ws.dir, "again-rc.txt"));
  symlinkSync("settings.txt", join(ws.dir, "again.txt"));
  symlinkSync("packages/x", join(ws.dir, "linked"));
  symlinkSync(".telemachus/runs", join(ws.dir, "history"));
  symlinkSync(".git", join(ws.dir, "gitdir"));
  symlinkSync(join(outside.dir, "secret.txt"), join(ws.dir, "out.txt"));
  symlinkSync(outside.dir, join(ws.dir, "outdir"));
  linkSync(join(ws.dir, ".env"), join(ws.dir, "hard.txt"));
  linkSync(join(ws.dir, ".env-prod"), join(ws.dir, "hard-prod.txt"));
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
    ".envrc",
    ".ENVRC",
    ".env-prod",
    "src/../.env-prod",
    "packages/x/.Env~",
    "linked/.Env~",
    "packages/.environment/a.txt",
    "again-rc.txt",
    "hard-prod.txt",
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
  expect((await reader.search("needle", {})).length).toBeLessThan(20_500);
  expect((await reader.list("many")).split("\n").at(-1)).toMatch(/600/);
});

/** Every line of an answer given in pages, and how many pages it took. */
async function allPages(page: (from: number) => Promise<string>) {
  const found: string[] = [];
  for (let from = 0, pages = 1; ; pages++) {
    const text = await page(from);
    expect(text.length).toBeLessThan(20_500);
    const lines = text.split("\n");
    const next = /go on with from (\d+)/.exec(lines.at(-1)!);
    if (!next) return { found: [...found, ...lines], pages };
    found.push(...lines.slice(0, -1));
    from = Number(next[1]);
  }
}

it("gives a long list and many matches in pages, with nothing lost between them", async () => {
  const names = Array.from({ length: 300 }, (_, i) => `${String(i).padStart(3, "0")}${"n".repeat(200)}.txt`);
  ws.write(Object.fromEntries(names.map((n) => [`long/${n}`, `${"pad ".repeat(60)}wanted\n`])));
  const listed = await allPages((from) => reader.list("long", { from }));
  expect(listed.found).toEqual(names);
  expect(listed.pages).toBeGreaterThan(2);
  const matches = await allPages((from) => reader.search("wanted", { path: "long", from }));
  expect(matches.found.map((l) => l.slice(5, l.indexOf(":")))).toEqual(names);
  expect(matches.pages).toBeGreaterThan(2);
});
