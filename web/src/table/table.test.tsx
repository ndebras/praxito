import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { nextSort, sortRows, type TableSort } from "./columns";

const projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home", view_style: "table" })];
const byId = new Map(projects.map((p) => [p.id, p]));
const rows = [
  task({ id: "A", content: "Step 10", due_date: "2027-01-05", priority: 4, labels: ["b", "a"] }),
  task({ id: "B", content: "step 2", due_date: "2027-01-05", due_time: "09:00:00", priority: 1, project_id: "HOME", deadline_date: "2027-02-01" }),
  task({ id: "C", content: "Élan", priority: 2, labels: ["c"] }),
];
const order = (sort: TableSort | null) => sortRows(rows, sort, byId).map((t) => t.id).join("");

describe("table order", () => {
  it("sorts by each column, empty cells last both ways", () => {
    expect(order(null)).toBe("ABC");
    expect(order({ by: "name", descending: false })).toBe("CBA");
    expect(order({ by: "date", descending: false })).toBe("BAC");
    expect(order({ by: "date", descending: true })).toBe("ABC");
    expect(order({ by: "deadline", descending: true })).toBe("BAC");
    expect(order({ by: "priority", descending: false })).toBe("BCA");
    expect(order({ by: "project", descending: false })).toBe("BAC");
    expect(order({ by: "labels", descending: true })).toBe("CAB");
  });

  it("goes from ascending to descending, then back to the order of the view", () => {
    const up = nextSort(null, "date");
    const down = nextSort(up, "date");
    expect([up, down, nextSort(down, "date")]).toEqual([{ by: "date", descending: false }, { by: "date", descending: true }, null]);
    expect(nextSort(down, "name")).toEqual({ by: "name", descending: false });
  });
});

describe("table view", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const renderAt = (path: string, answers: Record<string, unknown>) => {
    fakeApi({ "GET /api/v1/me": me, "GET /api/v1/projects": projects, "GET /api/v1/labels": [], "GET /api/v1/filters": [], ...answers });
    render(
      <Providers>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
  };
  const names = (table: HTMLElement) => within(table).getAllByRole("rowheader").map((cell) => within(cell).getByRole("button").getAttribute("aria-label"));

  it("shows a project as a table and sorts it by a header", async () => {
    renderAt("/projects/HOME", { "GET /api/v1/projects/HOME/tasks": [...rows, task({ id: "S", content: "Sub", parent_id: "X", parent_content: "Parent", recurrence_rule: "FREQ=DAILY", due_date: "2020-01-06" })] });
    const table = await screen.findByRole("table", { name: "Home tasks" });
    expect(names(table)).toEqual(["Open Step 10", "Open step 2", "Open Élan", "Open Sub"]);
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Task", "Date", "Deadline", "Priority", "Project", "Labels"]);
    expect(within(table).getByRole("row", { name: /step 2/ })).toHaveTextContent("P1Home");
    expect(within(table).getByText("In Parent")).toBeVisible();
    await userEvent.click(within(table).getByRole("button", { name: "Priority" }));
    expect(names(table)[0]).toBe("Open step 2");
    expect(within(table).getByRole("columnheader", { name: "Priority" })).toHaveAttribute("aria-sort", "ascending");
    // Its own sort: the one of the list does not show.
    expect(screen.queryByRole("combobox", { name: "Sort by" })).toBeNull();
  });

  it("shows Today as a table", async () => {
    localStorage.setItem("praxis.view.today", JSON.stringify({ layout: "table" }));
    renderAt("/today", { "GET /api/v1/views/today": { day: "2027-01-05", overdue: [rows[2]], today: [rows[0]], completed: [] } });
    expect(names(await screen.findByRole("table", { name: "Tasks due today" }))).toEqual(["Open Élan", "Open Step 10"]);
  });

  it("shows a task found by two parts of a filter once", async () => {
    localStorage.setItem("praxis.view.label:phone", JSON.stringify({ layout: "table" }));
    renderAt("/labels/phone", { "GET /api/v1/views/filter": [{ query: "@phone", tasks: rows }, { query: "p1", tasks: [rows[1]] }] });
    expect(names(await screen.findByRole("table", { name: "@phone tasks" }))).toHaveLength(3);
  });
});
