import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/** The e2e server writes its fixture Workspace's path here on start. */
const workspaceDir = () =>
  readFileSync(join(tmpdir(), `telemachus-e2e-workspace-${process.env.E2E_PORT ?? 4173}.txt`), "utf8");

/** The switcher beside the Workflow name, top left. */
const switcher = (page: Page) => page.getByRole("button", { name: "Workflows", exact: true });
const panel = (page: Page) => page.getByRole("region", { name: "Details panel" });
/** The panel's thin edge, which also heads it when open. */
const edge = (page: Page) => page.getByRole("button", { name: "Details", exact: true });

/** The Step panel's Name field: the Step id. */
const stepName = (page: Page) => panel(page).getByRole("textbox", { name: "Name", exact: true });
/** One of the Step panel's folded sections. */
const section = (page: Page, name: "Output" | "Reads" | "Limits" | "Evals") =>
  panel(page).getByRole("group", { name, exact: true });
const unfold = (page: Page, name: Parameters<typeof section>[1]) => section(page, name).locator("summary").click();

async function createWorkflow(page: Page, name: string) {
  await switcher(page).click();
  await page.getByLabel("New Workflow name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByTestId("step-step-1")).toBeVisible();
}

async function openWorkflow(page: Page, name: string) {
  await switcher(page).click();
  await page.getByRole("group", { name: "Workflows" }).getByRole("button", { name }).click();
}

const runMode = (page: Page) => page.getByRole("button", { name: /^Run( ?\d+ pending approvals?)?$/ });
/** The Runs control, top left. Its name carries the count of waiting Runs. */
const runsControl = (page: Page) => page.getByRole("button", { name: /^Runs(,|$)/ });

/** In Run mode: chooses a Workflow and starts a Run of it from the panel. */
async function startRun(page: Page, name: string) {
  await openWorkflow(page, name);
  if ((await edge(page).getAttribute("aria-expanded")) !== "true") await edge(page).click();
  await panel(page).getByRole("form", { name: "Run Inputs" }).getByRole("button", { name: "Start Run" }).click();
}

const summary = (page: Page) => panel(page).getByRole("region", { name: "Run summary" });
const runStatus = (page: Page) => summary(page).locator("strong").first();

/** Adds a Step from the panel, with nothing selected. */
async function addStep(page: Page) {
  if ((await edge(page).getAttribute("aria-expanded")) !== "true") await edge(page).click();
  // The new Step is selected; click empty canvas to get back to the Workflow.
  if (!(await panel(page).getByRole("button", { name: "Add Step" }).isVisible())) await clickEmptyCanvas(page);
  await panel(page).getByRole("button", { name: "Add Step" }).click();
}

const clickEmptyCanvas = (page: Page) => page.locator(".react-flow__pane").click({ position: { x: 20, y: 300 } });

test("the toggle switches between Builder and Run mode", async ({ page }) => {
  await page.goto("/");
  const builder = page.getByRole("button", { name: "Builder" });
  const run = page.getByRole("button", { name: /^Run( \d+ pending approvals?)?$/ });
  await expect(builder).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Workflow editor" })).toBeVisible();

  await run.click();
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(runsControl(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Performance", exact: true })).toBeVisible();
  await expect(edge(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("region", { name: "Workflow editor" })).toHaveCount(0);

  await builder.click();
  await expect(page.getByRole("region", { name: "Workflow editor" })).toBeVisible();
});

test("a Workflow created and edited in the UI is saved to its file and reloads unchanged", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Greeter");
  await page.getByTestId("step-step-1").click();
  await page.getByLabel("Instruction").fill("Say hello to the Operator.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/greeter.yaml"), "utf8");
  expect(file).toContain("Say hello to the Operator.");

  await page.reload();
  await switcher(page).click();
  await page.getByRole("group", { name: "Workflows" }).getByRole("button", { name: "Greeter" }).click();
  await page.getByTestId("step-step-1").click();
  await expect(page.getByLabel("Instruction")).toHaveValue("Say hello to the Operator.");
});

test("saving a Workflow whose file fails the schema keeps the draft open, with the problems", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Broken");
  await page.getByTestId("step-step-1").click();
  await page.getByLabel("Model name").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByText("Saved, with problems.")).toBeVisible();

  // The file watcher then reports the file the editor just wrote. It has landed once the list shows the file by its
  // id, because without a Workflow it has no name. The editor must not take that report for a hand edit.
  await switcher(page).click();
  // The wait is generous: a recursive file watcher can deliver late when the machine is busy.
  await expect(
    page.getByRole("group", { name: "Workflows" }).getByRole("button", { name: "broken", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  await expect(page.getByText("Saved, with problems.")).toBeVisible();
  await expect(page.getByTestId("step-step-1")).toBeVisible();
  await expect(page.getByLabel("Model name")).toHaveValue("");
  await expect(page.getByRole("list", { name: "Validation problems" })).toBeVisible();

  await page.getByLabel("Model name").fill("m");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Validation problems" })).toHaveCount(0);
});

test("a Step id can be cleared and retyped, and a taken id says why it isn't applied", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Renamer");
  await addStep(page);
  await page.getByTestId("step-step-1").click();

  const id = stepName(page);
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
  await createWorkflow(page, "Limits");
  await page.getByTestId("step-step-1").click();
  await unfold(page, "Limits");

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
  await createWorkflow(page, "Schemas");
  await addStep(page);

  await page.getByTestId("step-step-1").click();
  await unfold(page, "Output");
  await page.getByLabel("Output type").selectOption("json");
  await page.getByRole("textbox", { name: "JSON schema" }).fill('{"type":"object","title":"First"}');

  await page.getByTestId("step-step-2").click();
  await unfold(page, "Output");
  await page.getByLabel("Output type").selectOption("json");
  await expect(page.getByRole("textbox", { name: "JSON schema" })).not.toHaveValue(/First/);

  await page.getByTestId("step-step-1").click();
  await unfold(page, "Output");
  await expect(page.getByRole("textbox", { name: "JSON schema" })).toHaveValue(/First/);
});

test("a Run paused because a Step ran out of attempts has nothing to approve and can be cancelled", async ({
  page,
}) => {
  await page.goto("/");
  await runMode(page).click();
  await startRun(page, "Stuck");

  await expect(page.getByText(/Paused at a:/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Pending approval" })).toHaveCount(0);
  // Paused with nothing to approve, so the Step doesn't say it waits for approval.
  await expect(page.getByTestId("step-a")).toContainText("Paused");
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await expect(actions.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // A Transition is selected by keyboard: its label is one word, its full wording on hover and for screen readers.
  const transition = page.getByLabel("Transition from a to b, Guard: Output matches its schema");
  await expect(transition.locator("text")).toContainText("schema");
  await expect(transition.locator("title")).toHaveText("Guard: Output matches its schema");
  await transition.focus();
  await page.keyboard.press("Enter");
  const selected = panel(page).getByRole("region", { name: "Transition a to b" });
  await expect(selected).toContainText("Guard: Output matches its schema");
  await expect(selected.getByRole("list", { name: "Schema failures" })).toContainText("Attempt 1 of 1: title:");
  await page.keyboard.press("Escape");
  await expect(summary(page)).toBeVisible();
  // And by mouse.
  await transition.locator("text").click();
  await expect(selected).toBeVisible();
  await clickEmptyCanvas(page);

  await actions.getByRole("button", { name: "Cancel Run" }).click();
  await expect(runStatus(page)).toHaveText("cancelled");
  await expect(page.getByText(/Paused at a:/)).toHaveCount(0);
  await expect(page.getByTestId("step-a")).toContainText("Cancelled");
});

test("a waiting approval of the open Run stays in sight on the Performance page", async ({ page }) => {
  await page.goto("/");
  await runMode(page).click();
  await startRun(page, "Approved");
  const pending = page.getByRole("region", { name: "Pending approval" });
  await pending.getByRole("textbox", { name: "Comment (required to reject)" }).fill("Hm.");

  await page.getByRole("button", { name: "Performance", exact: true }).click();
  const performance = page.getByRole("region", { name: "Performance" });
  await expect(pending).toBeVisible();
  await expect(performance.getByLabel("Output awaiting approval from draft")).toHaveText("Draft v1");
  await expect(pending.getByRole("textbox", { name: "Comment (required to reject)" })).toHaveValue("Hm.");
  expect((await performance.boundingBox())!.width).toBe(page.viewportSize()!.width);
  await pending.getByRole("button", { name: "Approve" }).click();
  await expect(pending).toHaveCount(0);
});

test("a Run pauses at an approval Guard and completes after approval", async ({ page }) => {
  await page.goto("/");
  await runMode(page).click();
  await startRun(page, "Approved");

  const pending = page.getByRole("region", { name: "Pending approval" });
  await expect(pending).toBeVisible();
  await expect(pending.getByLabel("Output awaiting approval from draft")).toHaveText("Draft v1");
  await expect(page.getByText("Paused at draft")).toBeVisible();
  // A decision can be refused, so the Run can always be cancelled instead.
  await expect(
    page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Cancel Run" }),
  ).toBeVisible();
  // The mode toggle's badge follows the Run through the server's stream, with no polling.
  await expect(page.getByRole("button", { name: /^Run ?1 pending approval$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Runs, 1 pending approval" })).toBeVisible();

  // Selecting a Step by keyboard; the pending approval stays above it.
  await page.locator('.react-flow__node[data-id="publish"]').focus();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("region", { name: "Step publish" })).toContainText("Not visited");
  await expect(pending).toBeVisible();
  await page.keyboard.press("Escape");
  await summary(page).getByRole("group", { name: "Steps taken" }).locator("summary").click();
  await summary(page).getByRole("list", { name: "Steps" }).getByRole("button", { name: "draft" }).click();
  await expect(panel(page).getByRole("region", { name: "Step draft" })).toBeVisible();

  // The decision is made in the pinned block; the bottom bar keeps only Cancel Run.
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await expect(actions.getByRole("button", { name: "Cancel Run" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await pending.getByRole("button", { name: "Approve" }).click();
  // The selection stays where it was while the Run goes on.
  await expect(pending).toHaveCount(0);
  await expect(panel(page).getByRole("region", { name: "Step draft" })).toBeVisible();
  await clickEmptyCanvas(page);
  await expect(runStatus(page)).toHaveText("succeeded");
  await expect(page.getByLabel("Output of publish")).toHaveText("published");
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible();

  // The Run stays open across a switch to Builder mode and back.
  await page.getByRole("button", { name: "Builder" }).click();
  await runMode(page).click();
  await expect(runStatus(page)).toHaveText("succeeded");

  // New Run goes back to Start Run; a past Run is chosen from Runs.
  await page.getByRole("button", { name: "New Run" }).click();
  await expect(panel(page).getByRole("form", { name: "Run Inputs" })).toBeVisible();
  await runsControl(page).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^succeeded/ })
    .first()
    .click();
  await expect(runStatus(page)).toHaveText("succeeded");

  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(page.getByRole("table", { name: "Run performance" })).toBeVisible();
});

test("a waiting Run is opened on its waiting Step and rejected from the pinned block", async ({ page }) => {
  await page.goto("/");
  await runMode(page).click();
  await startRun(page, "Approved");
  const pending = page.getByRole("region", { name: "Pending approval" });
  await expect(pending).toBeVisible();
  // A Run that starts waiting while it is open leaves the selection where it was: on the Run.
  await expect(summary(page)).toBeVisible();

  // Collapsed, the panel's edge shows that an approval is waiting.
  await edge(page).click();
  const collapsed = page.getByRole("button", { name: /^Details/ });
  await expect(collapsed.getByRole("img", { name: "Approval waiting" })).toBeVisible();

  // Opening the waiting Run opens the panel on the Step it waits at.
  await runsControl(page).click();
  await page
    .getByRole("region", { name: "Pending approvals" })
    .getByRole("button", { name: /^Approved/ })
    .click();
  await expect(panel(page).getByRole("region", { name: "Step draft" })).toBeVisible();
  await expect(collapsed.getByRole("img")).toHaveCount(0);

  // The block can't be folded, and a rejection needs a comment, which is kept while the panel is collapsed.
  await expect(pending.locator("summary")).toHaveCount(0);
  const reject = pending.getByRole("button", { name: "Reject" });
  await expect(reject).toBeDisabled();
  const comment = pending.getByRole("textbox", { name: "Comment (required to reject)" });
  await comment.fill("Too short.");
  await edge(page).click();
  await expect(panel(page)).toHaveCount(0);
  await collapsed.click();
  await expect(comment).toHaveValue("Too short.");
  await reject.click();

  // The Step is redone and waits again, with an empty comment.
  const step = panel(page).getByRole("region", { name: "Step draft" });
  await step.getByRole("group", { name: "Attempts" }).locator("summary").click();
  await expect(step.getByRole("group", { name: "Attempts" })).toContainText('Rejected by the Operator: "Too short."');
  await expect(step.getByLabel("Rejected Output of Attempt 1")).toHaveText("Draft v1");
  await expect(comment).toHaveValue("");
  await expect(panel(page).getByRole("region", { name: "Step draft" })).toBeVisible();

  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Cancel Run" }).click();
  await expect(pending).toHaveCount(0);
});

test("a Run whose Workflow can't be read back has no graph, says why, and refuses approval", async ({ page }) => {
  await page.goto("/");
  await runMode(page).click();
  const started = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/runs"));
  await startRun(page, "Approved");
  const { id } = (await (await started).json()) as { id: string };
  const pending = page.getByRole("region", { name: "Pending approval" });
  await expect(pending).toBeVisible();

  // The recorded Workflow is lost, as when its git history is gone.
  const file = join(workspaceDir(), ".telemachus/runs", `${id}.json`);
  // The block shows before the engine has saved the paused Run, and that save would undo the edit below.
  await expect.poll(() => JSON.parse(readFileSync(file, "utf8")).status).toBe("paused");
  const record = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const lost = { draft: false, draftWorkflow: undefined, workflowVersion: "0".repeat(40) };
  writeFileSync(file, JSON.stringify({ ...record, ...lost }));
  await page.reload();
  await runMode(page).click();
  await runsControl(page).click();
  await page
    .getByRole("region", { name: "Pending approvals" })
    .getByRole("button", { name: /^Approved/ })
    .click();

  const why = panel(page).getByRole("note");
  await expect(why).toContainText("its graph is not shown");
  await expect(why).toContainText("Workflow Version 0000000 is not in the Workspace's git history");
  await expect(page.getByLabel("Workflow canvas")).toHaveCount(0);
  await pending.getByRole("button", { name: "Approve" }).click();
  await expect(pending.getByRole("alert")).toContainText("This Run can't be resumed");

  // With no graph to click, the panel itself leads between the Step and the Run.
  await expect(panel(page).getByRole("region", { name: "Step draft" })).toBeVisible();
  await panel(page).getByRole("button", { name: "Back to the Run" }).click();
  await expect(runStatus(page)).toHaveText("paused");
  await summary(page).getByRole("group", { name: "Steps taken" }).locator("summary").click();
  await summary(page).getByRole("list", { name: "Steps" }).getByRole("button", { name: "draft" }).click();
  await expect(panel(page).getByRole("region", { name: "Step draft" })).toBeVisible();

  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Cancel Run" }).click();
  await expect(pending).toHaveCount(0);
});

test("a Step in a Run is read one Visit at a time, the latest first", async ({ page }) => {
  await page.goto("/");
  await runMode(page).click();
  await startRun(page, "Looped");
  await expect(runStatus(page)).toHaveText("succeeded");

  await page.locator('.react-flow__node[data-id="write"]').click();
  const step = panel(page).getByRole("region", { name: "Step write" });
  const chooser = step.getByRole("group", { name: "Visit" });
  await expect(chooser.getByRole("button", { name: "Visit 2" })).toHaveAttribute("aria-pressed", "true");
  await expect(step.getByLabel("Output", { exact: true })).toHaveText("Second draft");
  await expect(step.getByLabel("Instruction")).toHaveText("Write the piece.");

  await chooser.getByRole("button", { name: "Visit 1" }).click();
  await expect(step.getByLabel("Output", { exact: true })).toHaveText("First draft");
  const text = step.getByRole("group", { name: "Model text" });
  await text.locator("summary").click();
  await expect(text.getByLabel("Model text", { exact: true })).toHaveText("First draft");

  // With no Run, a selected Step shows what it is made of.
  await page.getByRole("button", { name: "New Run" }).click();
  await expect(panel(page).getByRole("form", { name: "Run Inputs" })).toBeVisible();
  await expect(page.locator('.react-flow__node[data-id="write"]')).toHaveCount(1);
  await page.locator('.react-flow__node[data-id="write"]').click();
  await expect(step.getByLabel("Instruction")).toHaveText("Write the piece.");
  await expect(chooser).toHaveCount(0);
});

test("a Step's skills and Tools say what its Visit did with them, with 'has scripts' from the Run", async ({
  page,
}) => {
  await page.goto("/");
  await runMode(page).click();
  await startRun(page, "Skilled");
  await expect(runStatus(page)).toHaveText("succeeded");

  const box = page.getByRole("region", { name: "Run view" }).getByTestId("step-ship");
  await expect(box.getByRole("img", { name: "has scripts" })).toHaveCount(1);
  await box.click();
  const step = panel(page).getByRole("region", { name: "Step ship" });
  const skills = step.getByRole("region", { name: "Skills" }).getByRole("listitem");
  await expect(skills.filter({ hasText: "lint" })).toContainText("Not loaded");
  await expect(skills.filter({ hasText: "release" })).toContainText("Loaded");
  await expect(skills.filter({ hasText: "release" })).toContainText("Cuts a release.");
  await expect(skills.filter({ hasText: "release" }).getByRole("img", { name: "has scripts" })).toBeVisible();
  await expect(skills.filter({ hasText: "deploy" })).toContainText("Refused");
  const tools = step.getByRole("region", { name: "Tools" }).getByRole("listitem");
  await expect(tools).toHaveText(["Read files 0 calls", "run_command 1 call 1 refused"]);
  await expect(step).not.toContainText("skill details not recorded");

  // The same Run as it was recorded before skill details were kept: no marker, though the Inventory has the scripts.
  const runs = join(workspaceDir(), ".telemachus/runs");
  const record = readdirSync(runs)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(runs, f), "utf8")))
    .find((r) => r.workflowId === "skilled");
  delete record.skills;
  writeFileSync(join(runs, `${record.id}.json`), JSON.stringify(record));
  await page.reload();
  await runMode(page).click();
  await openWorkflow(page, "Skilled");
  await runsControl(page).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^succeeded/ })
    .click();
  await box.click();
  await expect(step).toContainText("skill details not recorded");
  await expect(skills.filter({ hasText: "release" })).toContainText("Loaded");
  await expect(step.getByRole("img", { name: "has scripts" })).toHaveCount(0);
  await expect(box.getByRole("img", { name: "has scripts" })).toHaveCount(0);

  // With no Run, the marker comes from the Inventory.
  await page.getByRole("button", { name: "New Run" }).click();
  await expect(box.getByRole("img", { name: "has scripts" })).toHaveCount(1);
  await box.click();
  await expect(skills.filter({ hasText: "release" }).getByRole("img", { name: "has scripts" })).toBeVisible();
});

test("Run mode lists a Workflow that appears on disk, without switching modes", async ({ page }) => {
  await page.goto("/");
  await runMode(page).click();
  await switcher(page).click();
  const list = page.getByRole("group", { name: "Workflows" });
  await expect(list.getByRole("button", { name: "Approved" })).toBeVisible();

  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/added.yaml"),
    "name: Added on disk\nsteps:\n  - { id: only, instruction: Do it., model: { name: m } }\n",
  );
  await expect(list.getByRole("button", { name: "Added on disk" })).toBeVisible();

  // One that isn't valid is listed with the reason, and can't be started.
  const invalid = join(workspaceDir(), ".telemachus/workflows/invalid.yaml");
  writeFileSync(invalid, "name: Invalid\n");
  await expect(list.getByText(/invalid \(not runnable: /)).toBeVisible();
  await expect(list.getByRole("button", { name: /invalid/i })).toHaveCount(0);
  rmSync(invalid);
});

test("an Eval id can be cleared and retyped, and a taken id says why it isn't applied", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Evaluator");
  await addStep(page);
  await page.getByTestId("step-step-1").click();
  await unfold(page, "Evals");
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

test("an added Step is still there after a mode switch", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Added");
  await addStep(page);
  await expect(page.getByTestId("step-step-2")).toBeVisible();

  // Run mode shows the same Workflow as its file holds it, without the unsaved Step.
  await runMode(page).click();
  await expect(page.getByTestId("step-step-1")).toBeVisible();
  await expect(page.getByTestId("step-step-2")).toHaveCount(0);
  await page.getByRole("button", { name: "Builder" }).click();
  await expect(page.getByTestId("step-step-2")).toBeVisible();
});

test("Run mode fills the screen with the open Workflow, with Steps where Builder mode left them", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Moved");
  const step = page.getByTestId("step-step-1");
  const node = page.locator('.react-flow__node[data-id="step-1"]');
  const box = (await step.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 240, box.y + 160, { steps: 10 });
  await page.mouse.up();
  const moved = await node.getAttribute("style");
  const position = /translate\([^)]*\)/.exec(moved!)![0];

  await runMode(page).click();
  await expect(node).toHaveAttribute("style", new RegExp(position.replace(/[()]/g, "\\$&")));
  const canvas = (await page.getByLabel("Workflow canvas").boundingBox())!;
  expect(canvas.height).toBeGreaterThanOrEqual(page.viewportSize()!.height);
});

test("a closing Dock band shows its collapsed icon and label at once, with the panel still in view", async ({
  page,
}) => {
  await page.goto("/");
  await runMode(page).click();
  const button = edge(page);
  await button.click();
  await expect(page.locator(".dock-band.open")).toHaveCSS("width", "360px");

  const frame = await button.evaluate(async (el: HTMLElement) => {
    el.click();
    await new Promise((r) => setTimeout(r, 100));
    const band = el.parentElement!;
    return {
      writing: getComputedStyle(el.querySelector(".dock-band-label")!).writingMode,
      opacity: getComputedStyle(el).opacity,
      panel: getComputedStyle(band.querySelector(".dock-panel")!).opacity,
      width: band.getBoundingClientRect().width,
    };
  });
  expect(frame).toMatchObject({ writing: "vertical-rl", opacity: "1", panel: "1" });
  expect(frame.width).toBeGreaterThan(200);
  await expect(page.getByRole("region", { name: "Details panel" })).toHaveCount(0);
});

test("the mode switch stays exactly in place across modes and open Dock bands", async ({ page }) => {
  await page.goto("/");
  const toggle = page.getByRole("group", { name: "Mode", exact: true });
  const start = await toggle.boundingBox();
  await createWorkflow(page, "Switch");
  expect(await toggle.boundingBox()).toEqual(start);
  await edge(page).click();
  expect(await toggle.boundingBox()).toEqual(start);
  await runMode(page).click();
  expect(await toggle.boundingBox()).toEqual(start);
});

test("the canvas controls stay put across modes, and the Workflow's buttons sit beside its name", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Steady");
  const zoom = page.getByRole("button", { name: "Zoom In" });
  const start = await zoom.boundingBox();
  // Past the window in which the graph is refitted as the canvas settles.
  await page.waitForTimeout(800);
  const node = page.getByTestId("step-step-1");
  const drawn = await node.boundingBox();
  const title = (await page.locator(".workflow-title").boundingBox())!;
  const save = (await page.getByRole("button", { name: "Save", exact: true }).boundingBox())!;
  expect(save.x).toBeGreaterThan(title.x + title.width);
  expect(Math.abs(save.y + save.height / 2 - (title.y + title.height / 2))).toBeLessThan(2);

  await runMode(page).click();
  await expect(runsControl(page)).toBeVisible();
  expect(await zoom.boundingBox()).toEqual(start);
  // Both modes have a one-band panel, so the graph doesn't move sideways either.
  await expect.poll(() => node.boundingBox()).toEqual(drawn);
});

