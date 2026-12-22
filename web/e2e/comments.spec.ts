import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("comments on a task, found by search, and on its project", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E comments") });
  const task = await post("tasks", { content: "Paint the hall", project_id: project.id });
  const word = `colour${Date.now()}${Math.floor(Math.random() * 1000)}`;

  await page.goto(`/projects/${project.id}?task=${task.id}`);
  const comments = page.getByRole("region", { name: "Comments" });
  // Markdown typed by hand takes its shape too.
  await comments.getByRole("textbox", { name: "Add a comment" }).pressSequentially(`**Blue** ${word}`);
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comments.getByRole("listitem")).toContainText(word);
  await expect(comments.getByRole("listitem").locator("strong")).toHaveText("Blue");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByLabel("1 comment")).toBeVisible();

  await page.getByRole("button", { name: "Project comments (0)" }).click();
  await comments.getByRole("textbox", { name: "Add a comment" }).fill("Budget: 500");
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comments.getByRole("listitem")).toContainText("Budget: 500");

  await page.goto(`/search?q=${word}`);
  await expect(page.getByRole("button", { name: "Open Paint the hall" })).toBeVisible();
  // By its short reference too, shown next to the title.
  await page.goto(`/search?q=${task.ref}`);
  await expect(page.getByRole("button", { name: "Open Paint the hall" })).toContainText(task.ref);
});

test("a photo and a document attached to a comment", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E files") });
  const task = await post("tasks", { content: "Paint the hall", project_id: project.id });
  // 1 × 1 red pixel.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

  await page.goto(`/projects/${project.id}?task=${task.id}`);
  const comments = page.getByRole("region", { name: "Comments" });
  await comments.getByLabel("Files to attach").setInputFiles([
    { name: "wall.png", mimeType: "image/png", buffer: png },
    { name: "quote.txt", mimeType: "text/plain", buffer: Buffer.from("500 euros") },
  ]);
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await comments.getByRole("button", { name: "Open wall.png" }).click();
  const image = page.getByRole("dialog", { name: "wall.png" }).getByRole("img");
  await expect.poll(() => image.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Close image" }).click();
  const download = page.waitForEvent("download");
  await comments.getByRole("link", { name: /quote/ }).click();
  expect((await download).suggestedFilename()).toBe("quote.txt");
});

test("a file chosen but not sent is kept when the panel closes", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E unsent") });
  const task = await post("tasks", { content: "Paint the hall", project_id: project.id });
  await page.goto(`/projects/${project.id}?task=${task.id}`);
  const comments = page.getByRole("region", { name: "Comments" });
  await comments.getByLabel("Files to attach").setInputFiles([{ name: "quote.txt", mimeType: "text/plain", buffer: Buffer.from("500 euros") }]);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("Comment added")).toBeVisible();
  await page.getByRole("button", { name: "Open Paint the hall" }).click();
  await expect(comments.getByRole("link", { name: /quote/ })).toBeVisible();
});
