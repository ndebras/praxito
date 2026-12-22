import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("a page shared with Praxito opens quick add, once", async ({ page }) => {
  await signIn(page);
  const title = unique("Tomorrow's news p1");
  await page.goto(`/add?${new URLSearchParams({ title, text: "https://example.org/news" })}`);
  const dialog = page.getByRole("dialog", { name: "Add task" });
  await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue(`[${title}](https://example.org/news)`);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.goto(`/add?${new URLSearchParams({ title, url: "https://example.org/news" })}`);
  await dialog.getByRole("button", { name: "Add task" }).click();
  await page.getByRole("button", { name: `Open ${title}` }).click();
  // Nothing in the title of the page is read as a date.
  await expect(page.getByRole("dialog", { name: "Task details" }).getByLabel("Date", { exact: true })).toHaveValue("");
});

test("the bookmarklet sends the open page", async ({ page, context }) => {
  await signIn(page);
  await page.goto("/settings");
  const code = await page.getByRole("link", { name: "Add to Praxito" }).getAttribute("href");
  await page.goto("/trash");
  await page.evaluate("document.title = 'R&D [draft] #1'");
  const [opened] = await Promise.all([context.waitForEvent("page"), page.evaluate(decodeURI(code!.replace("javascript:", "")))]);
  await expect(opened.getByRole("dialog", { name: "Add task" }).getByRole("textbox", { name: "Task" })).toHaveValue(/^\[R&D \(draft\) #1\]\(http.*\/trash\)$/);
});
