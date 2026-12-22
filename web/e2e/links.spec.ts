import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("a pasted address takes the title of its page", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const project = await (await page.request.post("/api/v1/projects", { data: { name: unique("E2E links") }, headers })).json();
  // No Internet in the tests: the server's answer is played.
  await page.route("**/api/v1/links/title", (route) => route.fulfill({ json: { title: "Tomorrow's news p1" } }));
  const paste = (text: string) =>
    page.evaluate(`{
      const data = new DataTransfer();
      data.setData("text/plain", ${JSON.stringify(text)});
      const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      if (document.activeElement.dispatchEvent(event)) document.execCommand("insertText", false, ${JSON.stringify(text)});
    }`);

  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Add task" }).first().click();
  const field = page.getByRole("dialog", { name: "Add task" }).getByRole("textbox", { name: "Task" });
  await field.pressSequentially("Read ");
  await paste("https://example.org/news");
  await expect(field).toHaveValue("Read [Tomorrow's news p1](https://example.org/news)");
  await page.keyboard.press("Enter");
  // Nothing in the title of the page is read as a date or a priority.
  await page.getByRole("button", { name: "Open Read Tomorrow's news p1" }).click();
  const panel = page.getByRole("dialog", { name: "Task details" });
  await expect(panel.getByLabel("Date", { exact: true })).toHaveValue("");

  await panel.getByRole("textbox", { name: "Description" }).click();
  await paste("https://example.org/more");
  await expect(panel.getByRole("link", { name: "Tomorrow's news p1" })).toHaveAttribute("href", "https://example.org/more");
});
