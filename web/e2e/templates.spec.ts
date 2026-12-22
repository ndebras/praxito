import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("saves a project as a template, exports it, imports it and uses it", async ({ page }) => {
  const csrf = await signIn(page);
  const name = unique("E2E tpl");
  const headers = { "X-CSRF-Token": csrf };
  const project = await (await page.request.post("/api/v1/projects", { headers, data: { name } })).json();
  for (const [content, due_date] of [["Pack", "2030-01-07"], ["Leave", "2030-01-09"]]) {
    await page.request.post("/api/v1/tasks", { headers, data: { content, due_date, project_id: project.id } });
  }

  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Save as template" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(`Template “${name}” saved`)).toBeVisible();

  await openMenu(page);
  await page.getByRole("button", { name: "Templates" }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("list", { name: "Templates" }) });
  await dialog.getByRole("button", { name: `Actions of ${name}`, exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export as a file" }).click();
  const file = await (await downloading).path();
  await page.getByLabel("Template file").setInputFiles({
    name: "template.json",
    mimeType: "application/json",
    buffer: await (await import("node:fs/promises")).readFile(file),
  });
  await page.getByRole("button", { name: `Use ${name} (2)` }).click();
  await page.getByLabel("Start date").fill("2031-03-05");
  await page.getByRole("textbox", { name: "Project name" }).fill(`${name} new`);
  await page.getByRole("button", { name: "Create project" }).click();

  await expect(page.getByRole("heading", { name: `${name} new` })).toBeVisible();
  const id = page.url().split("/").pop();
  const made = await (await page.request.get(`/api/v1/projects/${id}/tasks`)).json();
  const dates = made.map((t: { content: string; due_date: string }) => [t.content, t.due_date]);
  expect(dates).toEqual([
    ["Pack", "2031-03-05"],
    ["Leave", "2031-03-07"],
  ]);
});
