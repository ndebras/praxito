/// <reference lib="dom" />
import { devices, expect, test, type BrowserContext, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";
import { signIn, unique } from "./helpers";
import { prepare } from "./offline-helpers";

// What docs/offline.md promises, as a user meets it: the browser closed for good, fingers, nights,
// two devices, a network that comes and goes. `page` is the phone; what is done "elsewhere" goes
// straight to the server.

type Json = Record<string, never> & { id: string };

const offline = (page: Page) => page.getByRole("status").filter({ hasText: "Offline. Tasks as of" });
const news = (page: Page) => page.getByRole("region", { name: "Changes made offline" });
const details = (page: Page) => page.getByRole("dialog", { name: "Task details" });
const row = (page: Page, title: string) => page.getByRole("main").getByRole("button", { name: `Open ${title}`, exact: true });
const day = (shift = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(Date.now() + shift * 86_400_000);

/** The server, as another device uses it: not touched by the network of the page. */
async function elsewhere(page: Page) {
  const { csrf_token } = await (await page.request.get("/api/v1/me")).json();
  const headers = { "X-CSRF-Token": csrf_token };
  const call = (method: string) => async (path: string, data?: object) => {
    const response = await page.request.fetch(`/api/v1/${path}`, { method, data, headers });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBeTruthy();
    return response.status() === 204 ? null : response.json();
  };
  return { get: call("GET"), post: call("POST"), patch: call("PATCH"), remove: call("DELETE") };
}

/** Waits for the copy to hold what was just changed on the server. */
async function synced(page: Page, go: () => Promise<unknown>) {
  const answer = page.waitForResponse((r) => r.url().includes("/api/v1/sync") && r.ok());
  await go();
  await answer;
  await page.waitForTimeout(300);
}

/** Waits for the app to find out that the network is gone. */
const noticed = (page: Page) =>
  expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(offline(page)).toBeVisible({ timeout: 1000 });
  }).toPass();

async function back(page: Page) {
  await expect(offline(page)).toBeVisible();
  await page.context().setOffline(false);
  await expect(offline(page)).toBeHidden({ timeout: 20_000 });
}

