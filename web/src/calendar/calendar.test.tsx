import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import type { Project, Task } from "../api/client";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { addMinutes, plainText, taskColor, toAppointmentEvents, toEvents, type CalendarData } from "./entries";
import { inContext } from "./useDraft";
import { planPatch, unplanned, withPlan } from "./usePlan";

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
        { task_id: "B", day: "2027-01-05", time: null, projected: false, deadline: false },
        { task_id: "A", day: "2027-01-05", time: "23:30:00", projected: true, deadline: false },
      ],
    };
    const events = toEvents(data, [call, pay], "priority", sources);
    expect(events.map((e) => [e.title, e.start, e.end, e.allDay, e.extendedProps.projected])).toEqual([
      ["Pay rent", "2027-01-05", undefined, true, false],
      ["Call the bank", "2027-01-05T23:30", "2027-01-06T00:15", false, true],
    ]);
    // Only the due date itself can move, and only hours can stretch.
    expect(events.map((e) => [e.startEditable, e.durationEditable])).toEqual([[true, false], [false, false]]);
    expect(toEvents(data, [pay], "priority", sources)).toHaveLength(1);
  });

  it("shows a deadline that does not move", () => {
    const data: CalendarData = { start: "2027-01-04", end: "2027-01-10", tasks: [call], entries: [{ task_id: "A", day: "2027-01-06", time: null, projected: false, deadline: true }] };
    expect(toEvents(data, [call], "priority", sources)).toEqual([expect.objectContaining({ id: "A:deadline", start: "2027-01-06", allDay: true, startEditable: false })]);
  });

  it("shows a description as plain text", () => {
    expect(plainText("## Plan\n\n- [ ] **Call** [Ann](https://example.com)")).toBe("Plan - [ ] Call Ann");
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

const appointment = { id: "x:2027", agenda: "Home", title: "Dentist", location: "Main street 1", start: "2027-01-05T10:00:00+01:00", end: "2027-01-05T11:00:00+01:00", all_day: false };

it("shows appointments that cannot be changed", () => {
  expect(toAppointmentEvents([appointment])).toEqual([
    expect.objectContaining({ id: "appointment:x:2027", start: appointment.start, startEditable: false, durationEditable: false }),
  ]);
});

describe("planning", () => {
  it("keeps a floating time floating and a fixed one fixed, in the user's zone", () => {
    const plan = { day: "2027-01-05", time: "10:00" };
    expect(planPatch(pay, plan, "Europe/Brussels")).toEqual({ due_date: "2027-01-05", due_time: "10:00", due_timezone: null });
    const fixed = { ...pay, due_timezone: "Asia/Tokyo" };
    expect(planPatch(fixed, { ...plan, minutes: 90 }, "Europe/Brussels")).toMatchObject({ due_timezone: "Europe/Brussels", duration_minutes: 90 });
    expect(planPatch(fixed, { day: "2027-01-05", time: null }, "Europe/Brussels")).toMatchObject({ due_time: null, due_timezone: null });
  });

  it("puts a task back to plan; a recurring one keeps its date", () => {
    const dated = { ...call, due_date: "2027-01-05", due_time: "09:00:00" };
    expect(unplanned(dated)).toEqual({ day: null, time: null });
    expect(unplanned({ ...dated, recurrence_rule: "FREQ=DAILY" })).toEqual({ day: "2027-01-05", time: null });
    const data: CalendarData = { start: "2027-01-04", end: "2027-01-10", tasks: [dated], entries: [{ task_id: "A", day: "2027-01-05", time: "09:00:00", projected: false, deadline: false }] };
    expect(withPlan(data, dated, unplanned(dated)).entries).toEqual([]);
  });

  it("keeps a new task in the view it is added from", () => {
    expect(inContext("Call Ann", { priority: 1, label: "phone" })).toBe("Call Ann p1 @phone");
    expect(inContext("Call Ann p2 @phone", { priority: 1, label: "phone" })).toBe("Call Ann p2 @phone");
    expect(inContext("Call Ann", { priority: null, label: null }, "@phone")).toBe("Call Ann @phone");
    expect(inContext("Call Ann", { priority: null, label: null }, "today & p1")).toBe("Call Ann");
  });

  it("shows the task at its new place before the server answers", () => {
    const before: CalendarData = {
      start: "2027-01-04",
      end: "2027-01-10",
      tasks: [call],
      entries: [
        { task_id: "A", day: "2027-01-05", time: "09:00:00", projected: false, deadline: false },
        { task_id: "A", day: "2027-01-06", time: "09:00:00", projected: true, deadline: false },
      ],
    };
    const after = withPlan(before, call, { day: "2027-01-07", time: "11:00", minutes: 15 });
    expect(after.tasks).toEqual([expect.objectContaining({ id: "A", duration_minutes: 15 })]);
    expect(after.entries.map((e) => [e.day, e.projected])).toEqual([
      ["2027-01-06", true],
      ["2027-01-07", false],
    ]);
  });
});

const projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home", view_style: "calendar" })];

/** One task without a time on the first day asked for. */
const oneTask = (request: Request) => {
  const start = new URL(request.url).searchParams.get("start")!;
  return { start, end: start, tasks: [pay], entries: [{ task_id: "B", day: start, time: null, projected: false, deadline: false }] };
};

function renderAt(path: string) {
  const { calls } = fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": projects,
    "GET /api/v1/labels": [],
    "GET /api/v1/filters": [{ id: "F", name: "Urgent", query: "p1", color: "red", item_order: 0, is_favorite: false }],
    "GET /api/v1/views/calendar": oneTask,
    "GET /api/v1/views/filter": [],
    "GET /api/v1/appointments": { configured: true, failed: ["Home"], appointments: [appointment] },
    "GET /api/v1/views/unscheduled": [task({ id: "C", content: "Sort photos" }), task({ id: "D", content: "Paint", project_id: "HOME", labels: ["diy"], due_date: "2020-01-06" })],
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

  it("warns when the agenda does not answer and hides its appointments on request", async () => {
    renderAt("/calendar");
    expect(await screen.findByText(/Home does not answer/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Appointments" }));
    expect(screen.queryByText(/Home does not answer/)).toBeNull();
    expect(screen.getByRole("button", { name: "Appointments" })).toHaveAttribute("aria-pressed", "false");
  });

  it("lists the tasks to plan, by project or label", async () => {
    renderAt("/calendar");
    // Shown from the start.
    const list = await screen.findByRole("list", { name: "Tasks to plan" });
    await waitFor(() => expect(list).toHaveTextContent("Sort photosInboxPaintMon 6 Jan 2020Home"));
    await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
    await userEvent.click(await screen.findByRole("option", { name: "Home" }));
    expect(list).toHaveTextContent(/^Paint/);
    await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
    await userEvent.click(await screen.findByRole("option", { name: "Inbox" }));
    expect(list).toHaveTextContent(/^Sort photos/);
    await userEvent.click(screen.getByRole("button", { name: "To plan" }));
    expect(screen.queryByRole("list", { name: "Tasks to plan" })).toBeNull();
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
