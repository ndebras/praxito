import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me } from "../test/fakeApi";
import { axisTicks } from "./charts";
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

describe("productivity page", () => {
  afterEach(() => vi.unstubAllGlobals());

  const open = (projects: object[]) => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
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
  };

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
