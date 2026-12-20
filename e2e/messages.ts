import { expect, type Locator, type Page } from "@playwright/test";

/** The messages sign, where every mode puts its Notices and the open Workflow's problems. */
export const sign = (page: Page) => page.getByRole("complementary", { name: "Messages" });

/** What the sign announces politely, such as "Saved.", whether its list is open or not. */
export const said = (page: Page) => sign(page).getByRole("status");

/** The sign's list, opened if it was closed. */
export async function messages(page: Page): Promise<Locator> {
  const toggle = sign(page).getByRole("button", { name: "Messages", exact: true });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  return sign(page).locator(".notice-sign-list");
}

/** The one message in the sign that says `text`, with its own buttons. */
export async function message(page: Page, text: string | RegExp): Promise<Locator> {
  return (await messages(page)).locator(":scope > li").filter({ hasText: text });
}
