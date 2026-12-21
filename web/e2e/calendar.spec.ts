import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("shows a project as a calendar and opens a task from it", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E calendar") });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  await post("tasks", { content: "Standup", project_id: project.id, due_date: today, due_time: "09:00", recurrence_rule: "FREQ=DAILY" });
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Calendar" }).click();
  const calendar = page.getByRole("region", { name: `${project.name} calendar` });
  await calendar.getByRole("button", { name: "Month" }).click();

  // Today, then the next dates of the series.
  const blocks = calendar.getByText("Standup").filter({ visible: true });
  await expect(blocks.first()).toBeVisible();
  expect(await blocks.count()).toBeGreaterThan(5);
  const width = page.viewportSize()!.width;
  expect(await page.locator("html").evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(width);

  await blocks.first().click();
  await expect(page).toHaveURL(/task=/);
  await expect(page.getByLabel("Title")).toHaveValue("Standup");

  // Kept for the project, on every device.
  await page.goto(`/projects/${project.id}`);
  await expect(calendar).toBeVisible();
});
