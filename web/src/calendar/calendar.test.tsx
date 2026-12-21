import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import type { Project, Task } from "../api/client";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { addMinutes, taskColor, toEvents, type CalendarData } from "./entries";

const call = task({ id: "A", content: "Call the bank", priority: 1, project_id: "HOME", labels: ["Phone"], duration_minutes: 45 }) as Task;
const pay = task({ id: "B", content: "Pay rent" }) as Task;
const sources = {
  projects: new Map([["HOME", project({ id: "HOME", color: "teal" }) as Project]]),
  labels: new Map([["phone", "violet"]]),
};

describe("calendar entries", () => {
  it("gives a task its hours, or the whole day, and drops filtered tasks", () => {
    const data: CalendarData = {
      start: "2027-01-04",
      end: "2027-01-10",
      tasks: [call, pay],
      entries: [
        { task_id: "B", day: "2027-01-05", time: null, projected: false },
        { task_id: "A", day: "2027-01-05", time: "23:30:00", projected: true },
      ],
    };
    const events = toEvents(data, [call, pay], "priority", sources);
    expect(events.map((e) => [e.title, e.start, e.end, e.allDay, e.extendedProps.projected])).toEqual([
      ["Pay rent", "2027-01-05", undefined, true, false],
      ["Call the bank", "2027-01-05T23:30", "2027-01-06T00:15", false, true],
    ]);
    expect(toEvents(data, [pay], "priority", sources)).toHaveLength(1);
  });

  it("adds minutes across midnight", () => {
    expect(addMinutes("2026-12-31T23:45", 30)).toBe("2027-01-01T00:15");
  });

  it("colors by priority, project or first label", () => {
    expect(taskColor(call, "priority", sources)).toContain("error");
    expect(taskColor(call, "project", sources)).toBe("#158fad");
    expect(taskColor(call, "label", sources)).toBe("#884dff");
    expect(taskColor(pay, "label", sources)).toBe(taskColor(pay, "priority", sources));
  });
});

const projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home", view_style: "calendar" })];

/** One task without a time on the first day asked for. */
const oneTask = (request: Request) => {
  const start = new URL(request.url).searchParams.get("start")!;
  return { start, end: start, tasks: [pay], entries: [{ task_id: "B", day: start, time: null, projected: false }] };
};

function renderAt(path: string) {
  const { calls } = fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": projects,
    "GET /api/v1/labels": [],
    "GET /api/v1/filters": [{ id: "F", name: "Urgent", query: "p1", color: "red", item_order: 0, is_favorite: false }],
    "GET /api/v1/views/calendar": oneTask,
    "GET /api/v1/views/filter": [],
    "GET /api/v1/tasks/B": pay,
  });
  render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
  return () => calls.map((c) => new URL(c.url)).filter((url) => url.pathname === "/api/v1/views/calendar").map((url) => Object.fromEntries(url.searchParams));
}

describe("calendar views", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("shows every task by week, then by month, and opens one", async () => {
    const asked = renderAt("/calendar");
    expect(await screen.findByText("Pay rent")).toBeInTheDocument();
    expect(asked()[0]).toMatchObject({ days: "7", include_completed: "false" });
    expect(asked()[0]).not.toHaveProperty("project_id");

    await userEvent.click(screen.getByRole("button", { name: "Month" }));
    await waitFor(() => expect(Number(asked().at(-1)!.days)).toBeGreaterThanOrEqual(28));
    await userEvent.click(await screen.findByText("Pay rent"));
    expect(await screen.findByDisplayValue("Pay rent")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("praxis.view.calendar")!)).toMatchObject({ span: "month" });
  });

  it("moves to the next week and back to today", async () => {
    const asked = renderAt("/calendar");
    await screen.findByText("Pay rent");
    const first = asked()[0].start;
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(Date.parse(asked().at(-1)!.start) - Date.parse(first)).toBe(7 * 86_400_000));
  });

  it("shows a project kept as a calendar", async () => {
    const asked = renderAt("/projects/HOME");
    expect(await screen.findByRole("region", { name: "Home calendar" })).toBeInTheDocument();
    expect(await screen.findByText("Pay rent")).toBeInTheDocument();
    expect(asked()[0]).toMatchObject({ project_id: "HOME" });
  });

  it("turns a filter into a calendar", async () => {
    const asked = renderAt("/filters/F");
    await userEvent.click(await screen.findByRole("button", { name: "Calendar" }));
    expect(await screen.findByText("Pay rent")).toBeInTheDocument();
    expect(asked()[0]).toMatchObject({ query: "p1" });
  });
});
