import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("shows a project as a calendar and opens a task from it", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E calendar") });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  await post("tasks", { content: "Standup", project_id: project.id, due_date: today, due_time: "09:00", recurrence_rule: "FREQ=DAILY" });
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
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

test("plans a task from the panel, moves it and stretches it", async ({ page, isMobile }) => {
  test.skip(isMobile, "drag with a mouse; touch drag uses a long press");
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E plan"), view_style: "calendar" });
  const task = await post("tasks", { content: "Write the report", project_id: project.id });
  const saved = async () => {
    const { due_date, due_time, duration_minutes } = await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
    return [due_date, due_time, duration_minutes];
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  await page.goto(`/projects/${project.id}`);
  const calendar = page.getByRole("region", { name: `${project.name} calendar` });
  await calendar.getByRole("button", { name: "Day", exact: true }).click();

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const hour = async (label: string) => (await calendar.getByText(label, { exact: true }).boundingBox())!;
  const center = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const ten = await hour("10:00");
  await drag(center((await page.getByRole("list", { name: "Tasks to plan" }).getByText("Write the report").boundingBox())!), { x: ten.x + 250, y: ten.y + 5 });
  await expect(page.getByText("Task rescheduled")).toBeVisible();
  await expect.poll(saved).toEqual([today, "10:00:00", null]);
  await expect(page.getByText("Every task has a time.")).toBeVisible();

  const block = calendar.getByText("Write the report").filter({ visible: true });
  const box = (await block.boundingBox())!;
  const step = (await hour("11:00")).y - ten.y;
  await drag(center(box), { x: center(box).x, y: center(box).y + 2 * step });
  await expect.poll(saved).toEqual([today, "12:00:00", null]);

  // The bottom edge, one hour further: 30 minutes become 90.
  const event = (await calendar.getByRole("button", { name: /12:00.*Write the report/ }).boundingBox())!;
  const edge = { x: event.x + event.width / 2, y: event.y + event.height - 1 };
  await drag(edge, { x: edge.x, y: edge.y + step });
  await expect.poll(saved).toEqual([today, "12:00:00", 90]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(saved).toEqual([today, "12:00:00", null]);

  // Back to the panel: no date nor time any more.
  const panel = (await page.getByRole("region", { name: "To plan" }).boundingBox())!;
  await drag(center((await block.boundingBox())!), center(panel));
  await expect.poll(saved).toEqual([null, null, null]);
  await expect(page.getByRole("list", { name: "Tasks to plan" }).getByText("Write the report")).toBeVisible();
});

test("adds a task where the calendar is clicked", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const project = await (await page.request.post("/api/v1/projects", { data: { name: unique("E2E add"), view_style: "calendar" }, headers })).json();
  const label = unique("new").replace(/\s/g, "-");
  await page.goto(`/projects/${project.id}`);
  const calendar = page.getByRole("region", { name: `${project.name} calendar` });
  await calendar.getByRole("button", { name: "Day", exact: true }).click();
  const click = async (label: string) => {
    const box = (await calendar.getByText(label, { exact: true }).boundingBox())!;
    await page.mouse.click(box.x + 150, box.y + 5);
  };
  const tasks = async () =>
    (await (await page.request.get(`/api/v1/projects/${project.id}/tasks`)).json()).map((t: { content: string; due_time: string; priority: number }) => [t.content, t.due_time, t.priority]);

  await click("10:00");
  await calendar.getByRole("textbox", { name: "New task" }).fill("Call Ann p1");
  await page.keyboard.press("Enter");
  await expect.poll(tasks).toEqual([["Call Ann", "10:00:00", 1]]);
  await expect(calendar.getByRole("textbox", { name: "New task" })).toHaveCount(0);

  // Escape gives up; a click elsewhere saves what was typed.
  await click("12:00");
  await calendar.getByRole("textbox", { name: "New task" }).fill("Never");
  await page.keyboard.press("Escape");
  await expect(calendar.getByRole("textbox", { name: "New task" })).toHaveCount(0);
  await click("13:00");
  await calendar.getByRole("textbox", { name: "New task" }).fill(`Write @${label}`);
  await click("15:00");
  await expect.poll(async () => (await tasks()).map((t: unknown[]) => t[0]).sort()).toEqual(["Call Ann", "Write"]);

  // The new label shows in the sidebar without a reload.
  await openMenu(page);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label })).toBeVisible();
});
