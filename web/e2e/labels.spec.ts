import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("renames a label, whose task and saved filter follow, then deletes it", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const id = unique("").replace(/\D/g, "");
  const [before, after] = [`calls${id}`, `phone${id}`];
  await page.goto("/today");
  await openMenu(page);
  await page.getByRole("button", { name: "Add label" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill(before);
  await page.getByRole("dialog").getByRole("button", { name: "Add label" }).click();
  await expect(page.getByRole("heading", { name: `@${before}`, level: 1 })).toBeVisible();
  const task = await (await page.request.post("/api/v1/tasks", { headers, data: { content: `Ring ${id}`, labels: [before] } })).json();
  const filter = await (await page.request.post("/api/v1/filters", { headers, data: { name: `F ${id}`, query: `!p1 & @${before}` } })).json();
  await page.reload();

  await page.getByRole("button", { name: "Label actions" }).click();
  await page.getByRole("menuitem", { name: "Edit label" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill(after);
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: `@${after}`, level: 1 })).toBeVisible();
  await expect(page.getByText(`Ring ${id}`)).toBeVisible();
  const filters = await (await page.request.get("/api/v1/filters")).json();
  expect(filters.find((f: { id: string }) => f.id === filter.id).query).toBe(`!p1 & @${after}`);

  await page.getByRole("button", { name: "Label actions" }).click();
  await page.getByRole("menuitem", { name: "Delete label" }).click();
  await expect(page.getByText(`will stop working: “F ${id}”`)).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  const kept = await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
  expect(kept.labels).toEqual([]);
});

test("proposes the existing labels after @ in quick add", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const id = unique("").replace(/\D/g, "");
  await page.request.post("/api/v1/labels", { headers, data: { name: `errand${id}` } });
  await page.goto("/today");
  await page.getByRole("button", { name: "Add task" }).first().click();
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Task" });
  await field.pressSequentially(`Buy ${id} @errand${id.slice(0, -3)}`);
  await page.getByRole("option", { name: `errand${id}` }).click();
  await expect(field).toHaveValue(`Buy ${id} @errand${id} `);
  await field.press("Enter");
  await expect(page.getByText(`Added “Buy ${id}”`)).toBeVisible();
});
