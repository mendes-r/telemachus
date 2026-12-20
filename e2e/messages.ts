import { expect, type Locator, type Page } from "@playwright/test";

/** The messages sign, where every mode puts its Notices and the open Workflow's problems. */
export const sign = (page: Page) => page.getByRole("complementary", { name: "Messages" });

/** What the sign announces politely, such as "Saved.", whether its list is open or not. */
export const said = (page: Page) => sign(page).getByRole("status");

const list = (page: Page) => sign(page).locator(".notice-sign-list");

/**
 * Waits until `shown` is in the sign's open list. A new message opens the list by itself, possibly just after a look
 * found it closed, when a click would close it again: so it looks again until it is shown.
 */
async function openUntil(page: Page, shown: Locator) {
  const toggle = sign(page).getByRole("button", { name: "Messages", exact: true });
  await expect(async () => {
    if (!(await list(page).isVisible())) await toggle.click();
    await expect(shown).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/** The sign's list, opened if it was closed. */
export async function messages(page: Page): Promise<Locator> {
  await openUntil(page, list(page));
  return list(page);
}

/** The one message in the sign that says `text`, with its own buttons. */
export async function message(page: Page, text: string | RegExp): Promise<Locator> {
  const row = list(page).locator(":scope > li").filter({ hasText: text });
  await openUntil(page, row);
  return row;
}
