import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/** The e2e server writes its fixture Workspace's path here on start. */
const workspaceDir = () => readFileSync(join(tmpdir(), "telemachus-e2e-workspace.txt"), "utf8");

test("the toggle switches between Builder and Run mode", async ({ page }) => {
  await page.goto("/");
  const builder = page.getByRole("button", { name: "Builder" });
  const run = page.getByRole("button", { name: /^Run( \d+ pending approvals?)?$/ });
  await expect(builder).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Workflow editor" })).toBeVisible();

  await run.click();
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Start Run", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Performance", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Workflow editor" })).toHaveCount(0);

  await builder.click();
  await expect(page.getByRole("region", { name: "Workflow editor" })).toBeVisible();
});

test("a Workflow created and edited in the UI is saved to its file and reloads unchanged", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByLabel("New Workflow name").fill("Greeter");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByTestId("step-step-1").click();
  await page.getByLabel("Instruction").fill("Say hello to the Operator.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/greeter.yaml"), "utf8");
  expect(file).toContain("Say hello to the Operator.");

  await page.reload();
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByRole("group", { name: "Workflows" }).getByRole("button", { name: "Greeter" }).click();
  await page.getByTestId("step-step-1").click();
  await expect(page.getByLabel("Instruction")).toHaveValue("Say hello to the Operator.");
});

test("a Run pauses at an approval Guard and completes after approval", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Start Run", exact: true }).click();
  await page.getByRole("button", { name: "Approved" }).click();
  await page.getByRole("form", { name: "Run Inputs" }).getByRole("button", { name: "Start Run" }).click();

  const panel = page.getByRole("region", { name: "Pending approval" });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel("Output awaiting approval from draft")).toHaveText("Draft v1");
  await expect(page.getByText("Paused at draft")).toBeVisible();

  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Approve" }).click();
  // The Run view's own status can lag, so read the outcome from the Runs band (Run history).
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await expect(page.getByRole("button", { name: /Approved .* succeeded/ })).toBeVisible();
  await expect(page.getByLabel("Output of publish")).toHaveText("published");
});
