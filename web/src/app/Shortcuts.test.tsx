import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project } from "../test/fakeApi";

describe("keyboard shortcuts", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("navigates with G then a letter, and lists the shortcuts on ?", async () => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
      "GET /api/v1/views/today": { day: "2026-12-21", overdue: [], today: [], completed: [] },
      "GET /api/v1/views/inbox": [],
      "GET /api/v1/sections": [],
      "GET /api/v1/views/upcoming": { start: "2026-12-21", overdue: [], days: [] },
    });
    render(
      <Providers>
        <MemoryRouter initialEntries={["/today"]}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    expect(await screen.findByRole("heading", { name: "Today", level: 1 })).toBeVisible();
    await userEvent.keyboard("gi");
    expect(await screen.findByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
    await userEvent.keyboard("gu");
    expect(await screen.findByRole("heading", { name: "Upcoming", level: 1 })).toBeVisible();
    await userEvent.keyboard("?");
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toHaveTextContent("Go to Today");
  });
});
