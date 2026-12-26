// Prepares a release in the working copy: picks the next version, sets it in package.json and package-lock.json, and
// moves CHANGELOG.md's Unreleased notes under it. Prints the version. It commits, tags and pushes nothing: the Release
// workflow does that. Run with `node scripts/release.mjs <patch|minor|major>`.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const PARTS = ["major", "minor", "patch"];
const fail = (message) => {
  console.error(`release: ${message}`);
  process.exit(1);
};
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", shell: process.platform === "win32" });
const parse = (text) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text)?.slice(1).map(Number);

const bump = PARTS.indexOf(process.argv[2]);
if (bump < 0) fail("say which part to bump: patch, minor or major");

// The highest released version: the version tags, or package.json if it is ahead of them.
const [current] = [...run("git", ["tag", "--list", "v*"]).split("\n"), JSON.parse(readFileSync("package.json")).version]
  .map(parse)
  .filter(Boolean)
  .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
const version = current.map((n, i) => (i < bump ? n : i === bump ? n + 1 : 0)).join(".");

const changelog = readFileSync("CHANGELOG.md", "utf8");
const unreleased = /^## \[Unreleased\]\n([\s\S]*?)(?=^## \[|(?![\s\S]))/m.exec(changelog);
if (!unreleased?.[1].trim()) fail("CHANGELOG.md has nothing under ## [Unreleased]");
const date = new Date().toISOString().slice(0, 10);
writeFileSync(
  "CHANGELOG.md",
  changelog.replace("## [Unreleased]\n", () => `## [Unreleased]\n\n## [${version}] - ${date}\n`),
);

run("npm", ["version", version, "--no-git-tag-version", "--allow-same-version"]);
console.log(version);
