import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, section, task } from "../test/fakeApi";

function renderAt(path: string) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const projects = [
  project({ id: "INBOX", name: "Inbox", is_inbox: true }),
  project({ id: "HOME", name: "Home", view_style: "board" }),
];
const tasks = [
  task({ id: "A", content: "Pay rent", project_id: "HOME", subtasks: { completed: 0, total: 1 } }),
  task({ id: "A1", content: "Find the bill", project_id: "HOME", parent_id: "A", parent_content: "Pay rent", priority: 1 }),
  task({ id: "B", content: "Cook", project_id: "HOME", section_id: "K" }),
];
const done = task({ id: "D", content: "Sweep", project_id: "HOME", section_id: "K", is_completed: true, completed_at: "2026-12-20T10:00:00Z" });
const base = {
  "GET /api/v1/me": me,
  "GET /api/v1/projects": projects,
  "GET /api/v1/labels": [],
  "GET /api/v1/sections": [
    section({ id: "K", project_id: "HOME", name: "Kitchen" }),
    section({ id: "G", project_id: "HOME", name: "Garden", section_order: 1 }),
  ],
  "GET /api/v1/projects/HOME/tasks": (request: Request) =>
    new URL(request.url).searchParams.get("include_completed") === "true" ? [...tasks, done] : tasks,
};

