import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createWorkflow as createInSwitcher, openWorkflow } from "./workflows.js";
import { message, said } from "./messages.js";

/** The e2e server writes its fixture Workspace's path here on start. */
const workspaceFile = (path: string) =>
  readFileSync(join(readFileSync(join(tmpdir(), "telemachus-e2e-workspace.txt"), "utf8"), path), "utf8");

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
async function expand(provider: Locator) {
  await provider.locator("summary").click();
}
const gear = (page: Page) => page.getByRole("button", { name: "Settings", exact: true });
const close = (page: Page) => settings(page).getByRole("button", { name: "Close settings" }).click();
const stepProfile = (page: Page) => page.getByRole("combobox", { name: "Model Profile", exact: true });
const item = (page: Page, name: string) => settings(page).getByRole("listitem", { name, exact: true });
const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true }).click();

async function createWorkflow(page: Page, name: string) {
  await page.goto("/");
  await createInSwitcher(page, name);
  await page.getByTestId("step-step-1").click();
}

test("the gear opens the settings view, with its two sections, in both modes", async ({ page }) => {
  await page.goto("/");
  await gear(page).click();
  await expect(
    settings(page).getByRole("heading", { name: "Model Profiles (this Workspace, committed)" }),
  ).toBeVisible();
  await expect(settings(page).getByRole("heading", { name: "Connections (this machine only)" })).toBeVisible();
  await expect(item(page, "haiku")).toContainText("haiku — Anthropic · fake-haiku");
  await expect(item(page, "haiku")).toContainText("Default");
  await expect(item(page, "locked")).toContainText("Can't be used: Copilot is not signed in");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);

  await openWorkflow(page, "Approved");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await gear(page).click();
  await expect(item(page, "haiku")).toBeVisible();
  await close(page);
});

test("a Model Profile is made from a Step, picked there, renamed everywhere, and not deleted while used", async ({
  page,
}) => {
  await createWorkflow(page, "Profiled");
  // A new Workflow's Step has the default.
  await expect(stepProfile(page)).toHaveValue("haiku");
  await stepProfile(page).selectOption({ label: "＋ New Model Profile…" });
  const form = settings(page).getByRole("form", { name: "New Model Profile" });
  await form.getByLabel("Model Profile name").fill("team");
  await form.getByLabel("Model provider").selectOption("claude-code");
  await form.getByRole("combobox", { name: "Model", exact: true }).selectOption({ label: "Fake Opus" });
  await form.getByRole("button", { name: "Add Model Profile" }).click();
  await expect(item(page, "team")).toContainText("team — Claude Code · fake-opus");
  await close(page);

  await stepProfile(page).selectOption({ label: "team — Claude Code · fake-opus" });
  await save(page);
  await expect(said(page)).toContainText("Saved.");
  const workflow = () => workspaceFile(".telemachus/workflows/profiled.yaml");
  expect(workflow()).toContain("model: team");

  // Renaming rewrites the file, and an unsaved edit in the open Workflow is kept.
  await page.getByLabel("Instruction").fill("Not saved yet.");
  await gear(page).click();
  await item(page, "team").getByRole("button", { name: "Edit team" }).click();
  await item(page, "team").getByLabel("Model Profile name").fill("crew");
  await item(page, "team").getByRole("button", { name: "Save Model Profile" }).click();
  await expect(item(page, "crew")).toContainText("Used by 1 Step.");
  await expect.poll(workflow).toContain("model: crew");

  await item(page, "crew").getByRole("button", { name: "Delete crew" }).click();
  await expect(await message(page, "crew")).toContainText('Workflow "Profiled", Step "step-1"');
  await close(page);
  await expect(stepProfile(page)).toHaveValue("crew");
  await expect(page.getByLabel("Instruction")).toHaveValue("Not saved yet.");
  await expect(page.getByText("The file changed on disk.")).toHaveCount(0);
});

test("new Steps get whichever Model Profile is made the default", async ({ page }) => {
  await createWorkflow(page, "Defaulted");
  await gear(page).click();
  await item(page, "sonnet").getByRole("button", { name: "Make sonnet the default" }).click();
  await expect(item(page, "sonnet")).toContainText("Default");
  await close(page);
  await page.getByRole("button", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "New Step" }).click();
  await page.getByTestId("step-step-2").click();
  await expect(stepProfile(page)).toHaveValue("sonnet");

  await gear(page).click();
  await item(page, "haiku").getByRole("button", { name: "Make haiku the default" }).click();
  await expect(item(page, "haiku")).toContainText("Default");
});

