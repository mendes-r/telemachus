import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createWorkflow, openSwitcher, openWorkflow } from "./workflows.js";
import { message, messages, said, sign } from "./messages.js";

/** The e2e server writes its fixture Workspace's path here on start. */
const workspaceDir = () => readFileSync(join(tmpdir(), "telemachus-e2e-workspace.txt"), "utf8");

/** In Run mode: opens a Workflow without Run Inputs and starts it from beside its name. */
async function startRun(page: Page, name: string) {
  await openWorkflow(page, name);
  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Start Run" }).click();
}

/** The server's refusal of a start or resume whose Model Profiles can't be used on this machine. */
const unusableModelProfiles = {
  status: 400,
  json: {
    code: "model-profile-unusable",
    error: 'Model Profile "fast": Set ANTHROPIC_API_KEY; Model Profile "deep": Set OPENAI_API_KEY',
    problems: ['Model Profile "fast": Set ANTHROPIC_API_KEY', 'Model Profile "deep": Set OPENAI_API_KEY'],
  },
};

/** Presses "Open settings" inside `within`, sees the settings view open, and closes it again. */
async function openSettings(page: Page, within: Locator) {
  await within.getByRole("button", { name: "Open settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("region", { name: "Model Profiles" })).toBeVisible();
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toHaveCount(0);
}

/** The refusal lists each Model Profile on its own, and leads to the settings view. */
async function expectRefusal(page: Page) {
  const refusal = await message(page, "can't be used");
  await expect(refusal.getByRole("listitem")).toHaveText(unusableModelProfiles.json.problems);
  await openSettings(page, refusal);
}

test("the app starts with a blank canvas that offers to open or create a Workflow, and Run mode off until one is open", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByTitle(/^Open or create a Workflow/)).toContainText("Open a Workflow");
  await expect(page.getByRole("button", { name: "Create a new Workflow" })).toBeVisible();
  await expect(page.locator(".illustration")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New Workflow", exact: true })).toHaveCount(0);
  const run = page.getByRole("button", { name: /^Run( \d+ pending approvals?)?$/ });
  await expect(run).toBeDisabled();

  await openWorkflow(page, "Approved");
  await expect(page.getByRole("dialog", { name: "Workflows" })).toHaveCount(0);
  await expect(page.getByTitle(/^Open or create a Workflow/)).toContainText("Approved");
  await expect(page.getByTestId("step-draft")).toBeVisible();
  await expect(run).toBeEnabled();
});

/** Where an element is once it has stopped moving: opening a Dock band pans the canvas, and a drag aims at a spot. */
async function stillBox(locator: Locator) {
  let box = (await locator.boundingBox())!;
  await expect(async () => {
    const before = box;
    // Long enough for a pan that is about to start to show.
    await locator.page().waitForTimeout(250);
    box = (await locator.boundingBox())!;
    expect(box).toEqual(before);
  }).toPass();
  return box;
}

test("a skill dropped on a Step's Available half is declared Available, shown in the Outline and removed there", async ({
  page,
}) => {
  await page.goto("/");
  await createWorkflow(page, "Skilled");
  await page.getByRole("button", { name: "Inventory" }).click();
  const step = page.getByTestId("step-step-1");
  const box = await stillBox(step);
  await page
    .getByRole("region", { name: "Inventory panel" })
    .getByText("house-style", { exact: true })
    .dragTo(step, { targetPosition: { x: box.width - 20, y: box.height / 2 } });
  await page.getByRole("region", { name: "Inventory panel" }).getByText("Shell", { exact: true }).dragTo(step);

  // Selecting the Step opens the Outline and collapses the Inventory.
  await step.click();
  const details = page.getByRole("region", { name: "Outline panel" });
  await expect(details).toBeVisible();
  await expect(page.getByRole("region", { name: "Inventory panel" })).toHaveCount(0);
  await expect(details.getByRole("checkbox")).toHaveCount(0);
  const skills = details.getByRole("region", { name: "Skills" });
  const tools = details.getByRole("region", { name: "Tools" });
  await expect(skills).toContainText(/house-style\s*Available/);
  await expect(tools).toContainText("Shell");
  await details.getByRole("button", { name: "Remove skill house-style" }).click();
  await expect(skills).not.toContainText("house-style");
  await details.getByRole("button", { name: "Remove tool Shell" }).click();
  await expect(tools).not.toContainText("Shell");
});

test("a skill can be created and edited from the Inventory, uncommitted", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Inventory" }).click();
  const panel = page.getByRole("region", { name: "Inventory panel" });
  await panel.getByRole("button", { name: "New skill" }).click();
  await panel.getByLabel("Name", { exact: true }).fill("new-skill");
  await panel.getByLabel("Description", { exact: true }).fill("A new skill");
  await panel.getByRole("button", { name: "Create", exact: true }).click();

  const details = page.getByRole("region", { name: "Outline panel" });
  await expect(details).toBeVisible();
  await details.getByLabel("Body").fill("Do the new thing.\n");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details.getByText("Saved.")).toBeVisible();

  const file = join(workspaceDir(), ".claude/skills/new-skill/SKILL.md");
  await expect.poll(() => readFileSync(file, "utf8")).toContain("Do the new thing.");
  const status = execFileSync("git", ["status", "--porcelain"], { cwd: workspaceDir() }).toString();
  expect(status).toContain("new-skill");

  // Shown in the Inventory at once, and can be dragged onto a Step.
  await page.getByRole("button", { name: "Inventory" }).click();
  await expect(panel.getByText("new-skill", { exact: true })).toBeVisible();
});

test("the toggle switches between Builder and Run mode", async ({ page }) => {
  await page.goto("/");
  const builder = page.getByRole("button", { name: "Builder" });
  const run = page.getByRole("button", { name: /^Run( \d+ pending approvals?)?$/ });
  await expect(builder).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Workflow editor" })).toBeVisible();
  await expect(run).toBeDisabled();
  await openWorkflow(page, "Approved");

  await run.click();
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Start Run", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run details", exact: true })).toBeVisible();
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
  await expect(said(page)).toContainText("Saved.");

  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/greeter.yaml"), "utf8");
  expect(file).toContain("Say hello to the Operator.");

  await page.reload();
  await openWorkflow(page, "Greeter");
  await page.getByTestId("step-step-1").click();
  await expect(page.getByLabel("Instruction")).toHaveValue("Say hello to the Operator.");
});

test("a Workflow saved with an empty instruction stays open, says why it can't run, and keeps Run mode shut", async ({
  page,
}) => {
  await page.goto("/");
  await createWorkflow(page, "Broken");
  await page.getByTestId("step-step-1").click();
  await page.getByLabel("Instruction").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  // The save is confirmed: the new message opens the messages sign, which is red for what is wrong.
  const saved = sign(page).getByRole("status");
  await expect(saved).toContainText("Saved.");
  await expect(sign(page)).toHaveAttribute("data-worst", "problems");
  await expect(sign(page).getByRole("button", { name: "Messages", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );

  // The file watcher then reports the file the editor just wrote. It has landed once the switcher marks the Workflow
  // as having problems. The editor must not take that report for a hand edit.
  // The wait is generous: a recursive file watcher can deliver late when the machine is busy.
  await expect(page.getByTitle(/^Open or create a Workflow/)).toContainText("has problems", { timeout: 15_000 });

  await expect(saved).toContainText("Saved.");
  await expect(page.getByTestId("step-step-1")).toBeVisible();
  await expect(page.getByLabel("Instruction")).toHaveValue("");
  // The problems are in the messages sign, not inside the Outline.
  const list = await messages(page);
  await expect(list.getByRole("list", { name: "Validation problems" })).toContainText("has no instruction");

  // Until the Workflow is ready for a Run, Run mode can't be opened.
  const run = page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Run" });
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute("title", /problems/);

  await page.getByLabel("Instruction").fill("Say hello.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saved).toContainText("Saved.");
  await expect(page.getByRole("list", { name: "Validation problems" })).toHaveCount(0);
  await expect(run).toBeEnabled();
});

test("a Step name can be cleared and retyped, and a taken name says why it isn't applied", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Renamer");
  await page.getByRole("button", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "New Step" }).click();
  await page.getByTestId("step-step-1").click();

  const id = page.getByLabel("Step name");
  await id.fill("");
  await expect(sign(page).getByRole("alert")).toContainText("A Step needs a name.");
  await expect(page.getByTestId("step-step-1")).toBeVisible();

  await id.fill("draft");
  await expect(page.getByTestId("step-draft")).toBeVisible();
  await expect(sign(page).getByRole("alert")).not.toContainText("A Step needs a name.");

  await id.fill("step-2");
  await expect(sign(page).getByRole("alert")).toContainText('Another Step is already called "step-2".');
  await expect(page.getByTestId("step-draft")).toBeVisible();

  // Leaving the field puts back the Step's real id.
  await page.getByLabel("Instruction").click();
  await expect(id).toHaveValue("draft");
  await expect(page.getByText('Another Step is already called "step-2".')).toHaveCount(0);
});

test("a Workflow's Turn limit and attempts can be cleared, retyped and saved to the file", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Limits");
  await page.getByRole("button", { name: "Outline", exact: true }).click();

  const turns = page.getByLabel("Maximum Turns");
  await expect(turns).toHaveValue("25");
  await turns.fill("");
  await expect(sign(page).getByRole("alert")).toContainText("Enter a whole number, 1 or more.");
  await turns.fill("0");
  await expect(sign(page).getByRole("alert")).toContainText("Enter a whole number, 1 or more.");
  await turns.fill("40");
  await expect(sign(page).getByRole("alert")).not.toContainText("Enter a whole number, 1 or more.");

  const attempts = page.getByLabel("Maximum attempts");
  await attempts.fill("");
  await attempts.fill("5");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said(page)).toContainText("Saved.");
  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/limits.yaml"), "utf8");
  expect(file).toContain("maxTurns: 40");
  expect(file).toContain("maxAttempts: 5");

  // An invalid entry is not applied, and leaving the field puts the real value back.
  await turns.fill("0");
  await attempts.click();
  await expect(turns).toHaveValue("40");

  const unlimited = page.getByRole("button", { name: "Unlimited" });
  await unlimited.click();
  await expect(unlimited).toHaveAttribute("aria-pressed", "true");
  await expect(turns).toBeDisabled();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said(page)).toContainText("Saved.");
  expect(readFileSync(join(workspaceDir(), ".telemachus/workflows/limits.yaml"), "utf8")).toContain(
    "maxTurns: unlimited",
  );
  await unlimited.click();
  await expect(turns).toHaveValue("25");
});