const cards = (column: string) => within(screen.getByRole("list", { name: `${column} tasks` })).queryAllByRole("listitem");
const writes = (calls: Request[]) => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${new URL(c.url).pathname}`);

/** jsdom has no layout: columns side by side, 300 px apart, cards 50 px high. */
function fakeLayout() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const column = this.closest("section");
    const columns = [...document.querySelectorAll('[role="group"] > section')];
    const x = column ? columns.indexOf(column) * 300 : 0;
    if (this.tagName === "LI" && column) return new DOMRect(x + 10, 50 + [...this.parentElement!.children].indexOf(this) * 50, 280, 40);
    return new DOMRect(x, 0, 290, 600);
  });
}

async function drag(card: HTMLElement, to: { x: number; y: number }) {
  const from = card.getBoundingClientRect();
  const start = { clientX: from.x + 5, clientY: from.y + 5 };
  const end = { clientX: to.x, clientY: to.y };
  fireEvent.mouseDown(card, { button: 0, ...start });
  fireEvent.mouseMove(document, { clientX: start.clientX + 10, clientY: start.clientY });
  // The projects of the sidebar have live regions too.
  const announced = () => [...document.querySelectorAll("[aria-live]")].map((region) => region.textContent).join(" ");
  await waitFor(() => expect(announced()).toMatch(/Picked up|is over/));
  fireEvent.mouseMove(document, end);
  await new Promise((resolve) => setTimeout(resolve, 50));
  fireEvent.mouseMove(document, { ...end, clientY: end.clientY + 1 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  fireEvent.mouseUp(document, end);
}

describe("project board", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows a column per section, sub-tasks staying in their parent's card", async () => {
    fakeApi(base);
    renderAt("/projects/HOME");
    await screen.findByRole("region", { name: "No section" });
    expect(cards("No section").map((c) => c.textContent)).toEqual(["Pay rentT-10/1"]);
    expect(cards("Kitchen")).toHaveLength(1);
    expect(cards("Garden")).toHaveLength(0);
    expect(screen.queryByRole("region", { name: "Completed" })).not.toBeInTheDocument();
  });

  it("switches between list and board, saved on the project", async () => {
    let style = "list";
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/projects": () => [projects[0], project({ id: "HOME", name: "Home", view_style: style })],
      "PATCH /api/v1/projects/HOME": async (request: Request) => {
        style = ((await request.clone().json()) as { view_style: string }).view_style;
        return project({ id: "HOME", name: "Home", view_style: style });
      },
    });
    renderAt("/projects/HOME");
    await screen.findByRole("list", { name: "Home tasks" });
    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Group by" })).not.toBeInTheDocument());
    expect(await screen.findByRole("group", { name: "Home tasks" })).toBeInTheDocument();
    expect(await calls.find((c) => c.method === "PATCH")?.clone().json()).toEqual({ view_style: "board" });
  });

  it("adds tasks to a column and moves columns left and right", async () => {
    const { calls } = fakeApi({ ...base, "POST /api/v1/quick-add": task({ id: "N" }), "POST /api/v1/sections/K/move": section({ id: "K" }) });
    renderAt("/projects/HOME");
    const loose = await screen.findByRole("region", { name: "No section" });
    await userEvent.click(within(loose).getByRole("button", { name: "Add task" }));
    await userEvent.type(within(loose).getByRole("textbox", { name: "Add task" }), "Buy salt{Enter}");
    const added = calls.find((c) => c.url.endsWith("/quick-add"));
    expect(await added?.clone().json()).toMatchObject({ text: "Buy salt", project_id: "HOME", section_id: null });

    await userEvent.click(screen.getByRole("button", { name: "Actions for section Kitchen" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Move right" }));
    expect(await calls.find((c) => c.url.endsWith("/sections/K/move"))?.clone().json()).toEqual({ index: 1 });
  });

  it("moves a card to another section, then undoes it", async () => {
    const { calls } = fakeApi({ ...base, "POST /api/v1/tasks/B/move": tasks[2] });
    renderAt("/projects/HOME");
    await screen.findByRole("region", { name: "Garden" });
    fakeLayout();
    await drag(cards("Kitchen")[0], { x: 700, y: 300 });
    await waitFor(() => expect(writes(calls)).toEqual(["POST /api/v1/tasks/B/move"]));
    const move = calls.find((c) => c.method === "POST");
    expect(await move?.clone().json()).toEqual({ parent_id: null, index: 0, project_id: "HOME", section_id: "G" });
    expect(await screen.findByText("Task moved")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(await calls.filter((c) => c.method === "POST")[1].clone().json()).toMatchObject({ index: 0, section_id: "K" });
  });

  it("says when a move is refused, and puts the card back", async () => {
    fakeApi({ ...base, "POST /api/v1/tasks/B/move": Response.json({ detail: "no such section" }, { status: 422 }) });
    renderAt("/projects/HOME");
    await screen.findByRole("region", { name: "Garden" });
    fakeLayout();
    await drag(cards("Kitchen")[0], { x: 700, y: 300 });
    expect(await screen.findByText(/^Not moved/)).toBeInTheDocument();
    await waitFor(() => expect(cards("Kitchen")).toHaveLength(1));
  });

  it("completes a card dropped in Completed and reopens one taken out", async () => {
    localStorage.setItem("praxis.view.project:HOME", JSON.stringify({ showCompleted: true }));
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/tasks/B/complete": tasks[2],
      "POST /api/v1/tasks/D/reopen": done,
      "POST /api/v1/tasks/D/complete": done,
      "POST /api/v1/tasks/D/move": done,
    });
    renderAt("/projects/HOME");
    await screen.findByRole("region", { name: "Completed" });
    await waitFor(() => expect(cards("Completed")).toHaveLength(1));
    fakeLayout();
    await drag(cards("Kitchen")[0], { x: 1000, y: 300 });
    expect(await screen.findByText("Task completed")).toBeInTheDocument();
    expect(writes(calls)).toEqual(["POST /api/v1/tasks/B/complete"]);

    await waitFor(() => expect(cards("Kitchen")).toHaveLength(1));
    await drag(cards("Completed")[0], { x: 700, y: 300 });
    expect(await screen.findByText("Task reopened")).toBeInTheDocument();
    expect(writes(calls).slice(1)).toEqual(["POST /api/v1/tasks/D/reopen", "POST /api/v1/tasks/D/move"]);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(writes(calls).slice(3)).toEqual(["POST /api/v1/tasks/D/move", "POST /api/v1/tasks/D/complete"]));
  });

  it("shows a matching sub-task whose parent is filtered out, without a handle", async () => {
    localStorage.setItem("praxis.view.project:HOME", JSON.stringify({ priority: 1 }));
    fakeApi(base);
    renderAt("/projects/HOME");
    const card = await screen.findByLabelText("Sub-task of Pay rent");
    expect(card).toBeInTheDocument();
    expect(screen.queryByLabelText("Move Find the bill")).not.toBeInTheDocument();
  });
});

describe("board by priority, date or label", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const day = "2026-12-21";
  const call = task({ id: "C", content: "Call the bank", project_id: "HOME", due_date: day });
  const routes = {
    ...base,
    "GET /api/v1/views/today": { day, overdue: [], today: [call], completed: [] },
    "PATCH /api/v1/tasks/C": call,
  };

  it("shows Today as a board by priority, and a drop changes the priority", async () => {
    const { calls } = fakeApi(routes);
    renderAt("/today");
    await userEvent.click(await screen.findByRole("button", { name: "Board" }));
    expect(await screen.findByRole("combobox", { name: "Columns" })).toHaveTextContent("Priority");
    await screen.findByRole("region", { name: "Priority 1" });
    expect(cards("Priority 4 (none)")[0]).toHaveTextContent("Call the bank");
    fakeLayout();
    await drag(cards("Priority 4 (none)")[0], { x: 100, y: 300 });
    expect(await screen.findByText("Task moved")).toBeInTheDocument();
    const patches = () => Promise.all(calls.filter((c) => c.method === "PATCH").map((c) => c.clone().json()));
    expect(await patches()).toEqual([{ priority: 1 }]);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect(await patches()).toEqual([{ priority: 1 }, { priority: 4 }]));
  });

  it("hides a column and shows it again, remembered by the view", async () => {
    localStorage.setItem("praxis.view.today", JSON.stringify({ layout: "board" }));
    fakeApi(routes);
    renderAt("/today");
    await userEvent.click(await screen.findByRole("button", { name: "Actions for column Priority 4 (none)" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Hide column" }));
    expect(screen.queryByRole("region", { name: "Priority 4 (none)" })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("praxis.view.today") ?? "{}")).toMatchObject({ hidden: ["none"] });
    await userEvent.click(await screen.findByRole("button", { name: "Show Priority 4 (none) (1)" }));
    expect(await screen.findByRole("region", { name: "Priority 4 (none)" })).toBeInTheDocument();
  });

  it("refuses a drop on Overdue", async () => {
    localStorage.setItem("praxis.view.today", JSON.stringify({ layout: "board", board: "date" }));
    const late = task({ id: "L", content: "Send the form", project_id: "HOME", due_date: "2026-12-01" });
    const { calls } = fakeApi({ ...routes, "GET /api/v1/views/today": { day, overdue: [late], today: [call], completed: [] } });
    renderAt("/today");
    await screen.findByRole("region", { name: "Overdue" });
    fakeLayout();
    const list = screen.getAllByRole("listitem").find((li) => li.textContent?.includes("Call the bank"))!;
    await drag(list, { x: 100, y: 300 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(writes(calls)).toEqual([]);
    expect(cards("Overdue")).toHaveLength(1);
  });

  it("shows the tasks of a label as a board by label", async () => {
    localStorage.setItem("praxis.view.label:phone", JSON.stringify({ layout: "board", board: "label" }));
    const tagged = task({ id: "C", content: "Call the bank", project_id: "HOME", labels: ["home", "phone"] });
    fakeApi({ ...routes, "GET /api/v1/views/filter": [{ query: "@phone", tasks: [tagged] }] });
    renderAt("/labels/phone");
    await screen.findByRole("region", { name: "@phone" });
    expect(cards("@phone")).toHaveLength(1);
    expect(cards("@home")).toHaveLength(1);
    expect(cards("No label")).toHaveLength(0);
  });
});