const chain = (name: string) => `name: ${name}
steps:
  - { id: a, instruction: A., model: { name: m } }
  - { id: b, instruction: B., model: { name: m } }
transitions:
  - { from: a, to: b }
`;

test("one panel follows the selection and collapses to a thin edge", async ({ page }) => {
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/follow.yaml"), chain("Follow"));
  await page.goto("/");
  await openWorkflow(page, "Follow");
  await expect(panel(page)).toHaveCount(0);
  const dock = page.getByRole("complementary", { name: "Dock" });
  const width = async () => (await dock.boundingBox())!.width;

  await page.getByTestId("step-a").click();
  await expect(stepName(page)).toHaveValue("a");
  await expect.poll(width).toBe(360);
  await page.getByTestId("step-b").click();
  await expect(stepName(page)).toHaveValue("b");
  await page.locator(".react-flow__edge").click();
  await expect(panel(page).getByRole("group", { name: "Guard" })).toBeVisible();

  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 300 } });
  await expect(panel(page).getByLabel("Name", { exact: true })).toHaveValue("Follow");
  await expect(panel(page).getByRole("group", { name: "Run Inputs" })).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Add Step" })).toBeVisible();
  await expect(panel(page).getByRole("region", { name: "Workspace" })).toContainText("AGENTS.md");

  await edge(page).click();
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(width).toBeLessThan(40);
  // Selecting opens it again, also by clicking the Step that was selected when it was collapsed.
  await page.getByTestId("step-a").click();
  await expect(panel(page)).toBeVisible();
  await edge(page).click();
  await page.getByTestId("step-a").click();
  await expect(stepName(page)).toHaveValue("a");
});

