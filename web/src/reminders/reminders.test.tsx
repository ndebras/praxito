import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { keyBytes } from "../settings/Notifications";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { reminderLabel, zonedInstant } from "./Reminders";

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
    const today = "2026-12-21";
    expect(reminderLabel(reminder({ minutes_before: 0 }), "Europe/Brussels", today)).toBe("At the task's time");
    expect(reminderLabel(reminder({ minutes_before: 10 }), "Europe/Brussels", today)).toBe("10 min before");
    expect(reminderLabel(reminder({ minutes_before: 120 }), "Europe/Brussels", today)).toBe("2 h before");
    expect(reminderLabel(reminder({ minutes_before: 1440 }), "Europe/Brussels", today)).toBe("1 day before");
    expect(reminderLabel(reminder({ minutes_before: 2880 }), "Europe/Brussels", today)).toBe("2 days before");
    expect(reminderLabel(reminder({ remind_at: "2026-12-21T17:00:00Z" }), "Europe/Brussels", today)).toMatch(/18:00$/);
  });

  it("decodes a base64url VAPID key", () => {
    expect(Array.from(keyBytes("AQID_-8"))).toEqual([1, 2, 3, 255, 239]);
  });
});

describe("reminders in the task details", () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(fields: Record<string, unknown>) {
    let reminders = [reminder({ minutes_before: 30 })];
    const posted: unknown[] = [];
    const current = task({ id: "T1", content: "Call Anna", ...fields });
    const api = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
      "GET /api/v1/labels": [],
      "GET /api/v1/views/inbox": [current],
      "GET /api/v1/tasks/T1": current,
      "GET /api/v1/tasks/T1/reminders": () => reminders,
      "POST /api/v1/tasks/T1/reminders": async (request: Request) => {
        const body = (await request.json()) as Record<string, unknown>;
        posted.push(body);
        const created = reminder({ id: `R${reminders.length + 1}`, ...body });
        reminders = [...reminders, created];
        return created;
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
    return { ...api, posted };
  }

  it("lists, adds and removes reminders before a timed task", async () => {
    const { posted } = setup({ due_date: "2026-12-24", due_time: "10:00" });
    const section = await screen.findByRole("region", { name: "Reminders" });
    expect(await within(section).findByText("30 min before")).toBeInTheDocument();
    await userEvent.click(within(section).getByRole("combobox", { name: "Add a reminder" }));
    await userEvent.click(await screen.findByRole("option", { name: "1 hour before" }));
    expect(await within(section).findByText("1 h before")).toBeInTheDocument();
    expect(posted).toEqual([{ minutes_before: 60 }]);
    const chip = within(section).getByText("30 min before").closest(".MuiChip-root") as HTMLElement;
    await userEvent.click(within(chip).getByTestId("CancelIcon"));
    await vi.waitFor(() => expect(within(section).queryByText("30 min before")).toBeNull());
  });

  it("offers only a moment when the task has no time", async () => {
    const { posted } = setup({ due_date: "2026-12-24" });
    const section = await screen.findByRole("region", { name: "Reminders" });
    await userEvent.click(within(section).getByRole("combobox", { name: "Add a reminder" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["At a moment…"]);
    await userEvent.click(options[0]);
    const moment = within(section).getByLabelText("Moment");
    await userEvent.type(moment, "2026-12-24T09:30");
    await userEvent.click(within(section).getByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect(posted).toEqual([{ remind_at: "2026-12-24T08:30:00.000Z" }]));
  });
});