test("Output fields are built in the Outline, and one of them decides the next Step", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Fields");
  await page.getByRole("button", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "New Step" }).click();

  await page.getByTestId("step-step-1").click();
  const output = page.getByRole("region", { name: "Output", exact: true });
  await expect(output).toContainText("Free text");
  await output.getByRole("button", { name: "Add field" }).click();
  // The new field opens with its name selected, so typing replaces it.
  await expect(output.getByLabel("Name")).toBeFocused();
  await page.keyboard.type("verdict");
  await output.getByLabel("Type").selectOption("choice");
  // Validation's own words, for the draft: nothing is saved yet.
  await expect(await messages(page)).toContainText("is a choice with no options");
  await output.getByRole("button", { name: "Add option" }).click();
  await page.keyboard.type("pass");
  await output.getByRole("button", { name: "Add option" }).click();
  await page.keyboard.type("revise");

  // A second Step has fields of its own.
  await page.getByTestId("step-step-2").click();
  await expect(output).toContainText("Free text");
  await page.getByTestId("step-step-1").click();
  await expect(output.getByRole("button", { name: /verdict/ })).toBeVisible();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said(page)).toContainText("Saved.");
  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/fields.yaml"), "utf8");
  expect(file).toContain("name: verdict");
  expect(file).toContain("- revise");
});

test("a Run paused because a Step ran out of attempts has nothing to approve, and can be resumed or cancelled", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Stuck");

  await expect(page.getByText(/Paused at a:/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Pending approval" })).toHaveCount(0);
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(actions.getByRole("button", { name: "Resume" })).toBeVisible();

  await page.route("**/api/runs/*/resume", (route) => route.fulfill(unusableModelProfiles));
  await actions.getByRole("button", { name: "Resume" }).click();
  await expectRefusal(page);

  await actions.getByRole("button", { name: "Cancel Run" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("cancelled");
  await expect(page.getByText(/Paused at a:/)).toHaveCount(0);
});

test("a Run pauses at an approval Guard and completes after approval", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Approved");

  const panel = page.getByRole("region", { name: "Pending approval" });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel("Output awaiting approval from draft")).toHaveText("Draft v1");
  // The approval box says why the Run waits, so no pause note repeats it.
  await expect(page.getByText(/Paused at draft/)).toHaveCount(0);
  // The mode toggle's badge follows the Run through the server's stream, with no polling.
  await expect(page.getByRole("button", { name: /^Run ?1 pending approval$/ })).toBeVisible();

  // Closed, the band says that the Run waits.
  const band = page.getByRole("region", { name: "Run details panel" });
  const bandButton = page.getByRole("button", { name: /^Run details/ });
  await bandButton.click();
  await expect(band).toHaveCount(0);
  await expect(bandButton).toContainText("1");
  await bandButton.click();
  // The figures follow the Run too, and a comment half written is kept while they are read.
  await band.getByLabel("Comment (required to reject)").fill("Hm");
  await band.getByLabel("Comment (required to reject)").press("Escape");
  await band.getByRole("button", { name: "Figures" }).click();
  await expect(band).toContainText("paused");
  await band.getByRole("button", { name: "Steps", exact: true }).click();
  await expect(band.getByLabel("Comment (required to reject)")).toHaveValue("Hm");

  await page.getByRole("complementary", { name: "Run panel" }).getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
  await band.getByRole("button", { name: "Figures" }).click();
  await expect(band.getByRole("list", { name: "Step figures" })).toContainText("publish");
  await band.getByRole("button", { name: "Steps", exact: true }).click();
  const runView = page.getByRole("region", { name: "Run view" });
  await expect(runView.locator("strong").first()).toHaveText("succeeded");
  const feed = page.getByRole("complementary", { name: "Run panel" });
  await expect(feed.getByText("published")).toBeVisible();
  await expect(page.getByRole("region", { name: "Pending approval" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible();
});

test("Run mode lists a Workflow that appears on disk, without switching modes", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await openSwitcher(page);
  await expect(page.getByRole("option", { name: /^Approved/ })).toBeVisible();

  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/added.yaml"),
    "name: Added on disk\nsteps:\n  - { id: only, instruction: Do it., model: { name: m } }\n",
  );
  await expect(page.getByRole("option", { name: /^Added on disk/ })).toBeVisible();
});

test("dragging from the Inventory adds a Step, which is still there after a mode switch", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Dragged");
  await page.getByRole("button", { name: "Inventory" }).click();
  await page
    .getByRole("button", { name: "New Step" })
    .dragTo(page.getByLabel("Workflow canvas"), { targetPosition: { x: 80, y: 80 } });
  await expect(page.getByTestId("step-step-2")).toBeVisible();

  // Run mode shows the same Workflow as its file holds it, without the unsaved Step.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByTestId("step-step-1")).toBeVisible();
  await expect(page.getByTestId("step-step-2")).toHaveCount(0);
  await page.getByRole("button", { name: "Builder" }).click();
  await expect(page.getByTestId("step-step-2")).toBeVisible();
});

test("a Context Bound is drawn as a named outline that hugs its Steps and follows them when they move", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Bounded");
  const bound = page.getByTestId("context-bound-shared");
  await expect(bound).toBeVisible();
  await expect(bound).toContainText("Shared plan");
  await expect(page.getByTestId("context-bound-hull-shared")).toBeVisible();
  const step = page.getByTestId("step-build");
  // The graph is fitted again for a moment after it opens: grab the Step once it has stopped moving.
  let at = (await step.boundingBox())!;
  await expect(async () => {
    const was = at;
    await page.waitForTimeout(200);
    at = (await step.boundingBox())!;
    expect(at).toEqual(was);
  }).toPass();
  const before = (await bound.boundingBox())!;
  await page.mouse.move(at.x + 40, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 210, { steps: 10 });
  await page.mouse.up();
  const after = (await bound.boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height + 100);
});

test("Steps are selected together and share a context in an outline that follows them", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Sharing");
  const details = page.getByRole("region", { name: "Outline panel" });
  const share = details.getByRole("button", { name: "Share context" });

  await page.getByTestId("step-one").click();
  await expect(share).toHaveCount(0);
  await expect(details).toContainText("Shift-click this Step");
  await page.getByTestId("step-three").click({ modifiers: ["Shift"] });
  await expect(details).toContainText("2 Steps selected");
  await expect(share).toBeDisabled();
  await expect(details).toContainText("joined by Transitions");

  await page.getByTestId("step-two").click();
  await page.getByTestId("step-one").click({ modifiers: ["Shift"] });
  await expect(share).toBeEnabled();
  await share.click();
  const bound = page.getByTestId("context-bound-bound-1");
  await expect(bound).toBeVisible();
  await expect(page.getByTestId("context-bound-hull-bound-1")).toBeVisible();
  // The Step panel names the bound.
  await page.getByLabel("Workflow canvas").click({ position: { x: 5, y: 5 } });
  await page.getByTestId("step-two").click();
  await expect(details).toContainText("In Context Bound");

  const before = (await bound.boundingBox())!;
  const at = (await page.getByTestId("step-two").boundingBox())!;
  await page.mouse.move(at.x + 40, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 210, { steps: 10 });
  await page.mouse.up();
  expect((await bound.boundingBox())!.height).toBeGreaterThan(before.height + 100);

  // Selecting the box, naming it and deleting it leaves the Steps alone.
  const hull = page.getByTestId("context-bound-hull-bound-1");
  // Near the top left corner of the outline, in the padding above its first Step.
  await hull.click({ position: { x: 24, y: 6 } });
  await expect(bound).toHaveClass(/selected/);
  // A Step joined to the bound is added to it from the bound's settings, and from its own.
  await details.getByLabel("Add Step").selectOption("three");
  await expect(details).toContainText("Steps: one, two, three");
  await page.getByTestId("step-three").click();
  await details.getByRole("button", { name: "Remove from Context Bound" }).click();
  await details.getByRole("button", { name: /^Add to Context Bound/ }).click();
  await expect(details).toContainText("In Context Bound");
  await hull.click({ position: { x: 24, y: 6 } });
  await details.getByLabel("Bound name").fill("Plan");
  await expect(bound).toContainText("Plan");
  await details.getByRole("button", { name: "Delete Context Bound" }).click();
  await expect(bound).toHaveCount(0);
  await expect(page.getByTestId("step-two")).toBeVisible();
});

test("a Run draws the Context Bound's box on its graph, and the Run panel says which context a Step continues", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Bounded");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Bounded");

  const runView = page.getByRole("region", { name: "Run view" });
  await expect(runView.locator("strong").first()).toHaveText("succeeded");
  const bound = runView.getByTestId("context-bound-shared");
  await expect(bound).toBeVisible();
  await expect(bound).toContainText("Shared plan");
  await expect(runView.getByTestId("context-bound-hull-shared")).toBeVisible();

  const feed = page.getByRole("complementary", { name: "Run panel" });
  await expect(feed.getByText("Continues the context of Step plan")).toBeVisible();
  await expect(feed.getByText("The build.")).toBeVisible();
  // Each section shows its own part only: the plan is not repeated under the Step that continues it.
  await expect(feed.getByText("The plan.")).toHaveCount(0);
  await feed.getByRole("button", { name: "plan" }).click();
  await expect(feed.getByText("Continues the context of Step")).toHaveCount(1);
});

