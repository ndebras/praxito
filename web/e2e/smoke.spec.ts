import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("asks to sign in without a session", async ({ page }) => {
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Praxito" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toHaveAttribute(
    "href",
    "/auth/login?next=%2Ftoday",
  );
});

test("opens Today and navigates to a project", async ({ page }) => {
  const csrf = await signIn(page);
  const name = unique("E2E project");
  const created = await page.request.post("/api/v1/projects", {
    data: { name },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(created.ok()).toBeTruthy();

  await page.goto("/");
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

  await openMenu(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  // Nothing overflows sideways, even at phone width.
  const overflow = await page.evaluate("document.documentElement.scrollWidth > window.innerWidth");
  expect(overflow).toBe(false);
});
