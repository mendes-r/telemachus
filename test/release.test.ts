import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve("scripts/release.mjs");
const CHANGELOG = "# Changelog\n\n## [Unreleased]\n\n- Something new.\n";
const folders: string[] = [];

function repository(tags: string[], changelog = CHANGELOG, version = "0.0.0"): string {
  const dir = mkdtempSync(join(tmpdir(), "telemachus-release-"));
  folders.push(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version }));
  writeFileSync(join(dir, "CHANGELOG.md"), changelog);
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  for (const tag of tags) git("tag", tag);
  return dir;
}

const release = (dir: string, bump: string) =>
  execFileSync(process.execPath, [SCRIPT, bump], { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("scripts/release.mjs", () => {
  it.each([
    ["patch", "1.10.3"],
    ["minor", "1.11.0"],
    ["major", "2.0.0"],
  ])("bumps the %s part of the highest version tag", (bump, next) => {
    expect(release(repository(["v1.9.9", "v1.10.2", "v0.1.0", "nightly"]), bump)).toBe(next);
  });

  it("sets the version and moves the Unreleased notes under it", () => {
    const dir = repository([]);
    expect(release(dir, "minor")).toBe("0.1.0");
    expect(JSON.parse(read(dir, "package.json")).version).toBe("0.1.0");
    expect(read(dir, "CHANGELOG.md")).toMatch(
      /## \[Unreleased\]\n\n## \[0\.1\.0\] - \d{4}-\d{2}-\d{2}\n\n- Something new\./,
    );
  });

  it("starts from package.json when it is ahead of the tags", () => {
    expect(release(repository(["v0.1.0"], CHANGELOG, "0.3.0"), "patch")).toBe("0.3.1");
  });

  it("refuses a release with no notes, and changes nothing", () => {
    const changelog = "## [Unreleased]\n\n## [0.1.0] - 2026-01-01\n\n- Old.\n";
    const dir = repository(["v0.1.0"], changelog);
    expect(() => release(dir, "patch")).toThrow(/nothing under/);
    expect(read(dir, "CHANGELOG.md")).toBe(changelog);
  });

  it("refuses an unknown bump", () => {
    expect(() => release(repository([]), "huge")).toThrow(/patch, minor or major/);
  });
});