test("a Step whose model differs inside a Context Bound is warned about, on the box and in its settings", async ({
  page,
}) => {
  const warning = "Different model from the previous Step in this Context Bound: it re-reads the whole context.";
  await page.goto("/");
  await openWorkflow(page, "Remodel");
  const warnings = page.getByTestId("bound-warnings-shared");
  const sign = warnings.getByRole("button", { name: "1 warning: the context is re-read" });
  // Only a sign until it is opened.
  await expect(warnings.getByText(warning)).toHaveCount(0);
  // It sits inside the top right corner of the bound's box, clear of its border and of the Steps.
  const box = (await page.getByTestId("context-bound-shared").boundingBox())!;
  const at = (await sign.boundingBox())!;
  const step = (await page.getByTestId("step-build").boundingBox())!;
  expect(box.x + box.width - (at.x + at.width)).toBeGreaterThan(2);
  expect(at.y - box.y).toBeGreaterThan(2);
  expect(step.y - (at.y + at.height)).toBeGreaterThan(0);
  await sign.click();
  await expect(warnings.getByText(warning)).toBeVisible();
  await sign.click();
  await expect(warnings.getByText(warning)).toHaveCount(0);
  await sign.click();
  await warnings.getByRole("button", { name: "build:" }).click();
  // And in the messages sign while its settings are open.
  await expect(await messages(page)).toContainText(warning);
});

/** The second border around a Step with a Kept Context, as the browser draws it. */
const secondBorder = (step: Locator) =>
  step.evaluate((el) => {
    const { content, borderTopStyle, borderTopColor, pointerEvents, top } = getComputedStyle(el, "::after");
    return content === "none" ? null : { borderTopStyle, borderTopColor, pointerEvents, top };
  });

test("a Step with a Kept Context has a second border that changes neither its size nor its other marks, and a Run says when it goes on", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Remembering");
  const draft = page.getByTestId("step-draft");
  const details = page.getByRole("region", { name: "Outline panel" });
  const keep = details.getByRole("button", { name: "Keep context between Visits" });
  await expect(draft).toHaveAttribute("title", "Keeps its context between Visits\n\nDraft it.");
  expect(await secondBorder(page.getByTestId("step-review"))).toBeNull();
  const plain = await secondBorder(draft);
  expect(plain).toMatchObject({ borderTopStyle: "solid", pointerEvents: "none" });

  // Selected, it is the same line. Turned off, the Step is as large as it was.
  await draft.click();
  await expect(draft).toHaveClass(/selected/);
  expect(await secondBorder(draft)).toEqual(plain);
  const size = await draft.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight]);
  await keep.click();
  expect(await secondBorder(draft)).toBeNull();
  expect(await draft.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual(size);

  // A warning, whether or not its settings are open, once no loop leads back.
  await page.getByTestId("step-publish").click();
  await keep.click();
  await page.getByLabel("Workflow canvas").click({ position: { x: 5, y: 5 } });
  await message(page, 'Step "publish" keeps its context between Visits, but no loop leads back to it');

  // The file still has it on for draft, and Run mode draws it beside the Step's status.
  await page.reload();
  await openWorkflow(page, "Remembering");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Remembering");
  const runView = page.getByRole("region", { name: "Run view" });
  await expect(runView.locator("strong").first()).toHaveText("succeeded");
  const ran = runView.getByTestId("step-draft");
  await expect(ran).toHaveClass(/step-status-succeeded/);
  expect(await secondBorder(ran)).toMatchObject({ borderTopStyle: "solid", pointerEvents: "none" });
  const feed = page.getByRole("complementary", { name: "Run panel" });
  await feed.getByRole("button", { name: /^draft \(visit 2\)/ }).click();
  await expect(feed.getByText("Continues the context of its own earlier Visits")).toBeVisible();
});

test("a Context Bound with a Kept Context has a second line around its outline, and a split says who lost it", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Together");
  const bound = page.getByTestId("context-bound-shared");
  await expect(bound).toContainText("Keeps its context between Visits");
  const line = bound.locator(".context-bound-kept");
  await expect(line).toHaveCSS("stroke-dasharray", "none");
  await expect(line).toHaveCSS("pointer-events", "none");
  const outer = (await line.boundingBox())!;
  const outline = (await bound.locator(".context-bound-line").boundingBox())!;
  expect(outer.x).toBeLessThan(outline.x);
  expect(outer.width).toBeGreaterThan(outline.width);

  await page.getByTestId("step-plan").click();
  await page
    .getByRole("region", { name: "Outline panel" })
    .getByRole("button", { name: "Remove from Context Bound" })
    .click();
  await message(page, 'Steps "plan", "write" no longer have a Kept Context: they are in no Context Bound now.');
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

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(node).toHaveAttribute("style", new RegExp(position.replace(/[()]/g, "\\$&")));
  const canvas = (await page.getByLabel("Workflow canvas").boundingBox())!;
  expect(canvas.height).toBeGreaterThanOrEqual(page.viewportSize()!.height);
});

test("a closing Dock band shows its collapsed icon and label at once, with the panel still in view", async ({
  page,
}) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Inventory" });
  await button.click();
  await expect(page.locator(".dock-band.open")).toHaveCSS("width", "320px");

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
  await expect(page.getByRole("region", { name: "Inventory panel" })).toHaveCount(0);
});

test("the mode switch stays exactly in place across modes and open Dock bands", async ({ page }) => {
  await page.goto("/");
  const toggle = page.getByRole("group", { name: "Mode", exact: true });
  const start = await toggle.boundingBox();
  await createWorkflow(page, "Switch");
  expect(await toggle.boundingBox()).toEqual(start);
  await page.getByRole("button", { name: "Inventory" }).click();
  expect(await toggle.boundingBox()).toEqual(start);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  expect(await toggle.boundingBox()).toEqual(start);
});

test("an open band's edge is dragged to size it, and to the end for the full width, in every mode", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Judged");
  const window = page.viewportSize()!;
  const node = page.locator(".dock-content .react-flow__node").first();
  for (const [mode, band] of [
    ["Builder", "Inventory"],
    ["Run", "Runs"],
    ["Benchmark", "Settings"],
  ] as const) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    await page.getByRole("complementary", { name: "Dock" }).getByRole("button", { name: band, exact: true }).click();
    const edge = page.getByRole("separator", { name: `Width of ${band}` });
    const open = page.locator(".dock-band.open");
    await expect(open).toHaveCSS("width", "320px");
    const dragTo = async (x: number) => {
      const box = (await edge.boundingBox())!;
      await page.mouse.move(box.x + 4, 300);
      await page.mouse.down();
      await page.mouse.move(x, 300, { steps: 5 });
      await page.mouse.up();
    };
    const left = (await open.boundingBox())!.x;
    await dragTo(700);
    await expect(open).toHaveCSS("width", `${700 - left}px`);
    if (mode !== "Benchmark") {
      // The graph is fitted to what is left beside the bands.
      await expect.poll(async () => (await node.boundingBox())!.x).toBeGreaterThan(700);
    }

    await dragTo(window.width - 5);
    await expect(edge).toHaveAttribute("aria-valuetext", "Full width");
    expect((await open.boundingBox())!.width).toBe(window.width - 36 * (mode === "Run" ? 1 : 2));
    // What can be done to the Workflow stays in reach over it.
    await page.locator(".workflow-title").click({ trial: true });

    await edge.dblclick();
    await expect(open).toHaveCSS("width", `${700 - left}px`);
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
  }
  // The width is remembered.
  await page.reload();
  await page.getByRole("button", { name: "Inventory" }).click();
  await expect(page.locator(".dock-band.open")).toHaveCSS("width", "664px");
});

test("the canvas controls stay put across modes, and the Workflow's buttons sit beside its name", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Steady");
  const zoom = page.getByRole("button", { name: "Zoom In" });
  // Past the Dock's slide, which the graph is refitted through and which moves the controls with the content.
  await page.waitForTimeout(800);
  const start = await zoom.boundingBox();
  const node = page.getByTestId("step-step-1");
  const drawn = await node.boundingBox();
  const title = (await page.locator(".workflow-title").boundingBox())!;
  const save = (await page.getByRole("button", { name: "Save", exact: true }).boundingBox())!;
  expect(save.x).toBeGreaterThan(title.x + title.width);
  expect(Math.abs(save.y + save.height / 2 - (title.y + title.height / 2))).toBeLessThan(2);

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start Run" })).toBeVisible();
  expect(await zoom.boundingBox()).toEqual(start);
  await expect.poll(() => node.boundingBox()).toEqual(drawn);
});

test("a Run paused by a subscription limit can be resumed", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Limited");

  await expect(page.getByText(/Paused at only: Five-hour limit reached \(the limit resets .+\)/)).toBeVisible();
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await expect(actions.getByRole("button", { name: "Cancel Run" })).toBeVisible();
  await actions.getByRole("button", { name: "Resume" }).click();

  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
  const feed = page.getByRole("complementary", { name: "Run panel" });
  await expect(feed.getByText("Done after the reset.")).toBeVisible();
  await expect(page.getByText(/Paused at only/)).toHaveCount(0);
});

test("the Operator answers a Step's question from the Run view and the Run finishes", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Asking");

  const waiting = page.getByRole("region", { name: "Waiting for your answer" });
  await expect(waiting).toContainText("Which version should the notes name?");
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await expect(actions.getByRole("button", { name: "Cancel Run" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Cancel Run" })).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("running");

  await page.getByRole("complementary", { name: "Run panel" }).getByRole("textbox", { name: "Answer" }).fill("2.4.0");
  await page.getByRole("button", { name: "Send answer" }).click();

  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
  const feed = page.getByRole("complementary", { name: "Run panel" });
  await expect(feed.getByText("Notes name the answer.")).toBeVisible();
  await expect(waiting).toHaveCount(0);
  // Opened again from history, the Run is read in the same panel.
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^Asking / })
    .first()
    .click();
  await expect(feed.getByText("2.4.0")).toBeVisible();
});