test("Run Inputs are folded under their names, and open when one has a problem", async ({ page }) => {
  const file = (id: string) => join(workspaceDir(), `.telemachus/workflows/${id}.yaml`);
  const input = "  - { name: topic, type: string }\n";
  writeFileSync(file("folded"), `${chain("Folded")}inputs:\n${input}`);
  writeFileSync(file("doubled"), `${chain("Doubled")}inputs:\n${input}${input}`);
  await page.goto("/");
  await openWorkflow(page, "Folded");
  await edge(page).click();
  const section = panel(page).getByRole("group", { name: "Run Inputs" });
  const name = section.getByLabel("Input name");
  await expect(section.locator("summary")).toHaveText("Run Inputs topic");
  await expect(name).toBeHidden();

  await section.locator("summary").press("Enter");
  await name.fill("subject");
  await expect(section.locator("summary")).toHaveText("Run Inputs subject");

  await openWorkflow(page, "Doubled");
  await expect(section.getByLabel("Input name").first()).toBeVisible();
});

test("a Transition's Guard is one choice of three", async ({ page }) => {
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/guarded.yaml"), chain("Guarded"));
  const file = () => readFileSync(join(workspaceDir(), ".telemachus/workflows/guarded.yaml"), "utf8");
  await page.goto("/");
  await openWorkflow(page, "Guarded");
  // By keyboard: a level edge has no height, so Playwright won't click it.
  await page.locator(".react-flow__edge").press("Enter");

  const guard = panel(page).getByRole("group", { name: "Guard" });
  await expect(guard.getByRole("radio")).toHaveCount(3);
  await expect(guard.getByRole("radio", { name: "None" })).toBeChecked();
  await guard.getByRole("radio", { name: "Output matches its schema" }).check();
  await guard.getByRole("radio", { name: "Operator approval" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(file).toContain("operator-approval");

  await guard.getByRole("radio", { name: "None" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(file).not.toContain("guard:");
});

test("the Workspace counts Inventory conflicts and problems, and updates live", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Inventoried");
  await edge(page).click();
  const workspace = panel(page).getByRole("region", { name: "Workspace" });
  await expect(workspace).toContainText("No AGENTS.md");
  const agents = join(workspaceDir(), "AGENTS.md");
  writeFileSync(agents, "Be brief.\n");
  await expect(workspace.getByRole("listitem").filter({ hasText: /^AGENTS\.md$/ })).toBeVisible({ timeout: 15_000 });
  rmSync(agents);

  // A file in a skill's scripts folder that isn't executable is an Inventory problem.
  const skill = join(workspaceDir(), ".claude/skills/broken-scripts");
  mkdirSync(join(skill, "scripts"), { recursive: true });
  writeFileSync(join(skill, "SKILL.md"), "---\nname: broken-scripts\ndescription: d\n---\nBody\n");
  writeFileSync(join(skill, "scripts/run.sh"), "#!/bin/sh\n", { mode: 0o644 });

  const count = workspace.getByText(/^\d+ Inventory (conflict or problem|conflicts and problems)$/);
  await expect(count).toBeVisible({ timeout: 15_000 });
  await expect(workspace.getByText(/run\.sh/).first()).toBeHidden();
  await count.click();
  await expect(workspace.getByText(/run\.sh/).first()).toBeVisible();
  rmSync(skill, { recursive: true });
});

test("a file that isn't a valid Workflow is reported in the panel", async ({ page }) => {
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/invalid.yaml"), "name: Invalid\n");
  await page.goto("/");
  await openWorkflow(page, "invalid");
  await expect(panel(page).getByRole("list", { name: "File problems" })).toBeVisible();
});

test("the Workflow switcher is worked by keyboard", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Keyboard");
  await switcher(page).press("Enter");
  const list = page.getByRole("group", { name: "Workflows" });
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(switcher(page)).toBeFocused();
});

test("a Step shows its body, then Skills and Tools, then closed sections that summarise their values", async ({
  page,
}) => {
  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/anatomy.yaml"),
    `name: Anatomy
steps:
  - { id: a, instruction: A., model: { name: m } }
  - id: b
    instruction: B.
    model: { name: m }
    reads: [a]
    output: { type: json, schema: { type: object } }
    maxTurns: 7
    onExhausted: pause
    evals: [{ id: tone, type: judge, rubric: Polite., model: { name: m } }]
transitions:
  - { from: a, to: b }
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Anatomy");
  await page.getByTestId("step-b").click();

  const parts = [
    stepName(page),
    panel(page).getByRole("combobox", { name: "Provider" }),
    panel(page).getByRole("textbox", { name: "Model name" }),
    panel(page).getByRole("textbox", { name: "Instruction" }),
    panel(page).getByRole("region", { name: "Skills", exact: true }),
    panel(page).getByRole("region", { name: "Tools", exact: true }),
    section(page, "Output"),
    section(page, "Reads"),
    section(page, "Limits"),
    section(page, "Evals"),
  ];
  const tops: number[] = [];
  for (const part of parts) tops.push((await part.boundingBox())!.y);
  expect(tops).toEqual([...tops].sort((x, y) => x - y));

  await expect(section(page, "Output").locator("summary")).toHaveText("Output JSON");
  await expect(section(page, "Reads").locator("summary")).toHaveText("Reads a");
  await expect(section(page, "Limits").locator("summary")).toHaveText("Limits 3 attempts, 7 Turns, then pause");
  await expect(section(page, "Evals").locator("summary")).toHaveText("Evals tone");
  for (const name of ["Output", "Reads", "Limits", "Evals"] as const)
    await expect(section(page, name)).not.toHaveAttribute("open");

  // By keyboard; and the summary follows what is edited.
  await section(page, "Limits").locator("summary").press("Enter");
  await page.getByLabel("Maximum attempts").fill("1");
  await expect(section(page, "Limits").locator("summary")).toHaveText("Limits 1 attempt, 7 Turns, then pause");

  await page.getByTestId("step-a").click();
  await expect(section(page, "Limits")).not.toHaveAttribute("open");
  await expect(section(page, "Output").locator("summary")).toHaveText("Output Text");
  await expect(section(page, "Reads").locator("summary")).toHaveText("Reads None");
  await expect(section(page, "Evals").locator("summary")).toHaveText("Evals None");
});

test("a section with a validation problem opens itself", async ({ page }) => {
  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/problematic.yaml"),
    `name: Problematic
# The long edge label would cover b if the two sat side by side.
layout: { a: { x: 0, y: 0 }, b: { x: 0, y: 300 } }
steps:
  - { id: a, instruction: A., model: { name: m }, reads: [b] }
  - { id: b, instruction: B., model: { name: m } }
transitions:
  - { from: a, to: b, guard: { type: output-schema } }
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Problematic");
  await page.getByTestId("step-a").click();
  await expect(section(page, "Reads")).toHaveAttribute("open");
  await expect(section(page, "Output")).toHaveAttribute("open");
  await expect(section(page, "Limits")).not.toHaveAttribute("open");
  // It can still be closed.
  await unfold(page, "Reads");
  await expect(section(page, "Reads")).not.toHaveAttribute("open");

  await page.getByTestId("step-b").click();
  await expect(section(page, "Reads")).not.toHaveAttribute("open");

  await unfold(page, "Evals");
  await page.getByRole("button", { name: "Add Eval" }).click();
  await page.getByLabel("Rubric").fill("");
  await page.getByTestId("step-a").click();
  await page.getByTestId("step-b").click();
  await expect(section(page, "Evals")).toHaveAttribute("open");
});

test("a new Step has an empty instruction, reported as a validation problem until filled", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Blank");
  await addStep(page);
  const problems = page.getByRole("list", { name: "Validation problems" });
  await expect(problems).toContainText('Step "step-2" has no instruction.');
  await page.getByTestId("step-step-2").click();
  await expect(page.getByLabel("Instruction")).toHaveValue("");
  await page.getByLabel("Instruction").fill("Do it.");
  await expect(problems.getByText("has no instruction")).toHaveCount(0);
});

test("dragging from a Step's output dot into empty space adds a Step and its Transition, ready for a Guard", async ({
  page,
}) => {
  await page.goto("/");
  await createWorkflow(page, "Dragged");
  // Past the window in which the graph is refitted as the canvas settles.
  await page.waitForTimeout(800);
  const dot = page.locator('.react-flow__node[data-id="step-1"] .react-flow__handle.source');
  const from = (await dot.boundingBox())!;
  const drop = { x: from.x + 120, y: from.y + 150 };
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(drop.x, drop.y, { steps: 10 });
  await page.mouse.up();

  await expect(stepName(page)).toHaveValue("step-2");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  // The new Step's input dot is where the drag ended.
  const input = page.locator('.react-flow__node[data-id="step-2"] .react-flow__handle.target');
  await expect
    .poll(async () => {
      const box = (await input.boundingBox())!;
      return Math.hypot(box.x + box.width / 2 - drop.x, box.y + box.height / 2 - drop.y);
    })
    .toBeLessThan(20);

  await page.getByLabel("Instruction").fill("Check it.");
  await page.locator(".react-flow__edge").press("Enter");
  await panel(page).getByRole("group", { name: "Guard" }).getByRole("radio", { name: "Operator approval" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/^Saved/)).toBeVisible();
  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/dragged.yaml"), "utf8");
  expect(file).toMatch(/from: step-1\s+to: step-2\s+guard:\s+type: operator-approval/);
});

test("a drag from an output dot that ends on a Step, or starts at an input dot, adds no Step", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Misses");
  await page.waitForTimeout(800);
  const node = page.locator('.react-flow__node[data-id="step-1"]');
  const dragFrom = async (dot: "source" | "target", to: (box: { x: number; y: number }) => [number, number]) => {
    const box = (await node.locator(`.react-flow__handle.${dot}`).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(...to(box), { steps: 10 });
    await page.mouse.up();
  };
  const body = (await node.boundingBox())!;
  await dragFrom("source", () => [body.x + body.width / 2, body.y + 10]);
  await dragFrom("target", (box) => [box.x - 100, box.y + 100]);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});

test("Add Step on the canvas and in the panel works by keyboard and selects the new Step", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Buttons");
  const canvasButton = page.getByLabel("Workflow canvas").getByRole("button", { name: "Add Step" });
  await canvasButton.press("Enter");
  await expect(stepName(page)).toHaveValue("step-2");
  // Focus is at the new Step's fields, so the next Tab reaches the first one.
  await page.keyboard.press("Tab");
  await expect(stepName(page)).toBeFocused();

  await clickEmptyCanvas(page);
  await panel(page).getByRole("button", { name: "Add Step" }).press("Enter");
  await expect(stepName(page)).toHaveValue("step-3");
  await page.keyboard.press("Tab");
  await expect(stepName(page)).toBeFocused();
  // The new Step is brought into view.
  await expect(page.getByTestId("step-step-3")).toBeInViewport({ ratio: 1 });

  // Run mode's graph has no way to add one.
  await runMode(page).click();
  await expect(page.getByRole("button", { name: "Add Step" })).toHaveCount(0);
});

