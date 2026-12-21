import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("changes and completes several tasks at once, then undoes it", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E bulk") });
  for (const content of ["One", "Two", "Three"]) await post("tasks", { content, project_id: project.id });
  await page.goto(`/projects/${project.id}`);

  const bar = page.getByRole("toolbar", { name: "Bulk actions" });
  await page.getByRole("button", { name: "Select" }).click();
  await page.getByRole("checkbox", { name: "Select One" }).click();
  await page.getByRole("button", { name: "Open Two" }).click();
  await bar.getByRole("button", { name: "Date" }).click();
  await page.getByRole("menuitem", { name: "Tomorrow" }).click();
  await expect(page.getByText("2 tasks updated")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open/ }).filter({ hasText: "Tomorrow" })).toHaveCount(2);

  await page.getByRole("button", { name: "Select" }).click();
  await bar.getByRole("button", { name: "All" }).click();
  await bar.getByRole("button", { name: "Complete" }).click();
  await expect(page.getByText("3 tasks completed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open One" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /^Open (One|Two|Three)/ })).toHaveCount(3);
});