test("the Operator drops an image to answer with, sees it in the feed until the Run is over, and dropping it elsewhere does nothing", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Shown");
  const waiting = page.getByRole("region", { name: "Waiting for your answer" });
  await expect(waiting).toContainText("What does the page look like?");

  // One red pixel.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
  const files = await page.evaluateHandle((data) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], "red.png", { type: "image/png" }));
    return transfer;
  }, png);
  // Dropped beside the box, the file is refused by the page itself, which would otherwise be replaced by it.
  expect(
    await page.evaluate(
      (dataTransfer) =>
        document.body.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true })),
      files,
    ),
  ).toBe(false);
  await expect(waiting.getByRole("img")).toHaveCount(0);

  await waiting.getByRole("textbox", { name: "Answer" }).dispatchEvent("drop", { dataTransfer: files });
  await expect(waiting.getByRole("img", { name: "red.png" })).toBeVisible();
  // Removed and picked again, with the keyboard.
  await waiting.getByRole("button", { name: "Remove red.png" }).press("Enter");
  await expect(waiting.getByRole("img")).toHaveCount(0);
  const picking = page.waitForEvent("filechooser");
  await waiting.getByRole("button", { name: "Attach images" }).press("Enter");
  await (await picking).setFiles({ name: "again.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(waiting.getByRole("img", { name: "again.png" })).toBeVisible();
  await waiting.getByRole("button", { name: "Send answer" }).click();

  const feed = page.getByRole("complementary", { name: "Run panel" });
  await expect(feed.getByRole("list", { name: "Steps" }).getByText("The page is red.")).toBeVisible();
  await feed.getByRole("button", { name: "Image in the answer" }).press("Enter");
  const larger = page.getByRole("dialog", { name: "Image in the answer" });
  await expect(larger.getByRole("img")).toHaveJSProperty("naturalWidth", 1);
  await page.keyboard.press("Escape");
  await expect(larger).toHaveCount(0);

  await feed.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
  await feed.getByRole("button", { name: "look" }).click();
  await expect(feed.getByText("1 image, no longer kept")).toBeVisible();
});

test("Operator Questions are turned on and off in a Step's details and saved to the file", async ({ page }) => {
  await page.goto("/");
  await createWorkflow(page, "Questioner");
  await page.getByTestId("step-step-1").click();
  await expect(page.getByText(/Each answer costs a Turn/)).toBeVisible();

  const toggle = page.getByRole("button", { name: "Operator Questions" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said(page)).toContainText("Saved.");
  const path = join(workspaceDir(), ".telemachus/workflows/questioner.yaml");
  expect(readFileSync(path, "utf8")).toContain("questions: true");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await page.getByLabel("Instruction").fill("Still the same Step.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said(page)).toContainText("Saved.");
  const file = readFileSync(path, "utf8");
  expect(file).not.toContain("questions");
  expect(file).toContain("Still the same Step.");
});

test("the Run panel follows a Run, collapses finished Steps, and shows history too", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Panelled");

  const panel = page.getByRole("complementary", { name: "Run panel" });
  await expect(panel.getByText("Which tone?")).toBeVisible();
  // The finished Step is closed to its name; the one at work is open.
  const first = panel.getByRole("button", { name: "outline" });
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByText("The outline.")).toHaveCount(0);
  await first.click();
  await expect(panel.getByText("The outline.")).toBeVisible();
  await expect(panel.getByRole("img", { name: "Skill" })).toBeVisible();
  // The open Step says which Model Profile it used.
  await expect(panel.getByRole("listitem").filter({ hasText: "The outline." })).toContainText("Claude Code · m");
  await expect(panel.getByText("house-style")).toBeVisible();

  // Picking a Step on the graph opens the band again, at that Step.
  const band = page.getByRole("button", { name: /^Run details/ });
  await band.click();
  await expect(panel).toHaveCount(0);
  await page.getByLabel("Workflow canvas").getByText("outline", { exact: true }).click();
  await expect(panel.getByText("The outline.")).toBeVisible();
  await panel.getByRole("textbox", { name: "Answer" }).fill("Plain");
  await panel.getByRole("textbox", { name: "Answer" }).press("Enter");

  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
  // The panel stays for the Run that was watched, with its newest Step still open to read.
  await expect(panel.getByRole("button", { name: "write" })).toHaveAttribute("aria-expanded", "true");

  // Picking a Step on the graph opens its section.
  await panel.getByRole("button", { name: "write" }).click();
  await expect(panel.getByRole("button", { name: "write" })).toHaveAttribute("aria-expanded", "false");
  await page.getByLabel("Workflow canvas").getByText("write", { exact: true }).click();
  await expect(panel.getByRole("button", { name: "write" })).toHaveAttribute("aria-expanded", "true");

  // In a short window the feed scrolls: scrolled away from the newest text, it offers the way back.
  await page.setViewportSize({ width: 1280, height: 300 });
  const latest = panel.getByRole("button", { name: "Jump to latest" });
  await panel.getByRole("list", { name: "Steps" }).hover();
  await page.mouse.wheel(0, -2000);
  await expect(latest).toBeVisible();
  await latest.click();
  await expect(latest).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^Panelled / })
    .click();
  await panel.getByRole("button", { name: "outline" }).click();
  await expect(panel.getByText("The outline.")).toBeVisible();
});

test("the Operator follows the model's reasoning as it streams, and can open it again after an approval", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Reasoned");

  const panel = page.getByRole("complementary", { name: "Run panel" });
  const fold = panel.locator("summary", { hasText: /^Reasoning$/ }).first();
  const thoughts = panel.getByText(/^Thought \d+, at some length\.$/);
  // All of it is there and more than fits, and the panel follows the newest.
  await expect.poll(() => thoughts.count()).toBeGreaterThan(40);
  await expect(thoughts.last()).toBeInViewport();
  await expect(fold).not.toBeInViewport();

  // Scrolled away, the Operator reads on undisturbed, also when the model moves on.
  await panel.getByRole("list", { name: "Steps" }).hover();
  await page.mouse.wheel(0, -20000);
  await expect(fold).toBeInViewport();
  const latest = panel.getByRole("button", { name: "Jump to latest" });
  await expect(latest).toBeVisible();
  writeFileSync(join(tmpdir(), "telemachus-e2e-enough.txt"), "");
  await expect(page.getByRole("region", { name: "Pending approval" })).toBeVisible();
  await expect(thoughts.first()).toBeInViewport();
  await latest.click();
  await expect(thoughts).toHaveCount(0);

  // One line now, opened from the keyboard, and read from its top.
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(thoughts.first()).toBeInViewport();
  await expect(panel.getByText("The last thought.")).toBeAttached();

  // Approving opens the stream again: what was read stays, as it was left.
  await panel.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
  await expect(panel.getByText("Published it.")).toBeAttached();
  await expect(panel.getByText("The last thought.")).toBeAttached();
  await fold.press("Space");
  await expect(thoughts).toHaveCount(0);

  // Nothing kept it: opened again, the Run has none.
  await page.reload();
  await openWorkflow(page, "Reasoned");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^Reasoned / })
    .click();
  await expect(panel.getByText("Published it.")).toBeVisible();
  await expect(fold).toHaveCount(0);
});

test("the start button stays visible on hover, and the Run details band shows only the open Run", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const start = page.getByRole("button", { name: "Start Run" });
  await start.hover();
  await expect(start).toHaveCSS("color", "rgb(57, 255, 20)");
  await expect(start).not.toHaveCSS("background-color", "rgb(57, 255, 20)");

  const band = page.getByRole("region", { name: "Run details panel" });
  await page.getByRole("button", { name: "Run details", exact: true }).click();
  await expect(band).toContainText("Start a Run, or open one from Runs");
  expect((await band.boundingBox())!.width).toBeLessThan(340);

  await startRun(page, "Panelled");
  await page.getByRole("complementary", { name: "Run panel" }).getByRole("textbox", { name: "Answer" }).fill("Short");
  await page.getByRole("button", { name: "Send answer" }).click();
  // Starting the Run kept the band open, with the Run's timeline beside its figures.
  const timeline = band.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByRole("button")).toHaveCount(2);
  await expect(timeline).toContainText("finished");
  const outline = page.getByRole("complementary", { name: "Run panel" }).getByRole("button", { name: "outline" });
  await expect(outline).toHaveAttribute("aria-expanded", "false");
  await timeline.getByRole("button", { name: /^outline: worked/ }).click();
  await expect(outline).toHaveAttribute("aria-expanded", "true");
  await band.getByRole("button", { name: "Figures" }).click();
  const steps = band.getByRole("list", { name: "Step figures" });
  await expect(steps).toContainText("outline");
  await expect(steps).toContainText("write");
  await expect(band).not.toContainText("Approved");
  await expect(steps.getByRole("listitem").filter({ hasText: "outline" })).toContainText("Claude Code · m");

  // Nothing went wrong, so there is no Problems section. What each Step ran is under the Step's own figures.
  await expect(band.getByRole("region", { name: "Problems" })).toHaveCount(0);
  const write = steps.getByRole("listitem").filter({ hasText: "write" });
  await write.getByText("1 tool call", { exact: true }).click();
  await expect(write).toContainText("ask_operator");
});

test("a Workflow with Run Inputs asks for them under its name before it starts", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await openWorkflow(page, "Inputs");
  await expect(page.getByRole("form", { name: "Run Inputs" })).toHaveCount(0);

  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Start Run" }).click();
  const form = page.getByRole("form", { name: "Run Inputs" });
  await form.getByLabel("version").fill("2.4.0");
  await form.getByRole("button", { name: "Start Run" }).click();
  await expect(page.getByRole("complementary", { name: "Run panel" })).toBeVisible();
});

test("a finished Run's branch is discarded only after confirming", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: /^Runs/ }).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^Panelled / })
    .first()
    .click();

  const actions = page.getByRole("toolbar", { name: "Run actions" });
  const discard = actions.getByRole("button", { name: "Discard branch" });
  await discard.click();
  await actions.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(discard).toBeVisible();

  await discard.click();
  await actions.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page.getByText("Branch discarded.")).toBeVisible();
  await expect(discard).toHaveCount(0);
});

test("a finished Run can be deleted from history, after confirming", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  const history = page.getByRole("region", { name: "Run history" });
  const remove = history.getByRole("button", { name: /^Delete / });
  const before = await remove.count();
  expect(before).toBeGreaterThan(0);

  await remove.first().click();
  await history.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(remove).toHaveCount(before);

  await remove.first().click();
  await history.getByRole("group", { name: "Confirm delete" }).getByRole("button", { name: "Delete" }).click();
  await expect(remove).toHaveCount(before - 1);
});

