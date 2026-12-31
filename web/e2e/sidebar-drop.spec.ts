import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

async function setUp(page: Page) {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const from = await post("projects", { name: unique("E2E from") });
  const to = await post("projects", { name: unique("E2E to") });
  const names = async (id: string) =>
    ((await (await page.request.get(`/api/v1/projects/${id}/tasks`)).json()) as { content: string }[]).map((t) => t.content).sort();
  return { post, from, to, names };
}

/** Drags with the mouse onto a link of the sidebar, and stays there. */
async function dragOnto(page: Page, handle: Locator, link: Locator) {
  await link.scrollIntoViewIfNeeded();
  await handle.hover();
  await page.mouse.down();
  const box = (await link.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x + 200, y, { steps: 5 });
  await page.mouse.move(x, y, { steps: 5 });
}

test.beforeEach(({ isMobile }) => test.skip(isMobile, "the sidebar is closed on phones"));

test("drops a task of a list, with its sub-tasks, on a project of the sidebar", async ({ page }) => {
  const { post, from, to, names } = await setUp(page);
  const trip = await post("tasks", { content: "Trip", project_id: from.id });
  await post("tasks", { content: "Train", project_id: from.id, parent_id: trip.id });
  await post("tasks", { content: "Bread", project_id: from.id });
  await page.goto(`/projects/${from.id}`);
  const nav = page.getByRole("navigation", { name: "Main" });

  // Released on the sidebar but not on another project, nothing changes.
  await dragOnto(page, page.getByLabel("Move Bread"), nav.getByRole("link", { name: from.name }));
  await expect(page.getByTestId("dragged-task")).toHaveText("Bread");
  await page.mouse.up();
  await expect(page.getByTestId("dragged-task")).toBeHidden();
  const rows = page.getByRole("list", { name: `${from.name} tasks` }).getByRole("listitem");
  await expect(rows).toHaveText([/^Trip/, /^Train/, /^Bread/]);

  // Escape gives up.
  const link = nav.getByRole("link", { name: to.name });
  await dragOnto(page, page.getByLabel("Move Trip"), link);
  await expect(link).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dragged-task")).toBeHidden();
  await page.mouse.up();
  expect(await names(to.id)).toEqual([]);

  await dragOnto(page, page.getByLabel("Move Trip"), link);
  await page.mouse.up();
  await expect(page.getByText(`Task moved to ${to.name}`)).toBeVisible();
  await expect(rows).toHaveText([/^Bread/]);
  await expect(page).toHaveURL(new RegExp(from.id));
  expect(await names(to.id)).toEqual(["Train", "Trip"]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveText([/^Trip/, /^Train/, /^Bread/]);
  expect(await names(to.id)).toEqual([]);
});

test("drops a card of a board, and a task of a dated view, on a project", async ({ page }) => {
  const { post, from, to, names } = await setUp(page);
  await post("sections", { project_id: from.id, name: "Doing" });
  await post("tasks", { content: "Card", project_id: from.id });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const title = unique("Dated");
  const dated = await post("tasks", { content: title, project_id: from.id, due_date: today });
  const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: to.name });

  await page.goto(`/projects/${from.id}`);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await dragOnto(page, page.getByRole("listitem").filter({ hasText: "Card" }), link);
  await page.mouse.up();
  await expect(page.getByText(`Task moved to ${to.name}`)).toBeVisible();
  await expect.poll(() => names(to.id)).toEqual(["Card"]);

  await page.goto("/today");
  await page.getByRole("listitem").filter({ hasText: title }).hover();
  await dragOnto(page, page.getByTestId(`drag-${dated.id}`), link);
  await expect(page.getByTestId("dragged-task")).toHaveText(title);
  await page.mouse.up();
  await expect.poll(() => names(to.id)).toEqual(["Card", title].sort());
  await expect(page.getByRole("listitem").filter({ hasText: title })).toContainText(to.name);
});

test("drops the whole selection on a project, from a list and from a board", async ({ page }) => {
  const { post, from, to, names } = await setUp(page);
  for (const content of ["One", "Two", "Three", "Four"]) await post("tasks", { content, project_id: from.id });
  await page.goto(`/projects/${from.id}`);
  const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: to.name });
  const selected = page.getByRole("status", { name: /selected$/ });

  // Ctrl+click starts the selection, Shift+click extends it.
  await page.getByRole("button", { name: "Open One" }).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "Open Three" }).click({ modifiers: ["Shift"] });
  await expect(selected).toHaveText("3");
  await expect(page.getByLabel("Move Four")).toHaveCount(0);

  // Dropped in the list, nothing changes and the selection stays.
  await page.getByLabel("Move Three").hover();
  await page.mouse.down();
  await page.mouse.move(700, 200, { steps: 5 });
  await expect(page.getByTestId("dragged-task")).toHaveText("3 tasks");
  await page.mouse.up();
  await expect(selected).toHaveText("3");
  expect(await names(from.id)).toHaveLength(4);

  await dragOnto(page, page.getByLabel("Move Two"), link);
  await page.mouse.up();
  await expect(page.getByText(`3 tasks moved to ${to.name}`)).toBeVisible();
  await expect(selected).toBeHidden();
  expect(await names(to.id)).toEqual(["One", "Three", "Two"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /^Open/ })).toHaveCount(4);

  await page.getByRole("button", { name: "Board", exact: true }).click();
  for (const name of ["Two", "Four"]) await page.getByRole("button", { name: `Open ${name}` }).click({ modifiers: ["Control"] });
  await dragOnto(page, page.getByRole("listitem").filter({ hasText: "Four" }), link);
  await page.mouse.up();
  await expect(page.getByText(`2 tasks moved to ${to.name}`)).toBeVisible();
  expect(await names(to.id)).toEqual(["Four", "Two"]);
});
