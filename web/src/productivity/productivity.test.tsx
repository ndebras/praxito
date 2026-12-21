import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me } from "../test/fakeApi";
import { axisTicks } from "./charts";
import { weekPoints } from "./Karma";
import { compared } from "./ProductivityPage";

it("gives round gridlines", () => {
  expect(axisTicks(0)).toEqual([0, 1]);
  expect(axisTicks(3)).toEqual([0, 1, 2, 3]);
  expect(axisTicks(7)).toEqual([0, 2, 4, 6, 8]);
  expect(axisTicks(90)).toEqual([0, 25, 50, 75, 100]);
});

it("compares this week to the last one", () => {
  expect([compared(5, 2), compared(2, 2), compared(1, 4)]).toEqual(["3 more than last week", "as many as last week", "3 to reach last week"]);
});

it("sums up the points of the week", () => {
  const day = { day: "2026-12-21", completed: 0, bonus: 0, late: 0 };
  expect(weekPoints([day])).toBe("0 points in the last 7 days");
  expect(weekPoints([{ ...day, completed: 9, bonus: 5 }, { ...day, late: 2 }])).toBe("+12 points in the last 7 days: 9 for tasks, 5 for goals reached, 2 lost on late tasks");
  expect(weekPoints([{ ...day, late: 2 }])).toBe("−2 points in the last 7 days: 2 lost on late tasks");
});

const karma = {
  points: 1234,
  level: "Advanced",
  level_points: 1000,
  next_level: "Professional",
  next_level_points: 2500,
  goals: { daily: 3, weekly: 10, days_off: [6, 7] },
  today_count: 3,
  week_count: 4,
  daily_streak: { current: 1, best: 9 },
  weekly_streak: { current: 2, best: 2 },
  days: [{ day: "2026-12-22", completed: 6, bonus: 5, late: 0 }],
};

describe("productivity page", () => {
  afterEach(() => vi.unstubAllGlobals());

  const open = (projects: object[]) => {
    const api = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/karma": karma,
      "PUT /api/v1/settings/goals": karma.goals,
      "GET /api/v1/productivity": {
        today: "2026-12-22",
        days: [
          { day: "2026-12-21", count: 1 },
          { day: "2026-12-22", count: 3 },
        ],
        weeks: [
          { start: "2026-12-14", count: 6 },
          { start: "2026-12-21", count: 4 },
        ],
        projects,
      },
    });
    render(
      <Providers>
        <MemoryRouter initialEntries={["/productivity"]}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    return api;
  };

  it("shows Karma and its goals", async () => {
    open([]);
    const section = await screen.findByRole("region", { name: "Karma" });
    expect(section).toHaveTextContent("Karma points1,234Advanced, 1,266 to Professional");
    expect(section).toHaveTextContent("Daily streak1 dayBest: 9 days");
    expect(section).toHaveTextContent("Today's goalReached: 3 of 3");
    expect(within(section).getByRole("progressbar", { name: "This week's goal" })).toHaveAttribute("aria-valuenow", "40");
  });

  it("changes the goals", async () => {
    const { calls } = open([]);
    await userEvent.click(await screen.findByRole("button", { name: "Change goals" }));
    const dialog = screen.getByRole("dialog", { name: "Goals" });
    const daily = within(dialog).getByRole("textbox", { name: "Tasks per day" });
    await userEvent.clear(daily);
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(daily, "7");
    await userEvent.click(within(dialog).getByRole("button", { name: "Saturday" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const put = calls.find((c) => c.method === "PUT")!;
    expect(await put.clone().json()).toEqual({ daily: 7, weekly: 10, days_off: [7] });
  });

  it("shows the counts by day, week and project", async () => {
    open([{ project_id: "W", name: "Work", count: 9 }, { project_id: null, name: "Deleted projects", count: 1 }]);
    expect(await screen.findByText("2 to reach last week")).toBeVisible();
    const days = screen.getByRole("region", { name: "Completed per day" });
    expect(within(days).getByRole("img", { name: "Tue 22 Dec: 3 tasks" })).toBeInTheDocument();
    await userEvent.click(within(days).getByRole("button", { name: "Show as table" }));
    expect(within(days).getAllByRole("row").map((r) => r.textContent)).toEqual(["DayTasks", "Tue 22 Dec3", "Mon 21 Dec1"]);
    expect(screen.getByRole("list", { name: "Completed per week" })).toHaveTextContent("This week4Last week6");
    expect(screen.getByRole("link", { name: "Work" })).toHaveAttribute("href", "/projects/W");
  });

  it("says when nothing was completed", async () => {
    open([]);
    expect(await screen.findByText("Nothing completed in these weeks yet.")).toBeVisible();
  });
});
