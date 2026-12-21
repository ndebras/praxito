import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("deletes a task and restores it from the trash", async ({ page }) => {
  const csrf = await signIn(page);
  const content = unique("E2E trash");
  const created = await page.request.post("/api/v1/tasks", { data: { content }, headers: { "X-CSRF-Token": csrf } });
  const { id } = await created.json();

  await page.goto(`/inbox?task=${id}`);
  const panel = page.getByRole("dialog", { name: "Task details" });
  await expect(panel.getByRole("textbox", { name: "Title" })).toHaveValue(content);
  await panel.getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByText("Task moved to the trash")).toBeVisible();
  const inbox = page.getByRole("main");
  await expect(inbox.getByText(content)).toBeHidden();

  await openMenu(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Trash" }).click();
  await page.getByRole("button", { name: `Restore ${content}` }).click();
  await expect(page.getByRole("list", { name: "Deleted tasks" }).getByText(content)).toBeHidden();

  await page.goto("/inbox");
  await expect(page.getByRole("list", { name: "Inbox tasks" }).getByText(content)).toBeVisible();
});