test("a Workflow can't be saved while a Step has no instruction, and says why", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Unfilled");
  const file = () => readFileSync(join(workspaceDir(), ".telemachus/workflows/unfilled.yaml"), "utf8");
  const before = file();
  await addStep(page);
  const save = page.getByRole("button", { name: "Save", exact: true });
  const why = page.getByText("Can't save: step-2 has no instruction.");
  await expect(save).toBeDisabled();
  await expect(why).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  expect(file()).toBe(before);

  await page.getByLabel("Instruction").fill("Do it.");
  await expect(why).toHaveCount(0);
  await save.click();
  // The new Step has no Transition yet, so it saves with problems.
  await expect(page.getByText(/^Saved/)).toBeVisible();
  expect(file()).toContain("Do it.");
});

const skillsPart = (page: Page) => panel(page).getByRole("region", { name: "Skills", exact: true });
const toolsPart = (page: Page) => panel(page).getByRole("region", { name: "Tools", exact: true });
const row = (part: ReturnType<typeof skillsPart>, name: string) => part.getByRole("listitem", { name, exact: true });

/** A new Workflow with its one Step open in the panel. */
async function openStep(page: Page, name: string) {
  await page.goto("/");
  await createWorkflow(page, name);
  await page.getByTestId("step-step-1").click();
}

