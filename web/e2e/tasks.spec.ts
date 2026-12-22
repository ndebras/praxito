import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("completes a task due today and undoes it", async ({ page }) => {
  const csrf = await signIn(page);
  const me = await (await page.request.get("/api/v1/me")).json();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me.timezone }).format(new Date());
  const content = unique("E2E task");
  const created = await page.request.post("/api/v1/tasks", {
    data: { content, due_date: today, priority: 1, labels: ["e2e"] },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(created.ok()).toBeTruthy();

  await page.goto("/today");
  const list = page.getByRole("list", { name: "Tasks due today" });
  await expect(list.getByText(content)).toBeVisible();

  await list.getByRole("checkbox", { name: `Complete ${content}` }).click();
  await expect(page.getByText("Task completed")).toBeVisible();
  await expect(list.getByText(content)).toBeHidden();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(list.getByText(content)).toBeVisible();
});

test("adds a task with quick add", async ({ page }) => {
  await signIn(page);
  const title = unique("E2E quick");
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

  await page.keyboard.press("q");
  const dialog = page.getByRole("dialog", { name: "Add task" });
  await dialog.getByRole("textbox", { name: "Task" }).fill(`${title} today 23:59 p1 @e2e`);
  const preview = dialog.getByRole("group", { name: "Preview" });
  await expect(preview).toContainText(`Title: ${title}`);
  await expect(preview.getByText("Today 23:59")).toBeVisible();
  await expect(preview.getByText("P1")).toBeVisible();
  await page.keyboard.press("Enter");

  await expect(dialog).toBeHidden();
  const list = page.getByRole("list", { name: "Tasks due today" });
  await expect(list.getByText(title)).toBeVisible();
});

test("edits a task in the details panel (create, modify, complete)", async ({ page }) => {
  await signIn(page);
  const title = unique("E2E detail");
  await page.goto("/inbox");
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByRole("textbox", { name: "Task" }).fill(title);
  await page.keyboard.press("Enter");
  const list = page.getByRole("list", { name: "Inbox tasks" });

  // Open with the keyboard: focus the task, then Enter.
  await list.getByRole("button", { name: `Open ${title}` }).focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Task details" });
  const field = panel.getByRole("textbox", { name: "Title" });
  await field.fill(`${title} edited`);
  await panel.getByRole("textbox", { name: "Description" }).click(); // blur saves the title
  await panel.getByRole("combobox", { name: "Priority" }).click();
  await page.getByRole("option", { name: "P1" }).click();
  await expect(panel.getByLabel("Saving")).toBeHidden();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\/inbox$/);

  await list.getByRole("checkbox", { name: `Complete ${title} edited` }).click();
  await expect(page.getByText("Task completed")).toBeVisible();
  await expect(list.getByText(`${title} edited`)).toBeHidden();
});

test("a date added to the title of a task changes its date, however the panel is closed", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const title = unique("🥛 Lundi soir").replace(/ (\d+) (\d+)$/, " x$1x$2");
  const task = await (await page.request.post("/api/v1/tasks", { headers, data: { content: title } })).json();
  const read = async () => await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());

  await page.goto(`/inbox?task=${task.id}`);
  const panel = page.getByRole("dialog", { name: "Task details" });
  const field = panel.getByRole("textbox", { name: "Title" });
  await field.press("End");
  await field.pressSequentially(" aujourd'hui");
  await expect(panel.getByRole("button", { name: "Keep “aujourd'hui” in the title (date)" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect.poll(read).toMatchObject({ content: title, due_date: today });

  await page.goto(`/inbox?task=${task.id}`);
  await field.press("End");
  await field.pressSequentially(" demain p1");
  await panel.getByRole("button", { name: "Keep “demain” in the title (date)" }).click();
  await expect(panel.getByRole("button", { name: "Recognise “demain” again" })).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect.poll(read).toMatchObject({ content: `${title} demain`, due_date: today, priority: 1 });
});

test("!1h in a sentence or in a title adds a reminder before the task's time", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const title = unique("Dentist").replace(/ (\d+) (\d+)$/, " x$1x$2");
  await page.goto("/inbox");
  await page.getByRole("button", { name: "Add task" }).click();
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Task" });
  await field.fill(`${title} !1h30`);
  await expect(page.getByText("“!1h30” stays in the title")).toBeVisible();
  await field.fill(`${title} !1h30 tomorrow 15:00`);
  await expect(page.getByText("🔔 1 h 30 before")).toBeVisible();
  await field.press("Enter");
  await page.getByRole("button", { name: "Show" }).click();

  const panel = page.getByRole("dialog", { name: "Task details" });
  const name = panel.getByRole("textbox", { name: "Title" });
  await expect(name).toHaveValue(title);
  await expect(panel.getByText("1 h 30 before")).toBeVisible();
  await name.press("End");
  await name.pressSequentially(" !2 jours");
  await expect(panel.getByRole("button", { name: "Keep “!2 jours” in the title (reminder)" })).toBeVisible();
  await name.press("Tab");
  await expect(panel.getByText("2 days before")).toBeVisible();
  await expect(name).toHaveValue(title);
  const id = new URL(page.url()).searchParams.get("task");
  const reminders = await (await page.request.get(`/api/v1/tasks/${id}/reminders`, { headers })).json();
  expect(reminders.map((r: { minutes_before: number }) => r.minutes_before)).toEqual([90, 2880]);
});