test("a Transition is a curve that follows its Step, and a Step's handles are told apart", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Sharing");
  const step = page.getByTestId("step-three");
  await expect(step.getByLabel("Input", { exact: true })).toBeVisible();
  await expect(page.getByTestId("step-one").getByLabel("Output", { exact: true })).toBeVisible();
  await expect(step.getByLabel("Input", { exact: true })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(step.getByLabel("Output", { exact: true })).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const edges = page.locator(".react-flow__edge-path");
  const before = await edges.last().getAttribute("d");
  const at = (await step.boundingBox())!;
  await page.mouse.move(at.x + 40, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 200, { steps: 10 });
  await page.mouse.up();
  // Moved down off the row, the line into it is one smooth curve, drawn differently from before.
  await expect.poll(async () => edges.last().getAttribute("d")).toMatch(/^M [\d. -]+ C /);
  expect(await edges.last().getAttribute("d")).not.toBe(before);
});

test("Steps are whole grid cells high and snap to the grid when moved", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Sharing");
  const nodes = page.locator(".react-flow__node-step");
  await expect(nodes.first()).toBeVisible();
  const heights = await page
    .locator(".step-node")
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight));
  for (const h of heights) expect(h % 20).toBe(0);

  const step = page.getByTestId("step-three");
  const at = (await step.boundingBox())!;
  await page.mouse.move(at.x + 40, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + 47, at.y + 137, { steps: 10 });
  await page.mouse.up();
  // The node's position is in canvas units, whatever the zoom.
  const moved = await page
    .locator(".react-flow__node-step", { has: step })
    .evaluate((e) => new DOMMatrix(getComputedStyle(e).transform));
  expect(moved.e % 20).toBe(0);
  expect(moved.f % 20).toBe(0);
});

test("Steps start folded to their title and model, all the same height, and stay unfolded once opened", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Sharing");
  const one = page.getByTestId("step-one");
  await expect(one.getByRole("group", { name: "Model" })).toBeVisible();
  await expect(page.locator(".step-node").getByRole("group", { name: "Skills" })).toHaveCount(0);
  const heights = await page
    .locator(".step-node")
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight));
  expect(new Set(heights)).toEqual(new Set([80]));

  await one.getByRole("button", { name: "Show skills and tools of Step one" }).click();
  await expect(one.getByRole("group", { name: "Skills" })).toBeVisible();
  await expect(one.getByRole("group", { name: "Tools" })).toBeVisible();
  await expect(page.locator(".step-node").getByRole("group", { name: "Skills" })).toHaveCount(1);

  // An unfolded Step stays so when the page is opened again.
  await page.reload();
  await openWorkflow(page, "Sharing");
  await expect(one.getByRole("group", { name: "Skills" })).toBeVisible();
  await page.getByRole("button", { name: "Show skills and tools of every Step" }).click();
  await expect(page.locator(".step-node").getByRole("group", { name: "Skills" })).toHaveCount(heights.length);
  await page.getByRole("button", { name: "Hide skills and tools of every Step" }).click();
  await expect(page.locator(".step-node").getByRole("group", { name: "Skills" })).toHaveCount(0);
});

test("the Outline lists the Workflow, and opens what is selected there or on the canvas in its place", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Bounded");
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  const outline = page.getByRole("region", { name: "Outline panel" });
  const open = outline.locator("button[aria-expanded=true]");
  await expect(open).toHaveText(/Bounded\s*Workflow/);
  await open.click();
  await expect(outline.getByRole("textbox")).toHaveCount(0);

  await outline.getByRole("button", { name: "plan Step" }).click();
  await expect(page.locator(".step-node.selected")).toHaveAttribute("data-testid", "step-plan");
  await expect(open).toHaveText(/plan\s*Step/);

  // Renamed, it keeps its place and the field being typed in.
  const name = outline.getByLabel("Step name");
  await name.focus();
  await page.keyboard.press("End");
  await page.keyboard.type("ning");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("planning");
  await expect(open).toHaveText(/planning\s*Step/);

  await page.getByTestId("step-build").click();
  await expect(open).toHaveText(/build\s*Step/);
  await outline.getByRole("button", { name: "to build Transition" }).click();
  await expect(outline.getByRole("group", { name: "Transition settings" })).toBeVisible();
  await outline.getByRole("button", { name: "Shared plan Context Bound" }).click();
  await expect(outline.getByLabel("Bound name")).toHaveValue("Shared plan");
});

test("a Run refused for an unusable Model Profile lists each one and links to the settings", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.route("**/api/runs", (route) =>
    route.request().method() === "POST" ? route.fulfill(unusableModelProfiles) : route.fallback(),
  );
  await startRun(page, "Approved");
  await expectRefusal(page);
});

test("a Workflow whose Model Profile can't be used here says why and links to the settings", async ({ page }) => {
  writeFileSync(
    join(workspaceDir(), ".telemachus/workflows/signed-out.yaml"),
    "name: Signed out\nsteps:\n  - { id: only, instruction: Work., model: { provider: copilot, name: m } }\n",
  );
  await page.goto("/");
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await openWorkflow(page, "Signed out");

  const problems = await message(page, "1 problem:");
  await expect(problems).toContainText(/Model Profile "Copilot · m", which can't be used: Copilot is not signed in/);
  await openSettings(page, problems);
});

test("Start from lists Blank first, and a Workflow made from the Review loop opens with its Steps on the canvas", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Create a new Workflow" }).click();
  const startFrom = page.getByRole("group", { name: "Start from" });
  await expect(startFrom.getByRole("radio")).toHaveCount(4);
  await expect(startFrom.getByRole("radio").first()).toBeChecked();
  await expect(startFrom.getByRole("radio", { name: /^Blank/ })).toBeChecked();

  const preview = page.locator(".workflow-palette-preview");
  await expect(preview).toHaveText("One empty Step");
  await startFrom.getByRole("radio", { name: /^Review loop/ }).check();
  await expect(preview).toContainText("review");
  await createWorkflow(page, "Copy edits");

  for (const step of ["draft", "review", "finish"]) await expect(page.getByTestId(`step-${step}`)).toBeVisible();
  const file = readFileSync(join(workspaceDir(), ".telemachus/workflows/copy-edits.yaml"), "utf8");
  expect(file).toContain("verdict");
});

test("Benchmark mode opens with no Workflow, and a Workflow opened in any mode is open in all", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  const view = page.getByRole("region", { name: "Benchmark view" });
  await expect(view).toContainText("No Workflow is open. Open one to measure it.");
  await openWorkflow(page, "Answer");
  await expect(view.getByText("Answer", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Builder", exact: true }).click();
  await expect(page.getByTitle(/^Open or create a Workflow/)).toContainText("Approved");
});

/** Opens the Measure sheet in Benchmark mode, with Trials per Benchmark Case set. */
async function openMeasure(page: Page, trials: string) {
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  // Measure is beside the Workflow's name, the only place it is.
  await page.getByRole("toolbar", { name: "Benchmark actions" }).getByRole("button", { name: "Measure" }).click();
  const sheet = page.getByRole("dialog", { name: "Measure" });
  await sheet.getByRole("spinbutton", { name: "Trials per Benchmark Case" }).fill(trials);
  return sheet;
}

/** The line under a Measurement report's title: its status, start, and how far it has got. */
const reportStatus = (run: ReturnType<Page["getByRole"]>) => run.locator("header [role=status]");

/** Opens one of Benchmark mode's bands, unless it is open already. */
async function openBand(page: Page, name: "Measurements" | "Benchmark Cases" | "Settings") {
  const band = page.getByRole("complementary", { name: "Dock" }).getByRole("button", { name, exact: true });
  if ((await band.getAttribute("aria-expanded")) !== "true") await band.click();
}

/** Opens the open Workflow's Benchmark Cases at the full width, where they are a table. */
async function openBenchmark(page: Page, name: string) {
  await openBand(page, "Benchmark Cases");
  const edge = page.getByRole("separator", { name: "Width of Benchmark Cases" });
  if ((await edge.getAttribute("aria-valuetext")) !== "Full width") await edge.dblclick();
  return page.getByRole("article", { name: `Benchmark of ${name}` });
}

/** Back from a report to the list of Measurements. */
async function allMeasurements(page: Page) {
  await page.getByRole("button", { name: "All Measurements" }).click();
  return page.getByRole("region", { name: "Measurement history" });
}

test("Benchmark mode measures one Setup with K Trials per Case and opens a Trial in the Run view", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Answer");
  const sheet = await openMeasure(page, "2");
  await expect(sheet.getByText("2 Trials · 2 on each of 1 Benchmark Case")).toBeVisible();
  await expect(sheet.getByText("Estimated cost, from past Runs:", { exact: false })).toBeVisible();
  await sheet.getByText(/^Graders:/).click();
  await expect(sheet.getByRole("list", { name: "Grader check" })).toContainText("forty-two: ready");
  // A graded Trial keeps its Run record only on request.
  await sheet.getByText("Advanced", { exact: true }).click();
  await sheet.getByRole("checkbox", { name: "Keep Trial detail" }).check();
  await sheet.getByRole("button", { name: "Start" }).click();

  const run = page.getByRole("article", { name: "Measurement of answer" });
  await expect(reportStatus(run)).toContainText("finished", { timeout: 15_000 });
  await expect(run.getByText("2 of 2 Trials done", { exact: false })).toBeVisible();
  await expect(run.getByText("Mean grade 100% over 2 graded Trials", { exact: false })).toBeVisible();
  await expect(run.getByRole("region", { name: "Read this first" })).toContainText("Every Trial passed");
  await run.getByText("Every Trial, with its Grader output").click();
  await expect(run.getByRole("row", { name: /^forty-two \d / })).toHaveCount(2);
  // Beside the Workflow's name, and in the Measurements band, which offers to compare once there is one before it.
  await expect(page.getByRole("toolbar", { name: "Benchmark actions" })).toContainText("100% mean grade");
  const history = await allMeasurements(page);
  await expect(history).toContainText("100%");
  await expect(history).toContainText("Measured as it is now");
  await expect(history.getByRole("button", { name: /^Compare with/ })).toHaveCount(0);
  await history.getByRole("button", { name: /^100%/ }).first().click();
  await run.getByText("Every Trial, with its Grader output").click();

  await run
    .getByRole("row", { name: /^forty-two 1 / })
    .getByRole("button", { name: "Open in Run view" })
    .click();
  const view = page.getByRole("region", { name: "Run view" });
  await expect(view.getByText("succeeded", { exact: true })).toBeVisible();
  await expect(page.getByText("Its changes are kept with the Measurement.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard branch" })).toHaveCount(0);
  // Trials are not part of Run mode's history.
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await expect(page.getByRole("region", { name: "Runs panel" }).getByText("Answer", { exact: false })).toHaveCount(0);

  // Delete the Measurement: its band is left empty, and the overview has no grade to show.
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  const band = await allMeasurements(page);
  await band.getByRole("button", { name: /^Delete Measurement/ }).click();
  await expect(band.getByRole("group", { name: "Confirm delete" })).toContainText("No Comparison uses it.");
  await band
    .getByRole("group", { name: "Confirm delete" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(band).toContainText("No Measurements of this Workflow yet.");
  await expect(page.getByRole("toolbar", { name: "Benchmark actions" })).not.toContainText("mean grade");
});

test("a Benchmark Case is followed across Measurements, beside what its Reference Run did", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Answer");
  const sheet = await openMeasure(page, "1");
  await sheet.getByRole("button", { name: "Start" }).click();
  await expect(reportStatus(page.getByRole("article", { name: "Measurement of answer" }))).toContainText("finished", {
    timeout: 15_000,
  });

  const answer = await openBenchmark(page, "Answer");
  await answer
    .getByRole("row", { name: "Benchmark Case forty-two" })
    .getByRole("button", { name: "forty-two" })
    .click();
  const panel = page.getByRole("region", { name: "Benchmark Case", exact: true });
  const runs = panel.getByRole("region", { name: "Measurements on this Benchmark Case" });
  await expect(runs.getByRole("listitem").first()).toContainText("Version ");
  await expect(runs.getByRole("listitem").first()).toContainText("1 of 1 graded Trial passed");
  await expect(runs.getByRole("listitem").first()).toContainText("Trial 1: 100%");

  // The Case took the list's place in the band, and the open band kept its place between the other two.
  await expect(answer).toHaveCount(0);
  const dock = page.getByRole("complementary", { name: "Dock" });
  const left = async (name: string) => (await dock.getByRole("button", { name, exact: true }).boundingBox())!.x;
  expect(await left("Measurements")).toBeLessThan(await left("Benchmark Cases"));
  expect(await left("Benchmark Cases")).toBeLessThan(await left("Settings"));
  // What floats at the top right does not cover the band at the right edge.
  const actions = (await page.getByRole("toolbar", { name: "Benchmark actions" }).boundingBox())!;
  expect(actions.x + actions.width).toBeLessThanOrEqual(await left("Settings"));
  await page.getByRole("button", { name: "All Benchmark Cases" }).click();
  await expect(answer).toBeVisible();
});

