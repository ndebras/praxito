import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, section, task } from "../test/fakeApi";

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

/** A fake task store: GET returns it, PATCH merges the body into it. */
function setup(fields: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  let current = task({ id: "T1", content: "Buy milk", description: "Semi-skimmed", labels: ["shop"], ...fields });
  const patches: unknown[] = [];
  const api = fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": projects,
    "GET /api/v1/labels": [{ id: "L1", name: "shop", color: "grey", item_order: 0, is_favorite: false }],
    "GET /api/v1/views/inbox": () => [current],
    "GET /api/v1/tasks/T1": () => current,
    "PATCH /api/v1/tasks/T1": async (request: Request) => {
      const body = await request.json();
      patches.push(body);
      current = { ...current, ...body };
      return current;
    },
    ...extra,
  });
  return { ...api, patches };
}

describe("task details", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns the automatic reminder off and on again for one task", async () => {
    const { patches } = setup({ due_date: "2026-12-21", due_time: "15:00:00" }, { "GET /api/v1/tasks/T1/reminders": [] });
    renderAt("/inbox?task=T1");
    await userEvent.click(await screen.findByRole("button", { name: "Remove: 30 min before (automatic)" }));
    await userEvent.click(await screen.findByRole("button", { name: "30 min before (automatic)" }));
    expect(await screen.findByRole("button", { name: "Remove: 30 min before (automatic)" })).toBeInTheDocument();
    expect(patches).toEqual([{ auto_reminder: false }, { auto_reminder: true }]);
  });

  it("completes a recurring task and resets its sub-tasks, with undo", async () => {
    const sent: unknown[] = [];
    const undo = [{ task_id: "T1", action: "update", changes: { due_date: "2026-12-21" } }, { task_id: "T2", action: "complete" }];
    setup(
      { due_date: "2026-12-21", recurrence_rule: "FREQ=WEEKLY", recurrence_text: "every week", subtasks: { completed: 1, total: 2 } },
      {
        "POST /api/v1/tasks/batch": async (request: Request) => {
          sent.push(((await request.json()) as { operations: unknown }).operations);
          return { undo };
        },
      },
    );
    renderAt("/inbox?task=T1");
    await userEvent.click(await screen.findByRole("button", { name: "Complete and reset sub-tasks" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo", hidden: true }));
    await vi.waitFor(() => expect(sent).toEqual([[{ task_id: "T1", action: "complete_and_reset" }], undo]));
  });

  it("completes from the panel, once the title being typed is saved", async () => {
    let completed = false;
    const order: string[] = [];
    const { patches } = setup({}, {
      "POST /api/v1/tasks/T1/complete": () => (order.push(`complete after ${patches.length} save`), (completed = true), task({ id: "T1", is_completed: true })),
    });
    renderAt("/inbox?task=T1");
    await userEvent.type(await screen.findByRole("textbox", { name: "Title" }), " today");
    await userEvent.click(screen.getByRole("button", { name: "Complete" }));
    await vi.waitFor(() => expect(completed).toBe(true));
    expect(order).toEqual(["complete after 1 save"]);
    expect(await screen.findByText("Task completed")).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays open when the task cannot be completed", async () => {
    setup({}, { "POST /api/v1/tasks/T1/complete": () => Response.json({ error: { message: "Server is busy" } }, { status: 503 }) });
    renderAt("/inbox?task=T1");
    await userEvent.click(await screen.findByRole("button", { name: "Complete" }));
    expect(await screen.findByText(/Server is busy/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Task details" })).toBeVisible();
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Complete" })).toBeEnabled());
  });

  it("reopens a completed task", async () => {
    let reopened = false;
    setup({ is_completed: true }, { "POST /api/v1/tasks/T1/reopen": () => ((reopened = true), task({ id: "T1" })) });
    renderAt("/inbox?task=T1");
    await userEvent.click(await screen.findByRole("button", { name: "Reopen" }));
    await vi.waitFor(() => expect(reopened).toBe(true));
  });

  it("opens from the list and closes", async () => {
    setup();
    renderAt("/inbox");
    await userEvent.click(await screen.findByRole("button", { name: "Open Buy milk" }));
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    expect(await within(panel).findByRole("textbox", { name: "Title" })).toHaveValue("Buy milk");
    expect(await within(panel).findByRole("textbox", { name: "Description" })).toHaveTextContent("Semi-skimmed");
    await userEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("saves the title and description on blur", async () => {
    const { patches, calls } = setup();
    renderAt("/inbox?task=T1");
    const title = await screen.findByRole("textbox", { name: "Title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Buy oat milk");
    await userEvent.tab();
    await vi.waitFor(() => expect(patches).toEqual([{ content: "Buy oat milk" }]));
    // The list behind the modal panel is hidden from assistive tech, but refreshed.
    expect(await screen.findByRole("button", { name: "Open Buy oat milk", hidden: true })).toBeInTheDocument();
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.headers.get("X-CSRF-Token")).toBe("csrf-1");

    const description = await screen.findByRole("textbox", { name: "Description" });
    await userEvent.click(description);
    await userEvent.tab();
    expect(patches).toHaveLength(1); // unchanged: nothing sent
  });

  it("reads what is added to the title as quick add does, and nothing else in it", async () => {
    const sentences: { text: string; ignored: [number, number][] }[] = [];
    const none = { priority: null, project_id: null, section_id: null, labels: [], new_labels: [], unknown_projects: [], reminders: [], untimed_reminders: [], recurrence_text: null, recurrence_rule: null, due_date: null, due_time: null, deadline_date: null, duration_minutes: null };
    const { patches } = setup(
      { content: "Read Monday news", due_time: "09:00:00", due_date: "2026-12-20" },
      {
        "POST /api/v1/quick-add/parse": async (request: Request) => {
          const body = await request.json();
          sentences.push(body);
          const monday = { kind: "date", start: 5, end: 11, text: "Monday", value: "" };
          const today = { kind: "date", start: 17, end: 22, text: "today", value: "" };
          return body.ignored.some(([start]: [number, number]) => start === 5)
            ? { ...none, content: "Read Monday news", due_date: "2026-12-22", labels: ["home"], tokens: [today] }
            : { ...none, content: "Read news today", due_date: "2026-12-28", tokens: [monday] };
        },
      },
    );
    renderAt("/inbox?task=T1");
    const title = await screen.findByRole("textbox", { name: "Title" });
    await userEvent.type(title, " today @home");
    expect(await screen.findByRole("button", { name: "Keep “today” in the title (date)" })).toBeVisible();
    expect(patches).toEqual([]);
    await userEvent.tab();
    await vi.waitFor(() => expect(patches).toEqual([{ content: "Read Monday news", due_date: "2026-12-22", labels: ["shop", "home"] }]));
    expect(sentences.at(-1)?.ignored).toEqual([[5, 11]]);
    // The title is the same as before: the field drops the words that were understood.
    await vi.waitFor(() => expect(title).toHaveValue("Read Monday news"));
    await userEvent.click(await screen.findByRole("button", { name: "Undo", hidden: true }));
    await vi.waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toMatchObject({ content: "Read Monday news", due_date: "2026-12-20", due_time: "09:00:00", labels: ["shop"] });
  });

  it("edits date, time, priority and project", async () => {
    const { patches } = setup();
    renderAt("/inbox?task=T1");
    const date = await screen.findByLabelText("Date");
    expect(screen.getByLabelText("Time")).toBeDisabled();
    fireEvent.change(date, { target: { value: "2027-01-04" } });
    await vi.waitFor(() => expect(screen.getByLabelText("Time")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "15:30" } });
    await vi.waitFor(() => expect(patches).toHaveLength(2));

    await userEvent.click(screen.getByRole("combobox", { name: "Priority" }));
    await userEvent.click(await screen.findByRole("option", { name: "P1" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Project" }));
    await userEvent.click(await screen.findByRole("option", { name: "Home" }));
    await vi.waitFor(() =>
      expect(patches).toEqual([{ due_date: "2027-01-04" }, { due_time: "15:30" }, { priority: 1 }, { project_id: "HOME" }]),
    );

    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "" } });
    await vi.waitFor(() => expect(patches.at(-1)).toEqual({ due_date: null, due_time: null, recurrence_rule: null }));
  });

  it("saves a date typed on a keyboard when its field is left, not the years on the way", async () => {
    const { patches } = setup({ due_date: "2026-12-23", due_time: "15:00:00" });
    renderAt("/inbox?task=T1");
    const date = await screen.findByLabelText("Date");
    const type = (value: string) => {
      fireEvent.keyDown(date, { key: "2" });
      fireEvent.change(date, { target: { value } });
    };
    for (const value of ["", "0002-12-24", "0020-12-24", "0202-12-24"]) type(value);
    fireEvent.blur(date);
    expect(date).toHaveValue("2026-12-23"); // half typed: as it was
    expect(patches).toEqual([]);
    type("2026-12-24");
    expect(patches).toEqual([]);
    fireEvent.blur(date);
    await vi.waitFor(() => expect(patches).toEqual([{ due_date: "2026-12-24" }]));
  });

  it("saves a date being typed when the panel is closed", async () => {
    const { patches } = setup({ due_date: "2026-12-23" });
    renderAt("/inbox?task=T1");
    const date = await screen.findByLabelText("Date");
    fireEvent.keyDown(date, { key: "4" });
    fireEvent.change(date, { target: { value: "2026-12-24" } });
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(patches).toEqual([{ due_date: "2026-12-24" }]));
  });

  it("sets a recurrence from words, and clears it", async () => {
    const { patches } = setup(
      {},
      {
        "POST /api/v1/quick-add/parse": async (request: Request) => {
          const { text } = await request.json();
          return text === "tous les lundis"
            ? { content: "", recurrence_text: "tous les lundis", recurrence_rule: "FREQ=WEEKLY;BYDAY=MO", recurrence_from_completion: false, recurrence_until: null, due_date: "2026-12-28", reminders: [] }
            : { recurrence_rule: null };
        },
      },
    );
    renderAt("/inbox?task=T1");
    const repeat = await screen.findByRole("combobox", { name: "Repeat" });
    await userEvent.type(repeat, "whenever");
    await userEvent.tab();
    expect(await screen.findByText(/Not understood/)).toBeVisible();
    expect(patches).toEqual([]);

    await userEvent.clear(repeat);
    await userEvent.type(repeat, "tous les lundis");
    await userEvent.tab();
    await vi.waitFor(() =>
      expect(patches).toEqual([
        {
          recurrence_text: "tous les lundis",
          recurrence_rule: "FREQ=WEEKLY;BYDAY=MO",
          recurrence_from_completion: false,
          recurrence_until: null,
          due_date: "2026-12-28",
        },
      ]),
    );
    await userEvent.clear(repeat);
    await userEvent.tab();
    await vi.waitFor(() => expect(patches.at(-1)).toEqual({ recurrence_rule: null }));
  });

  it("adds and removes labels", async () => {
    const { patches } = setup();
    renderAt("/inbox?task=T1");
    const input = await screen.findByRole("combobox", { name: "Labels" });
    await userEvent.type(input, "@urgent{Enter}");
    await vi.waitFor(() => expect(patches).toEqual([{ labels: ["shop", "urgent"] }]));
    const chip = await screen.findByRole("button", { name: "shop" });
    await userEvent.click(within(chip).getByTestId("CancelIcon"));
    await vi.waitFor(() => expect(patches.at(-1)).toEqual({ labels: ["urgent"] }));
  });

  it("shows a save error", async () => {
    setup({}, { "PATCH /api/v1/tasks/T1": () => Response.json({ error: { message: "a time needs a date" } }, { status: 422 }) });
    renderAt("/inbox?task=T1");
    await screen.findByLabelText("Date");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2027-01-04" } });
    expect(await screen.findByText("Not saved: a time needs a date")).toBeVisible();
  });

  it("reports a task that cannot be opened", async () => {
    setup({}, { "GET /api/v1/tasks/T1": () => Response.json({ error: { message: "task not found" } }, { status: 404 }) });
    renderAt("/inbox?task=T1");
    expect(await screen.findByText("Could not open the task: task not found", {}, { timeout: 4000 })).toBeVisible();
  });

  it("makes the task a sub-task from the panel", async () => {
    const moves: unknown[] = [];
    setup(
      {},
      {
        "GET /api/v1/projects/INBOX/tasks": [
          task({ id: "T1", content: "Buy milk" }),
          task({ id: "P", content: "Groceries" }),
          task({ id: "C", content: "Child of milk", parent_id: "T1" }),
        ],
        "POST /api/v1/tasks/T1/move": async (request: Request) => {
          moves.push(await request.json());
          return task({ id: "T1", content: "Buy milk", parent_id: "P" });
        },
      },
    );
    renderAt("/inbox?task=T1");
    const parent = await screen.findByRole("combobox", { name: "Parent task" });
    await vi.waitFor(() => expect(parent).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(parent);
    // Neither the task nor its own sub-tasks can be its parent.
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["None (top level)", "Groceries"]);
    await userEvent.click(screen.getByRole("option", { name: "Groceries" }));
    await vi.waitFor(() => expect(moves).toEqual([{ parent_id: "P", index: 1_000_000, project_id: "INBOX" }]));
  });

  it("puts the task in a section, and undoes the change", async () => {
    const { patches } = setup({}, { "GET /api/v1/sections": [section({ id: "S1", project_id: "INBOX", name: "Later" })] });
    renderAt("/inbox?task=T1");
    await userEvent.click(await screen.findByRole("combobox", { name: "Section" }));
    await userEvent.click(await screen.findByRole("option", { name: "Later" }));
    await vi.waitFor(() => expect(patches).toEqual([{ section_id: "S1" }]));
    // The snackbar sits outside the modal panel, hence hidden from the accessibility tree.
    await userEvent.click(await screen.findByRole("button", { name: "Undo", hidden: true }));
    await vi.waitFor(() => expect(patches).toEqual([{ section_id: "S1" }, { section_id: null }]));
  });

  it("sets a deadline and a duration", async () => {
    const { patches } = setup();
    renderAt("/inbox?task=T1");
    const deadline = await screen.findByLabelText("Deadline");
    fireEvent.change(deadline, { target: { value: "2027-01-08" } });
    const duration = screen.getByRole("spinbutton", { name: "Duration (min)" });
    await userEvent.type(duration, "45");
    await userEvent.tab();
    await vi.waitFor(() => expect(patches).toEqual([{ deadline_date: "2027-01-08" }, { duration_minutes: 45 }]));
    await userEvent.clear(duration);
    await userEvent.tab();
    await vi.waitFor(() => expect(patches.at(-1)).toEqual({ duration_minutes: null }));
  });
});
