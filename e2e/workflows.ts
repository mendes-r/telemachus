import type { Page } from "@playwright/test";

/** The Workflow switcher's palette, on its list or its form for a new Workflow. */
const palette = (page: Page) => page.getByRole("dialog", { name: /^(Workflows|New Workflow)$/ });

/** Opens the Workflow switcher's palette, unless it is open already (it opens by itself while no Workflow is open). */
export async function openSwitcher(page: Page) {
  if (await palette(page).isVisible()) return;
  await page.getByTitle(/^Open or create a Workflow/).click();
}

/**
 * Opens a Workflow with the Workflow switcher, from any mode. The first whose name starts with `name`: the e2e tests
 * share one Workspace, and one of them renames a Workflow.
 */
export async function openWorkflow(page: Page, name: string) {
  await openSwitcher(page);
  const startsWith = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  await page.getByRole("listbox", { name: "Workflows" }).getByRole("option", { name: startsWith }).first().click();
}

/** Creates a Blank Workflow with the Workflow switcher; it opens in Builder mode. */
export async function createWorkflow(page: Page, name: string) {
  await openSwitcher(page);
  const form = page.getByRole("dialog", { name: "New Workflow" });
  if (!(await form.isVisible())) await page.getByRole("option", { name: "Create a new Workflow" }).click();
  await form.getByLabel("New Workflow name").fill(name);
  await form.getByRole("button", { name: "Create", exact: true }).click();
}
