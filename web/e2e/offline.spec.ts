/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

/** Signs in, adds a project with tasks, and lets the app take its copy. */
async function prepare(page: Page) {
  const csrf = await signIn(page);
  const headers = { "X-CSRF-Token": csrf };
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1/${path}`, { data, headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const name = unique("E2E offline");
  const label = name.replaceAll(" ", "-").toLowerCase();
  const project = await post("projects", { name });
  const bank = await post("tasks", { content: `Call the bank ${label}`, description: "About the loan", project_id: project.id, labels: [label], due_date: "2020-01-01" });
  await post(`tasks/${bank.id}/comments`, { content: "Ask for Anna" });
  await post("tasks", { content: "Tidy the garage", project_id: project.id });
  const filter = await post("filters", { name, query: `@${label} & overdue` });
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByText("Tidy the garage")).toBeVisible();
  await page.evaluate("navigator.serviceWorker.ready");
  await expect.poll(() => kept(page, filter.query)).toBe(true);
  return { project, bank, label, filter, post };
}

/** Whether the result of a filter is on the device: it comes last. */
const kept = (page: Page, query: string) =>
  page.evaluate(
    (key) =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open("praxito");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const count = request.result.transaction("result").objectStore("result").count(key);
          count.onsuccess = () => (request.result.close(), resolve(count.result > 0));
        };
      }),
    query,
  );

test("opens without the network, and shows the same tasks", async ({ page, context }) => {
  const { project, label, filter } = await prepare(page);
  const main = page.getByRole("main");
  const bank = main.getByText(`Call the bank ${label}`);
  await context.setOffline(true);

  // Closed, then opened again.
  await page.goto("/today");
  await expect(page.getByRole("status").filter({ hasText: "Offline. Tasks as of" })).toBeVisible();
  await expect(bank).toBeVisible();

  await page.goto(`/projects/${project.id}`);
  await expect(main.getByText("Tidy the garage")).toBeVisible();
  await bank.click();
  const panel = page.getByRole("dialog", { name: "Task details" });
  await expect(panel.getByText("About the loan")).toBeVisible();
  await expect(panel.getByText("Ask for Anna")).toBeVisible();
  await expect(panel.getByText("Reminders need the network")).toBeVisible();

  await page.goto(`/labels/${label}`);
  await expect(bank).toBeVisible();
  await page.goto(`/filters/${filter.id}`);
  await expect(main.getByText(/Last known result, from \d\d:\d\d/)).toBeVisible();
  await expect(bank).toBeVisible();
  await page.goto(`/search?q=${label}`);
  await expect(bank).toBeVisible();

  for (const path of ["calendar", "productivity", "activity", "trash"]) {
    await page.goto(`/${path}`);
    await expect(main.getByText(/You are offline\. .* the network\./)).toBeVisible();
  }
  await page.goto("/settings");
  await expect(main.getByText("Most settings need the network")).toBeVisible();

  await openMenu(page);
  await page.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Never saved");
  await page.getByRole("dialog").getByRole("button", { name: /^(Add|Create|Save)/ }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("This needs the network");
});

test("notices that the network is gone, then back", async ({ page, context }) => {
  const { project, post } = await prepare(page);
  const main = page.getByRole("main");
  const banner = page.getByRole("status").filter({ hasText: "Offline. Tasks as of" });
  await context.setOffline(true);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(banner).toBeVisible();
  await expect(main.getByText("Tidy the garage")).toBeVisible();

  await post("tasks", { content: "Added meanwhile", project_id: project.id });
  await context.setOffline(false);
  await expect(banner).toBeHidden({ timeout: 15_000 });
  await expect(main.getByText("Added meanwhile")).toBeVisible();
});

test("changes tasks without the network, and sends them once it is back", async ({ page, context }) => {
  const { project, bank, label, post } = await prepare(page);
  const plants = await post("tasks", { content: "Water the plants", project_id: project.id, due_date: "2020-01-01", recurrence_rule: "FREQ=DAILY", recurrence_text: "every day" });
  const main = page.getByRole("main");
  const panel = page.getByRole("dialog", { name: "Task details" });
  await page.reload();
  await expect(main.getByText("Water the plants")).toBeVisible();
  // Another tab of the same browser: it shows and sends the same changes.
  const other = await context.newPage();
  await other.goto(`/projects/${project.id}`);
  await expect(other.getByText("Tidy the garage")).toBeVisible();
  await context.setOffline(true);

  await main.getByRole("checkbox", { name: "Complete Tidy the garage" }).click();
  await expect(main.getByText("Tidy the garage")).toBeHidden();
  await expect(page.getByText("1 change to send.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(main.getByText("Tidy the garage")).toBeVisible();
  await expect(page.getByText("to send.")).toBeHidden();

  await main.getByRole("checkbox", { name: "Complete Water the plants" }).click();
  await expect(page.getByText("Its next date comes once online")).toBeVisible();
  await main.getByText(`Call the bank ${label}`).click();
  await panel.getByRole("textbox", { name: "Title" }).fill(`Call Anna ${label} tomorrow p1`);
  await panel.getByRole("textbox", { name: "Add a comment" }).fill("She is back on Monday");
  await panel.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(panel.getByText("She is back on Monday")).toBeVisible();
  await expect(panel.getByText("Not sent yet")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(main.getByText(`Call Anna ${label} tomorrow p1`)).toBeVisible();
  await expect(other.getByText(`Call Anna ${label} tomorrow p1`)).toBeVisible();

  // Opened again before the network is back: nothing is lost.
  await page.reload();
  await expect(page.getByText("3 changes to send.")).toBeVisible();
  await expect(main.getByText(`Call Anna ${label} tomorrow p1`)).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText("Offline. Tasks as of")).toBeHidden({ timeout: 15_000 });
  await expect(main.getByText(`Call Anna ${label} tomorrow p1`)).toBeHidden();
  await expect(main.getByText(`Call Anna ${label}`)).toBeVisible();
  await expect(main.getByText("Tomorrow").first()).toBeVisible();
  await expect(main.getByText("Water the plants")).toBeVisible();
  await expect(other.getByText(`Call Anna ${label} tomorrow p1`)).toBeHidden({ timeout: 15_000 });
  const get = async (path: string) => (await page.request.get(`/api/v1/${path}`)).json();
  expect(await get(`tasks/${bank.id}`)).toMatchObject({ content: `Call Anna ${label}`, priority: 1, comment_count: 2 });
  expect((await get(`tasks/${plants.id}`)).due_date > "2020-01-01").toBe(true);
  await expect(page.getByRole("region", { name: "Changes made offline" })).toBeHidden();
});

test("brings back a task changed offline and deleted elsewhere, and says so", async ({ page, context }) => {
  const { bank, label } = await prepare(page);
  const main = page.getByRole("main");
  const panel = page.getByRole("dialog", { name: "Task details" });
  await context.setOffline(true);
  await main.getByText(`Call the bank ${label}`).click();
  await panel.getByRole("combobox", { name: "Priority" }).click();
  await page.getByRole("option", { name: "P2" }).click();
  await expect(panel.getByText("Not sent yet")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();

  const { csrf_token } = await (await page.request.get("/api/v1/me")).json();
  expect((await page.request.delete(`/api/v1/tasks/${bank.id}`, { headers: { "X-CSRF-Token": csrf_token } })).ok()).toBeTruthy();
  await context.setOffline(false);
  const news = page.getByRole("region", { name: "Changes made offline" });
  await expect(news.getByText("was deleted elsewhere. As you changed it offline, it is back.")).toBeVisible({ timeout: 15_000 });
  await expect(main.getByRole("button", { name: `Open Call the bank ${label}` })).toBeVisible();
  await page.reload();
  await news.getByRole("button", { name: "Close this message" }).click();
  await expect(news).toBeHidden();
  await page.reload();
  await expect(main.getByText(`Call the bank ${label}`)).toBeVisible();
  await expect(news).toBeHidden();
});

test("keeps what is added without the network in Waiting, then adds it", async ({ page, context }) => {
  const { project, label } = await prepare(page);
  const main = page.getByRole("main");
  const add = async (text: string) => {
    await page.getByRole("button", { name: "Add task" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add task" });
    await dialog.getByRole("textbox", { name: "Task" }).fill(text);
    await expect(dialog.getByText("Your sentence is kept in Waiting")).toBeVisible();
    await dialog.getByRole("button", { name: "Add task" }).click();
    await expect(dialog).toBeHidden();
  };
  await context.setOffline(true);
  await add(`Buy batteries ${label} tomorrow p2`);
  await add("Typed by mistake");
  await add("tomorrow");
  // A page shared from Android (SAI-08).
  await page.goto(`/add?title=Recipe-${label}&url=https%3A%2F%2Fexample.org%2F`);
  await page.getByRole("dialog", { name: "Add task" }).getByRole("button", { name: "Add task" }).click();
  await page.getByRole("button", { name: "Show" }).click();
  await expect(main.getByRole("heading", { name: "Waiting" })).toBeVisible();
  const waiting = main.getByRole("list", { name: "Waiting tasks" });
  await expect(waiting.getByRole("listitem")).toHaveCount(4);
  await expect(waiting.getByText(`Written Today, in ${project.name}`)).toHaveCount(3);

  await waiting.getByRole("button", { name: "Delete Typed by mistake" }).click();
  await waiting.getByRole("button", { name: /^Edit Buy batteries/ }).click();
  await waiting.getByRole("textbox", { name: "Task" }).fill(`Buy six batteries ${label} tomorrow p2`);
  await waiting.getByRole("button", { name: "Save" }).click();
  await expect(waiting.getByRole("listitem")).toHaveCount(3);
  // Shown once it is kept: a page reloaded before that would show the former sentence.
  await expect(waiting.getByText("Buy six batteries")).toBeVisible();
  await page.reload();
  await expect(waiting.getByText("Buy six batteries")).toBeVisible();

  await context.setOffline(false);
  // A date alone is no task: it stays, with the reason.
  await expect(waiting.getByText("Not added:")).toBeVisible({ timeout: 15_000 });
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  await waiting.getByRole("button", { name: "Edit tomorrow" }).click();
  await waiting.getByRole("textbox", { name: "Task" }).fill(`Sweep ${label} tomorrow`);
  await waiting.getByRole("textbox", { name: "Task" }).press("Enter");
  await expect(main.getByText("Nothing is waiting")).toBeVisible({ timeout: 15_000 });
  await page.goto(`/projects/${project.id}`);
  await expect(main.getByRole("button", { name: `Open Buy six batteries ${label}` })).toContainText("Tomorrow");
  await expect(main.getByRole("button", { name: `Open Sweep ${label}` })).toContainText("Tomorrow");
  await expect(main.getByText("Typed by mistake")).toBeHidden();
  await page.goto(`/search?q=Recipe-${label}`);
  await expect(main.getByRole("button", { name: `Open Recipe-${label}` })).toHaveCount(1);
});

test("keeps what is not sent when the session ends, and warns before signing out", async ({ page, context }) => {
  const { label } = await prepare(page);
  const main = page.getByRole("main");
  const complete = (title: string) => main.getByRole("checkbox", { name: `Complete ${title}` }).click();
  await context.setOffline(true);
  await complete("Tidy the garage");
  await expect(page.getByText("1 change to send.")).toBeVisible();

  await context.clearCookies({ name: /praxis|session/ });
  await context.setOffline(false);
  await expect(page.getByText("1 change made without the network is kept on this device")).toBeVisible({ timeout: 15_000 });
  await signIn(page);
  await page.reload();
  await expect(main.getByText(`Call the bank ${label}`)).toBeVisible();
  await expect(main.getByText("Tidy the garage")).toBeHidden();
  await expect(page.getByText("to send.")).toBeHidden();

  await context.setOffline(true);
  await complete(`Call the bank ${label}`);
  await expect(page.getByText("1 change to send.")).toBeVisible();
  await page.goto("/settings");
  const ask = page.getByRole("dialog", { name: "1 change is not sent" });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(ask.getByText("You are offline.")).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  // A server that fails once does not lose anything: it is sent the next time.
  let refusals = 0;
  await page.route("**/api/v1/offline/changes", (route) => (refusals++ === 0 ? route.fulfill({ status: 500 }) : route.continue()));
  await context.setOffline(false);
  await expect(page.getByText("Offline. Tasks as of")).toBeHidden({ timeout: 20_000 });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();
});

test("drags, changes a selection, deletes and edits comments without the network", async ({ page, context, isMobile }) => {
  test.skip(isMobile, "drag with a mouse");
  const { project, label, bank, post } = await prepare(page);
  const garage = (await (await page.request.get(`/api/v1/projects/${project.id}/tasks`)).json())[1];
  const wrong = await post("tasks", { content: "Wrong", project_id: project.id });
  const last = await post("tasks", { content: "Last", project_id: project.id });
  const section = await post("sections", { name: "Later", project_id: project.id });
  const synced = page.waitForResponse((r) => r.url().includes("/api/v1/sync") && r.ok());
  await page.goto(`/projects/${project.id}?task=${bank.id}`);
  const main = page.getByRole("main");
  const panel = page.getByRole("dialog", { name: "Task details" });
  await expect(panel.getByText("Ask for Anna")).toBeVisible();
  await synced;
  await context.setOffline(true);

  await panel.getByRole("button", { name: "Edit comment" }).click();
  await panel.getByRole("textbox", { name: "Edit comment" }).fill("Ask for Bob");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByText("Ask for Bob")).toBeVisible();
  await panel.getByRole("combobox", { name: "Section" }).click();
  await page.getByRole("option", { name: "Later" }).click();
  await expect(panel.getByRole("combobox", { name: "Section" })).toHaveText("Later");
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden(); // it covers the page until then

  const box = async (name: string) => (await main.getByLabel(name).boundingBox())!;
  const [from, to] = [await box("Move Last"), await box("Move Tidy the garage")];
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(x, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  const titles = main.getByRole("list", { name: `${project.name} tasks` }).getByRole("listitem");
  await expect(titles.first()).toContainText("Last");

  await page.getByRole("button", { name: "Select" }).click();
  await page.getByRole("checkbox", { name: "Select Last" }).click();
  await page.getByRole("button", { name: "Open Tidy the garage" }).click();
  const bar = page.getByRole("toolbar", { name: "Bulk actions" });
  await bar.getByRole("button", { name: "Priority" }).click();
  await page.getByRole("menuitem", { name: "P1" }).click();
  await expect(page.getByText("2 tasks updated")).toBeVisible();
  await main.getByRole("button", { name: "Open Wrong" }).click();
  await panel.getByRole("button", { name: "Delete task" }).click();
  await expect(main.getByText("Wrong")).toBeHidden();

  await context.setOffline(false);
  await expect(page.getByText("Offline. Tasks as of")).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Changes made offline" })).toBeHidden();
  const tasks = (await (await page.request.get(`/api/v1/projects/${project.id}/tasks`)).json()) as { id: string; priority: number; section_id: string | null }[];
  expect(tasks.filter((t) => !t.section_id).map((t) => [t.id, t.priority])).toEqual([
    [last.id, 1],
    [garage.id, 1],
  ]);
  expect(tasks.find((t) => t.id === bank.id)?.section_id).toBe(section.id);
  expect(tasks.some((t) => t.id === wrong.id)).toBe(false);
  expect(await (await page.request.get(`/api/v1/tasks/${bank.id}/comments`)).json()).toMatchObject([{ content: "Ask for Bob" }]);
  await expect(main.getByText(`Call the bank ${label}`)).toBeVisible();
});
