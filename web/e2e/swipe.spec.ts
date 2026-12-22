import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

test.skip(({ isMobile }) => !isMobile, "swipes need a touch screen");

/** Real touches, so that the browser decides between a scroll and a swipe as on a phone. */
async function swipe(page: Page, on: Locator, dx: number, dy = 0, fromX?: number) {
  const box = (await on.boundingBox())!;
  const x = fromX ?? box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  const send = (type: string, points: object[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points } as never);
  await send("touchStart", [{ x, y }]);
  for (let i = 1; i <= 10; i += 1) await send("touchMove", [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }]);
  await send("touchEnd", []);
  await touch.detach();
}

async function setUp(page: Page) {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E swipe") });
  const other = await post("projects", { name: unique("E2E other") });
  const trip = await post("tasks", { content: "Trip", project_id: project.id });
  await post("tasks", { content: "Train", project_id: project.id, parent_id: trip.id });
  await post("tasks", { content: "Bread", project_id: project.id });
  const names = async (id: string) => ((await (await page.request.get(`/api/v1/projects/${id}/tasks`)).json()) as { content: string }[]).map((t) => t.content);
  await page.goto(`/projects/${project.id}`);
  const row = (name: string) => page.getByRole("button", { name: `Open ${name}` });
  await expect(row("Bread")).toBeVisible();
  return { project, other, names, row };
}

test("completes to the right and moves to the left, with Undo", async ({ page }) => {
  const { project, other, names, row } = await setUp(page);
  const panel = page.getByRole("dialog", { name: "Task details" });

  await swipe(page, row("Bread"), 140);
  await expect(page.getByText("Task completed")).toBeVisible();
  await expect(row("Bread")).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Bread")).toBeVisible();

  await swipe(page, row("Trip"), -140);
  const choice = page.getByRole("dialog", { name: "Move “Trip” to" });
  await expect(choice.getByRole("menuitem", { name: project.name })).toBeDisabled();
  await choice.getByRole("menuitem", { name: other.name }).click();
  await expect(page.getByText(`Task moved to ${other.name}`)).toBeVisible();
  expect(await names(other.id)).toEqual(["Trip", "Train"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Train")).toBeVisible();
  expect(await names(other.id)).toEqual([]);
  await expect(panel).toBeHidden();
});

test("a short swipe, a scroll or the edge of the screen does nothing", async ({ page }) => {
  const { project, names, row } = await setUp(page);
  await swipe(page, row("Bread"), 50);
  await swipe(page, row("Bread"), 60, 120);
  await swipe(page, row("Bread"), 200, 0, 10);
  await swipe(page, page.getByLabel("Move Bread"), 140);
  await page.waitForTimeout(500);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Task completed")).toHaveCount(0);
  expect((await names(project.id)).sort()).toEqual(["Bread", "Train", "Trip"]);
  // A tap still opens the task.
  // The browser itself sometimes drops the tap that follows these fast touches, gestures off too.
  await expect(async () => {
    await row("Bread").tap();
    await expect(page.getByRole("dialog", { name: "Task details" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
});

test("each side can be changed in the settings", async ({ page }) => {
  const { project, row } = await setUp(page);
  await page.goto("/settings");
  for (const [side, action] of [["right", "No gesture"], ["left", "Reschedule"]]) {
    await page.getByRole("combobox", { name: `Swipe to the ${side}` }).click();
    await page.getByRole("option", { name: action }).click();
  }
  await page.goto(`/projects/${project.id}`);
  await swipe(page, row("Bread"), 140);
  await swipe(page, row("Bread"), -140);
  await page.getByRole("dialog", { name: "Reschedule “Bread”" }).getByRole("menuitem", { name: /Tomorrow/ }).click();
  await expect(page.getByText("Task rescheduled")).toBeVisible();
  await expect(page.getByText("Task completed")).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: "Bread" })).toContainText("Tomorrow");
});