test("with no Model Profiles, adding a Step opens the settings view instead", async ({ page }) => {
  await createWorkflow(page, "Bare");
  await page.route("**/api/model-profiles", (route) => route.fulfill({ json: { profiles: [] } }));
  await page.reload();
  await openWorkflow(page, "Bare");
  await page.getByRole("button", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "New Step" }).click();
  await expect(settings(page).getByRole("form", { name: "New Model Profile" })).toBeVisible();
  await close(page);
  await expect(page.getByTestId("step-step-2")).toHaveCount(0);
});

test("a Provider's models are picked from its list or typed, and a signed-out one says how to sign in", async ({
  page,
}) => {
  await page.goto("/");
  await gear(page).click();
  await settings(page).getByRole("button", { name: "New Model Profile" }).click();
  const form = settings(page).getByRole("form", { name: "New Model Profile" });
  const provider = form.getByLabel("Model provider");
  const model = form.getByRole("combobox", { name: "Model", exact: true });

  // Each Provider is labelled with its kind. A signed-out one is listed, greyed out with its reason.
  await expect(provider.locator("option", { hasText: "claude-code · subscription (SDK)" })).toBeEnabled();
  await expect(provider.locator("option", { hasText: "openai · API (unavailable: Set OPENAI_API_KEY" })).toBeDisabled();
  const copilot = provider.locator("option", { hasText: "copilot · subscription (SDK)" });
  await expect(copilot).toBeDisabled();
  await expect(copilot).toContainText("gh auth login");

  await provider.selectOption("anthropic");
  await model.selectOption({ label: "Fake Haiku" });
  await expect(form.getByLabel("Model name")).toHaveCount(0);

  // Switching Provider replaces the name with that Provider's first model.
  await provider.selectOption("claude-code");
  await expect(model).toHaveValue("fake-opus");

  // Azure has no list, so the name is free text; switching there clears another Provider's name.
  await provider.selectOption("azure-openai");
  await expect(model).toHaveCount(0);
  await expect(form.getByLabel("Model name")).toHaveValue("");

  // Ollama's list can't be fetched: free text and a status line.
  await provider.selectOption("ollama");
  await expect(
    form.getByRole("status").filter({ hasText: "The ollama model list could not be fetched" }),
  ).toBeVisible();
  await form.getByLabel("Model name").fill("llama3");

  // A name the live list lacks warns.
  await provider.selectOption("claude-code");
  await model.selectOption({ label: "Other…" });
  await form.getByLabel("Model name").fill("retired-model");
  await expect(form.getByText("retired-model is not offered by claude-code.")).toBeVisible();
  await form.getByRole("button", { name: "Refresh Model list" }).click();
  await expect(provider.locator("option")).toHaveCount(6);

  // A taken name is refused, and the form stays to be corrected.
  await form.getByLabel("Model Profile name").fill("Haiku");
  await form.getByRole("button", { name: "Add Model Profile" }).click();
  await expect(await message(page, 'There is already a Model Profile named "haiku"')).toBeVisible();
});

test("Connections are saved on this machine, say where a value was found, and refuse a key", async ({ page }) => {
  await page.goto("/");
  await gear(page).click();
  // Each Provider starts folded, with just its readiness showing.
  await expect(item(page, "Anthropic")).toContainText("Ready");
  await expect(item(page, "Anthropic").getByText("ANTHROPIC_API_KEY")).toBeHidden();
  await expand(item(page, "Anthropic"));
  await expand(item(page, "OpenAI"));
  await expand(item(page, "Claude Code"));
  await expect(item(page, "Anthropic")).toContainText("ANTHROPIC_API_KEY: Found in the shell.");
  await expect(item(page, "OpenAI")).toContainText("OPENAI_API_KEY: Not found.");
  await expect(item(page, "Claude Code")).toContainText("CLAUDE_CODE_OAUTH_TOKEN: Not set. Optional");

  const ollama = item(page, "Ollama");
  await expand(ollama);
  await ollama.getByLabel("OLLAMA_BASE_URL").fill("http://models.example:11434");
  await ollama.getByRole("button", { name: "Save Ollama Connection" }).click();
  await expect(ollama).toContainText("Found in this machine's Connections.");
  await page.reload();
  await gear(page).click();
  await expand(ollama);
  await expect(ollama.getByLabel("OLLAMA_BASE_URL")).toHaveValue("http://models.example:11434");

  const host = item(page, "Copilot");
  await expand(host);
  await host.getByLabel("GH_HOST").fill("ghp_notahost");
  await host.getByRole("button", { name: "Save Copilot Connection" }).click();
  await expect(host.getByRole("alert")).toContainText("never stored");

  await ollama.getByLabel("OLLAMA_BASE_URL").fill("");
  await ollama.getByRole("button", { name: "Save Ollama Connection" }).click();
  await expect(ollama).toContainText("Not set.");
});

