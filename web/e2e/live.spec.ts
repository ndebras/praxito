/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("shows what changes elsewhere without reloading, and keeps what is being typed", async ({ page }) => {
  const csrf = await signIn(page);
  const headers = { "X-CSRF-Token": csrf };
  const project = await (await page.request.post("/api/v1/projects", { data: { name: unique("E2E live") }, headers })).json();
  const first = await (await page.request.post("/api/v1/tasks", { data: { content: "First", project_id: project.id }, headers })).json();
  /** As when the app comes back to the front. */
  const back = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  const synced = page.waitForResponse((r) => r.url().includes("/api/v1/sync") && r.ok());
  await page.goto(`/projects/${project.id}`);
  const main = page.getByRole("main");
  await expect(main.getByText("First")).toBeVisible();
  await synced;

  const added = await page.request.post("/api/v1/tasks", { data: { content: "Added by Claude", project_id: project.id }, headers });
  expect(added.ok()).toBeTruthy();
  await expect(async () => {
    await back();
    await expect(main.getByText("Added by Claude")).toBeVisible({ timeout: 1000 });
  }).toPass();

  // The task open in the panel changes elsewhere while its title and its description are written.
  await main.getByText("First").click();
  const panel = page.getByRole("dialog", { name: "Task details" });
  await panel.getByRole("textbox", { name: "Title" }).fill("Typed here");
  await page.request.patch(`/api/v1/tasks/${first.id}`, { data: { content: "Changed there", priority: 1 }, headers });
  await expect(async () => {
    await back();
    await expect(panel.getByRole("combobox", { name: "Priority" })).toHaveText("P1", { timeout: 1000 });
  }).toPass();
  await expect(panel.getByRole("textbox", { name: "Title" })).toHaveValue("Typed here");

  await panel.getByRole("textbox", { name: "Description" }).click();
  await page.keyboard.type("Written here");
  await page.request.patch(`/api/v1/tasks/${first.id}`, { data: { description: "Written there", priority: 2 }, headers });
  await expect(async () => {
    await back();
    await expect(panel.getByRole("combobox", { name: "Priority" })).toHaveText("P2", { timeout: 1000 });
  }).toPass();
  await expect(panel.getByRole("textbox", { name: "Description" })).toHaveText("Written here");
});

test("signing out leaves no task on the device", async ({ page }) => {
  await signIn(page);
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const request = indexedDB.open("praxito");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const count = request.result.transaction("project").objectStore("project").count();
            count.onsuccess = () => (request.result.close(), resolve(count.result));
          };
        }),
    );
  const synced = page.waitForResponse((r) => r.url().includes("/api/v1/sync") && r.ok());
  await page.goto("/settings");
  await synced;
  await expect.poll(stored).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();
  expect(await stored()).toBe(0);
});
