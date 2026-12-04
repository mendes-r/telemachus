import { test } from "@playwright/test";

test("shot", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Workflows", exact: true }).click();
  await page.getByLabel("New Workflow name").fill("Shot");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Add Step" }).click();
  await page.getByTestId("step-step-2").click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: "/tmp/ba02-viseroij/a.png" });
  const panel = page.getByRole("region", { name: "Details panel" });
  for (const n of ["Output", "Limits", "Evals"]) await panel.getByRole("group", { name: n }).locator("summary").click();
  await page.getByRole("button", { name: "Add Eval" }).click();
  await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.screenshot({ path: "/tmp/ba02-viseroij/b.png" });
});
