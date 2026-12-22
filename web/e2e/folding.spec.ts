import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("folds sub-tasks, remembers it, and unfolds for a task dropped in", async ({ page, isMobile }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E folding") });
  const trip = await post("tasks", { content: "Trip", project_id: project.id });
  for (const content of ["Train", "Hotel"]) await post("tasks", { content, project_id: project.id, parent_id: trip.id });
  await post("tasks", { content: "Bread", project_id: project.id });

  await page.goto(`/projects/${project.id}`);
  const rows = page.getByRole("list", { name: `${project.name} tasks` }).getByRole("listitem");
  await expect(rows).toHaveCount(4);
  await page.getByRole("button", { name: "Sub-tasks of Trip" }).click();
  await expect(rows).toHaveCount(2);
  await page.reload();
  await expect(rows).toHaveCount(2);
  if (isMobile) return; // Dragging below uses a mouse.

  const box = (await page.getByLabel("Move Bread").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 5 });
  await page.mouse.move(x + 40, y, { steps: 5 });
  await page.mouse.up();
  await expect(rows).toHaveText([/^Trip/, /^Train/, /^Hotel/, /^Bread/]);
  await expect
    .poll(async () => (await (await page.request.get(`/api/v1/projects/${project.id}/tasks`)).json()).find((t: { content: string }) => t.content === "Bread").parent_id)
    .toBe(trip.id);
});
