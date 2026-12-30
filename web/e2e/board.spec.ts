import { expect, test, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

async function boardProject(page: Page) {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E board") });
  const todo = await post("sections", { project_id: project.id, name: "To do" });
  await post("sections", { project_id: project.id, name: "Doing" });
  for (const content of ["Write", "Review"]) await post("tasks", { content, project_id: project.id, section_id: todo.id });
  return project;
}

test("moves cards between the columns of a board, and completes one", async ({ page, isMobile }) => {
  test.skip(isMobile, "drag with a mouse; touch drag uses a long press");
  const project = await boardProject(page);
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("switch", { name: "Show completed tasks" }).click();

  const cards = (column: string) => page.getByRole("list", { name: `${column} tasks`, exact: true }).getByRole("listitem");
  await expect(cards("To do")).toHaveText([/^WriteT-\d+$/, /^ReviewT-\d+$/]);
  const drag = async (card: string, column: string) => {
    const from = (await page.getByRole("listitem").filter({ hasText: card }).boundingBox())!;
    const to = (await page.getByRole("region", { name: column, exact: true }).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 });
    await expect(page.getByText(`${card} is over ${column}.`)).toBeAttached();
    await page.mouse.up();
  };

  await drag("Write", "Doing");
  await expect(page.getByText("Task moved")).toBeVisible();
  await expect(cards("Doing")).toHaveText([/^WriteT-\d+$/]);
  await drag("Review", "Completed");
  await expect(page.getByText("Task completed")).toBeVisible();
  await expect(cards("Completed")).toHaveText([/^ReviewT-\d+$/]);

  // Saved: the board and the columns are the same after a reload.
  await page.reload();
  await expect(cards("Doing")).toHaveText([/^WriteT-\d+$/]);
  await expect(cards("To do")).toHaveCount(0);

  // With the keyboard: Space, arrow, Space.
  await page.getByLabel("Move Write").focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Write is over Doing.")).toBeAttached();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText("Write is over To do.")).toBeAttached();
  await page.keyboard.press("Space");
  await expect(cards("To do")).toHaveText([/^WriteT-\d+$/]);
  await expect(cards("Doing")).toHaveCount(0);
});

test("a board scrolls column by column without widening the page", async ({ page }) => {
  const project = await boardProject(page);
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByRole("region", { name: "Doing" })).toBeAttached();
  const width = page.viewportSize()!.width;
  expect(await page.locator("html").evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(width);
});

test("shows a label as a board, by priority then by date, and hides a column", async ({ page, isMobile }) => {
  test.skip(isMobile, "drag with a mouse; touch drag uses a long press");
  const headers = { "X-CSRF-Token": await signIn(page) };
  // Wide enough for the four columns: the mouse cannot reach a card outside the window.
  await page.setViewportSize({ width: 1700, height: 800 });
  const label = unique("board").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await page.request.post("/api/v1/tasks", { data: { content: "Pay the invoice", labels: [label] }, headers });
  expect(response.ok()).toBe(true);
  await page.goto(`/labels/${label}`);
  await page.getByRole("button", { name: "Board", exact: true }).click();

  const cards = (column: string) => page.getByRole("list", { name: `${column} tasks`, exact: true }).getByRole("listitem");
  await expect(cards("Priority 4 (none)")).toHaveCount(1);
  const from = (await cards("Priority 4 (none)").boundingBox())!;
  const to = (await page.getByRole("region", { name: "Priority 2", exact: true }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 });
  await expect(page.getByText("Pay the invoice is over Priority 2.")).toBeAttached();
  await page.mouse.up();
  await expect(page.getByText("Task moved")).toBeVisible();
  await expect(cards("Priority 2")).toHaveCount(1);

  await page.getByRole("button", { name: "Actions for column Priority 1" }).click();
  await page.getByRole("menuitem", { name: "Hide column" }).click();
  await page.reload();
  await expect(cards("Priority 2")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Priority 1", exact: true })).toHaveCount(0);

  await page.getByRole("combobox", { name: "Columns" }).click();
  await page.getByRole("option", { name: "Date" }).click();
  await expect(cards("No date")).toHaveCount(1);
});
