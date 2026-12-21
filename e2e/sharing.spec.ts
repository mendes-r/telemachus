import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { message } from "./messages.js";

/** The e2e server's bare remote, which already holds a teammate's copy of the Benchmarks branch. */
const remote = () => readFileSync(join(tmpdir(), "telemachus-e2e-remote.txt"), "utf8");
const inRemote = (...args: string[]) => execFileSync("git", args, { cwd: remote(), encoding: "utf8" }).trim();

test("Benchmark mode fetches the teammates' Cases and Share pushes the branch and nothing else", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  // Where the Benchmarks are kept is a message in the messages sign.
  const line = await message(page, "Kept on the branch telemachus/benchmarks");

  await expect(line).toContainText("Kept on the branch telemachus/benchmarks, shared with origin");
  await expect(line).toContainText("3 Benchmark Cases not shared");
  await expect(line).toContainText("1 Benchmark Case from teammates");
  await expect(line.getByRole("link", { name: "How sharing works" })).toHaveAttribute(
    "href",
    /sharing-benchmarks\.md$/,
  );
  // Fetching took nothing but the teammates' files, and pushed nothing.
  expect(inRemote("ls-tree", "-r", "--name-only", "telemachus/benchmarks")).not.toContain("answer/");

  await line.getByRole("button", { name: "Share" }).click();

  await expect(line).toContainText("0 Benchmark Cases not shared");
  expect(inRemote("for-each-ref", "--format=%(refname)")).toBe("refs/heads/telemachus/benchmarks");
  const files = inRemote("ls-tree", "-r", "--name-only", "telemachus/benchmarks");
  expect(files).toContain("answer/cases/forty-two.yaml");
  expect(files).toContain("release-notes/cases/notes-for-two.yaml");
  await expect(line.getByRole("button", { name: "Share" })).toBeDisabled();
});
