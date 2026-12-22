import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { keyBytes } from "../settings/Notifications";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { beforeLabel, firesAt, instantLabel, laterChoices, momentChoices, zonedInstant } from "./moments";

function reminder(fields: Record<string, unknown>) {
  return { id: "R1", task_id: "T1", remind_at: null, minutes_before: null, sent_for: null, ...fields };
}

describe("reminder helpers", () => {
  it("turns a local moment in a zone into an instant", () => {
    expect(zonedInstant("2026-12-24T09:30", "Europe/Brussels")).toBe("2026-12-24T08:30:00.000Z");
    expect(zonedInstant("2026-07-01T09:30", "Europe/Brussels")).toBe("2026-07-01T07:30:00.000Z");
    expect(zonedInstant("2026-12-24T09:30", "UTC")).toBe("2026-12-24T09:30:00.000Z");
  });

  it("labels reminders", () => {
    expect([0, 10, 90, 120, 1440, 2880].map(beforeLabel)).toEqual([
      "At the task's time",
      "10 min before",
      "1 h 30 before",
      "2 h before",
      "1 day before",
      "2 days before",
    ]);
    expect(instantLabel(Date.parse("2026-12-21T17:00:00Z"), "Europe/Brussels", "2026-12-21")).toBe("Today 18:00");
  });

  it("knows when a reminder goes off, in the zone of the task", () => {
    const at = (fields: Record<string, unknown>, minutes: number) => {
      const found = firesAt(reminder({ minutes_before: minutes }), task(fields) as never, "Europe/Brussels");
      return found && new Date(found).toISOString();
    };
    expect(at({ due_date: "2026-12-24", due_time: "10:00:00" }, 30)).toBe("2026-12-24T08:30:00.000Z");
    expect(at({ due_date: "2026-12-24", due_time: "10:00:00", due_timezone: "UTC" }, 30)).toBe("2026-12-24T09:30:00.000Z");
    // Across the change of hour of 28 March 2027: a day before is the same time on the clock.
    expect(at({ due_date: "2027-03-28", due_time: "10:00:00" }, 1440)).toBe("2027-03-27T09:00:00.000Z");
    expect(at({ due_date: "2026-12-24" }, 30)).toBeNull();
  });

  it("offers moments in the user's zone", () => {
    const iso = (choices: { label: string; at: number }[]) => choices.map((c) => [c.label, new Date(c.at).toISOString()]);
    const morning = Date.parse("2026-12-21T09:00:30Z");
    expect(iso(laterChoices(morning, "Europe/Brussels"))).toEqual([
      ["10 min later", "2026-12-21T09:11:00.000Z"],
      ["1 hour later", "2026-12-21T10:01:00.000Z"],
      ["That evening", "2026-12-21T17:00:00.000Z"],
      ["The next morning", "2026-12-22T08:00:00.000Z"],
    ]);
    const night = Date.parse("2026-12-21T19:00:00Z");
    expect(laterChoices(night, "Europe/Brussels").map((c) => c.label)).not.toContain("That evening");
    expect(iso(momentChoices(night, "Europe/Brussels"))).toEqual([["Tomorrow 09:00", "2026-12-22T08:00:00.000Z"]]);
  });

  it("decodes a base64url VAPID key", () => {
    expect(Array.from(keyBytes("AQID_-8"))).toEqual([1, 2, 3, 255, 239]);
  });
});

