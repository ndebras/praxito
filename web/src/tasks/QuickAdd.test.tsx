import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";

function renderApp(path = "/inbox") {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const preview = {
  content: "Pay the bill",
  priority: 2,
  project: "Home",
  project_id: "HOME",
  section: null,
  labels: ["admin", "money"],
  new_labels: ["money"],
  due_date: "2027-01-01",
  due_time: "09:00:00",
  recurrence_text: "every 1st",
  recurrence_rule: "FREQ=MONTHLY;BYMONTHDAY=1",
  recurrence_from_completion: false,
  recurrence_until: null,
  deadline_date: "2027-01-10",
  duration_minutes: 30,
  unknown_projects: [], reminders: [], untimed_reminders: [],
  tokens: [],
};

const base = {
  "GET /api/v1/me": me,
  "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home" })],
  "GET /api/v1/views/inbox": [],
};

describe("quick add", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens with Q, previews the sentence and creates the task", async () => {
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/quick-add/parse": preview,
      "POST /api/v1/quick-add": () => Response.json(task({ content: "Pay the bill" }), { status: 201 }),
    });
    renderApp();
    await screen.findByRole("heading", { name: "Inbox" });
    fireEvent.keyDown(document.body, { key: "q" });
    const dialog = await screen.findByRole("dialog", { name: "Add task" });
    const field = within(dialog).getByRole("textbox", { name: "Task" });
    expect(field).toHaveFocus();
    await userEvent.type(field, "Pay the bill every 1st 9am p2 #Home @admin @money");

    const group = await within(dialog).findByRole("group", { name: "Preview" });
    expect(group).toHaveTextContent("Title: Pay the bill");
    for (const chip of ["Fri 1 Jan 2027 09:00", "↻ every 1st", "P2", "# Home", "@admin", "@money (new)", "30 min"]) {
      expect(within(group).getByText(chip)).toBeVisible();
    }

    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("Added “Pay the bill” to Inbox")).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const created = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/quick-add"));
    expect(await created?.json()).toEqual({
      text: "Pay the bill every 1st 9am p2 #Home @admin @money",
      parse_dates: true,
      ignored: [],
      project_id: null,
      due_date: null,
    });
    expect(created?.headers.get("X-CSRF-Token")).toBe("csrf-1");
  });

  it("ignores Q while typing in a field and with modifiers", async () => {
    fakeApi(base);
    renderApp();
    await screen.findByRole("heading", { name: "Inbox" });
    const input = document.createElement("input");
    document.body.append(input);
    fireEvent.keyDown(input, { key: "q" });
    fireEvent.keyDown(document.body, { key: "q", ctrlKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    input.remove();
  });

  it("shows a creation error and keeps the text", async () => {
    fakeApi({
      ...base,
      "POST /api/v1/quick-add/parse": { ...preview, project: null, labels: [], new_labels: [], due_date: null, priority: null, recurrence_text: null, deadline_date: null, duration_minutes: null },
      "POST /api/v1/quick-add": () => Response.json({ error: { message: "title is empty" } }, { status: 422 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "p1");
    expect(await within(dialog).findByText("# Inbox")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    expect(await within(dialog).findByText("title is empty")).toBeVisible();
    expect(within(dialog).getByRole("textbox")).toHaveValue("p1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("warns when the preview fails", async () => {
    fakeApi({ ...base, "POST /api/v1/quick-add/parse": () => Response.json({ detail: "down" }, { status: 503 }) });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Task" }), "x");
    expect(await screen.findByText("Preview unavailable: down", {}, { timeout: 4000 })).toBeVisible();
  });

  it("adds to the open project, and shows the new task", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/projects/HOME/tasks": [],
      "GET /api/v1/tasks/N": task({ id: "N", content: "Fix door", project_id: "HOME" }),
      "POST /api/v1/quick-add/parse": { ...preview, content: "Fix door", project: null, project_id: null, due_date: null, labels: [], new_labels: [] },
      "POST /api/v1/quick-add": () => Response.json(task({ id: "N", content: "Fix door", project_id: "HOME" }), { status: 201 }),
    });
    renderApp("/projects/HOME");
    await screen.findByRole("heading", { name: "Home" });
    fireEvent.keyDown(document.body, { key: "q" });
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Task" }), "Fix door");
    expect(await within(dialog).findByText("# Home")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("Added “Fix door” to Home")).toBeVisible();
    const created = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/quick-add"));
    expect(await created?.json()).toMatchObject({ project_id: "HOME", due_date: null });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(await screen.findByRole("dialog", { name: "Task details" })).toBeVisible();
  });

  it("does not say Inbox for a project it does not know yet", async () => {
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/quick-add/parse": preview,
      "POST /api/v1/quick-add": () => Response.json(task({ content: "Pay the bill", project_id: "NEW" }), { status: 201 }),
    });
    renderApp();
    await screen.findByRole("heading", { name: "Inbox" });
    fireEvent.keyDown(document.body, { key: "q" });
    const dialog = await screen.findByRole("dialog", { name: "Add task" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Task" }), "Pay the bill");
    const asked = () => calls.filter((c) => c.method === "GET" && c.url.endsWith("/api/v1/projects")).length;
    const before = asked();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("Added “Pay the bill”")).toBeVisible();
    await vi.waitFor(() => expect(asked()).toBe(before + 1));
  });

  it("adds from Today with today's date", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/views/today": { day: "2026-12-21", overdue: [], today: [] },
      "POST /api/v1/quick-add/parse": { ...preview, project: null, due_date: null, due_time: null, labels: [], new_labels: [] },
      "POST /api/v1/quick-add": () => Response.json(task({ id: "N", content: "Pay the bill" }), { status: 201 }),
    });
    renderApp("/today");
    await screen.findByRole("heading", { name: "Today", level: 1 });
    fireEvent.keyDown(document.body, { key: "q" });
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Task" }), "Pay the bill");
    expect(await within(dialog).findByText("Today")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await screen.findByText("Added “Pay the bill” to Inbox");
    const created = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/quick-add"));
    const body = await created?.json();
    expect(body.project_id).toBeNull();
    expect(body.due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("offers to create an unknown project", async () => {
    let created = false;
    fakeApi({
      ...base,
      "POST /api/v1/projects": () => {
        created = true;
        return Response.json(project({ id: "M", name: "maison" }), { status: 201 });
      },
      "POST /api/v1/quick-add/parse": () =>
        created
          ? { ...preview, content: "Laver le sol", project: "maison", project_id: "M", labels: [], new_labels: [] }
          : { ...preview, content: "Laver le sol #maison", project: null, project_id: null, labels: [], new_labels: [], unknown_projects: ["maison"] },
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "Laver le sol #maison");
    expect(await within(dialog).findByText(/No project “maison”/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await within(dialog).findByText("# maison")).toBeVisible();
    expect(within(dialog).queryByText(/No project/)).toBeNull();
  });

  it("highlights what it recognised; a click keeps it in the title", async () => {
    const bodies: { ignored: number[][]; parse_dates: boolean }[] = [];
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/quick-add/parse": async (request: Request) => {
        const body = await request.json();
        bodies.push(body);
        const tokens = body.ignored.length ? [] : [{ kind: "date", start: 10, end: 16, text: "monday", value: "2027-01-04" }];
        return { ...preview, content: body.ignored.length ? "Call mum monday" : "Call mum", tokens };
      },
      "POST /api/v1/quick-add": () => Response.json(task({ content: "Call mum monday" }), { status: 201 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    const dialog = await screen.findByRole("dialog", { name: "Add task" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Task" }), "Call mum  monday");
    const highlight = await within(dialog).findByRole("button", { name: "Keep “monday” in the title (date)" });
    await userEvent.click(highlight);
    expect(await within(dialog).findByRole("button", { name: "Recognise “monday” again" })).toBeVisible();
    await userEvent.click(within(dialog).getByRole("switch", { name: "Recognise dates" }));
    await vi.waitFor(() => expect(bodies.at(-1)).toMatchObject({ ignored: [[10, 16]], parse_dates: false }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    const created = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/quick-add"));
    await vi.waitFor(async () => expect(await created?.clone().json()).toMatchObject({ ignored: [[10, 16]], parse_dates: false }));
  });

  it("turns a multi-line paste into several tasks, after confirmation", async () => {
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/quick-add/parse": preview,
      "POST /api/v1/quick-add/many": () => Response.json([task({ id: "A", content: "Trip" }), task({ id: "B", content: "Book" })], { status: 201 }),
    });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    const dialog = await screen.findByRole("dialog", { name: "Add task" });
    const field = within(dialog).getByRole("textbox", { name: "Task" });
    fireEvent.paste(field, { clipboardData: { getData: () => "- Trip p1\n\t- [ ] Book train\n" } });
    const confirm = await screen.findByRole("dialog", { name: "Add 2 tasks?" });
    expect(within(confirm).getByRole("list", { name: "Pasted tasks" })).toHaveTextContent("Trip p1Book train");
    await userEvent.click(within(confirm).getByRole("button", { name: "Add 2 tasks" }));
    expect(await screen.findByText("Added 2 tasks to Inbox")).toBeVisible();
    const many = calls.find((c) => c.url.endsWith("/quick-add/many"));
    expect(await many?.clone().json()).toEqual({
      items: [
        { text: "Trip p1", indent: 0 },
        { text: "Book train", indent: 4 },
      ],
      project_id: null,
      due_date: null,
    });
  });

  it("can paste several lines as one task", async () => {
    fakeApi({ ...base, "POST /api/v1/quick-add/parse": preview });
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    const dialog = await screen.findByRole("dialog", { name: "Add task" });
    const field = within(dialog).getByRole("textbox", { name: "Task" });
    fireEvent.paste(field, { clipboardData: { getData: () => "one\ntwo" } });
    await userEvent.click(await screen.findByRole("button", { name: "Paste as one task" }));
    expect(field).toHaveValue("one two");
  });

  it("opens with a page shared from another app, and reads its title when there is none", async () => {
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/quick-add/parse": preview,
      "POST /api/v1/links/title": { title: "The news" },
    });
    renderApp("/add?text=https%3A%2F%2Fexample.org%2Fa");
    const field = within(await screen.findByRole("dialog", { name: "Add task" })).getByRole("textbox", { name: "Task" });
    await vi.waitFor(() => expect(field).toHaveValue("[The news](https://example.org/a)"));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    // The address is left, so nothing opens again; nothing was added.
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.some((c) => c.url.endsWith("/api/v1/quick-add"))).toBe(false);
  });
});
