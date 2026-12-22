import { expect, test } from "@playwright/test";
import { signIn, unique } from "./helpers";

test("writes a description without typing Markdown, and ticks a box", async ({ page }, info) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E editor") });
  const task = await post("tasks", { content: "Prepare the trip", project_id: project.id });
  const description = async () => (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json()).description;

  await page.goto(`/projects/${project.id}?task=${task.id}`);
  const panel = page.getByRole("dialog", { name: "Task details" });
  const text = panel.getByRole("textbox", { name: "Description" });
  const tools = panel.getByRole("toolbar", { name: "Description formatting" });
  await text.click();
  await tools.getByRole("button", { name: "Heading" }).click();
  await page.getByRole("menuitem", { name: "Heading 2" }).click();
  await page.keyboard.type("Plan");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Call ");
  await tools.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type("Bob");
  await tools.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.press("Enter");
  await tools.getByRole("button", { name: "Checklist" }).click();
  await page.keyboard.type("tickets");
  await page.keyboard.press("Enter");
  await page.keyboard.type("snake_case hotel");
  // Several clicks in the toolbar are one change: it is saved when the text is left.
  expect(await description()).toBe("");
  await panel.getByRole("heading", { name: "Task", exact: true }).click();
  await expect.poll(description).toBe("## Plan\n\nCall **Bob**\n\n- [ ] tickets\n- [ ] snake_case hotel");

  await panel.getByRole("checkbox", { name: "tickets" }).check();
  await expect.poll(description).toContain("- [x] tickets");
  await expect(text).not.toBeFocused();

  await text.getByText("Bob").dblclick();
  await tools.getByRole("button", { name: "Link" }).click();
  await page.getByRole("textbox", { name: "Address" }).fill("example.org");
  await page.keyboard.press("Enter");
  await panel.getByRole("heading", { name: "Task", exact: true }).click();
  await expect.poll(description).toContain("Call [**Bob**](https://example.org)");
  // The whole toolbar fits, on phones too.
  const box = await tools.boundingBox();
  expect(box!.height).toBeLessThan(info.project.name === "mobile" ? 80 : 45);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Open Prepare the trip" })).toContainText("Plan");
});

test("keeps signs typed between spaces, and shapes the others", async ({ page }) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E signs") });
  const task = await post("tasks", { content: "Count", project_id: project.id });

  await page.goto(`/projects/${project.id}?task=${task.id}`);
  const text = page.getByRole("dialog", { name: "Task details" }).getByRole("textbox", { name: "Description" });
  await text.click();
  await page.keyboard.type("2 * 3 * 4 a ** b ** c _ d _ e ~~ f ~~ g");
  await expect(text).toHaveText("2 * 3 * 4 a ** b ** c _ d _ e ~~ f ~~ g");
  await expect(text.locator("em, strong, s")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("*i* **b** ~~s~~ end");
  await expect(text.locator("em")).toHaveText("i");
  await expect(text.locator("strong")).toHaveText("b");
  await expect(text.locator("s")).toHaveText("s");
});

test("ticks a box without focusing the text, which would open the keyboard of a phone", async ({ page }, info) => {
  const headers = { "X-CSRF-Token": await signIn(page) };
  const post = async (path: string, data: object) => (await page.request.post(`/api/v1/${path}`, { data, headers })).json();
  const project = await post("projects", { name: unique("E2E boxes") });
  const task = await post("tasks", { content: "Pack", project_id: project.id, description: "Bag\n\n- [ ] shirt\n  - [ ] tie\n- [x] shoes" });
  await post(`tasks/${task.id}/comments`, { content: "- [ ] sent" });
  const description = async () => (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json()).description;
  // A focus taken back at once opens the keyboard too: every one counts.
  await page.addInitScript(`
    window.focused = [];
    document.addEventListener("focusin", (e) => e.target.isContentEditable && window.focused.push(e.target.className), true);
  `);
  const focused = () => page.evaluate<string[]>("window.focused");

  await page.goto(`/projects/${project.id}?task=${task.id}`);
  const panel = page.getByRole("dialog", { name: "Task details" });
  const press = (name: string) => {
    const box = panel.getByRole("checkbox", { name, exact: true });
    return info.project.name === "mobile" ? box.tap() : box.click();
  };
  await press("tie");
  await expect.poll(description).toBe("Bag\n\n- [ ] shirt\n  - [x] tie\n- [x] shoes");
  await press("shirt");
  await expect.poll(description).toBe("Bag\n\n- [x] shirt\n  - [x] tie\n- [x] shoes");
  await press("shoes");
  await expect.poll(description).toBe("Bag\n\n- [x] shirt\n  - [x] tie\n- [ ] shoes");
  await press("sent");
  await expect(panel.getByRole("checkbox", { name: "sent" })).toBeChecked();
  expect(await focused()).toEqual([]);
});
