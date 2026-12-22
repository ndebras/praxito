import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("adds a section, files a task in it with quick add, then undoes a completion", async ({ page }) => {
  const csrf = await signIn(page);
  const created = await page.request.post("/api/v1/projects", { data: { name: unique("E2E sections") }, headers: { "X-CSRF-Token": csrf } });
  const project = await created.json();

  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Add section" }).click();
  await page.getByRole("textbox", { name: "Add section" }).fill("Errands");
  await page.getByRole("textbox", { name: "Add section" }).press("Enter");
  const section = page.getByRole("region", { name: "Errands" });
  await expect(section.getByRole("heading", { name: "Errands" })).toBeVisible();

  await section.getByRole("button", { name: "Add task" }).click();
  await section.getByRole("textbox", { name: "Add task" }).fill("Buy stamps p1");
  await section.getByRole("textbox", { name: "Add task" }).press("Enter");
  const list = section.getByRole("list", { name: "Errands tasks" });
  await expect(list.getByText("Buy stamps")).toBeVisible();

  await list.getByRole("checkbox", { name: "Complete Buy stamps" }).click();
  await expect(page.getByText("Task completed")).toBeVisible();
  await expect(list).toBeHidden();
  await page.keyboard.press("Control+z");
  await expect(section.getByRole("list", { name: "Errands tasks" }).getByText("Buy stamps")).toBeVisible();
});

for (const place of ["project", "inbox"]) {
  test(`archives a section of the ${place}, takes it back, then restores it from the menu`, async ({ page }) => {
    const headers = { "X-CSRF-Token": await signIn(page) };
    const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
    const inInbox = place === "inbox";
    const project = inInbox
      ? (await (await page.request.get("/api/v1/projects")).json()).find((p: { is_inbox: boolean }) => p.is_inbox)
      : await post("projects", { name: unique("E2E archive") });
    const name = unique("Later");
    const section = await post("sections", { project_id: project.id, name });
    await post("tasks", { content: `Paint for ${name}`, project_id: project.id, section_id: section.id });

    await page.goto(inInbox ? "/inbox" : `/projects/${project.id}`);
    const shown = page.getByRole("region", { name });
    const archive = async () => {
      await shown.getByRole("button", { name: `Actions for section ${name}` }).click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      await expect(page.getByText("Section archived")).toBeVisible();
      await expect(shown).toHaveCount(0);
      await expect(page.getByText(`Paint for ${name}`)).toHaveCount(0);
    };
    await archive();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(shown.getByText(`Paint for ${name}`)).toBeVisible();

    await archive();
    await page.getByRole("button", { name: inInbox ? "Inbox actions" : "Project actions" }).click();
    await page.getByRole("menuitem", { name: "Archived sections" }).click();
    const dialog = page.getByRole("dialog", { name: "Archived sections" });
    await dialog.getByRole("button", { name: `Restore ${name}` }).click();
    if (!inInbox) await expect(dialog.getByText("No archived section.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(shown.getByText(`Paint for ${name}`)).toBeVisible();
    await page.request.delete(`/api/v1/sections/${section.id}`, { headers });
  });
}