describe("reminders in the task details", () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(fields: Record<string, unknown>, first: Record<string, unknown> = { minutes_before: 30 }) {
    let reminders = [reminder(first)];
    const sent: unknown[] = [];
    const current = task({ id: "T1", content: "Call Anna", auto_reminder: false, ...fields });
    const record = async (request: Request) => {
      const body = (await request.json()) as Record<string, unknown>;
      sent.push([request.method, new URL(request.url).pathname.split("/").at(-1), body]);
      return body;
    };
    const api = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
      "GET /api/v1/labels": [],
      "GET /api/v1/views/inbox": [current],
      "GET /api/v1/tasks/T1": current,
      "GET /api/v1/tasks/T1/reminders": () => reminders,
      "POST /api/v1/tasks/T1/reminders": async (request: Request) => {
        const created = reminder({ id: `R${reminders.length + 1}`, ...(await record(request)) });
        reminders = [...reminders, created];
        return created;
      },
      "POST /api/v1/tasks/T1/reminders/postpone": async (request: Request) => {
        await record(request);
        return reminders[0];
      },
      "PATCH /api/v1/reminders/R1": async (request: Request) => {
        reminders = [reminder({ id: "R1", ...(await record(request)) })];
        return reminders[0];
      },
      "DELETE /api/v1/reminders/R1": () => {
        reminders = reminders.filter((r) => r.id !== "R1");
        return new Response(null, { status: 204 });
      },
    });
    render(
      <Providers>
        <MemoryRouter initialEntries={["/inbox?task=T1"]}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    return { ...api, sent, section: () => screen.findByRole("region", { name: "Reminders" }) };
  }

  const timed = { due_date: "2090-12-24", due_time: "10:00:00" };

  it("lists reminders with their moment, adds one in a click and removes one", async () => {
    const { sent, section } = setup(timed);
    const area = within(await section());
    expect(await area.findByText("30 min before")).toBeInTheDocument();
    expect(area.getByText(/ 24 Dec 2090 09:30$/)).toBeInTheDocument();
    await userEvent.click(area.getByRole("button", { name: "1 h before" }));
    expect(await area.findByRole("button", { name: "Remove: 1 h before" })).toBeInTheDocument();
    expect(area.queryByRole("button", { name: "1 h before" })).toBeNull(); // not offered twice
    expect(sent).toEqual([["POST", "reminders", { minutes_before: 60 }]]);
    await userEvent.click(area.getByRole("button", { name: "Remove: 30 min before" }));
    expect(await area.findByRole("button", { name: "30 min before" })).toBeInTheDocument(); // offered again
  });

  it("changes a reminder to any duration, and says when it goes off", async () => {
    const { sent, section } = setup(timed);
    const area = within(await section());
    await userEvent.click(await area.findByRole("button", { name: "Change: 30 min before" }));
    const amount = area.getByRole("spinbutton", { name: "How long" });
    expect(amount).toHaveValue(30);
    await userEvent.clear(amount);
    expect(area.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(amount, "1.5");
    await userEvent.click(area.getByRole("combobox", { name: "Unit" }));
    await userEvent.click(await screen.findByRole("option", { name: "hours before" }));
    expect(area.getByRole("status")).toHaveTextContent(/^Goes off .* 24 Dec 2090 08:30$/);
    await userEvent.click(area.getByRole("button", { name: "Save" }));
    expect(await area.findByText("1 h 30 before")).toBeInTheDocument();
    expect(sent).toEqual([["PATCH", "R1", { minutes_before: 90 }]]);
  });

  it("takes a day and a time, not a past one, for a task without a time", async () => {
    const { sent, section } = setup({ due_date: "2090-12-24" }, { remind_at: "2020-01-01T08:00:00Z" });
    const area = within(await section());
    expect(await area.findByText("Past")).toBeInTheDocument();
    expect(area.getByRole("button", { name: "Tomorrow 09:00" })).toBeInTheDocument();
    await userEvent.click(area.getByRole("button", { name: "Other…" }));
    expect(area.queryByRole("button", { name: "Before the task" })).toBeNull();
    expect(area.getByLabelText("Day")).toHaveValue("2090-12-24");
    // The years a keyboard goes through on the way to "2020".
    for (const year of ["0002", "0020", "0202", "2020"]) fireEvent.change(area.getByLabelText("Day"), { target: { value: `${year}-12-24` } });
    expect(area.getByRole("status")).toHaveTextContent("is already past");
    expect(area.getByRole("button", { name: "Add" })).toBeDisabled();
    fireEvent.change(area.getByLabelText("Day"), { target: { value: "2090-12-23" } });
    fireEvent.change(area.getByLabelText("At"), { target: { value: "17:45" } });
    await userEvent.click(area.getByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect(sent).toEqual([["POST", "reminders", { remind_at: "2090-12-23T16:45:00.000Z" }]]));
  });

  it("postpones a reminder from its moment, the automatic one too", async () => {
    const { sent, section } = setup({ ...timed, auto_reminder: true, auto_sent_for: "2090-12-24T08:30:00Z" }, { minutes_before: 60 });
    const area = within(await section());
    expect(await area.findByText(/09:30 · Skipped this time$/)).toBeInTheDocument();
    await userEvent.click(await area.findByRole("button", { name: "Postpone: 1 h before" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^10 min later/ }));
    await vi.waitFor(() => expect(sent).toEqual([["POST", "postpone", { reminder_id: "R1", until: "2090-12-24T08:10:00.000Z" }]]));
    await userEvent.click(area.getByRole("button", { name: "Postpone: 30 min before (automatic)" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Choose a date and time…" }));
    fireEvent.change(area.getByLabelText("At"), { target: { value: "11:15" } });
    await vi.waitFor(() => expect(area.getByRole("button", { name: "Postpone" })).toBeEnabled());
    await userEvent.click(area.getByRole("button", { name: "Postpone" }));
    await vi.waitFor(() => expect(sent[1]).toEqual(["POST", "postpone", { reminder_id: null, until: "2090-12-24T10:15:00.000Z" }]));
  });
});