test("quick add creates a missing project, and the task shows on Today", async ({ page }) => {
  await signIn(page);
  const projectName = unique("Maison").replaceAll(" ", "-");
  const title = unique("Laver le sol");
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

  await page.keyboard.press("q");
  const dialog = page.getByRole("dialog", { name: "Add task" });
  await dialog.getByRole("textbox", { name: "Task" }).fill(`${title} #${projectName.toLowerCase()}`);
  await expect(dialog.getByText(`No project “${projectName.toLowerCase()}”`, { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog.getByText(`# ${projectName.toLowerCase()}`)).toBeVisible();
  await page.keyboard.press("Enter");

  await expect(page.getByText(`Added “${title}” to ${projectName.toLowerCase()}`)).toBeVisible();
  const list = page.getByRole("list", { name: "Tasks due today" });
  await expect(list.getByText(title)).toBeVisible();
});

test("a reminder is set to the minute, then postponed", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const created = await page.request.post("/api/v1/tasks", {
    headers,
    data: { content: "Reminders to the minute", due_date: "2090-12-24", due_time: "10:00" },
  });
  const { id } = await created.json();
  await page.goto(`/today?task=${id}`);
  const area = page.getByRole("region", { name: "Reminders" });
  await area.getByRole("button", { name: "Other…" }).click();
  await area.getByLabel("How long").fill("25");
  await expect(area.getByRole("status")).toContainText("09:35");
  await area.getByRole("button", { name: "Add" }).click();
  await area.getByRole("button", { name: "Postpone: 25 min before" }).click();
  await page.getByRole("menuitem", { name: /^10 min later/ }).click();
  await expect(area.getByText(/09:35 · Skipped this time$/)).toBeVisible();
  await expect(area.getByRole("button", { name: /^Postpone: .*09:45$/ })).toBeVisible();
  await page.request.delete(`/api/v1/tasks/${id}`, { headers });
});

test("completes a task from its panel, with the title just typed, and undoes it", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const title = unique("E2E panel");
  const task = await (await page.request.post("/api/v1/tasks", { data: { content: title }, headers })).json();
  const saved = async () => {
    const { content, is_completed } = await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
    return [content, is_completed];
  };
  await page.goto(`/inbox?task=${task.id}`);
  const panel = page.getByRole("dialog", { name: "Task details" });
  await panel.getByRole("textbox", { name: "Title" }).fill(`${title} edited`);
  await panel.getByRole("button", { name: "Complete", exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByText("Task completed")).toBeVisible();
  expect(await saved()).toEqual([`${title} edited`, true]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("list", { name: "Inbox tasks" }).getByText(`${title} edited`)).toBeVisible();

  // Opened again once completed, it can be reopened.
  await page.request.post(`/api/v1/tasks/${task.id}/complete`, { headers });
  await page.goto(`/inbox?task=${task.id}`);
  await panel.getByRole("button", { name: "Reopen" }).click();
  await expect(panel.getByRole("button", { name: "Complete", exact: true })).toBeVisible();
  expect(await saved()).toEqual([`${title} edited`, false]);
});