/** Opens a task, changes it in the panel, then closes it. */
async function edit(page: Page, title: string, change: (panel: Locator) => Promise<void>) {
  await row(page, title).click();
  const panel = details(page);
  await change(panel);
  await expect(panel.getByText("Not sent yet")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden();
}

const rename = (page: Page, from: string, to: string) =>
  edit(page, from, async (panel) => {
    await panel.getByRole("textbox", { name: "Title" }).fill(to);
    await panel.getByRole("textbox", { name: "Title" }).blur();
  });

async function quickAdd(page: Page, text: string) {
  await page.getByRole("button", { name: "Add task" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add task" });
  await dialog.getByRole("textbox", { name: "Task" }).fill(text);
  await expect(dialog.getByText("Your sentence is kept in Waiting")).toBeVisible();
  await dialog.getByRole("button", { name: "Add task" }).click();
  await expect(dialog).toBeHidden();
}

/** Real touches: a finger that stays `held` ms, then goes to another point. */
async function finger(page: Page, from: { x: number; y: number }, held: number, to?: { x: number; y: number }, until?: () => Promise<void>) {
  const touch = await page.context().newCDPSession(page);
  const send = (type: string, points: object[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points } as never);
  await send("touchStart", [from]);
  await page.waitForTimeout(held);
  if (to) {
    for (let i = 1; i <= 12; i += 1) {
      await send("touchMove", [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }]);
      await page.waitForTimeout(16);
    }
    await until?.();
  }
  await send("touchEnd", []);
  await touch.detach();
}

const centre = async (on: Locator) => {
  const box = (await on.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test.describe("phone", () => {
  test.skip(({ isMobile }) => !isMobile, "on a phone");

  /** A browser whose data stays on the disk, to close it for good and start it again. */
  const start = (info: TestInfo, chromium: { launchPersistentContext: (dir: string, options: object) => Promise<BrowserContext> }) => {
    const { baseURL, channel, launchOptions } = info.project.use;
    return chromium.launchPersistentContext(info.outputPath("profile"), { ...devices["Pixel 7"], ...launchOptions, baseURL, channel });
  };

  test("keeps everything when the browser is closed, even for good (H1, H4, M1 to M12, T3)", async ({ playwright }, info) => {
    test.setTimeout(90_000);
    let context = await start(info, playwright.chromium);
    let page = await context.newPage();
    const { project, post } = await prepare(page);
    const other = await post("projects", { name: unique("E2E bis") });
    const section = await post("sections", { name: "Trials", project_id: project.id });
    const title = unique("Bread");
    const bread = await post("tasks", { content: title, project_id: project.id, due_date: day() });
    const trip = await post("tasks", { content: "Trip", project_id: project.id });
    await post("tasks", { content: "Train", project_id: project.id, parent_id: trip.id });
    for (const content of ["Contract", "Photos", "Dentist"]) await post("tasks", { content, project_id: project.id });
    await synced(page, () => page.goto(`/projects/${project.id}`));
    await context.close();

    context = await start(info, playwright.chromium);
    await context.setOffline(true);
    page = await context.newPage();
    await page.goto("/");
    await expect(offline(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
    await expect(row(page, title)).toBeVisible();

    const swipe = async () => {
      await row(page, title).scrollIntoViewIfNeeded();
      const from = await centre(row(page, title));
      await finger(page, from, 0, { x: from.x + 150, y: from.y });
    };
    await swipe();
    await expect(row(page, title)).toBeHidden();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, title)).toBeVisible();
    await swipe();
    await expect(row(page, title)).toBeHidden();

    await page.goto(`/projects/${project.id}`);
    await edit(page, "Tidy the garage", async (panel) => {
      await panel.getByRole("textbox", { name: "Title" }).fill("Tidy the attic");
      await panel.getByRole("combobox", { name: "Priority" }).click();
      await page.getByRole("option", { name: "P1" }).click();
      await panel.getByRole("textbox", { name: "Description" }).click();
      await panel.getByRole("toolbar", { name: "Description formatting" }).getByRole("button", { name: "Checklist" }).click();
      await page.keyboard.type("boxes");
      await panel.getByRole("checkbox", { name: "boxes" }).click();
    });
    await expect(page.getByLabel("1 of 1 boxes ticked")).toBeVisible();
    await edit(page, "Photos", async (panel) => {
      await panel.getByRole("combobox", { name: "Section" }).click();
      await page.getByRole("option", { name: "Trials" }).click();
    });
    await edit(page, "Trip", async (panel) => {
      await panel.getByRole("combobox", { name: "Project", exact: true }).click();
      await page.getByRole("option", { name: other.name }).click();
    });
    await expect(page.getByText("Train")).toBeHidden();
    await edit(page, "Dentist", async (panel) => {
      await panel.getByRole("textbox", { name: "Add a comment" }).fill("Bring the card");
      await panel.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(panel.getByText("Bring the card")).toBeVisible();
      await panel.getByLabel("Date", { exact: true }).fill(day(2));
      await panel.getByLabel("Date", { exact: true }).blur();
    });
    await row(page, "Contract").click();
    await details(page).getByRole("button", { name: "Delete task" }).click();
    await expect(row(page, "Contract")).toBeHidden();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.goto("/upcoming");
    await expect(row(page, "Dentist").first()).toBeVisible();
    await context.close();

    // Opened again, still without the network, then once it is back.
    context = await start(info, playwright.chromium);
    await context.setOffline(true);
    page = await context.newPage();
    await page.goto(`/projects/${project.id}`);
    await expect(row(page, "Tidy the attic")).toContainText("Not sent yet");
    await expect(row(page, "Contract")).toBeHidden();
    await expect(page.getByText(/\d+ changes to send\./)).toBeVisible();
    await context.close();

    context = await start(info, playwright.chromium);
    page = await context.newPage();
    await page.goto(`/projects/${project.id}`);
    await expect(row(page, "Tidy the attic")).toBeVisible();
    await expect(page.getByText("Not sent yet")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByText("to send.")).toBeHidden();
    await expect(news(page)).toBeHidden();
    const { get } = await elsewhere(page);
    const tasks = (await get(`projects/${project.id}/tasks`)) as { content: string }[];
    const named = (name: string) => tasks.filter((t) => t.content === name);
    expect(named("Tidy the attic")).toMatchObject([{ priority: 1, description: expect.stringMatching(/\[x\] boxes/) }]);
    expect(named("Photos")).toMatchObject([{ section_id: section.id }]);
    expect(named("Dentist")).toMatchObject([{ due_date: day(2), comment_count: 1 }]);
    expect(named("Contract")).toEqual([]);
    expect(((await get(`projects/${other.id}/tasks`)) as { content: string }[]).map((t) => t.content)).toEqual(["Trip", "Train"]);
    expect(await get(`tasks/${bread.id}`)).toMatchObject({ is_completed: true });
    await context.close();
  });

  test("drags a card and moves a selection with a finger (M14, M15)", async ({ page, context }) => {
    const { project, post } = await prepare(page);
    const other = await post("projects", { name: unique("E2E bis") });
    const [todo, doing] = [await post("sections", { name: "To do", project_id: project.id }), await post("sections", { name: "Doing", project_id: project.id })];
    const card = await post("tasks", { content: "Card", project_id: project.id, section_id: todo.id });
    for (const content of ["One", "Two"]) await post("tasks", { content, project_id: project.id });
    await synced(page, () => page.goto(`/projects/${project.id}`));
    await context.setOffline(true);
    await noticed(page); // the banner pushes the page down

    const press = async (title: string) => {
      const { y } = await centre(row(page, title));
      await finger(page, { x: 130, y }, 800);
    };
    await press("One");
    await expect(page.getByRole("status", { name: /selected$/ })).toHaveText("1");
    await row(page, "Two").tap();
    await expect(page.getByRole("status", { name: /selected$/ })).toHaveText("2");
    await page.getByRole("toolbar", { name: "Bulk actions" }).getByRole("button", { name: "Move to project" }).click();
    await page.getByRole("menuitem", { name: other.name }).click();
    await expect(row(page, "One")).toBeHidden();

    await page.getByRole("button", { name: "Board", exact: true }).click();
    // The list has its "To do" too, until the board takes its place.
    const board = page.getByRole("group", { name: project.name });
    const cards = (column: string) => board.getByRole("list", { name: `${column} tasks`, exact: true }).getByRole("listitem");
    await cards("To do").first().scrollIntoViewIfNeeded();
    // The next column shows on the edge of the screen; the board scrolls under the finger.
    const from = await centre(cards("To do").first());
    const next = (await board.getByRole("region", { name: "Doing", exact: true }).boundingBox())!;
    await finger(page, from, 400, { x: next.x + 20, y: from.y }, () => expect(page.getByText("Card is over Doing.")).toBeAttached());
    await expect(cards("Doing").filter({ hasText: "Card" })).toHaveCount(1);

    await back(page);
    const { get } = await elsewhere(page);
    expect(await get(`tasks/${card.id}`)).toMatchObject({ section_id: doing.id });
    expect(((await get(`projects/${other.id}/tasks`)) as { content: string }[]).map((t) => t.content).sort()).toEqual(["One", "Two"]);
  });

  test("settles what was changed on both sides (C1 to C15)", async ({ page, context }) => {
    test.setTimeout(120_000);
    const { project, label, post: add } = await prepare(page);
    const gone = await add("projects", { name: unique("E2E gone") });
    const section = await add("sections", { name: "Gone", project_id: project.id });
    const titles = ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C9", "C10", "C11", "C12", "C13", "C14", "C15"];
    const tasks: Record<string, Json> = {};
    for (const name of titles) {
      tasks[name] = await add("tasks", {
        content: `${name} task`,
        project_id: name === "C10" ? gone.id : project.id,
        ...(name === "C15" && { section_id: section.id }),
        ...(name === "C13" && { due_date: day(3), due_time: "10:00" }),
        ...(["C8", "C9"].includes(name) && { due_date: day(), recurrence_rule: "FREQ=DAILY", recurrence_text: "every day" }),
      });
    }
    await synced(page, () => page.goto(`/projects/${project.id}`));
    const { get, post, patch, remove } = await elsewhere(page);
    const id = (name: string) => `tasks/${tasks[name].id}`;
    const complete = (name: string) => page.getByRole("checkbox", { name: `Complete ${name} task`, exact: true }).click();
    await context.setOffline(true);

    await patch(id("C3"), { content: "C3 elsewhere" });
    await remove(id("C5"));
    for (const name of ["C1", "C2", "C3", "C4", "C5", "C11", "C14", "C15"]) await rename(page, `${name} task`, `${name} phone`);
    await edit(page, "C12 task", async (panel) => {
      await panel.getByRole("combobox", { name: "Labels" }).fill(`${label}-phone`);
      await panel.getByRole("combobox", { name: "Labels" }).press("Enter");
    });
    await edit(page, "C13 task", async (panel) => {
      await panel.getByLabel("Time", { exact: true }).fill("15:00");
      await panel.getByLabel("Time", { exact: true }).blur();
    });
    await row(page, "C6 task").click();
    await details(page).getByRole("button", { name: "Delete task" }).click();
    await expect(row(page, "C6 task")).toBeHidden();
    for (const name of ["C7", "C8", "C9"]) await complete(name);
    await expect(row(page, "C9 task")).toBeHidden();
    await page.goto(`/projects/${gone.id}`);
    await rename(page, "C10 task", "C10 phone");

    await patch(id("C1"), { priority: 2 });
    await patch(id("C2"), { content: "C2 elsewhere" });
    await remove(id("C4"));
    await patch(id("C6"), { content: "C6 elsewhere" });
    await remove(id("C7"));
    await post(`${id("C8")}/complete`);
    await patch(id("C11"), { due_date: day(5) });
    await patch(id("C12"), { labels: [`${label}-elsewhere`] });
    await patch(id("C13"), { due_date: null, due_time: null });
    await post(`${id("C14")}/complete`);
    await remove(`sections/${section.id}`);
    await remove(`projects/${gone.id}`);
    await page.goto(`/projects/${project.id}`);
    await back(page);

    const found = async (name: string) => get(id(name));
    expect(await found("C1")).toMatchObject({ content: "C1 phone", priority: 2 });
    expect(await found("C2")).toMatchObject({ content: "C2 elsewhere" });
    expect(await found("C3")).toMatchObject({ content: "C3 phone" });
    expect(await found("C4")).toMatchObject({ content: "C4 phone" });
    expect(await found("C5")).toMatchObject({ content: "C5 phone" });
    expect(await found("C6")).toMatchObject({ content: "C6 elsewhere" });
    expect((await page.request.get(`/api/v1/${id("C7")}`)).status()).toBe(404);
    expect(await found("C8")).toMatchObject({ due_date: day(1) });
    expect(await found("C9")).toMatchObject({ due_date: day(1) });
    const inbox = ((await get("projects")) as { id: string; is_inbox: boolean }[]).find((p) => p.is_inbox)!;
    expect(await found("C10")).toMatchObject({ content: "C10 phone", project_id: inbox.id });
    expect(await found("C11")).toMatchObject({ content: "C11 phone", due_date: day(5) });
    expect(((await found("C12")) as unknown as { labels: string[] }).labels.sort()).toEqual([`${label}-elsewhere`, `${label}-phone`]);
    expect(await found("C13")).toMatchObject({ due_date: null, due_time: null });
    expect(await found("C14")).toMatchObject({ content: "C14 phone", is_completed: true });
    expect(await found("C15")).toMatchObject({ content: "C15 phone", project_id: project.id, section_id: null });

    // And the user is told of what they may not expect, of nothing else.
    const told = news(page).getByRole("alert");
    const about = (name: string) => told.filter({ hasText: `${name} ` });
    await expect(about("C2")).toContainText("Title: C2 phone");
    await expect(about("C4")).toContainText("was deleted elsewhere. As you changed it offline, it is back.");
    await expect(about("C5")).toContainText("it is back.");
    await expect(about("C6")).toContainText("it was kept");
    await expect(about("C10")).toContainText("in the Inbox");
    await expect(about("C13")).toContainText("Time: 15:00");
    await expect(about("C15")).toContainText("without section");
    await expect(told).toHaveCount(7);
  });

  test("spends the night offline (H13, S8, T5)", async ({ page, context }) => {
    const { project, post } = await prepare(page);
    const { get } = await elsewhere(page);
    const [tonight, later] = [unique("Tonight"), unique("Later")];
    const sweep = await post("tasks", { content: unique("Sweep"), project_id: project.id });
    await post("tasks", { content: tonight, project_id: project.id, due_date: day() });
    await post("tasks", { content: later, project_id: project.id, due_date: day(1) });
    await synced(page, () => page.goto(`/projects/${project.id}`));
    await context.setOffline(true);

    // Yesterday evening: the clock of the device goes back, then returns to now before sending.
    const evening = Date.now() - 86_400_000;
    await context.clock.setSystemTime(evening);
    await page.goto(`/projects/${project.id}`);
    const bin = unique("Bins");
    await quickAdd(page, `${bin} tomorrow`);
    await page.getByRole("checkbox", { name: `Complete ${sweep.content}` }).click();
    await expect(row(page, sweep.content)).toBeHidden();

    // A night later than today, on the same page: the views follow the clock.
    await page.goto("/today");
    await context.clock.setSystemTime(Date.now() + 86_400_000);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByRole("list", { name: "Tasks due today" }).getByRole("button", { name: `Open ${later}` })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("list", { name: "Tasks due today" }).getByRole("button", { name: `Open ${tonight}` })).toBeHidden();
    await expect(row(page, tonight)).toBeVisible();

    await context.clock.setSystemTime(Date.now());
    await back(page);
    const tasks = (await get(`projects/${project.id}/tasks`)) as { content: string; due_date: string }[];
    expect(tasks.filter((t) => t.content === bin)).toMatchObject([{ due_date: day() }]);
    const completed = (await get(`tasks/${sweep.id}`)) as unknown as { completed_at: string };
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date(completed.completed_at))).toBe(day(-1));
    await page.goto("/activity");
    await page.getByRole("tab", { name: "Completed" }).click();
    await expect(page.getByRole("main")).toContainText(sweep.content);
  });
});

test("shows the same lists in the same order, a board, a table, and says what needs the network (H2, H8, H11)", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "the same on a phone");
  const { project, post } = await prepare(page);
  const { id } = (await post("tasks", { content: "Contract", project_id: project.id, priority: 2 })) as Json;
  const { csrf_token } = await (await page.request.get("/api/v1/me")).json();
  const file = await page.request.post("/api/v1/attachments?name=quote.txt", {
    headers: { "X-CSRF-Token": csrf_token, "Content-Type": "text/plain" },
    data: Buffer.from("500 euros"),
  });
  expect(file.ok(), await file.text()).toBeTruthy();
  await post(`tasks/${id}/comments`, { content: "See the quote", attachment_ids: [(await file.json()).id] });
  for (let shift = 0; shift < 3; shift += 1) await post("tasks", { content: `Visit ${shift}`, project_id: project.id, due_date: day(shift), due_time: `1${shift}:00` });
  const seen = async (path: string, view?: string) => {
    await page.goto(path);
    if (view) {
      await page.getByRole("button", { name: view, exact: true }).click();
      await page.waitForTimeout(500); // refused, it would go back
      await expect(page.getByRole("button", { name: view, exact: true, pressed: true })).toBeVisible();
    }
    const names = page.getByRole("main").getByRole("button", { name: /^Open / });
    await expect(names.first()).toBeVisible();
    await page.waitForTimeout(500);
    return names.evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
  };
  const views = [[`/projects/${project.id}`], [`/projects/${project.id}`, "Board"], [`/projects/${project.id}`, "Table"], [`/projects/${project.id}`, "List"]] as const;
  const before = [];
  for (const [path, view] of views) before.push(await seen(path, view));
  await synced(page, () => page.goto(`/projects/${project.id}`));
  await context.setOffline(true);
  const after = [];
  for (const [path, view] of views) after.push(await seen(path, view));
  expect(after).toEqual(before);

  await row(page, "Contract").click();
  const panel = details(page);
  await expect(panel.getByText("quote.txt (9 B). Opening a file needs the network.")).toBeVisible();
  await context.setOffline(false);
  await expect(panel.getByRole("link", { name: /quote/ })).toBeVisible({ timeout: 20_000 });
});

