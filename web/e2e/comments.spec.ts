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
  await comments.getByRole("textbox", { name: "Add a comment" }).fill(`**Blue** ${word}`);
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comments.getByRole("listitem")).toContainText(word);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByLabel("1 comment")).toBeVisible();

  await page.getByRole("button", { name: "Project comments (0)" }).click();
  await comments.getByRole("textbox", { name: "Add a comment" }).fill("Budget: 500");
  await comments.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comments.getByRole("listitem")).toContainText("Budget: 500");

  await page.goto(`/search?q=${word}`);
  await expect(page.getByRole("button", { name: "Open Paint the hall" })).toBeVisible();
});
