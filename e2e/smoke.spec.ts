import { readFileSync, writeFileSync } from "node:fs";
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

test("saving a Workflow whose file fails the schema keeps the draft open, with the problems", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByLabel("New Workflow name").fill("Broken");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByTestId("step-step-1").click();
  await page.getByLabel("Instruction").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByText("Saved, with problems.")).toBeVisible();

  // The file watcher then reports the file the editor just wrote. It has landed once the list shows the file by its
  // id, because without a Workflow it has no name. The editor must not take that report for a hand edit.
  await page.getByRole("button", { name: "Workflows" }).click();
  // The wait is generous: a recursive file watcher can deliver late when the machine is busy.
  await expect(
    page.getByRole("group", { name: "Workflows" }).getByRole("button", { name: "broken", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Details" }).click();

  await expect(page.getByText("Saved, with problems.")).toBeVisible();
  await expect(page.getByTestId("step-step-1")).toBeVisible();
  await expect(page.getByLabel("Instruction")).toHaveValue("");
  await expect(page.getByRole("list", { name: "Validation problems" })).toBeVisible();

  await page.getByLabel("Instruction").fill("Say hello.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Validation problems" })).toHaveCount(0);
});

test("a Step id can be cleared and retyped, and a taken id says why it isn't applied", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByLabel("New Workflow name").fill("Renamer");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Add Step" }).click();
  await page.getByTestId("step-step-1").click();

  const id = page.getByLabel("Step id");
  await id.fill("");
  await expect(page.getByText("A Step id can't be empty.")).toBeVisible();
  await expect(page.getByTestId("step-step-1")).toBeVisible();

  await id.fill("draft");
  await expect(page.getByTestId("step-draft")).toBeVisible();
  await expect(page.getByText("A Step id can't be empty.")).toHaveCount(0);

  await id.fill("step-2");
  await expect(page.getByText('Another Step is already called "step-2".')).toBeVisible();
  await expect(page.getByTestId("step-draft")).toBeVisible();

  // Leaving the field puts back the Step's real id.
  await page.getByLabel("Instruction").click();
  await expect(id).toHaveValue("draft");
  await expect(page.getByText('Another Step is already called "step-2".')).toHaveCount(0);
});

test("a Step's Turn limit and attempts can be cleared, retyped and saved to the file", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByLabel("New Workflow name").fill("Limits");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByTestId("step-step-1").click();

  const turns = page.getByLabel("Maximum Turns");
  await expect(turns).toHaveValue("25");
  await turns.fill("");
  await expect(page.getByText("Enter a whole number, 1 or more.")).toBeVisible();
  await turns.fill("0");
  await expect(page.getByText("Enter a whole number, 1 or more.")).toBeVisible();
  await turns.fill("40");
  await expect(page.getByText("Enter a whole number, 1 or more.")).toHaveCount(0);

  const attempts = page.getByLabel("Maximum attempts");
  await attempts.fill("");
  await attempts.fill("5");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/limits.yaml"), "utf8");
  expect(file).toContain("maxTurns: 40");
  expect(file).toContain("maxAttempts: 5");

  // An invalid entry is not applied, and leaving the field puts the Step's real value back.
  await turns.fill("0");
  await page.getByLabel("Instruction").click();
  await expect(turns).toHaveValue("40");
});

test("each Step shows its own JSON schema, not the one last typed for another", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByLabel("New Workflow name").fill("Schemas");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Add Step" }).click();

  await page.getByTestId("step-step-1").click();
  await page.getByLabel("Output type").selectOption("json");
  await page.getByRole("textbox", { name: "JSON schema" }).fill('{"type":"object","title":"First"}');

  await page.getByTestId("step-step-2").click();
  await page.getByLabel("Output type").selectOption("json");
  await expect(page.getByRole("textbox", { name: "JSON schema" })).not.toHaveValue(/First/);

  await page.getByTestId("step-step-1").click();
  await expect(page.getByRole("textbox", { name: "JSON schema" })).toHaveValue(/First/);
});

test("a Run paused because a Step ran out of attempts has nothing to approve and can be cancelled", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Start Run", exact: true }).click();
  await page.getByRole("button", { name: "Stuck" }).click();
  await page.getByRole("form", { name: "Run Inputs" }).getByRole("button", { name: "Start Run" }).click();

  await expect(page.getByText(/Paused at a:/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Pending approval" })).toHaveCount(0);
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await expect(actions.getByRole("button", { name: "Approve" })).toHaveCount(0);

  await actions.getByRole("button", { name: "Cancel Run" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("cancelled");
  await expect(page.getByText(/Paused at a:/)).toHaveCount(0);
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
  // The mode toggle's badge follows the Run through the server's stream, with no polling.
  await expect(page.getByRole("button", { name: /^Run ?1 pending approval$/ })).toBeVisible();

  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Approve" }).click();
  const runView = page.getByRole("region", { name: "Run view" });
  await expect(runView.locator("strong").first()).toHaveText("succeeded");
  await expect(page.getByLabel("Output of publish")).toHaveText("published");
  await expect(page.getByRole("region", { name: "Pending approval" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible();
});

test("Run mode lists a Workflow that appears on disk, without switching modes", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Start Run", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approved" })).toBeVisible();

  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/added.yaml"),
    "name: Added on disk\nsteps:\n  - { id: only, instruction: Do it., model: { name: m } }\n",
  );
  await expect(page.getByRole("button", { name: "Added on disk" })).toBeVisible();
});

test("an Eval id can be cleared and retyped, and a taken id says why it isn't applied", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByLabel("New Workflow name").fill("Evaluator");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Add Step" }).click();
  await page.getByTestId("step-step-1").click();
  await page.getByRole("button", { name: "Add Eval" }).click();
  await page.getByRole("button", { name: "Add Eval" }).click();

  const [first, second] = await page.getByLabel("Eval id").all();
  await first!.fill("");
  await expect(page.getByText("An Eval id can't be empty.")).toBeVisible();
  await first!.fill("grader");
  await expect(page.getByLabel("Eval grader")).toBeVisible();
  await expect(page.getByText("An Eval id can't be empty.")).toHaveCount(0);

  await second!.fill("grader");
  await expect(page.getByText('Another Eval on this Step is already called "grader".')).toBeVisible();

  // Leaving the field puts back the Eval's real id.
  await page.getByLabel("Instruction").click();
  await expect(second!).toHaveValue("eval-2");
});