test("adds pasted lines, sub-tasks and a reminder written without the network (M17, S5, S7, S9)", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "the same on a phone");
  const { project } = await prepare(page);
  const { get } = await elsewhere(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Add task" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add task" });
  await dialog.getByRole("textbox", { name: "Task" }).evaluate((box, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, "Party\n  Cake tomorrow");
  const both = page.getByRole("button", { name: "Add 2 tasks" });
  await both.click();
  await expect(both).toBeHidden();
  await expect(dialog).toBeHidden();
  await quickAdd(page, `Meeting tomorrow 14:00 !30min #${project.name}`);
  await page.goto("/waiting");
  const waiting = page.getByRole("list", { name: "Waiting tasks" });
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
  await waiting.getByRole("button", { name: "Edit Party" }).click();
  await waiting.getByRole("textbox", { name: "Task" }).fill("Party\n  Big cake tomorrow");
  await waiting.getByRole("button", { name: "Save" }).click();
  await expect(waiting.getByText("Big cake")).toBeVisible();
  await back(page);
  await expect(page.getByText("Nothing is waiting")).toBeVisible();

  const tasks = (await get(`projects/${project.id}/tasks`)) as { id: string; content: string; parent_id: string | null }[];
  const party = tasks.filter((t) => t.content === "Party");
  expect(party).toHaveLength(1);
  expect(tasks.filter((t) => t.parent_id)).toMatchObject([{ content: "Big cake", parent_id: party[0].id, due_date: day(1) }]);
  const meeting = tasks.find((t) => t.content === "Meeting")!;
  expect(meeting).toMatchObject({ due_date: day(1), due_time: "14:00:00" });
  expect(await get(`tasks/${meeting.id}/reminders`)).toMatchObject([{ minutes_before: 30 }]);
});

