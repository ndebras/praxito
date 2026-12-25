import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("a long title without spaces does not widen the activity", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const title = unique("E2E-long-") + "x".repeat(300);
  await page.request.post("/api/v1/tasks", { data: { content: title }, headers });

  await page.goto("/activity");
  await expect(page.getByText(`Created task “${title}”`)).toBeVisible();
  const overflow = await page.locator("html").evaluate((html) => html.scrollWidth - html.clientWidth);
  expect(overflow).toBe(0);
});
