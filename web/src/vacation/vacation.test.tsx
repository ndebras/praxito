import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, task } from "../test/fakeApi";
import { addDays, isoToday } from "../tasks/format";
import { vacationLabel } from "./vacation";

const today = isoToday("Europe/Brussels");

function open(path: string, routes: Record<string, unknown>) {
  const api = fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": [],
    "GET /api/v1/labels": [],
    "GET /api/v1/filters": [],
    "GET /api/v1/views/today": { day: today, overdue: [], today: [], completed: [] },
    ...routes,
  });
  render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
  return api;
}

const body = (calls: Request[], method: string, end: string) => calls.find((c) => c.method === method && c.url.endsWith(end))!.clone().json();

it("says which vacation it is", () => {
  const days = { start: "2027-01-02", end: "2027-01-10" };
  expect(vacationLabel({ ...days, active: true })).toBe("On vacation until Sun 10 Jan");
  expect(vacationLabel({ ...days, end: null, active: true })).toBe("On vacation");
  expect(vacationLabel({ ...days, active: false })).toBe("Vacation planned from Sat 2 Jan to Sun 10 Jan");
});

describe("vacation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is turned on in the settings, then ended", async () => {
    let current: object | null = null;
    const { calls } = open("/settings", {
      "GET /api/v1/vacation": () => ({ current, back: null }),
      "PUT /api/v1/vacation": () => ({ current: (current = { start: today, end: addDays(today, 7), active: true }), back: null }),
      "DELETE /api/v1/vacation": () => ({ current: (current = null), back: null }),
    });
    const form = within(await screen.findByRole("form", { name: "Vacation" }));
    fireEvent.change(form.getByLabelText("Last day"), { target: { value: addDays(today, -1) } });
    expect(form.getByRole("button", { name: "Turn on" })).toBeDisabled();
    fireEvent.change(form.getByLabelText("Last day"), { target: { value: addDays(today, 7) } });
    await userEvent.click(form.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText(/^On vacation until/)).toBeVisible();
    expect(await body(calls, "PUT", "/vacation")).toEqual({ start: today, end: addDays(today, 7) });
    await userEvent.click(screen.getByRole("button", { name: "I am back" }));
    expect(await screen.findByRole("button", { name: "Turn on" })).toBeVisible();
  });

  it("shows on Today while it lasts", async () => {
    open("/today", { "GET /api/v1/vacation": { current: { start: today, end: null, active: true }, back: null } });
    expect(await screen.findByText("On vacation: reminders and streaks are paused.")).toBeVisible();
  });

  it("reschedules what was due meanwhile, a few at a time", async () => {
    let tasks = [task({ id: "A", content: "Bills", due_date: "2026-01-02" }), task({ id: "B", content: "Garden", due_date: "2026-01-03" })];
    const { calls } = open("/today", {
      "GET /api/v1/vacation": () => ({ current: null, back: tasks.length ? { start: "2026-01-01", end: "2026-01-05", tasks } : null }),
      "POST /api/v1/tasks/batch": async (request: Request) => {
        const { operations } = (await request.clone().json()) as { operations: { task_id: string }[] };
        tasks = tasks.filter((t) => !operations.some((o) => o.task_id === t.id));
        return { undo: [] };
      },
    });
    expect(await screen.findByText(/2 tasks were due during your vacation/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Back from vacation" }));
    await userEvent.click(dialog.getByRole("checkbox", { name: "Garden" }));
    await userEvent.click(dialog.getByRole("button", { name: "Move 1 task" }));
    await waitFor(() => expect(dialog.queryByText("Bills")).not.toBeInTheDocument());
    expect(await body(calls, "POST", "/batch")).toEqual({ operations: [{ task_id: "A", action: "update", changes: { due_date: today } }] });
    await userEvent.click(dialog.getByRole("button", { name: "Move 1 task" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText(/due during your vacation/)).not.toBeInTheDocument();
  });

  it("can leave them overdue", async () => {
    const { calls } = open("/today", {
      "GET /api/v1/vacation": { current: null, back: { start: "2026-01-01", end: "2026-01-05", tasks: [task({ id: "A", content: "Bills" })] } },
      "POST /api/v1/vacation/reviewed": () => new Response(null, { status: 204 }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Reschedule" }));
    await userEvent.click(screen.getByRole("button", { name: "Leave them overdue" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.some((c) => c.url.endsWith("/vacation/reviewed"))).toBe(true);
  });
});