test("the Connections section folds away entirely, and a Provider folds on its own", async ({ page }) => {
  await page.goto("/");
  await gear(page).click();
  const section = settings(page).getByRole("region", { name: "Connections" });
  const ollama = item(page, "Ollama");
  await expect(ollama).toBeVisible();
  await expand(ollama);
  await expect(ollama.getByLabel("OLLAMA_BASE_URL")).toBeVisible();
  await expand(ollama);
  await expect(ollama.getByLabel("OLLAMA_BASE_URL")).toBeHidden();
  await section.getByRole("heading", { name: "Connections (this machine only)" }).click();
  await expect(ollama).toBeHidden();
  await section.getByRole("heading", { name: "Connections (this machine only)" }).click();
  await expect(ollama).toBeVisible();
});

test("the gear sits left of the Builder/Run switch, without a box, in both modes", async ({ page }) => {
  await page.goto("/");
  const switchBox = await page.getByRole("group", { name: "Mode" }).boundingBox();
  const gearBox = await gear(page).boundingBox();
  expect(gearBox!.x + gearBox!.width).toBeLessThanOrEqual(switchBox!.x);
  expect(Math.abs(gearBox!.y + gearBox!.height / 2 - (switchBox!.y + switchBox!.height / 2))).toBeLessThan(2);
  expect(await gear(page).evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
  // Run mode opens only once a Workflow is open.
  await createInSwitcher(page, "Gear check");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(gear(page)).toBeVisible();
  expect(await gear(page).boundingBox()).toEqual(gearBox);
});

test("the canvas controls sit top left, below the Workflow's name, clear of the bottom row in Builder and Run mode", async ({
  page,
}) => {
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  await page.goto("/");
  await createInSwitcher(page, "Controls corner");
  for (const width of [1280, 800]) {
    await page.setViewportSize({ width, height: 720 });
    for (const mode of ["Builder", "Run"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      // Past the Dock's slide, which moves the canvas.
      await page.waitForTimeout(800);
      const controls = (await page.locator(".react-flow__controls").boundingBox())!;
      const canvas = (await page.locator(".canvas").first().boundingBox())!;
      const title = (await page.locator(".action-bar-anchor.titled").boundingBox())!;
      const zoom = (await page.getByRole("button", { name: "Zoom In" }).boundingBox())!;
      expect(controls.x).toBeLessThan(canvas.x + 60);
      expect(controls.y).toBeLessThan(canvas.y + 100);
      expect(controls.y).toBeGreaterThanOrEqual(title.y + title.height);
      expect(zoom.y).toBeGreaterThanOrEqual(title.y + title.height);
      for (const other of [
        await gear(page).boundingBox(),
        await page.getByTitle(/^Open or create a Workflow/).boundingBox(),
        await page.getByRole("group", { name: "Mode", exact: true }).boundingBox(),
        title,
      ]) {
        expect(overlaps(controls, other!)).toBe(false);
      }
    }
  }
});

test("a Step on a Model Profile that can't be used says why", async ({ page }) => {
  await createWorkflow(page, "Locked out");
  await stepProfile(page).selectOption("locked");
  await expect(
    page.getByLabel("Step settings").getByRole("status").filter({ hasText: "Copilot is not signed in" }),
  ).toBeVisible();
});

test("the Model Profiles made from a file's own models are shown before it is saved", async ({ page }) => {
  await page.goto("/");
  await openWorkflow(page, "Inputs");
  const fromFile = await message(page, "New from this file");
  await expect(fromFile).toContainText("Claude Code · m");
  await fromFile.getByRole("button", { name: "Review Model Profiles" }).click();
  await expect(item(page, "Claude Code · m")).toContainText("Not saved yet");
});
