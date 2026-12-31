import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me } from "../test/fakeApi";

function renderAt(path: string) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const base: { created_at: string; expires_at: string | null; last_used_at: string | null } = {
  created_at: "2026-12-01T10:00:00Z",
  expires_at: null,
  last_used_at: null,
};

describe("settings", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("creates a token, shows it once, and revokes one", async () => {
    let tokens: (typeof base & { id: string; name: string; prefix: string; can_write: boolean })[] = [{ ...base, id: "K1", name: "Old script", prefix: "praxis_abcd", can_write: false, last_used_at: new Date().toISOString() }];
    let sentBody: unknown = null;
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/tokens": () => tokens,
      "POST /api/v1/tokens": async (request: Request) => {
        const body = (await request.json()) as { name: string; can_write: boolean; days: number | null };
        sentBody = body;
        const token = { ...base, id: "K2", name: body.name, prefix: "praxis_wxyz", can_write: body.can_write, expires_at: "2027-03-01T10:00:00Z" };
        tokens = [token, ...tokens];
        return Response.json({ ...token, token: "praxis_wxyz-secret" }, { status: 201 });
      },
      "DELETE /api/v1/tokens/K1": () => {
        tokens = tokens.filter((t) => t.id !== "K1");
        return new Response(null, { status: 204 });
      },
    });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderAt("/settings");
    const list = await screen.findByRole("list", { name: "API tokens" });
    expect(within(list).getByText(/Read only · praxis_abcd… · last used Today/)).toBeVisible();

    const form = screen.getByRole("form", { name: "New API token" });
    await userEvent.type(within(form).getByRole("textbox", { name: "Token name" }), "Home Assistant");
    await userEvent.click(within(form).getByRole("combobox", { name: "Lifetime" }));
    await userEvent.click(await screen.findByRole("option", { name: "90 days" }));
    await userEvent.click(within(form).getByRole("button", { name: "Create token" }));
    const dialog = await screen.findByRole("dialog", { name: "Token “Home Assistant” created" });
    expect(within(dialog).getByLabelText("New token")).toHaveTextContent("praxis_wxyz-secret");
    await userEvent.click(within(dialog).getByRole("button", { name: "Copy the token" }));
    expect(writeText).toHaveBeenCalledWith("praxis_wxyz-secret");
    expect(within(dialog).getByText("Copied.")).toBeVisible();
    expect(sentBody).toEqual({ name: "Home Assistant", can_write: true, days: 90 });
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(await screen.findByText(/Read and write · praxis_wxyz… · never used · ends/)).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await userEvent.click(within(screen.getByRole("list", { name: "API tokens" })).getAllByRole("button", { name: "Revoke" })[1]);
    const confirm = await screen.findByRole("dialog", { name: "Revoke “Old script”?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Revoke" }));
    await vi.waitFor(() => expect(screen.queryByText("Old script")).toBeNull());
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("link", { name: "Export tasks as CSV" })).toHaveAttribute("href", "/api/v1/export?format=csv");
  });

  it("says when there is no token", async () => {
    fakeApi({ "GET /api/v1/me": me, "GET /api/v1/projects": [], "GET /api/v1/labels": [], "GET /api/v1/filters": [], "GET /api/v1/tokens": [] });
    renderAt("/settings");
    expect(await screen.findByText("No token yet.")).toBeVisible();
    expect(screen.getByLabelText("Installation of the command")).toHaveTextContent(`praxito login ${window.location.origin}`);
  });

  it("says when notifications are not set up on the server", async () => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/tokens": [],
      "GET /api/v1/push/config": { public_key: null, email: false },
    });
    renderAt("/settings");
    const section = await screen.findByRole("region", { name: "Notifications" });
    expect(await within(section).findByText("Notifications are not set up on this server yet.")).toBeInTheDocument();
    expect(within(section).getByText("Emails are not set up on this server yet.")).toBeInTheDocument();
  });

  it("connects an iCal link and an Exchange account, and disconnects one", async () => {
    let agendas: object[] = [{ id: "A0", kind: "ics", name: "Old", status: "locked" }];
    const sent: unknown[] = [];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/tokens": [],
      "GET /api/v1/settings/agendas": () => agendas,
      "POST /api/v1/settings/agendas": async (request: Request) => {
        const body = (await request.json()) as { kind: string; url?: string; email?: string };
        sent.push(body);
        if (body.url?.endsWith("html")) return Response.json({ error: { message: "This agenda could not be read: it is not an ICS calendar." } }, { status: 422 });
        const agenda = { id: `A${sent.length}`, kind: body.kind, name: body.email ?? "Home", status: "ok" };
        agendas = [...agendas, agenda];
        return Response.json(agenda, { status: 201 });
      },
      "DELETE /api/v1/settings/agendas/A0": () => {
        agendas = agendas.slice(1);
        return new Response(null, { status: 204 });
      },
    });
    renderAt("/settings");
    const section = within(await screen.findByRole("region", { name: "Appointments" }));
    expect(await section.findByText("disconnect it, then connect it again")).toBeVisible();
    const connect = section.getByRole("button", { name: "Connect" });
    const link = section.getByRole("textbox", { name: "iCal (ICS) link" });
    await userEvent.type(link, "calendar.ics");
    expect(section.getByText(/starts with https/)).toBeVisible();
    expect(connect).toBeDisabled();
    await userEvent.clear(link);
    await userEvent.type(link, "https://mail.example.com/c.html");
    await userEvent.click(connect);
    expect(await section.findByText(/it is not an ICS calendar/)).toBeVisible();
    await userEvent.clear(link);
    await userEvent.type(link, "webcal://mail.example.com/c.ics");
    await userEvent.click(connect);
    expect(await section.findByText("Home")).toBeVisible();
    expect(link).toHaveValue("");

    await userEvent.click(section.getByRole("button", { name: "Exchange account" }));
    await userEvent.type(section.getByRole("textbox", { name: "Server" }), "https://ex.example.com/owa/");
    await userEvent.type(section.getByRole("textbox", { name: "Email address" }), "me@example.com");
    expect(connect).toBeDisabled();
    await userEvent.type(section.getByLabelText("Password"), "secret");
    await userEvent.click(connect);
    expect(await section.findByText("me@example.com")).toBeVisible();
    expect(section.getByLabelText("Password")).toHaveValue("");

    await userEvent.click(section.getByRole("button", { name: "Disconnect Old" }));
    await vi.waitFor(() => expect(section.queryByText("Old")).toBeNull());
    expect(sent.slice(1)).toEqual([
      { kind: "ics", url: "webcal://mail.example.com/c.ics" },
      { kind: "exchange", server: "ex.example.com", email: "me@example.com", password: "secret" },
    ]);
  });

  it("creates an iCal feed, copies its link, changes it and deletes it", async () => {
    type Fake = { id: string; name: string; project_id: string | null; filter_id: string | null; whole_days: boolean; url: string | null; last_read_at: string | null };
    let feeds: Fake[] = [{ id: "F0", name: "All tasks", project_id: null, filter_id: null, whole_days: true, url: null, last_read_at: new Date().toISOString() }];
    const sent: unknown[] = [];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [{ id: "P1", name: "Urgent", query: "p1", color: "grey", item_order: 0, is_favorite: false }],
      "GET /api/v1/tokens": [],
      "GET /api/v1/settings/feeds": () => feeds,
      "POST /api/v1/settings/feeds": async (request: Request) => {
        const body = (await request.json()) as { whole_days: boolean; filter_id: string };
        sent.push(body);
        const feed = { ...feeds[0], ...body, id: "F1", name: "Urgent", url: "https://tasks.example.com/ical/x.ics", last_read_at: null };
        feeds = [...feeds, feed];
        return Response.json(feed, { status: 201 });
      },
      "PATCH /api/v1/settings/feeds/F1": async (request: Request) => {
        sent.push(await request.json());
        feeds = [feeds[0], { ...feeds[1], whole_days: true }];
        return feeds[1];
      },
      "DELETE /api/v1/settings/feeds/F0": () => {
        feeds = feeds.slice(1);
        return new Response(null, { status: 204 });
      },
    });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderAt("/settings");
    const section = within(await screen.findByRole("region", { name: "iCal feeds" }));
    expect(await section.findByText(/can no longer be shown/)).toBeVisible();
    expect(section.getByText("Last read Today")).toBeVisible();
    const form = within(section.getByRole("form", { name: "New iCal feed" }));
    await userEvent.click(form.getByRole("combobox", { name: "Tasks of" }));
    await userEvent.click(await screen.findByRole("option", { name: "Urgent" }));
    await userEvent.click(form.getByRole("checkbox"));
    await userEvent.click(form.getByRole("button", { name: "Create feed" }));
    const card = within(await section.findByRole("listitem", { name: "Urgent" }));
    await userEvent.click(card.getByRole("button", { name: "Copy the link of Urgent" }));
    expect(writeText).toHaveBeenCalledWith("https://tasks.example.com/ical/x.ics");
    expect(card.getByRole("status")).toHaveTextContent("Copied.");
    await userEvent.click(card.getByRole("checkbox"));
    await vi.waitFor(() => expect(card.getByRole("checkbox")).toBeChecked());
    expect(sent).toEqual([{ whole_days: false, filter_id: "P1" }, { whole_days: true }]);

    await userEvent.click(section.getByRole("button", { name: "Delete the feed All tasks" }));
    const confirm = within(await screen.findByRole("dialog", { name: "Delete the feed “All tasks”?" }));
    await userEvent.click(confirm.getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(section.queryByRole("listitem", { name: "All tasks" })).toBeNull());
  });

  it("changes the automatic reminder and the emails", async () => {
    let shown = { ...me, auto_reminder_minutes: 45 as number | null };
    const sent: unknown[] = [];
    fakeApi({
      "GET /api/v1/me": () => shown,
      "GET /api/v1/projects": [],
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/tokens": [],
      "GET /api/v1/push/config": { public_key: null, email: true },
      "PATCH /api/v1/settings/reminders": async (request: Request) => {
        const body = (await request.json()) as object;
        sent.push(body);
        shown = { ...shown, ...body };
        return body;
      },
    });
    renderAt("/settings");
    const delay = await screen.findByRole("combobox", { name: "Automatic reminder" });
    expect(delay).toHaveTextContent("45 min before");
    await userEvent.click(delay);
    await userEvent.click(await screen.findByRole("option", { name: "None" }));
    await vi.waitFor(() => expect(delay).toHaveTextContent("None"));
    const email = screen.getByRole("combobox", { name: "Reminders by email" });
    expect(email).toHaveTextContent("Only when no notification could be sent");
    await userEvent.click(email);
    await userEvent.click(await screen.findByRole("option", { name: "Never" }));
    await vi.waitFor(() => expect(email).toHaveTextContent("Never"));
    expect(sent).toEqual([{ auto_reminder_minutes: null }, { reminder_email: "never" }]);
    expect(screen.getByRole("button", { name: "Send a test" })).toBeEnabled(); // by email
  });

  it("gives the bookmarklet to drag, and its code to copy", async () => {
    fakeApi({ "GET /api/v1/me": me });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderAt("/settings");
    const card = within(await screen.findByRole("region", { name: "Add from a web page" }));
    const code = card.getByRole("link", { name: "Add to Praxito" }).getAttribute("href");
    expect(code).toMatch(/^javascript:.*\/add\?/);
    await userEvent.click(card.getByRole("button", { name: "Copy the code" }));
    expect(writeText).toHaveBeenCalledWith(code);
    expect(card.getByRole("button", { name: "Copied" })).toBeVisible();
  });

  it("lists the connected apps and revokes one", async () => {
    let connections = [
      { id: "C1", client: "Claude", site: "claude.ai", scopes: ["tasks:read", "tasks:write", "tasks:delete"], created_at: "2026-12-21T10:00:00Z", renewed_at: new Date().toISOString() },
      { id: "C2", client: "Reader", site: null, scopes: ["tasks:read"], created_at: "2026-12-22T10:00:00Z", renewed_at: "2026-12-22T10:00:00Z" },
    ];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/connections": () => connections,
      "DELETE /api/v1/connections/C1": () => {
        connections = connections.slice(1);
        return new Response(null, { status: 204 });
      },
    });
    renderAt("/settings");
    const list = await screen.findByRole("list", { name: "Connected apps" });
    expect(within(list).getByText(/^claude\.ai · Can read, change, delete · allowed .* \d\d:\d\d · last used around Today \d\d:\d\d$/)).toBeVisible();
    expect(within(list).getByText(/^Can read · allowed/)).toBeVisible();
    await userEvent.click(within(list).getByRole("button", { name: "Revoke Claude" }));
    const confirm = await screen.findByRole("dialog", { name: "Revoke the access of “Claude”?" });
    expect(within(confirm).getByText(/^claude\.ai · /)).toBeVisible();
    await userEvent.click(within(confirm).getByRole("button", { name: "Revoke" }));
    await vi.waitFor(() => expect(within(list).queryByText("Claude")).toBeNull());
    expect(within(list).getByText("Reader")).toBeVisible();
  });
});