test("a Step is built by adding a skill and Tools through the pickers", async ({ page }) => {
  await openStep(page, "Picked");
  const skills = skillsPart(page);
  const tools = toolsPart(page);
  // Empty slots hint at what goes in them, and nothing unattached is listed.
  await expect(skills).toContainText("A Skill tells the model how to do a kind of task.");
  await expect(tools).toContainText("A Tool lets the model act, such as reading files.");
  await expect(skills.getByRole("listitem")).toHaveCount(0);

  await skills.getByRole("button", { name: "Add skill" }).click();
  await skills.getByRole("searchbox", { name: "Search skills" }).fill("style");
  await expect(row(skills, "release")).toHaveCount(0);
  const found = row(skills, "lint");
  await expect(found).toContainText("Checks the code style.");
  await expect(found.getByText("Run the linter first.")).toBeHidden();
  await found.locator("summary").click();
  await expect(found.getByText("Run the linter first.")).toBeVisible();
  await expect(found).toContainText(".claude/skills/lint/SKILL.md");
  await found.getByRole("button", { name: "Add lint" }).click();

  // The picker closes, and a new skill is Always loaded.
  await expect(skills.getByRole("searchbox")).toHaveCount(0);
  await expect(skills.getByRole("button", { name: "Add skill" })).toBeFocused();
  await expect(skills.getByRole("listitem")).toHaveCount(1);
  await expect(row(skills, "lint").getByRole("radio", { name: "Always loaded" })).toBeChecked();
  await row(skills, "lint").getByRole("radio", { name: "On demand" }).check();
  await expect(skills.getByRole("listitem")).toHaveCount(1);

  await tools.getByRole("button", { name: "Add Tool" }).click();
  await row(tools, "demo / echo").getByRole("button", { name: "Add demo / echo" }).click();
  await tools.getByRole("button", { name: "Add Tool" }).click();
  await expect(row(tools, "demo / echo")).toHaveCount(1);
  await expect(tools.getByRole("button", { name: "Add demo / echo" })).toHaveCount(0);
  await expect(row(tools, "locked")).toContainText("needs setup");
  await expect(row(tools, "locked")).toContainText("E2E_MISSING_TOKEN");
  await tools.getByRole("button", { name: "Add Read and write" }).click();
  await tools.getByRole("button", { name: "Add Tool" }).click();
  await tools.getByRole("button", { name: "Add Shell" }).click();

  const files = row(tools, "File access");
  await expect(files.getByRole("combobox", { name: "Access" })).toHaveValue("write");
  await files.getByRole("combobox", { name: "Access" }).selectOption("read");
  await files.getByRole("textbox", { name: "Path patterns (one per line)" }).fill("docs/**");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/picked.yaml"), "utf8");
  expect(file).toMatch(/available:\s+- lint/);
  expect(file).not.toMatch(/required:\s+- lint/);
  expect(file).toMatch(/server: demo\s+tool: echo/);
  expect(file).toMatch(/write: false\s+paths:\s+- docs\/\*\*/);
  expect(file).toContain("shell: true");

  for (const name of ["Shell", "File access", "demo / echo"])
    await tools.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(tools.getByRole("listitem")).toHaveCount(0);
});

