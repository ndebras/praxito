import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("saves a filter after fixing its query, and finds a task by its words", async ({ page }) => {
  const csrf = await signIn(page);
  const word = unique("zebra").replace(/\W/g, "");
  await page.request.post("/api/v1/tasks", { data: { content: `Feed the ${word}`, priority: 1 }, headers: { "X-CSRF-Token": csrf } });

  await page.goto("/today");
  await openMenu(page);
  await page.getByRole("button", { name: "Add filter" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name" }).fill(`Urgent ${word}`);
  await dialog.getByRole("textbox", { name: "Query" }).fill("p1 & (search: " + word);
  await dialog.getByRole("button", { name: "Add filter" }).click();
  await expect(dialog.getByText(/missing '\)' for the '\(' opened here/)).toBeVisible();
  await dialog.getByRole("textbox", { name: "Query" }).fill(`p1 & search: ${word}`);
  await dialog.getByRole("button", { name: "Add filter" }).click();
  await expect(page.getByRole("heading", { name: `Urgent ${word}`, level: 1 })).toBeVisible();
  await expect(page.getByText(`Feed the ${word}`)).toBeVisible();

  await page.keyboard.press("/");
  await page.getByRole("textbox", { name: "Words in titles and descriptions" }).fill(word.slice(0, 8));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Search results" }).getByText(`Feed the ${word}`)).toBeVisible();
});
