import { expect, type Page } from "@playwright/test";

/** Signs in without GitHub: POST /auth/test-login exists only in local and test. */
export async function signIn(page: Page): Promise<string> {
  const response = await page.request.post("/auth/test-login");
  expect(response.ok()).toBeTruthy();
  return (await response.json()).csrf_token;
}

/** Opens the sidebar on phones, where it is a drawer behind a menu button. */
export async function openMenu(page: Page) {
  // Wait for the app, as isVisible() below does not wait; the sidebar may be open already.
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.or(page.getByRole("button", { name: "Open menu" })).first()).toBeVisible();
  if (await nav.isVisible()) return;
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
}

/** A name no other test (or retry, or project) uses. */
export function unique(prefix: string): string {
  return `${prefix} ${Date.now()} ${Math.floor(Math.random() * 1e6)}`;
}