test("a skill with Skill Scripts says they are trusted code, and they are not Tools", async ({ page }) => {
  await openStep(page, "Scripted");
  const skills = skillsPart(page);
  const marker = "has scripts · trusted code";
  await skills.getByRole("button", { name: "Add skill" }).click();
  await expect(row(skills, "release")).toContainText(marker);
  await expect(row(skills, "lint")).not.toContainText(marker);
  await skills.getByRole("button", { name: "Add release" }).click();

  const attached = row(skills, "release");
  await expect(attached).toContainText(marker);
  await expect(attached.getByText("tag.sh")).toBeHidden();
  await attached.locator("summary").click();
  await expect(attached.getByRole("list", { name: "Skill Scripts of release" })).toContainText("tag.sh");
  await expect(attached).toContainText("run without the shell Tool, and file path limits don't apply to them");

  await toolsPart(page).getByRole("button", { name: "Add Tool" }).click();
  await expect(toolsPart(page)).not.toContainText("tag.sh");
});

test("a picker is worked by keyboard and follows the Inventory live", async ({ page }) => {
  await openStep(page, "Live");
  const skills = skillsPart(page);
  const plus = skills.getByRole("button", { name: "Add skill" });
  await plus.press("Enter");
  await expect(skills.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(skills.getByRole("searchbox")).toHaveCount(0);
  await expect(plus).toBeFocused();
  // The panel stays open.
  await expect(panel(page)).toBeVisible();

  await plus.press("Enter");
  const dir = join(workspaceDir(), ".claude/skills/arrived");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: arrived\ndescription: New here.\n---\nBody\n");
  await expect(row(skills, "arrived")).toBeVisible({ timeout: 15_000 });
  rmSync(dir, { recursive: true });
  await expect(row(skills, "arrived")).toHaveCount(0, { timeout: 15_000 });
});

test("missing or conflicting skills and missing tools are marked and removable", async ({ page }) => {
  const copies = [".claude/skills/twice", ".agents/skills/twice"].map((d) => join(workspaceDir(), d));
  copies.forEach((dir, i) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\nname: twice\ndescription: d\n---\nCopy ${i}\n`);
  });
  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/missing.yaml"),
    `name: Missing
steps:
  - id: a
    instruction: A.
    model: { name: m }
    skills: { required: [ghost, twice], available: [ghost] }
    mcpTools: [{ server: demo, tool: gone }, { server: locked, tool: peek }]
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Missing");
  await page.getByTestId("step-a").click();
  const skills = skillsPart(page);
  const tools = toolsPart(page);

  // Listed once though the file names it both ways.
  await expect(row(skills, "ghost")).toHaveCount(1);
  await expect(row(skills, "ghost")).toContainText("not in the Inventory");
  await expect(row(skills, "twice")).toContainText("conflict: defined differently in", { timeout: 15_000 });
  await expect(row(tools, "demo / gone")).toContainText("not available in the Inventory");
  await expect(row(tools, "locked / peek")).toContainText("needs setup");

  for (const name of ["ghost", "twice"]) await skills.getByRole("button", { name: `Remove ${name}` }).click();
  for (const name of ["demo / gone", "locked / peek"])
    await tools.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(skills.getByRole("listitem")).toHaveCount(0);
  await expect(tools.getByRole("listitem")).toHaveCount(0);

  // A conflict shows on the picker's row too.
  await skills.getByRole("button", { name: "Add skill" }).click();
  await expect(row(skills, "twice")).toContainText("conflict: defined differently in");
  copies.forEach((dir) => rmSync(dir, { recursive: true }));
});

const anatomy = `name: Anatomy
steps:
  - id: full
    instruction: Do it.
    model: { provider: anthropic, name: m }
    skills: { required: [release, c-skill, d-skill], available: [lint] }
    mcpTools: [{ server: demo, tool: echo }]
    shell: true
  - { id: bare, instruction: Do it., model: { name: m } }
transitions:
  - { from: full, to: bare, guard: { type: operator-approval } }
`;

test("a Step box shows name and model, then skill and Tool chips, in both modes", async ({ page }) => {
  // c-skill and d-skill are missing from the Inventory; release has Skill Scripts.
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/anatomy.yaml"), anatomy);
  await page.goto("/");
  await openWorkflow(page, "Anatomy");

  const full = page.getByTestId("step-full");
  await expect(full.locator(".step-node-title")).toContainText("full");
  await expect(full.locator(".step-node-title")).toContainText("anthropic / m");
  const skills = full.getByRole("group", { name: "Skills" });
  // Four skills by name: three chips and "+1".
  await expect(skills.getByRole("listitem")).toHaveText(["c-skill", "d-skill", "lint", "+1"]);
  // The hidden one has Skill Scripts, so "+1" carries the marker.
  await expect(skills.getByRole("listitem").last().getByRole("img", { name: "has scripts" })).toBeVisible();
  await expect(skills.getByRole("img", { name: "has scripts" })).toHaveCount(1);
  await expect(full.getByRole("group", { name: "Tools" }).getByRole("listitem")).toHaveText(["demo / echo", "Shell"]);
  await expect(page.getByTestId("step-bare").getByRole("group")).toHaveCount(0);

  // A chip row opens its part of the panel, by mouse and by keyboard.
  await full.getByRole("button", { name: /^Tools/ }).click();
  await expect(toolsPart(page)).toBeFocused();
  await expect(toolsPart(page)).toBeInViewport();
  await full.getByRole("button", { name: /^Skills/ }).press("Enter");
  await expect(skillsPart(page)).toBeFocused();
  await edge(page).click();
  await expect(edge(page)).toHaveAttribute("aria-expanded", "false");
  await full.getByRole("button", { name: /^Tools/ }).press("Space");
  await expect(toolsPart(page)).toBeFocused();
  await expect(edge(page)).toHaveAttribute("aria-expanded", "true");

  await runMode(page).click();
  // Run mode already shows the open Workflow.
  await expect(page.getByRole("region", { name: "Workflow editor" })).toHaveCount(0);
  await expect(full.getByRole("group", { name: "Skills" })).toBeVisible();
  await expect(full.getByRole("button")).toHaveCount(0);

  // A Run's graph uses the same box, with each Step's status.
  await startRun(page, "Approved");
  const draft = page.getByRole("region", { name: "Run view" }).getByTestId("step-draft");
  await expect(draft).toContainText("anthropic / m");
  // The scripted model is shared by the specs, so which status it ends on is not this test's concern.
  await expect(draft).toContainText(/Succeeded|Failed|Waiting for approval/);
});

const canvasAddStep = (page: Page) => page.getByLabel("Workflow canvas").getByRole("button", { name: "Add Step" });

test("Add Step with a Step selected also adds the Transition from it, as dragging its output dot does", async ({
  page,
}) => {
  await openStep(page, "Chained");
  await canvasAddStep(page).press("Enter");
  await expect(stepName(page)).toHaveValue("step-2");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  // A second Transition from the same Step, which a drag allows too.
  await page.getByTestId("step-step-1").click();
  await canvasAddStep(page).press("Enter");
  await expect(stepName(page)).toHaveValue("step-3");
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // With nothing selected, a bare Step.
  await clickEmptyCanvas(page);
  await canvasAddStep(page).press("Enter");
  await expect(stepName(page)).toHaveValue("step-4");
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
});

test("a Step added with a button doesn't cover Steps with saved positions", async ({ page }) => {
  // The saved positions are where an unconnected Step, and one after a, would otherwise be drawn.
  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/crowded.yaml"),
    `name: Crowded
layout: { a: { x: 0, y: 0 }, b: { x: 340, y: 440 }, c: { x: 340, y: 0 } }
steps:
  - { id: a, instruction: A., model: { name: m } }
  - { id: b, instruction: B., model: { name: m } }
  - { id: c, instruction: C., model: { name: m } }
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Crowded");
  const nodes = page.locator(".react-flow__node");
  const overlaps = async () => {
    const boxes = await Promise.all((await nodes.all()).map(async (n) => (await n.boundingBox())!));
    return boxes.some((p, i) =>
      boxes.some(
        (q, k) => i < k && p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height,
      ),
    );
  };
  await canvasAddStep(page).click();
  await expect(nodes).toHaveCount(4);
  await expect.poll(overlaps).toBe(false);
  await page.getByTestId("step-a").click();
  await canvasAddStep(page).click();
  await expect(nodes).toHaveCount(5);
  await expect.poll(overlaps).toBe(false);
});

test("Escape on the canvas deselects, and only then closes the panel", async ({ page }) => {
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/escape.yaml"), chain("Escape"));
  await page.goto("/");
  await openWorkflow(page, "Escape");
  const workflowName = panel(page).getByLabel("Name", { exact: true });
  const node = page.locator('.react-flow__node[data-id="a"]');
  // A box is hidden until measured, and a hidden one takes no focus.
  await expect(page.getByTestId("step-a")).toBeVisible();
  await node.press("Enter");
  await expect(stepName(page)).toHaveValue("a");
  await page.keyboard.press("Escape");
  await expect(workflowName).toHaveValue("Escape");
  await expect(node).not.toHaveClass(/selected/);
  // Focus stays where it was, so the keyboard user carries on from there.
  await expect(node).toBeFocused();

  const edgeLine = page.locator(".react-flow__edge");
  await edgeLine.press("Enter");
  await expect(panel(page).getByRole("group", { name: "Guard" })).toBeVisible();
  await edgeLine.press("Escape");
  await expect(workflowName).toHaveValue("Escape");

  await node.press("Escape");
  await expect(panel(page)).toHaveCount(0);
});

test("removing a skill or Tool moves focus to the next row, else to the [+] button", async ({ page }) => {
  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/removal.yaml"),
    `name: Removal
steps:
  - id: a
    instruction: A.
    model: { name: m }
    skills: { required: [lint, release] }
    mcpTools: [{ server: demo, tool: echo }]
    shell: true
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Removal");
  await page.getByTestId("step-a").click();
  const skills = skillsPart(page);
  const tools = toolsPart(page);

  await skills.getByRole("button", { name: "Remove lint" }).press("Enter");
  await expect(row(skills, "release")).toBeFocused();
  await skills.getByRole("button", { name: "Remove release" }).press("Enter");
  await expect(skills.getByRole("button", { name: "Add skill" })).toBeFocused();

  await tools.getByRole("button", { name: "Remove demo / echo" }).press("Enter");
  await expect(row(tools, "Shell")).toBeFocused();
  await tools.getByRole("button", { name: "Remove Shell" }).press("Enter");
  await expect(tools.getByRole("button", { name: "Add Tool" })).toBeFocused();
});

test("a long one-line description doesn't push the Step panel off screen", async ({ page }) => {
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/anatomy.yaml"), anatomy);
  await page.goto("/");
  await openWorkflow(page, "Anatomy");
  await page.getByTestId("step-full").click({ position: { x: 20, y: 12 } });
  const line = panel(page).locator(".row-line").first();
  await line.evaluate((e) => (e.textContent = "a long description ".repeat(30)));
  await expect(panel(page).getByRole("button", { name: "Add skill" })).toBeInViewport({ ratio: 1 });
});

test("chips say how a skill is loaded, and what +N hides, without a pointer", async ({ page }) => {
  writeFileSync(join(workspaceDir(), ".telemachus/workflows/anatomy.yaml"), anatomy);
  await page.goto("/");
  await openWorkflow(page, "Anatomy");
  const full = page.getByTestId("step-full");
  const chips = full.getByRole("group", { name: "Skills" }).getByRole("listitem");
  await expect(chips.nth(2)).toHaveAccessibleName("lint (On demand)");
  await expect(chips.nth(0)).toHaveAccessibleName("c-skill (Always loaded)");
  await expect(chips.last()).toHaveAccessibleName("+1: release (Always loaded, has scripts)");
  await expect(full.getByRole("button", { name: /^Skills/ })).toHaveAccessibleName(
    /lint \(On demand\).*\+1: release \(Always loaded, has scripts\)/,
  );
});

test("Performance is a full-width page in place of the canvas and panel, opened and left by keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await runMode(page).click();
  await openWorkflow(page, "Approved");
  await edge(page).click();
  const canvas = page.getByLabel("Workflow canvas");
  await expect(canvas).toBeVisible();

  const toggle = page.getByRole("button", { name: "Performance", exact: true });
  await toggle.focus();
  await page.keyboard.press("Enter");
  const performance = page.getByRole("region", { name: "Performance" });
  await expect(performance.getByRole("heading", { name: "Workflow Versions" })).toBeVisible();
  await expect(performance.getByRole("heading", { name: "Approval Guards" })).toBeVisible();
  await expect(canvas).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Dock" })).toBeHidden();
  expect((await performance.boundingBox())!.width).toBe(page.viewportSize()!.width);

  // Esc must not close the panel nobody can see: it is as it was on the way back.
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(canvas).toBeVisible();
  await expect(performance).toHaveCount(0);
  await expect(panel(page).getByRole("form", { name: "Run Inputs" })).toBeVisible();
});
