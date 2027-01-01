import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

test.skip(({ isMobile }) => !isMobile, "a long press needs a touch screen");

/** A finger held on an element, after moving by `dy`. */
async function hold(page: Page, on: Locator, dy = 0) {
  await expect(on).toBeVisible();
  const box = (await on.boundingBox())!;
  const x = box.x + 80;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  const send = (type: string, points: object[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points } as never);
  await send("touchStart", [{ x, y }]);
  for (let i = 1; dy && i <= 5; i += 1) await send("touchMove", [{ x, y: y + (dy * i) / 5 }]);
  await page.waitForTimeout(800);
  await send("touchEnd", []);
  await touch.detach();
}

test("a long press starts the selection and extends it, in a list, a board and a table", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E press") });
  for (const content of ["One", "Two", "Three", "Four"]) await post("tasks", { content, project_id: project.id });
  await page.goto(`/projects/${project.id}`);
  const row = (name: string) => page.getByRole("button", { name: `Open ${name}` });
  const selected = page.getByRole("status", { name: /selected$/ });
  const stop = page.getByRole("button", { name: "Stop selecting" });
  const panel = page.getByRole("dialog", { name: "Task details" });

  // A finger that moves first scrolls or swipes: it selects nothing.
  await hold(page, row("Two"), 60);
  await expect(selected).toBeHidden();

  await hold(page, row("One"));
  await expect(selected).toHaveText("1");
  await hold(page, row("Three"));
  await expect(selected).toHaveText("3");
  await row("Two").tap();
  await expect(selected).toHaveText("2");
  await expect(panel).toBeHidden();
  await stop.click();

  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByRole("group", { name: project.name })).toBeVisible(); // no longer the list
  await hold(page, row("Two"));
  await expect(selected).toHaveText("1");
  await expect(panel).toBeHidden();
  await stop.click();

  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await hold(page, row("Two"));
  await expect(selected).toHaveText("1");
  await expect(panel).toBeHidden();
});
