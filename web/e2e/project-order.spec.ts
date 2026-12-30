import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("reorders and folds the projects of the sidebar, and remembers both", async ({ page, isMobile }) => {
  const csrf = await signIn(page);
  const headers = { "X-CSRF-Token": csrf };
  const create = async (data: object) => (await page.request.post("/api/v1/projects", { data, headers })).json();
  // Under a parent of its own: other tests add projects at the top level meanwhile.
  const parent = await create({ name: unique("E2E order") });
  for (const name of ["First", "Second", "Third"]) await create({ name, parent_id: parent.id });

  await page.goto("/inbox");
  await openMenu(page);
  const list = page.getByRole("list", { name: `Sub-projects of ${parent.name}` });
  await expect(list.getByRole("link")).toHaveText(["First", "Second", "Third"]);
  const handle = list.getByLabel("Move project Third");
  await handle.scrollIntoViewIfNeeded();
  const row = (await list.getByRole("listitem").first().boundingBox())!.height;

  if (isMobile) {
    await handle.focus();
    await page.keyboard.press("Space");
    await expect(page.getByText(/[Dd]raggable item/).first()).toBeAttached();
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(300);
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(300);
    await page.keyboard.press("Space");
  } else {
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - row, { steps: 5 });
    await page.mouse.move(x, y - 2 * row, { steps: 10 });
    await page.mouse.up();
  }
  await expect(list.getByRole("link")).toHaveText(["Third", "First", "Second"]);
  await expect(page.getByText("Project moved")).toBeVisible();

  await page.reload();
  await openMenu(page);
  await expect(list.getByRole("link")).toHaveText(["Third", "First", "Second"]);

  // Folded, and still folded after a reload.
  const arrow = page.getByRole("button", { name: `Sub-projects of ${parent.name}` });
  await arrow.click();
  await expect(list).toBeHidden();
  await page.reload();
  await openMenu(page);
  await expect(arrow).toHaveAttribute("aria-expanded", "false");
  await expect(list).toBeHidden();
  await arrow.click();
  await expect(list.getByRole("link")).toHaveCount(3);
});

test("moves a project one place per arrow press, next to unfolded sub-projects", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const create = async (data: object) => (await page.request.post("/api/v1/projects", { data, headers })).json();
  const parent = await create({ name: unique("E2E keys") });
  const tall = await create({ name: "Tall", parent_id: parent.id });
  for (const name of ["One", "Two", "Three"]) await create({ name, parent_id: tall.id });
  for (const name of ["Short", "Last"]) await create({ name, parent_id: parent.id });

  await page.goto("/inbox");
  await openMenu(page);
  const list = page.getByRole("list", { name: `Sub-projects of ${parent.name}` });
  const names = list.getByRole("link", { name: /^(Tall|Short|Last)$/ });

  const press = async (project: string, key: string) => {
    await list.getByLabel(`Move project ${project}`).focus();
    await page.keyboard.press("Space");
    await expect(list.getByLabel(`Move project ${project}`)).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(300);
    await page.keyboard.press(key);
    await page.waitForTimeout(300);
    await page.keyboard.press("Space");
  };
  await expect(names).toHaveText(["Tall", "Short", "Last"]);
  await press("Short", "ArrowUp");
  await expect(names).toHaveText(["Short", "Tall", "Last"]);
  await press("Short", "ArrowDown");
  await expect(names).toHaveText(["Tall", "Short", "Last"]);
  await press("Tall", "ArrowDown");
  await expect(names).toHaveText(["Short", "Tall", "Last"]);
  await press("Last", "ArrowUp");
  await expect(names).toHaveText(["Short", "Last", "Tall"]);
  await press("Last", "ArrowDown");
  await expect(names).toHaveText(["Short", "Tall", "Last"]);
});