test("Measure saves the edits made in Builder mode first, and Builder mode says when it changed since", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Answer");
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Answer, measured");
  await page.getByRole("button", { name: "Outline", exact: true }).click();

  // Measuring is done in Benchmark mode only.
  await expect(
    page.getByRole("toolbar", { name: "Workflow actions" }).getByRole("button", { name: "Measure", exact: true }),
  ).toHaveCount(0);
  const sheet = await openMeasure(page, "1");
  await expect(sheet).toContainText("unsaved edits");
  await sheet.getByRole("button", { name: "Save and start" }).click();

  // Started, its report opens.
  const run = page.getByRole("article", { name: "Measurement of answer" });
  await expect(reportStatus(run)).toContainText("finished", { timeout: 15_000 });
  await page.getByRole("button", { name: "Builder", exact: true }).click();
  const note = page.getByRole("button", { name: /^Last measured/ });
  await expect(note).toContainText("Measured as it is now");

  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Answer, changed");
  await expect(note).toContainText("Unsaved edits are not measured");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(note).toContainText("Changed since it was measured");
  await note.click();
  await expect(run).toBeVisible();

  // The Workspace is shared with the tests after this one.
  await page.getByRole("button", { name: "Builder", exact: true }).click();
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Answer");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Saved", { exact: false }).first()).toBeVisible();
  // Wait for the file watcher to report the name back, so the tests after this one find it.
  await openSwitcher(page);
  await expect(page.getByRole("option", { name: /^Answer( open)?$/ })).toBeVisible();
});

test("a Measurement can be run unconfined, and is marked so in its report and history", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Answer");
  const sheet = await openMeasure(page, "1");
  await sheet.getByText("Advanced", { exact: true }).click();
  await sheet.getByRole("checkbox", { name: "Run unconfined" }).check();
  await sheet.getByRole("button", { name: "Start" }).click();

  const run = page.getByRole("article", { name: "Measurement of answer" });
  await expect(reportStatus(run)).toContainText("finished · unconfined", { timeout: 15_000 });
  await expect(run.getByRole("list", { name: "Validity notes" })).toContainText("without Trial Confinement");
  await expect(await allMeasurements(page)).toContainText("unconfined");
});

test("a judged Trial's result is labelled in the report, and counted towards the judge's calibration", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Judged");
  const sheet = await openMeasure(page, "1");
  await sheet.getByText("Judges", { exact: true }).click();
  await expect(sheet.getByText("grading: 0 labels", { exact: false })).toBeVisible();
  await sheet.getByRole("checkbox", { name: "Measure without requiring labels" }).uncheck();
  await sheet.getByRole("button", { name: "Start" }).click();
  await expect(await message(page, "needs at least 30")).toBeVisible();
  await sheet.getByRole("checkbox", { name: "Only collect results to label" }).check();
  await sheet.getByRole("button", { name: "Start" }).click();

  const run = page.getByRole("article", { name: "Measurement of judged" });
  await expect(reportStatus(run)).toContainText("finished", { timeout: 15_000 });
  const calibration = run.getByRole("region", { name: "Calibration" });
  await expect(calibration).toContainText("Labelled so far: 0 passes and 0 fails.");
  await run.getByText("Every Trial, with its Grader output").click();
  const row = run.getByRole("row", { name: /^forty-two 1 / });
  await row.getByRole("button", { name: "Label this result" }).click();
  await expect(row.getByRole("group", { name: "Your label" })).toContainText("The answer is 42.");
  await row.getByRole("button", { name: "Fail", exact: true }).click();

  await expect(row.getByRole("status")).toContainText("Labelled fail.");
  await expect(calibration).toContainText("Labelled so far: 0 passes and 1 fail.");
  await expect(calibration).toContainText("grading: 1 label,");

  await expect(run.getByRole("button", { name: "Compare with previous" })).toHaveCount(0);
  await expect(await allMeasurements(page)).toContainText("To label");
});

/** In Run mode, starts the Workflow Answer as a Reference Run graded by a command that checks answer.txt. */
async function startReferenceRun(page: Page) {
  await openWorkflow(page, "Answer");
  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Start Run" }).click();
  const sheet = page.getByRole("form", { name: "Run Inputs" });
  await sheet.getByRole("textbox").fill("42");
  await sheet.getByRole("checkbox", { name: "Reference Run" }).check();
  await sheet.getByLabel("Grader command").fill('test "$(cat answer.txt)" = 42');
  await sheet.getByRole("button", { name: "Start Run" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).getByText("succeeded", { exact: true })).toBeVisible();
}

