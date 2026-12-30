import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("shows a project as a table, sorts it and completes a task", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E table") });
  await post("tasks", { content: "Later", project_id: project.id, priority: 3 });
  await post("tasks", { content: "First", project_id: project.id, priority: 1, due_date: "2030-01-05" });
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const table = page.getByRole("table", { name: `${project.name} tasks` });
  const names = table.getByRole("rowheader");
  await expect(names).toContainText(["Later", "First"]);
  await table.getByRole("button", { name: "Priority" }).click();
  await expect(names).toContainText(["First", "Later"]);
  // Only the table scrolls sideways, not the page.
  const width = page.viewportSize()!.width;
  expect(await page.locator("html").evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(width);

  // The layout stays with the project, and the sort with the browser.
  await page.reload();
  await expect(names).toContainText(["First", "Later"]);
  await table.getByRole("checkbox", { name: "Complete First" }).click();
  await expect(names).toHaveCount(1);
});