test("sends nothing twice when the network comes and goes, nor from two tabs (T1, T2, T4)", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "the same on a phone");
  test.setTimeout(90_000);
  const { project, post } = await prepare(page);
  const { get } = await elsewhere(page);
  for (const content of ["One", "Two", "Three"]) await post("tasks", { content, project_id: project.id });
  await synced(page, () => page.goto(`/projects/${project.id}`));
  const other = await context.newPage();
  await synced(other, () => other.goto(`/projects/${project.id}`));

  // A Wi-Fi without Internet: nothing answers, and nothing fails.
  const held: Route[] = [];
  await context.route("**/api/v1/**", (route) => void held.push(route));
  await page.getByRole("checkbox", { name: "Complete Tidy the garage" }).click();
  await expect(offline(page)).toBeVisible({ timeout: 15_000 });
  await expect(row(page, "Tidy the garage")).toBeHidden();
  await context.unroute("**/api/v1/**");
  for (const route of held) await route.abort().catch(() => undefined);
  await context.setOffline(true);

  await quickAdd(page, "Bread");
  await row(page, "One").click();
  await details(page).getByRole("textbox", { name: "Add a comment" }).fill("Only once");
  await details(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(details(page).getByText("Only once")).toBeVisible();
  await details(page).getByRole("button", { name: "Close" }).click();
  await rename(page, "Two", "Two changed");
  await other.bringToFront();
  await expect(row(other, "Two changed")).toBeVisible();
  await rename(other, "Three", "Three changed");

  // The server does the work, but its answer is lost twice.
  let lost = 0;
  await context.route("**/api/v1/offline/changes", async (route) => {
    if (lost++ >= 2) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await context.setOffline(false);
  await expect(offline(other)).toBeHidden({ timeout: 45_000 });
  await page.bringToFront();
  await expect(offline(page)).toBeHidden({ timeout: 45_000 });
  expect(lost).toBeGreaterThan(2);
  const tasks = (await get(`projects/${project.id}/tasks`)) as { id: string; content: string; comment_count: number }[];
  expect(tasks.map((t) => t.content).filter((t) => !t.startsWith("Call")).sort()).toEqual(["Bread", "One", "Three changed", "Two changed"]);
  expect(tasks.find((t) => t.content === "One")).toMatchObject({ comment_count: 1 });
  await expect(news(page)).toBeHidden();
});

test("drops on a project of the sidebar, and deletes a comment, without the network (M16, M18)", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "the sidebar is closed on phones");
  const { project, bank, post } = await prepare(page);
  const other = await post("projects", { name: unique("E2E bis") });
  for (const content of ["One", "Two", "Three"]) await post("tasks", { content, project_id: project.id });
  await synced(page, () => page.goto(`/projects/${project.id}?task=${bank.id}`));
  await expect(details(page).getByText("Ask for Anna")).toBeVisible();
  await context.setOffline(true);
  await details(page).getByRole("button", { name: "Delete comment" }).click();
  await expect(details(page).getByText("Ask for Anna")).toBeHidden();
  await details(page).getByRole("button", { name: "Close" }).click();
  await expect(details(page)).toBeHidden();

  const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: other.name });
  const drop = async (title: string) => {
    await link.scrollIntoViewIfNeeded();
    await page.getByLabel(`Move ${title}`, { exact: true }).hover();
    await page.mouse.down();
    const to = await centre(link);
    await page.mouse.move(to.x + 200, to.y, { steps: 5 });
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
  };
  await drop("One");
  await expect(page.getByText(`Task moved to ${other.name}`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "One")).toBeVisible();
  await row(page, "Two").click({ modifiers: ["Control"] });
  await row(page, "Three").click({ modifiers: ["Control"] });
  await drop("Three");
  await expect(page.getByText(`2 tasks moved to ${other.name}`)).toBeVisible();
  await expect(row(page, "Two")).toBeHidden();

  await back(page);
  const { get } = await elsewhere(page);
  expect(((await get(`projects/${other.id}/tasks`)) as { content: string }[]).map((t) => t.content).sort()).toEqual(["Three", "Two"]);
  expect(await get(`tasks/${bank.id}/comments`)).toEqual([]);
});

