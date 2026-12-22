import { expect, test } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

test("adds, renames, archives, restores and deletes a project", async ({ page }) => {
  await signIn(page);
  const name = unique("E2E proj");
  await page.goto("/inbox");

  await openMenu(page);
  await page.getByRole("button", { name: "Add project" }).click();
  const add = page.getByRole("dialog", { name: "Add project" });
  await add.getByRole("textbox", { name: "Name" }).fill(name);
  await add.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Edit project" }).click();
  const edit = page.getByRole("dialog", { name: "Edit project" });
  await edit.getByRole("textbox", { name: "Name" }).fill(`${name} renamed`);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: `${name} renamed` })).toBeVisible();

  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/);
  await openMenu(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: `${name} renamed` })).toHaveCount(0);
  await nav.getByRole("button", { name: "Archived projects" }).click();
  await page.getByRole("button", { name: `Restore ${name} renamed` }).click();
  await page.getByRole("dialog", { name: "Archived projects" }).getByRole("button", { name: "Close" }).click();
  await openMenu(page);
  await nav.getByRole("link", { name: `${name} renamed` }).click();

  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Delete project" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/inbox$/);
  await openMenu(page);
  await expect(nav.getByRole("link", { name: `${name} renamed` })).toHaveCount(0);
});
