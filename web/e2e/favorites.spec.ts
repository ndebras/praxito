import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("a favorite project, filter and label show at the top of the menu", async ({ page }) => {
  const csrf = await signIn(page);
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1/${path}`, { data, headers: { "X-CSRF-Token": csrf } });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const name = unique("Fav");
  const label = name.replaceAll(" ", "-");
  const project = await post("projects", { name: `${name} project`, icon: "🌱", description: "Line one\nLine two" });
  const filter = await post("filters", { name: `${name} filter`, query: "p1" });
  await post("labels", { name: label });
  const favorites = page.getByRole("navigation", { name: "Main" }).getByRole("list", { name: "Favorites" });

  for (const [path, kind, shown] of [
    [`/projects/${project.id}`, "Project", `${name} project`],
    [`/filters/${filter.id}`, "Filter", `${name} filter`],
    [`/labels/${label}`, "Label", label],
  ]) {
    await page.goto(path);
    await page.getByRole("button", { name: `${kind} actions` }).click();
    await page.getByRole("menuitem", { name: "Add to favorites" }).click();
    await openMenu(page);
    await expect(favorites.getByRole("link", { name: shown })).toBeVisible();
  }
  await favorites.getByRole("link", { name: `${name} project` }).click();
  await expect(page.getByText("Line one")).toBeVisible();

  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Remove from favorites" }).click();
  await openMenu(page);
  await expect(favorites.getByRole("link", { name: `${name} filter` })).toBeVisible();
  await expect(favorites.getByRole("link", { name: `${name} project` })).toHaveCount(0);
});
