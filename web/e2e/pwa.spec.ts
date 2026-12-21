import { expect, test } from "@playwright/test";

test("is installable: manifest, icons and service worker", async ({ page }) => {
  const manifest = await (await page.request.get("/manifest.json")).json();
  expect(manifest).toMatchObject({ name: "Praxito ToDo List", display: "standalone", start_url: "/today" });
  for (const icon of manifest.icons) {
    const response = await page.request.get(icon.src);
    expect(response.ok(), icon.src).toBeTruthy();
  }
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.json");
  const registered = await page.evaluate("navigator.serviceWorker.ready.then((r) => r.active !== null)");
  expect(registered).toBe(true);
});