test("a Reference Run is graded when it ends, waits to be frozen, and becomes a Case on the Benchmarks branch", async ({
  page,
}) => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: workspaceDir() }).toString();
  const onBranch = (path: string) => git("show", `telemachus/benchmarks:${path}`);
  await page.goto("/");
  await openWorkflow(page, "Inputs");
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  const open = await openBenchmark(page, "Inputs");
  await expect(open).toContainText("telemachus/benchmarks");
  await expect(open).toContainText("No Benchmark Cases yet");

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startReferenceRun(page);
  const note = page.getByRole("region", { name: "Reference Run", exact: true });
  await expect(note).toContainText("Reference Run, graded 100%");
  const before = git("status", "--porcelain");

  // Waiting to be frozen or discarded, it is listed with the Runs.
  await page.getByRole("button", { name: /^Runs/ }).click();
  await expect(page.getByRole("region", { name: "Reference Runs waiting" })).toContainText("Answer: freeze or discard");
  await page.getByRole("button", { name: "Run details", exact: true }).click();

  await note.getByRole("button", { name: "Freeze or discard…" }).click();
  const dialog = page.getByRole("form", { name: "Freeze Reference Run" });
  await expect(dialog).toContainText("Graded 100%");
  await dialog.getByLabel("Your grade (Calibration Label)").selectOption("pass");
  await dialog.getByRole("button", { name: "Freeze", exact: true }).click();
  await expect(note).toContainText("Frozen as Benchmark Case");
  const id = (await note.locator("code").textContent())!;
  expect(onBranch(`answer/cases/${id}.yaml`)).toMatch(/commit: [0-9a-f]{40}/);
  expect(onBranch(`answer/cases/${id}.yaml`)).toContain("label: pass");
  expect(git("for-each-ref", "--format=%(refname)", `refs/telemachus/cases/${id}/`).trim().split("\n")).toEqual([
    `refs/telemachus/cases/${id}/result`,
    `refs/telemachus/cases/${id}/start`,
  ]);
  // Frozen on the branch, so the Workspace has nothing new to commit.
  expect(git("status", "--porcelain")).toBe(before);
  await page.getByRole("button", { name: /^Runs/ }).click();
  await expect(page.getByRole("region", { name: "Reference Runs waiting" })).toHaveCount(0);
  await page.getByRole("button", { name: "Run details", exact: true }).click();

  // One more is let go: nothing is written.
  const tip = git("rev-parse", "telemachus/benchmarks");
  await startReferenceRun(page);
  await note.getByRole("button", { name: "Freeze or discard…" }).click();
  await dialog.getByRole("button", { name: "Discard" }).click();
  await expect(note).toContainText("Discarded");
  expect(git("rev-parse", "telemachus/benchmarks")).toBe(tip);

  // In Benchmark mode, the Case is read with what its Reference Run did, and its criteria are changed.
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  const answer = await openBenchmark(page, "Answer");
  const made = answer.getByRole("row", { name: `Benchmark Case ${id}` });
  await expect(made).toContainText("100%");
  await expect(made).toContainText("Ready");
  await made.getByRole("button", { name: id }).click();
  const panel = page.getByRole("region", { name: "Benchmark Case", exact: true });
  await expect(panel).toContainText("Reference Run");
  await panel.getByLabel("Grader command").fill("test -f answer.txt");
  await panel.getByRole("button", { name: "Save criteria" }).click();
  await expect.poll(() => onBranch(`answer/cases/${id}.yaml`)).toContain("run: test -f answer.txt");

  // A Judge Grader's judges are the Benchmark's, named in the Settings band: three to five make a Judge Panel.
  await openBand(page, "Settings");
  const judges = page.getByRole("form", { name: "Judges" });
  await judges.getByRole("combobox", { name: "Judge", exact: true }).selectOption("haiku");
  await judges.getByRole("button", { name: "Add a judge" }).click();
  await judges.getByRole("combobox", { name: "Judge 2", exact: true }).selectOption("slow");
  await judges.getByRole("button", { name: "Save judges" }).click();
  const refusal = await message(page, "name one, or a Judge Panel of 3 to 5");
  await expect(refusal).toBeVisible();
  // The message is in the messages sign: it covers neither its own button nor the one that fixes it.
  const box = (await refusal.boundingBox())!;
  for (const name of ["Save judges", "Remove judge 2"]) {
    const button = (await judges.getByRole("button", { name }).boundingBox())!;
    const apart =
      box.x + box.width <= button.x ||
      button.x + button.width <= box.x ||
      box.y + box.height <= button.y ||
      button.y + button.height <= box.y;
    expect(apart, name).toBe(true);
  }
  await expect(judges.getByRole("button", { name: "Save judges" })).toBeEnabled();
  await judges.getByRole("button", { name: "Remove judge 2" }).click();
  await judges.getByRole("button", { name: "Save judges" }).click();
  await expect.poll(() => onBranch("answer/settings.yaml")).toContain("- haiku");

  // The Workspace is shared with the tests after this one.
  await (await openBenchmark(page, "Answer")).getByRole("button", { name: id }).click();
  await panel.getByRole("button", { name: "Delete Benchmark Case" }).click();
  await panel.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(made).toHaveCount(0);
});

test("a Workflow with no Run Inputs is started as a Reference Run from beside its start button, and can be discarded", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Plain");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page
    .getByRole("toolbar", { name: "Run actions" })
    .getByRole("button", { name: "Start as Reference Run" })
    .click();
  const sheet = page.getByRole("form", { name: "Reference Run" });
  await expect(sheet.getByRole("checkbox", { name: "Reference Run" })).toBeChecked();
  // A Reference Run says what a good result is first.
  await sheet.getByRole("button", { name: "Start Run" }).click();
  await expect(await message(page, "Say what a good result is")).toBeVisible();
  await sheet.getByLabel("Grader command").fill("true");
  await sheet.getByRole("button", { name: "Start Run" }).click();

  const note = page.getByRole("region", { name: "Reference Run", exact: true });
  await expect(note).toContainText("graded 100%", { timeout: 15_000 });
  await note.getByRole("button", { name: "Freeze or discard…" }).click();
  await page.getByRole("form", { name: "Freeze Reference Run" }).getByRole("button", { name: "Discard" }).click();
  await expect(note).toContainText("Discarded");
});

test("a Reference Run whose Benchmark names no judge says why in the messages sign, and a refused start is shown there, clear of the buttons", async ({
  page,
}) => {
  await page.goto("/");
  await openWorkflow(page, "Plain");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await actions.getByRole("button", { name: "Start as Reference Run" }).click();
  const sheet = page.getByRole("form", { name: "Reference Run" });
  // Plain has no Benchmark, so nothing can judge it: the judge kind is not offered, and the reason is said.
  await expect(await messages(page)).toContainText("names no judge");
  await expect(sheet.getByLabel("Grader type").locator('option[value="judge"]')).toBeDisabled();

  await sheet.getByRole("button", { name: "Start Run" }).click();
  const refused = await message(page, "Say what a good result is");
  await expect(refused).toBeVisible();
  const box = await refused.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  const button = await actions.getByRole("button", { name: "Start as Reference Run" }).boundingBox();
  const overlap =
    box!.x < button!.x + button!.width &&
    button!.x < box!.x + box!.width &&
    box!.y < button!.y + button!.height &&
    button!.y < box!.y + box!.height;
  expect(overlap).toBe(false);
  await refused.getByRole("button", { name: "Dismiss" }).click();
  await expect(refused).toHaveCount(0);
});

test("a Benchmark is deleted after asking, and Compare opens as a card that Escape closes", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Limited");
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  const open = await openBenchmark(page, "Limited");
  await open.getByRole("button", { name: "Delete Benchmark" }).click();
  await open.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeVisible();
  await open.getByRole("button", { name: "Delete Benchmark" }).click();
  await open.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(open).toHaveCount(0);
  expect(
    execFileSync("git", ["ls-tree", "-r", "--name-only", "telemachus/benchmarks", "limited"], {
      cwd: workspaceDir(),
    }).toString(),
  ).toBe("");

  await openWorkflow(page, "Answer");
  await openBand(page, "Measurements");
  await page.getByRole("region", { name: "Measurement history" }).getByRole("button", { name: "Compare…" }).click();
  const sheet = page.getByRole("dialog", { name: "Compare Measurements" });
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  expect(box.width).toBeLessThan(page.viewportSize()!.width * 0.8);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("a Benchmark's Trial Confinement settings are edited and kept on its branch", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Judged");
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  await openBand(page, "Settings");
  const settings = page.getByRole("form", { name: "Trial Confinement" });
  await settings.getByRole("textbox", { name: "Allowed hosts" }).fill("https://example.com");
  await settings.getByRole("button", { name: "Save Trial Confinement" }).click();
  await expect(await message(page, "allowedHosts")).toBeVisible();

  await settings.getByRole("textbox", { name: "Allowed hosts" }).fill("registry.npmjs.org");
  await settings.getByRole("textbox", { name: "Allowed environment variables" }).fill("CI");
  await settings.getByRole("spinbutton", { name: "Time limit per Trial, in minutes" }).fill("15");
  await settings.getByRole("button", { name: "Save Trial Confinement" }).click();
  await expect(settings.getByRole("button", { name: "Save Trial Confinement" })).toBeDisabled();
  expect(
    execFileSync("git", ["show", "telemachus/benchmarks:judged/settings.yaml"], { cwd: workspaceDir() }).toString(),
  ).toContain("timeLimitMinutes: 15");

  await page.reload();
  await openWorkflow(page, "Judged");
  await page.getByRole("button", { name: "Benchmark", exact: true }).click();
  await openBand(page, "Settings");
  await expect(settings.getByRole("textbox", { name: "Allowed hosts" })).toHaveValue("registry.npmjs.org");
  await expect(settings.getByRole("spinbutton", { name: "Time limit per Trial, in minutes" })).toHaveValue("15");
});

