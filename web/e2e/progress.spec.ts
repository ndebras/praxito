import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("the bar of a task follows the boxes ticked in its description", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E boxes") });
  await post("tasks", { content: "Export my data", description: "- [x] Ask for a copy\n- [ ] Put it in the Drive", project_id: project.id });

  await page.goto(`/projects/${project.id}`);
  const list = page.getByRole("list", { name: `${project.name} tasks` });
  await expect(list.getByLabel("1 of 2 boxes ticked")).toBeVisible();
  await list.getByRole("button", { name: "Open Export my data" }).click();
  const panel = page.getByRole("dialog", { name: "Task details" });
  await expect(panel.getByLabel("1 of 2 boxes ticked")).toBeVisible();
  await panel.getByRole("checkbox", { name: "Put it in the Drive" }).click();
  await expect(panel.getByLabel("2 of 2 boxes ticked")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  // All ticked, the task stays open.
  await expect(list.getByLabel("2 of 2 boxes ticked")).toBeVisible();
  await expect(list.getByRole("checkbox", { name: "Complete Export my data" })).not.toBeChecked();
});
