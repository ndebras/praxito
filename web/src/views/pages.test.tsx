import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";

function renderAt(path: string) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home" })];
const base = { "GET /api/v1/me": me, "GET /api/v1/projects": projects };

describe("task views", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists the Inbox with sub-tasks, labels and dates", async () => {
    fakeApi({
      ...base,
      "GET /api/v1/views/inbox": [
        task({ id: "A", content: "Plan trip", priority: 1, labels: ["travel"], due_date: "2020-01-06", due_time: "09:30:00" }),
        task({ id: "A1", content: "Book train", parent_id: "A" }),
      ],
    });
    renderAt("/inbox");
    const list = await screen.findByRole("list", { name: "Inbox tasks" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["Plan tripT-1Mon 6 Jan 2020 09:30travel", "Book trainT-1"]);
    expect(within(list).getByRole("checkbox", { name: "Complete Plan trip" })).toBeEnabled();
  });

  it("says when the Inbox is empty", async () => {
    fakeApi({ ...base, "GET /api/v1/views/inbox": [] });
    renderAt("/inbox");
    expect(await screen.findByText("Your Inbox is empty.")).toBeVisible();
  });

  it("splits Today into overdue and today, with project names", async () => {
    fakeApi({
      ...base,
      "GET /api/v1/views/today": {
        day: "2026-12-21",
        overdue: [task({ id: "O", content: "Pay bill", due_date: "2026-12-19", project_id: "HOME" })],
        today: [task({ id: "N", content: "Call mum", due_date: "2026-12-21", recurrence_rule: "FREQ=WEEKLY" })],
      },
    });
    renderAt("/today");
    expect(await screen.findByRole("heading", { name: "Mon 21 Dec · Today" })).toBeVisible();
    const overdue = screen.getByRole("list", { name: "Overdue tasks" });
    expect(overdue).toHaveTextContent("Pay billT-1Sat 19 DecHome");
    expect(screen.getByRole("list", { name: "Tasks due today" })).toHaveTextContent("Call mumT-1TodayInbox");
    expect(screen.getByLabelText("Recurring")).toBeInTheDocument();
  });

  it("shows sub-tasks under their parent, or names the parent when it is not listed", async () => {
    fakeApi({
      ...base,
      "GET /api/v1/views/today": {
        day: "2026-12-21",
        overdue: [],
        today: [
          task({ id: "C", content: "Buy paint", parent_id: "P", parent_content: "Paint the hall" }),
          task({ id: "X", content: "Call mum" }),
          task({ id: "P", content: "Paint the hall" }),
          task({ id: "L", content: "Book flights", parent_id: "T", parent_content: "Plan the trip" }),
        ],
      },
    });
    renderAt("/today");
    const list = await screen.findByRole("list", { name: "Tasks due today" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["Call mumT-1Inbox", "Paint the hallT-1Inbox", "Buy paintT-1Inbox", "Book flightsT-1Plan the tripInbox"]);
    expect(screen.queryByLabelText("Sub-task of Paint the hall")).toBeNull();
    expect(screen.getByLabelText("Sub-task of Plan the trip")).toBeInTheDocument();
  });

  it("shows a task's undated sub-tasks under it in Upcoming", async () => {
    fakeApi({
      ...base,
      "GET /api/v1/views/upcoming": {
        start: "2026-12-21",
        overdue: [],
        days: [
          {
            day: "2026-12-21",
            tasks: [
              task({ id: "T", content: "Plan the trip", due_date: "2026-12-21" }),
              task({ id: "B", content: "Book flights", parent_id: "T", parent_content: "Plan the trip" }),
              task({ id: "C", content: "Compare prices", parent_id: "B", parent_content: "Book flights" }),
            ],
          },
        ],
      },
    });
    renderAt("/upcoming");
    const list = await screen.findByRole("list", { name: "Tasks of Mon 21 Dec" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => getComputedStyle(r).paddingLeft)).toEqual(["0px", "32px", "64px"]);
    expect(within(list).queryByLabelText(/Sub-task of/)).toBeNull();
  });

  it("completes a task and undoes it", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/views/today": { day: "2026-12-21", overdue: [], today: [task({ id: "N", content: "Call mum" })] },
      "POST /api/v1/tasks/N/complete": task({ id: "N", is_completed: true }),
      "POST /api/v1/tasks/N/reopen": task({ id: "N" }),
    });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Complete Call mum" }));
    expect(await screen.findByText("Task completed")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(calls.some((c) => c.url.endsWith("/tasks/N/reopen"))).toBe(true));
    const complete = calls.find((c) => c.url.endsWith("/tasks/N/complete"));
    expect(complete?.headers.get("X-CSRF-Token")).toBe("csrf-1");
  });

  it("undoes a recurring task's completion with Ctrl+Z by putting its date back", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/views/today": {
        day: "2026-12-21",
        overdue: [],
        today: [task({ id: "R", content: "Water plants", due_date: "2026-12-21", recurrence_rule: "FREQ=DAILY" })],
      },
      "POST /api/v1/tasks/R/complete": task({ id: "R", due_date: "2026-12-22" }),
      "PATCH /api/v1/tasks/R": task({ id: "R", due_date: "2026-12-21" }),
    });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Complete Water plants" }));
    expect(await screen.findByText("Task moved to its next date")).toBeVisible();
    await userEvent.keyboard("{Control>}z{/Control}");
    await vi.waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH");
    expect(await patch?.clone().json()).toEqual({ due_date: "2026-12-21" });
    await vi.waitFor(() => expect(screen.queryByText("Task moved to its next date")).toBeNull());
  });

  it("reports a failed completion", async () => {
    fakeApi({
      ...base,
      "GET /api/v1/views/today": { day: "2026-12-21", overdue: [], today: [task({ id: "N", content: "Call mum" })] },
      "POST /api/v1/tasks/N/complete": () => Response.json({ error: { message: "task not found" } }, { status: 404 }),
    });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Complete Call mum" }));
    expect(await screen.findByText("task not found")).toBeVisible();
  });

  it("shows a load error with a retry", async () => {
    let attempts = 0;
    fakeApi({
      ...base,
      "GET /api/v1/views/today": () => {
        attempts += 1;
        return attempts <= 2
          ? Response.json({ detail: "boom" }, { status: 500 })
          : { day: "2026-12-21", overdue: [], today: [] };
      },
    });
    renderAt("/today");
    expect(await screen.findByText(/Could not load tasks: boom/, {}, { timeout: 4000 })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Nothing else due today.")).toBeVisible();
  });

  it("lists a project's tasks", async () => {
    fakeApi({ ...base, "GET /api/v1/projects/HOME/tasks": [task({ id: "H", content: "Fix door", project_id: "HOME" })] });
    renderAt("/projects/HOME");
    expect(await screen.findByRole("list", { name: "Home tasks" })).toHaveTextContent("Fix door");
  });

  it("says when a project is empty", async () => {
    fakeApi({ ...base, "GET /api/v1/projects/HOME/tasks": [] });
    renderAt("/projects/HOME");
    expect(await screen.findByText("No open tasks in this project.")).toBeVisible();
  });

  it("moves every overdue task to today, with Undo", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/views/today": {
        day: "2026-12-21",
        overdue: [task({ id: "O", content: "Pay bill", due_date: "2026-12-19" })],
        today: [],
      },
      "POST /api/v1/views/today/reschedule-overdue": [task({ id: "O", due_date: "2026-12-21" })],
      "PATCH /api/v1/tasks/O": task({ id: "O" }),
    });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("button", { name: "Reschedule to today" }));
    expect(await screen.findByText("1 task(s) moved to today")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(await calls.find((c) => c.method === "PATCH")?.clone().json()).toEqual({ due_date: "2026-12-19" });
  });

  it("shows deadlines and durations, and reschedules a task from its row", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/views/today": {
        day: "2026-12-21",
        overdue: [],
        today: [task({ id: "N", content: "Report", due_date: "2026-12-21", deadline_date: "2026-12-20", duration_minutes: 90 })],
      },
      "PATCH /api/v1/tasks/N": task({ id: "N" }),
    });
    renderAt("/today");
    const list = await screen.findByRole("list", { name: "Tasks due today" });
    expect(within(list).getByLabelText("Deadline Yesterday, passed")).toBeInTheDocument();
    expect(list).toHaveTextContent("1 h 30");
    await userEvent.click(within(list).getByRole("button", { name: "Reschedule Report" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /This weekend/ }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(await calls.find((c) => c.method === "PATCH")?.clone().json()).toEqual({ due_date: "2026-12-26" });
    expect(await screen.findByText("Task rescheduled")).toBeVisible();
  });

  it("shows Upcoming day by day, and pages two weeks at a time", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/views/upcoming": (request: Request) => {
        const start = new URL(request.url).searchParams.get("start") ?? "";
        return {
          start,
          overdue: [task({ id: "O", content: "Late one", due_date: "2020-01-01" })],
          days: [
            { day: start, tasks: [task({ id: "U", content: "Dentist", due_date: start, priority: 1 })] },
            { day: "2099-01-02", tasks: [] },
          ],
        };
      },
    });
    renderAt("/upcoming");
    expect(await screen.findByRole("list", { name: "Overdue tasks" })).toHaveTextContent("Late one");
    expect(screen.getByText("Dentist")).toBeVisible();
    expect(screen.getByText("No tasks")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Next 2 weeks" }));
    await vi.waitFor(() => expect(calls.filter((c) => c.url.includes("/views/upcoming"))).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    // Filters apply to every day.
    await userEvent.click(screen.getByRole("combobox", { name: "Priority" }));
    await userEvent.click(await screen.findByRole("option", { name: "P2" }));
    await vi.waitFor(() => expect(screen.queryByText("Dentist")).toBeNull());
  });

  it("sorts, groups and shows completed tasks in a project, and remembers it", async () => {
    localStorage.clear();
    fakeApi({
      ...base,
      "GET /api/v1/sections": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/projects/HOME/tasks": (request: Request) => {
        const open = [
          task({ id: "A", content: "Zebra", project_id: "HOME", priority: 2 }),
          task({ id: "B", content: "Apple", project_id: "HOME", priority: 1 }),
        ];
        const done = task({ id: "C", content: "Done one", project_id: "HOME", is_completed: true });
        return new URL(request.url).searchParams.get("include_completed") === "true" ? [...open, done] : open;
      },
      "POST /api/v1/tasks/C/reopen": task({ id: "C" }),
    });
    const view = renderAt("/projects/HOME");
    expect(await screen.findByRole("list", { name: "Home tasks" })).toHaveTextContent(/Zebra.*Apple/);
    await userEvent.click(screen.getByRole("combobox", { name: "Sort by" }));
    await userEvent.click(await screen.findByRole("option", { name: "Name" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Group by" }));
    await userEvent.click(await screen.findByRole("option", { name: "Priority" }));
    await userEvent.click(screen.getByRole("switch", { name: "Show completed tasks" }));
    expect(await screen.findByRole("heading", { name: "Priority 1" })).toBeVisible();
    expect(await screen.findByText("Done one")).toBeVisible();
    await userEvent.click(screen.getByRole("checkbox", { name: "Reopen Done one" }));
    expect(await screen.findByText("Task reopened")).toBeVisible();
    view.unmount();
    expect(JSON.parse(localStorage.getItem("praxis.view.project:HOME") ?? "{}")).toMatchObject({ sort: "name", group: "priority", showCompleted: true });
  });

  it("resets the options of the view bar, but not the layout", async () => {
    localStorage.setItem("praxis.view.today", JSON.stringify({ layout: "board", board: "label", sort: "name", priority: 1 }));
    fakeApi({ ...base, "GET /api/v1/labels": [], "GET /api/v1/views/today": { day: "2026-12-21", overdue: [], today: [], completed: [] } });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("button", { name: "Reset" }));
    expect(screen.queryByRole("button", { name: "Reset" })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("praxis.view.today") ?? "{}")).toMatchObject({ layout: "board", board: "label", sort: "manual", priority: null });
  });
});
