/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { openMenu, signIn, unique } from "./helpers";

/** Signs in, adds a project with tasks, and lets the app take its copy. */
async function prepare(page: Page) {
  const csrf = await signIn(page);
  const headers = { "X-CSRF-Token": csrf };
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1/${path}`, { data, headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const name = unique("E2E offline");
  const label = name.replaceAll(" ", "-").toLowerCase();
  const project = await post("projects", { name });
  const bank = await post("tasks", { content: `Call the bank ${label}`, description: "About the loan", project_id: project.id, labels: [label], due_date: "2020-01-01" });
  await post(`tasks/${bank.id}/comments`, { content: "Ask for Anna" });
  await post("tasks", { content: "Tidy the garage", project_id: project.id });
  const filter = await post("filters", { name, query: `@${label} & overdue` });
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByText("Tidy the garage")).toBeVisible();
  await page.evaluate("navigator.serviceWorker.ready");
  await expect.poll(() => kept(page, filter.query)).toBe(true);
  return { project, bank, label, filter, post };
}

/** Whether the result of a filter is on the device: it comes last. */
const kept = (page: Page, query: string) =>
  page.evaluate(
    (key) =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open("praxito");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const count = request.result.transaction("result").objectStore("result").count(key);
          count.onsuccess = () => (request.result.close(), resolve(count.result > 0));
        };
      }),
    query,
  );

test("opens without the network, and shows the same tasks", async ({ page, context }) => {
  const { project, label, filter } = await prepare(page);
  const main = page.getByRole("main");
  const bank = main.getByText(`Call the bank ${label}`);
  await context.setOffline(true);

  // Closed, then opened again.
  await page.goto("/today");
  await expect(page.getByRole("status").filter({ hasText: "Offline. Tasks as of" })).toBeVisible();
  await expect(bank).toBeVisible();

  await page.goto(`/projects/${project.id}`);
  await expect(main.getByText("Tidy the garage")).toBeVisible();
  await bank.click();
  const panel = page.getByRole("dialog", { name: "Task details" });
  await expect(panel.getByText("About the loan")).toBeVisible();
  await expect(panel.getByText("Ask for Anna")).toBeVisible();
  await expect(panel.getByText("Reminders need the network")).toBeVisible();

  await page.goto(`/labels/${label}`);
  await expect(bank).toBeVisible();
  await page.goto(`/filters/${filter.id}`);
  await expect(main.getByText(/Last known result, from \d\d:\d\d/)).toBeVisible();
  await expect(bank).toBeVisible();
  await page.goto(`/search?q=${label}`);
  await expect(bank).toBeVisible();

  for (const path of ["calendar", "productivity", "activity", "trash"]) {
    await page.goto(`/${path}`);
    await expect(main.getByText(/You are offline\. .* the network\./)).toBeVisible();
  }
  await page.goto("/settings");
  await expect(main.getByText("Most settings need the network")).toBeVisible();

  await openMenu(page);
  await page.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Never saved");
  await page.getByRole("dialog").getByRole("button", { name: /^(Add|Create|Save)/ }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("This needs the network");
});

test("notices that the network is gone, then back", async ({ page, context }) => {
  const { project, post } = await prepare(page);
  const main = page.getByRole("main");
  const banner = page.getByRole("status").filter({ hasText: "Offline. Tasks as of" });
  await context.setOffline(true);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(banner).toBeVisible();
  await expect(main.getByText("Tidy the garage")).toBeVisible();

  await post("tasks", { content: "Added meanwhile", project_id: project.id });
  await context.setOffline(false);
  await expect(banner).toBeHidden({ timeout: 15_000 });
  await expect(main.getByText("Added meanwhile")).toBeVisible();
});
