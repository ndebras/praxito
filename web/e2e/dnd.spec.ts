import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

async function drag(page: Page, handle: Locator, dx: number, dy: number) {
  const box = await handle.boundingBox();
  if (!box) throw new Error("handle not visible");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  await page.mouse.up();
}

test("reorders and nests tasks by drag and drop", async ({ page, isMobile }) => {
  test.skip(isMobile, "drag with a mouse; touch drag uses a long press");
  const csrf = await signIn(page);
  const headers = { "X-CSRF-Token": csrf };
  const project = await (await page.request.post("/api/v1/projects", { data: { name: unique("E2E dnd") }, headers })).json();
  for (const content of ["First", "Second"]) {
    await page.request.post("/api/v1/tasks", { data: { content, project_id: project.id }, headers });
  }

  await page.goto(`/projects/${project.id}`);
  const list = page.getByRole("list", { name: `${project.name} tasks` });
  await expect(list.getByRole("listitem")).toHaveText([/^FirstT-\d+$/, /^SecondT-\d+$/]);
  const rowHeight = (await list.getByRole("listitem").first().boundingBox())!.height;

  // Second above First.
  await drag(page, list.getByLabel("Move Second"), 0, -rowHeight);
  await expect(list.getByRole("listitem")).toHaveText([/^SecondT-\d+$/, /^FirstT-\d+$/]);

  // First to the right: a sub-task of Second.
  await drag(page, list.getByLabel("Move First"), 40, 0);
  await expect
    .poll(async () => {
      const tasks = await (await page.request.get(`/api/v1/projects/${project.id}/tasks`)).json();
      const second = tasks.find((t: { content: string }) => t.content === "Second");
      return tasks.find((t: { content: string }) => t.content === "First").parent_id === second.id;
    })
    .toBe(true);
});
