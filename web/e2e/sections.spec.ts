import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("adds a section, files a task in it with quick add, then undoes a completion", async ({ page }) => {
  const csrf = await signIn(page);
  const created = await page.request.post("/api/v1/projects", { data: { name: unique("E2E sections") }, headers: { "X-CSRF-Token": csrf } });
  const project = await created.json();

  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Add section" }).click();
  await page.getByRole("textbox", { name: "Add section" }).fill("Errands");
  await page.getByRole("textbox", { name: "Add section" }).press("Enter");
  const section = page.getByRole("region", { name: "Errands" });
  await expect(section.getByRole("heading", { name: "Errands" })).toBeVisible();

  await section.getByRole("button", { name: "Add task" }).click();
  await section.getByRole("textbox", { name: "Add task" }).fill("Buy stamps p1");
  await section.getByRole("textbox", { name: "Add task" }).press("Enter");
  const list = section.getByRole("list", { name: "Errands tasks" });
  await expect(list.getByText("Buy stamps")).toBeVisible();

  await list.getByRole("checkbox", { name: "Complete Buy stamps" }).click();
  await expect(page.getByText("Task completed")).toBeVisible();
  await expect(list).toBeHidden();
  await page.keyboard.press("Control+z");
  await expect(section.getByRole("list", { name: "Errands tasks" }).getByText("Buy stamps")).toBeVisible();
});
