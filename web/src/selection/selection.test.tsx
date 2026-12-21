import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";

const projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home" })];
const tasks = ["Write", "Review", "Send", "File"].map((content, i) => task({ id: `T${i}`, content, project_id: "HOME" }));
const base = {
  "GET /api/v1/me": me,
  "GET /api/v1/projects": projects,
  "GET /api/v1/projects/HOME/tasks": tasks,
  "GET /api/v1/sections": [],
  "GET /api/v1/labels": [{ id: "L", name: "phone", color: "blue" }],
  "GET /api/v1/filters": [],
};

function open(batch: unknown = { undo: [{ task_id: "T0", action: "reopen" }] }) {
  const { calls } = fakeApi({ ...base, "POST /api/v1/tasks/batch": batch });
  render(
    <Providers>
      <MemoryRouter initialEntries={["/projects/HOME"]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
  return () => Promise.all(calls.filter((c) => c.method === "POST").map(async (c) => ((await c.clone().json()) as { operations: object[] }).operations));
}
const bar = () => within(screen.getByRole("toolbar", { name: "Bulk actions" }));

describe("bulk actions", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("completes the selected tasks, with undo", async () => {
    const sent = open();
    await userEvent.click(await screen.findByRole("button", { name: "Select" }));
    expect(bar().getByRole("button", { name: "Complete" })).toBeDisabled();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Write" }));
    await userEvent.click(screen.getByRole("button", { name: "Open Send" }));
    expect(bar().getByRole("status")).toHaveAccessibleName("2 tasks selected");
    await userEvent.click(bar().getByRole("button", { name: "Complete" }));
    expect(await screen.findByText("2 tasks completed")).toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () =>
      expect(await sent()).toEqual([
        [
          { action: "complete", task_id: "T0" },
          { action: "complete", task_id: "T2" },
        ],
        [{ task_id: "T0", action: "reopen" }],
      ]),
    );
  });

  it("selects with Ctrl and Shift, all at once, and stops with Esc", async () => {
    open();
    const user = userEvent.setup();
    const click = async (key: string, name: string) => {
      await user.keyboard(`{${key}>}`);
      await user.click(await screen.findByRole("button", { name: `Open ${name}` }));
      await user.keyboard(`{/${key}}`);
    };
    await click("Control", "Review");
    await click("Shift", "File");
    expect(bar().getByRole("status")).toHaveTextContent("3");
    await user.click(bar().getByRole("button", { name: "All" }));
    expect(bar().getByRole("status")).toHaveTextContent("4");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Complete Write" })).toBeInTheDocument();
  });

  it("sets dates, priority, project and labels", async () => {
    const sent = open({ undo: [] });
    const act = async (action: string, choice: () => Promise<void>) => {
      await userEvent.click(await screen.findByRole("button", { name: "Select" }));
      await userEvent.click(await screen.findByRole("checkbox", { name: "Select Write" }));
      await userEvent.click(bar().getByRole("button", { name: action }));
      await choice();
      await waitFor(() => expect(screen.queryByRole("toolbar")).not.toBeInTheDocument());
    };
    const item = (name: string | RegExp) => async () => userEvent.click(await screen.findByRole("menuitem", { name }));
    await act("Date", item("No date"));
    await act("Deadline", item("No deadline"));
    await act("Priority", item("P1"));
    await act("Move to project", item("Inbox"));
    await act("Labels", async () => {
      await userEvent.type(screen.getByRole("combobox", { name: "Add labels" }), "errand{Enter}");
      await userEvent.click(screen.getByRole("combobox", { name: "Remove labels" }));
      await userEvent.click(await screen.findByRole("option", { name: "phone" }));
      await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    const T0 = { action: "update", task_id: "T0" };
    expect(await sent()).toEqual([
      [{ ...T0, changes: { due_date: null, due_time: null, recurrence_rule: null } }],
      [{ ...T0, changes: { deadline_date: null } }],
      [{ ...T0, changes: { priority: 1 } }],
      [{ ...T0, changes: { project_id: "INBOX" } }],
      [{ ...T0, add_labels: ["errand"], remove_labels: ["phone"] }],
    ]);
  });

  it("keeps the selection when the change fails", async () => {
    open(() => Response.json({ error: { message: "the project is archived" } }, { status: 422 }));
    await userEvent.click(await screen.findByRole("button", { name: "Select" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select Write" }));
    await userEvent.click(bar().getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/Nothing changed: the project is archived/)).toBeInTheDocument();
    expect(bar().getByRole("status")).toHaveTextContent("1");
  });
});