test("loses what was not sent only when asked to, and leaves nothing behind (D2, D5)", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "the same on a phone");
  const { project } = await prepare(page);
  await context.setOffline(true);
  await noticed(page);
  await quickAdd(page, "tomorrow"); // refused: a date alone is no task
  await back(page);
  await expect(news(page).getByText("could not be added")).toBeVisible();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("dialog", { name: "1 change is not sent" }).getByRole("button", { name: "Sign out and lose it" }).click();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();

  await context.setOffline(true);
  await page.goto("/today");
  await expect(page.locator("body")).toContainText(/\w/);
  await page.waitForTimeout(1000);
  await expect(page.getByRole("button", { name: /^Open / })).toHaveCount(0);
  await context.setOffline(false);
  await signIn(page);
  await page.goto(`/projects/${project.id}`);
  await expect(row(page, "Tidy the garage")).toBeVisible();
  await page.goto("/waiting");
  await expect(page.getByText("Nothing is waiting")).toBeVisible();
});

test("shows within a minute, without reloading, what Claude or another device does (E1, E2, E5, E6)", async ({ page, isMobile }) => {
  test.skip(isMobile, "the same on a phone");
  await page.clock.install();
  const { project, label, post } = await prepare(page);
  const { patch, post: act, get } = await elsewhere(page);
  const other = await post("projects", { name: unique("E2E bis") });
  const trip = await post("tasks", { content: "Trip", project_id: project.id });
  await post("tasks", { content: "Train", project_id: project.id, parent_id: trip.id });
  await synced(page, () => page.goto(`/projects/${project.id}`));
  /** Lets time pass; a jump made while the app is asking counts for nothing, hence several. */
  const later = (check: () => Promise<void>) =>
    expect(async () => {
      await page.clock.fastForward(31_000);
      await check();
    }).toPass({ timeout: 20_000 });
  const main = page.getByRole("main");

  const essay = await post("tasks", { content: "Essay", project_id: project.id });
  await patch(`tasks/${trip.id}`, { project_id: other.id });
  const tag = ((await get("labels")) as { id: string; name: string }[]).find((l) => l.name === label)!;
  await patch(`labels/${tag.id}`, { name: `${label}-new` });
  await later(() => expect(row(page, "Essay")).toBeVisible({ timeout: 2000 }));
  await expect(row(page, "Train")).toBeHidden();
  await expect(main.getByText(`${label}-new`).first()).toBeVisible();

  await patch(`tasks/${trip.id}`, { project_id: project.id });
  await act(`tasks/${essay.id}/complete`);
  await later(() => expect(row(page, "Essay")).toBeHidden({ timeout: 2000 }));
  await expect(row(page, "Train")).toBeVisible();
});