test("a Transition out of a branching Step hands on the fields ticked, and handing on nothing is warned about", async ({
  page,
}) => {
  const file = join(workspaceDir(), ".telemachus/workflows/handed-on.yaml");
  writeFileSync(
    file,
    `name: Handed on
steps:
  - id: review
    instruction: Review it.
    model: { name: m }
    decidedBy: verdict
    output:
      fields:
        - { name: verdict, type: choice, options: [pass, revise] }
  - { id: publish, instruction: Publish it., model: { name: m } }
  - { id: revise, instruction: Revise it., model: { name: m } }
transitions:
  - { from: review, to: publish, when: [pass] }
  - { from: review, to: revise, when: [revise] }
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Handed on");
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  const outline = page.getByRole("region", { name: "Outline panel" });
  await page.getByTestId("step-review").click();
  await outline.getByRole("button", { name: "to publish when pass Transition" }).click();
  const handedOn = outline.getByRole("region", { name: "Handed on" });
  const verdict = handedOn.getByRole("checkbox", { name: "verdict" });
  await expect(verdict).toBeChecked();
  await verdict.uncheck();
  await expect(handedOn).toContainText("review hands nothing on to publish.");
  await expect(await message(page, "review hands nothing on to publish.")).toBeVisible();

  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(said(page)).toContainText("Saved.");
  expect(readFileSync(file, "utf8")).toContain("handsOn: []");

  await verdict.check();
  await expect(sign(page)).not.toContainText("hands nothing on");
  await save.click();
  await expect.poll(() => readFileSync(file, "utf8")).not.toContain("handsOn");
});

test("a second Transition starts all, and Next Step changes which are taken together, marked on the canvas", async ({
  page,
}) => {
  const file = join(workspaceDir(), ".telemachus/workflows/parallel.yaml");
  writeFileSync(
    file,
    `name: Parallel
steps:
  - { id: triage, instruction: Sort it., model: { name: m } }
  - { id: security, instruction: Review it., model: { name: m } }
  - { id: style, instruction: Review it., model: { name: m } }
  - { id: report, instruction: Report., model: { name: m } }
transitions:
  - { from: triage, to: security }
  - { from: security, to: report }
  - { from: style, to: report }
layout:
  triage: { x: 0, y: 120 }
  security: { x: 400, y: 0 }
  style: { x: 400, y: 240 }
  report: { x: 800, y: 120 }
`,
  );
  await page.goto("/");
  await openWorkflow(page, "Parallel");
  const canvas = page.getByLabel("Workflow canvas");
  const chips = canvas.getByText("Parallel Path", { exact: true });
  const waits = page.getByTestId("step-report").getByText("Waits for all", { exact: true });
  await expect(page.getByTestId("step-report")).toBeVisible();
  await expect(chips).toHaveCount(0);

  await page.getByTestId("step-triage").click();
  const nextStep = page.getByRole("region", { name: "Next Step" });
  await expect(nextStep).toHaveCount(0);
  const middle = async (handle: Locator) => {
    const box = (await handle.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  // Tried again while the graph is still being fitted to the room beside the band.
  await expect(async () => {
    await page.mouse.move(...(await middle(page.getByTestId("step-triage").getByLabel("Output", { exact: true }))));
    await page.mouse.down();
    await page.mouse.move(...(await middle(page.getByTestId("step-style").getByLabel("Input", { exact: true }))), {
      steps: 10,
    });
    await page.mouse.up();
    await expect(chips).toHaveCount(2, { timeout: 1000 });
  }).toPass();
  await expect(waits).toBeVisible();
  await expect(
    canvas.getByLabel("Transition from triage to style. Starts a Parallel Path, together with security"),
  ).toHaveCount(1);
  // It can be run as it is.
  await expect(sign(page)).not.toContainText("Parallel Path");

  await page.getByTestId("step-triage").click();
  await expect(nextStep.getByRole("radio", { name: "Start all" })).toBeChecked();
  await nextStep.getByRole("radio", { name: "One value decides" }).check();
  await expect(chips).toHaveCount(0);
  await expect(waits).toHaveCount(0);
  const security = nextStep.getByRole("group", { name: "When decision is security, go to" });
  await expect(security.getByRole("checkbox", { name: "security" })).toBeChecked();
  await security.getByRole("checkbox", { name: "style" }).check();
  await expect(security.getByRole("checkbox", { name: "security" })).toBeChecked();
  await expect(chips).toHaveCount(2);

  await nextStep.getByRole("radio", { name: "Several choices decide" }).check();
  await expect(page.getByRole("region", { name: "Output", exact: true })).toContainText("Choices");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(said(page)).toContainText("Saved.");
  const saved = readFileSync(file, "utf8");
  expect(saved).toContain("type: choices");
  expect(saved).toContain("decidedBy: decision");
});

test("the Operator follows Parallel Paths, decides one while another works, and the Joining Step brings them together", async ({
  page,
}) => {
  const tested = join(tmpdir(), "telemachus-e2e-tested.txt");
  rmSync(tested, { force: true });
  await page.goto("/");
  await openWorkflow(page, "Reviewed");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Reviewed");
  const status = page.getByRole("region", { name: "Run view" }).locator("strong").first();
  const panel = page.getByRole("complementary", { name: "Run panel" });
  const approval = panel.getByRole("region", { name: "Pending approval" });
  const question = panel.getByRole("region", { name: "Waiting for your answer" });
  const waits = panel.getByRole("group", { name: "What waits for you" });

  // Two paths wait and the third works, so the Run is running and says all of it.
  await expect(waits).toContainText("1 of 2");
  await expect(status).toHaveText("running");
  await expect(page.getByTestId("step-tests")).toContainText("Running");
  await expect(page.getByTestId("step-security")).toContainText("Waiting for approval");
  await expect(page.getByTestId("step-style")).toContainText("Waiting for your answer");
  await expect(panel.getByRole("button", { name: /^tests/ })).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByText("Running the tests.")).toBeVisible();
  const together = page.getByRole("region", { name: "Timeline" }).getByRole("group", { name: "At the same time" });
  await expect(together.getByRole("button")).toHaveCount(3);
  // They overlap in time, and never on the screen.
  const [one, two] = await Promise.all([0, 1].map((n) => together.getByRole("button").nth(n).boundingBox()));
  expect(Math.min(one!.x + one!.width, two!.x + two!.width)).toBeLessThanOrEqual(Math.max(one!.x, two!.x));

  // Which came first differs, so go to the one needed. What is written is kept meanwhile, by keyboard too.
  const next = waits.getByRole("button", { name: "Next that waits" });
  if (!(await question.isVisible())) await next.click();
  await question.getByLabel("Answer").fill("Ours");
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(question).toBeHidden();
  await approval.getByRole("button", { name: "Approve" }).click();
  await expect(waits).toHaveCount(0);
  await expect(panel.getByRole("status").filter({ hasText: "security: Approved." })).toContainText(
    "once no other Parallel Path is running: tests is still working, and style is waiting for your answer",
  );
  await expect(question.getByLabel("Answer")).toHaveValue("Ours");
  await question.getByRole("button", { name: "Send answer" }).click();
  await expect(page.getByTestId("step-style")).toContainText("Succeeded");
  await expect(page.getByTestId("step-report")).toContainText("Not started");

  writeFileSync(tested, "");
  await expect(status).toHaveText("succeeded");
  await panel.getByRole("button", { name: /^triage/ }).click();
  await expect(panel).toContainText("Started security, style and tests together.");
  await expect(panel).toContainText("All three reviews are done.");
  await panel.getByText("Changes", { exact: true }).click();
  await expect(panel.getByLabel("Run diff")).toContainText("+No holes.");
});

test("a Run that ends before its Parallel Paths join shows what each had changed", async ({ page }) => {
  rmSync(join(tmpdir(), "telemachus-e2e-tested.txt"), { force: true });
  await page.goto("/");
  await openWorkflow(page, "Reviewed");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await startRun(page, "Reviewed");
  const panel = page.getByRole("complementary", { name: "Run panel" });
  await expect(panel.getByRole("group", { name: "What waits for you" })).toContainText("1 of 2");
  const actions = page.getByRole("toolbar", { name: "Run actions" });
  await actions.getByRole("button", { name: "Cancel Run" }).click();
  await panel.getByText(/^Changes of the path from security/).click();
  await expect(panel.getByLabel("Diff of the path from security")).toContainText("+No holes.");

  await actions.getByRole("button", { name: "Discard branch" }).click();
  await expect(actions).toContainText("and those of its Parallel Paths");
  await actions.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(panel.getByText("Branch discarded.")).toBeVisible();
  await expect(panel.getByText(/^Changes of the path/)).toHaveCount(0);
});

/** Runs the Answer Workflow to its end, with its Run details open. */
async function finishAnswerRun(page: Page) {
  await page.goto("/");
  await openWorkflow(page, "Answer");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("toolbar", { name: "Run actions" }).getByRole("button", { name: "Start Run" }).click();
  const inputs = page.getByRole("form", { name: "Run Inputs" });
  await inputs.getByLabel("text").fill("42");
  await inputs.getByRole("button", { name: "Start Run" }).click();
  await expect(page.getByRole("region", { name: "Run view" }).locator("strong").first()).toHaveText("succeeded");
}
/** Opens the newest Run of Answer from the history. */
async function openAnswerRun(page: Page) {
  await openWorkflow(page, "Answer");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await page
    .getByRole("region", { name: "Run history" })
    .getByRole("button", { name: /^Answer / })
    .first()
    .click();
}

test("a finished Run's Retrospective is made on request, and its evidence leads to the event in Steps", async ({
  page,
}) => {
  await finishAnswerRun(page);
  const band = page.getByRole("region", { name: "Run details panel" });
  const tab = band.getByRole("button", { name: "Retrospective", exact: true });
  await tab.click();
  await band.getByLabel("Model Profile").selectOption("examiner");
  await expect(band.getByText(/go to Anthropic\.$/)).toBeVisible();
  await band.getByLabel("What do you want to know?").fill("Why did it guess?");
  await band.getByRole("button", { name: "Start Retrospective" }).click();
  await expect(band.getByText("Looking into this Run…")).toBeVisible();

  // It goes on after a reload, which finds it at work.
  await page.reload();
  await openAnswerRun(page);
  await tab.click();
  await expect(band.getByText("Turn 2")).toBeVisible();
  writeFileSync(join(tmpdir(), "telemachus-e2e-examined.txt"), "");

  const report = band.getByRole("article");
  await expect(report).toContainText("The Step was told what to write, but not where.");
  await expect(report.getByRole("heading", { name: "The Step had to choose the file itself" })).toBeVisible();
  await expect(report).toContainText("Likely");
  await expect(report).toContainText("Write the answer to answer.txt.");

  // Its evidence, from the keyboard.
  await report.getByRole("button", { name: "It wrote answer.txt" }).press("Enter");
  await expect(band.getByRole("button", { name: "Steps", exact: true })).toHaveAttribute("aria-pressed", "true");
  const evidence = page.getByRole("complementary", { name: "Run panel" }).locator(".feed-evidence");
  await expect(evidence).toBeFocused();
  await expect(evidence).toBeInViewport();
  await expect(evidence).toContainText("write_file");
  await expect(evidence.getByText("42", { exact: true })).toBeVisible();
});

// A browser allows six connections to one host over all its windows, and an event stream holds one for good.
test("four windows on a finished Run follow the Retrospective one of them makes, and Telemachus still answers", async ({
  context,
  page,
}) => {
  const examined = join(tmpdir(), "telemachus-e2e-examined.txt");
  rmSync(examined, { force: true });
  await finishAnswerRun(page);
  const windows = [page];
  for (let n = 0; n < 3; n++) {
    const next = await context.newPage();
    await next.goto("/");
    await openAnswerRun(next);
    windows.push(next);
  }
  const bands = windows.map((w) => w.getByRole("region", { name: "Run details panel" }));
  for (const band of bands) await band.getByRole("button", { name: "Retrospective", exact: true }).click();
  await bands[0]!.getByLabel("Model Profile").selectOption("examiner");
  await bands[0]!.getByRole("button", { name: "Start Retrospective" }).click();
  for (const band of bands) await expect(band.getByText("Turn 2")).toBeVisible();

  // One sent by each window, while all of them are open and the Retrospective is being made.
  const answered = windows.map((w) =>
    w.evaluate(async () => (await fetch("/api/runs", { signal: AbortSignal.timeout(3000) })).status),
  );
  expect(await Promise.all(answered)).toEqual([200, 200, 200, 200]);

  writeFileSync(examined, "");
  for (const band of bands) await expect(band.getByRole("article")).toContainText("The Step was told what to write");
});
