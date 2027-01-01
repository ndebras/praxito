import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { localMoment } from "../tasks/format";
import { describe as describeEvent } from "./ActivityPage";
import { daysBetween } from "./Completed";

function renderAt(path: string) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const now = new Date().toISOString();
const event = (fields: Record<string, unknown>) => ({
  id: "E",
  occurred_at: now,
  object_type: "task",
  object_id: "T1",
  action: "created",
  origin: "web",
  client: null,
  title: "Buy milk",
  before: null,
  after: null,
  ...fields,
});

describe("activity", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("describes events and reads instants in the user's zone", () => {
    expect(describeEvent(event({ action: "updated", after: { priority: 1, due_date: "2027-01-06" } }) as never)).toBe(
      "Changed task “Buy milk”: priority, due date",
    );
    expect(describeEvent(event({ action: "renamed", title: null, object_type: "label" }) as never)).toBe("Renamed label");
    expect(localMoment("2026-12-31T23:30:00Z", "Europe/Brussels")).toEqual({ day: "2027-01-01", time: "00:30" });
  });

  it("shows changes with their origin, completed tasks and MCP calls", async () => {
    const page = Array.from({ length: 100 }, (_v, i) => event({ id: `E${String(200 - i).padStart(3, "0")}`, title: `Task ${i}` }));
    const { calls } = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/activity": (request: Request) =>
        new URL(request.url).searchParams.get("before_id")
          ? [event({ id: "E001", action: "updated", origin: "mcp", client: "claude.ai", after: { priority: 1 } })]
          : page,
      "GET /api/v1/views/completed": [task({ id: "T9", content: "Pay rent", is_completed: true, completed_at: now })],
      "GET /api/v1/mcp-calls": [
        { id: "C2", occurred_at: now, client: "claude.ai", tool: "run_filter", arguments: "{}", ok: false, error: "unknown term", duration_ms: 4 },
        { id: "C1", occurred_at: now, client: null, tool: "get_overview", arguments: "{}", ok: true, error: null, duration_ms: 12 },
      ],
    });
    renderAt("/today");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("link", { name: "Activity" }));
    expect(await screen.findByText("Created task “Task 0”")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Show older changes" }));
    expect(await screen.findByText("Changed task “Buy milk”: priority")).toBeVisible();
    expect(screen.getByText("MCP · claude.ai")).toBeVisible();
    expect(calls.some((c) => new URL(c.url).searchParams.get("before_id") === "E101")).toBe(true);

    await userEvent.click(screen.getByRole("tab", { name: "Completed" }));
    expect(await screen.findByText("Pay rent")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Today · 1" })).toBeVisible();

    await userEvent.click(screen.getByRole("tab", { name: "MCP calls" }));
    expect(await screen.findByText("run_filter")).toBeVisible();
    expect(screen.getByText("Error")).toBeVisible();
    expect(screen.getByText(/unknown client · 12 ms/)).toBeVisible();
  });

  it("says when there is nothing to show", async () => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/activity": [],
      "GET /api/v1/views/completed": [],
      "GET /api/v1/mcp-calls": [],
    });
    renderAt("/activity");
    expect(await screen.findByText("No change yet.")).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Completed" }));
    expect(await screen.findByText("Nothing completed over this period.")).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "MCP calls" }));
    expect(await screen.findByText("No MCP call yet.")).toBeVisible();
  });

  it("chooses the period and the project of the completed tasks", async () => {
    const { calls } = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home" })],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/views/completed": [task({ id: "T9", content: "Pay rent", is_completed: true, completed_at: now })],
    });
    const asked = () => Object.fromEntries(new URL(calls.filter((c) => c.url.includes("/views/completed")).at(-1)!.url).searchParams);
    renderAt("/activity?tab=completed&from=2026-11-01&to=2026-11-30&project=HOME");
    expect(await screen.findByText("1 task completed")).toBeVisible();
    expect(asked()).toEqual({ start: "2026-11-01", days: "30", project_id: "HOME" });

    const choose = async (field: string, option: string) => {
      await userEvent.click(screen.getByRole("combobox", { name: new RegExp(field) }));
      await userEvent.click(await screen.findByRole("option", { name: option }));
    };
    await choose("Period", "Last 7 days");
    await vi.waitFor(() => expect(asked()).toEqual({ days: "7", project_id: "HOME" }));
    expect(screen.queryByLabelText("From")).toBeNull();
    await choose("Project", "All projects");
    await vi.waitFor(() => expect(asked()).toEqual({ days: "7" }));

    await choose("Period", "Choose dates");
    const before = calls.length;
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2020-01-01" } });
    expect(await screen.findByText("Choose a period of one year at most.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2999-01-01" } });
    expect(await screen.findByText("The first day is after the last one.")).toBeVisible();
    expect(calls.slice(before).every((c) => new URL(c.url).searchParams.get("start")?.startsWith("20"))).toBe(true);
    expect(daysBetween("2026-10-20", "2026-10-31")).toBe(12); // over the end of summer time
  });

  it("says that it is loading while the list of the previous choice is still there", async () => {
    let answer = () => {};
    const late = new Promise<void>((resolve) => (answer = resolve));
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/views/completed": async (request: Request) => {
        if (new URL(request.url).searchParams.get("days") !== "7") return [task({ id: "T9", content: "Pay rent", is_completed: true, completed_at: now })];
        await late;
        return [];
      },
    });
    renderAt("/activity?tab=completed");
    expect(await screen.findByText("1 task completed")).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();

    await userEvent.click(screen.getByRole("combobox", { name: /Period/ }));
    await userEvent.click(await screen.findByRole("option", { name: "Last 7 days" }));
    expect(await screen.findByRole("progressbar", { name: "Loading completed tasks" })).toBeVisible();
    expect(screen.queryByText("1 task completed")).toBeNull();
    answer();
    expect(await screen.findByText("Nothing completed over this period.")).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
