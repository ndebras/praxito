/// <reference lib="dom" />
import { expect, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

/** Signs in, adds a project with tasks, and lets the app take its copy. */
export async function prepare(page: Page, { filtered = false } = {}) {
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
  const garage = await post("tasks", { content: "Tidy the garage", project_id: project.id });
  const filter = filtered ? await post("filters", { name, query: `@${label} & overdue` }) : null;
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByText("Tidy the garage")).toBeVisible();
  await page.evaluate("navigator.serviceWorker.ready");
  // The results of the filters come last, one by one.
  await expect.poll(() => (filter ? kept(page, "result", filter.query) : kept(page, "task", garage.id)), { timeout: 20_000 }).toBe(true);
  return { project, bank, label, filter, post };
}

/** Whether the device has this object in its copy. */
const kept = (page: Page, store: "result" | "task", key: string) =>
  page.evaluate(
    ([store, key]) =>
      new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open("praxito");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const count = request.result.transaction(store).objectStore(store).count(key);
          count.onsuccess = () => (request.result.close(), resolve(count.result > 0));
        };
      }),
    [store, key],
  );
