import { expect, test, type Page } from "@playwright/test";

const band = (page: Page) => page.getByRole("button", { name: "Guide", exact: true });
const panel = (page: Page) => page.getByRole("region", { name: "Guide panel" });
const conversation = (page: Page) => panel(page).getByRole("log", { name: "Conversation" });
const question = (page: Page) => panel(page).getByLabel("Your question");
const send = (page: Page) => panel(page).getByRole("button", { name: "Send", exact: true });

async function openWorkflow(page: Page, name: string) {
  await page.getByRole("button", { name: "Workflows", exact: true }).click();
  await page.getByRole("group", { name: "Workflows" }).getByRole("button", { name, exact: true }).click();
}

async function pickHaiku(page: Page) {
  await panel(page).getByLabel("Guide model provider").selectOption("anthropic");
  await panel(page).getByLabel("Guide model choices").selectOption({ label: "Fake Haiku" });
}

async function ask(page: Page, text: string) {
  await question(page).fill(text);
  await send(page).click();
}

test("nothing is sent until a Provider and model are picked, and the browser remembers them", async ({ page }) => {
  await page.goto("/");
  await band(page).click();
  const provider = panel(page).getByLabel("Guide model provider");
  await expect(provider).toHaveValue("");
  await expect(panel(page).getByLabel("Guide model name")).toHaveCount(0);
  await question(page).fill("How do I add a Step?");
  await expect(send(page)).toBeDisabled();
  await question(page).press("Enter");
  await expect(conversation(page)).not.toContainText("How do I add a Step?");
  // Every Provider is offered, as for a Step: a signed-out one says why.
  await expect(provider.locator("option", { hasText: "copilot · subscription (SDK)" })).toBeDisabled();

  await pickHaiku(page);
  await expect(send(page)).toBeEnabled();
  await page.reload();
  await band(page).click();
  await expect(provider).toHaveValue("anthropic");
  await expect(panel(page).getByLabel("Guide model choices")).toHaveValue("fake-haiku");
});

test("a conversation works with no Workflow open and lasts until a different Workflow or a reload", async ({
  page,
}) => {
  await page.goto("/");
  await band(page).click();
  await pickHaiku(page);
  await ask(page, "How do I make a Workflow?");
  await expect(conversation(page)).toContainText("Guide answer after 1 question.");
  await question(page).fill("And then?");
  await question(page).press("Enter");
  await expect(conversation(page)).toContainText("Guide answer after 2 questions.");

  // Creating a first Workflow, closing the band and visiting Run mode keep it.
  await page.getByRole("button", { name: "Workflows", exact: true }).click();
  await page.getByLabel("New Workflow name").fill("Guided");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByTestId("step-step-1")).toBeVisible();
  await band(page).click();
  await expect(conversation(page)).toContainText("How do I make a Workflow?");
  await band(page).click();
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workflow editor" })).toHaveCount(0);
  await expect(band(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Builder" }).click();
  await band(page).click();
  await expect(conversation(page)).toContainText("Guide answer after 2 questions.");
  // Talking to the Guide changed nothing in the draft.
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);

  await openWorkflow(page, "Approved");
  await band(page).click();
  await expect(conversation(page)).not.toContainText("How do I make a Workflow?");

  await ask(page, "Where is Save?");
  await expect(conversation(page)).toContainText("Guide answer after 1 question.");
  await page.reload();
  await band(page).click();
  await expect(conversation(page)).not.toContainText("Where is Save?");
});

test("the next question is about the draft as it is on screen, saved or not", async ({ page }) => {
  await page.goto("/");
  // With nothing open yet, the Workflows band is already open.
  await page.getByRole("group", { name: "Workflows" }).getByRole("button", { name: "Approved", exact: true }).click();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Renamed but not saved");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await band(page).click();
  await pickHaiku(page);
  await ask(page, "What is it called?");
  await expect(conversation(page)).toContainText("The draft is called Renamed but not saved.");
});

test("a failed question says why in the panel and can be tried again", async ({ page }) => {
  await page.goto("/");
  await band(page).click();
  await panel(page).getByLabel("Guide model provider").selectOption("claude-code");
  await panel(page).getByLabel("Guide model choices").selectOption("fake-sonnet");
  await ask(page, "Where are Evals set?");
  await expect(panel(page).getByRole("alert")).toContainText("Weekly limit reached");
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(conversation(page)).toContainText("Open the Details band.");
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await expect(conversation(page).getByText("Where are Evals set?")).toHaveCount(1);
});

// The server's model counts the calls ended before they finished, and says so when asked anything else. Tests share
// the server, so each reads the count first.
async function cutOffSoFar(page: Page) {
  await ask(page, "How many?");
  const latest = conversation(page).locator(".guide-message.guide").last();
  await expect(latest).toContainText(/Calls cut off: \d+\./);
  return Number((await latest.textContent())!.match(/cut off: (\d+)/)![1]);
}

async function pickSlowModel(page: Page) {
  await panel(page).getByLabel("Guide model provider").selectOption("anthropic");
  await panel(page).getByLabel("Guide model choices").selectOption("fake-claude");
}

test("an answer appears as it is written and Stop ends it, keeping what had arrived", async ({ page }) => {
  await page.goto("/");
  await band(page).click();
  await pickSlowModel(page);
  const stop = panel(page).getByRole("button", { name: "Stop" });
  const before = await cutOffSoFar(page);
  await expect(stop).toHaveCount(0);

  await ask(page, "Explain it slowly");
  await expect(conversation(page)).toContainText("First, open Details.");
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(panel(page).getByRole("status")).toHaveCount(0);
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await expect(conversation(page)).toContainText("First, open Details.");

  expect(await cutOffSoFar(page)).toBe(before + 1);
});

test("switching Workflow or reloading during an answer ends the model call", async ({ page }) => {
  await page.goto("/");
  await band(page).click();
  await pickSlowModel(page);
  await openWorkflow(page, "Approved");
  await band(page).click();
  const before = await cutOffSoFar(page);

  await ask(page, "Explain it slowly");
  await expect(conversation(page)).toContainText("First, open Details.");
  await openWorkflow(page, "Stuck");
  await band(page).click();
  await expect(conversation(page)).not.toContainText("First, open Details.");
  await expect(panel(page).getByRole("button", { name: "Stop" })).toHaveCount(0);
  expect(await cutOffSoFar(page)).toBe(before + 1);

  await ask(page, "Once more, slowly");
  await expect(conversation(page)).toContainText("First, open Details.");
  await page.reload();
  await band(page).click();
  expect(await cutOffSoFar(page)).toBe(before + 2);
});
