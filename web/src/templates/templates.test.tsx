import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project } from "../test/fakeApi";

const template = (fields: Record<string, unknown>) => ({
  id: "T1",
  name: "Trip",
  color: "red",
  task_count: 3,
  has_dates: true,
  updated_at: "2027-01-01T00:00:00Z",
  ...fields,
});

function setup(templates = [template({}), template({ id: "T2", name: "Checklist", task_count: 1, has_dates: false })]) {
  let stored = templates;
  let projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home" }), project({ id: "TRIP", name: "trip" })];
  const bodies: Record<string, unknown>[] = [];
  const record = (answer: (body: Record<string, unknown>) => unknown) => async (request: Request) => {
    const body = await request.json();
    bodies.push(body);
    return answer(body);
  };
  const instantiate = record((body) => {
    const created = project({ id: "NEW", name: body.name });
    projects = [...projects, created];
    return Response.json(created, { status: 201 });
  });
  const refused = (message: string) => Response.json({ error: { message } }, { status: 422 });
  const { calls } = fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": () => projects,
    "GET /api/v1/views/inbox": [],
    "GET /api/v1/projects/HOME/tasks": [],
    "GET /api/v1/projects/TRIP/tasks": [],
    "GET /api/v1/projects/NEW/tasks": [],
    "GET /api/v1/templates": () => stored,
    "POST /api/v1/templates": record((body) => (body.name === "Trip" ? refused("a template is already named 'Trip'") : template({ id: "T3", name: body.name }))),
    "PUT /api/v1/templates/T1/content": record(() => template({})),
    "POST /api/v1/templates/T1/instantiate": instantiate,
    "POST /api/v1/templates/T2/instantiate": instantiate,
    "PATCH /api/v1/templates/T1": record((body) => {
      stored = stored.map((t) => (t.id === "T1" ? { ...t, ...body } : t));
      return stored[0];
    }),
    "DELETE /api/v1/templates/T1": () => {
      stored = stored.filter((t) => t.id !== "T1");
      return new Response(null, { status: 204 });
    },
    "POST /api/v1/templates/import": record((body) => {
      if (body.format !== "praxito-template") return refused("not a valid template: format");
      stored = [...stored, template({ id: "T4", name: body.name })];
      return stored.at(-1);
    }),
  });
  return { bodies, calls };
}

function renderAt(path: string) {
  render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

async function openTemplates() {
  renderAt("/inbox");
  await userEvent.click(await screen.findByRole("button", { name: "Templates" }));
  return screen.findByRole("dialog");
}

async function openSave(path: string) {
  renderAt(path);
  await userEvent.click(await screen.findByRole("button", { name: "Project actions" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Save as template" }));
  return screen.findByRole("dialog");
}

describe("project templates", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("creates a project from a template, on a start date", async () => {
    const { bodies } = setup();
    const dialog = await openTemplates();
    expect(await within(dialog).findByText("3 tasks")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Use Trip" }));
    const name = within(dialog).getByRole("textbox", { name: "Project name" });
    expect(name).toHaveValue("Trip");
    await userEvent.clear(name);
    await userEvent.type(name, "Rome");
    const start = within(dialog).getByLabelText("Start date");
    await userEvent.clear(start);
    expect(within(dialog).getByRole("button", { name: "Create project" })).toBeDisabled();
    await userEvent.type(start, "2031-03-05");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
    expect(await screen.findByRole("heading", { name: "Rome" })).toBeVisible();
    expect(bodies).toEqual([{ name: "Rome", start_date: "2031-03-05" }]);
  });

  it("asks for no start date when the template has no date", async () => {
    setup();
    const dialog = await openTemplates();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Use Checklist" }));
    expect(within(dialog).getByRole("textbox", { name: "Project name" })).toHaveValue("Checklist");
    expect(within(dialog).queryByLabelText("Start date")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(await within(dialog).findByRole("list", { name: "Templates" })).toBeVisible();
  });

  it("exports, renames and deletes a template", async () => {
    const { bodies } = setup();
    const dialog = await openTemplates();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Actions of Trip" }));
    const link = screen.getByRole("menuitem", { name: "Export as a file" });
    await userEvent.click(link);
    // Read by the browser after the click has closed the menu.
    expect(link).toHaveAttribute("href", "/api/v1/templates/T1/export");
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await userEvent.click(within(dialog).getByRole("button", { name: "Actions of Trip" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const name = await screen.findByRole("textbox", { name: "Template name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Travel{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Actions of Travel" }));
    expect(bodies).toEqual([{ name: "Travel" }]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete template" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("button", { name: "Use Checklist" })).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Use Travel" })).toBeNull());
  });

  it("imports a file, and says why one is refused", async () => {
    setup([]);
    const dialog = await openTemplates();
    expect(await within(dialog).findByText(/No template yet/)).toBeVisible();
    const input = within(dialog).getByLabelText("Template file");
    const file = (content: string) => new File([content], "t.json", { type: "application/json" });
    await userEvent.upload(input, file("not json"));
    expect(await within(dialog).findByText("Not imported: t.json is not a template.")).toBeVisible();
    await userEvent.upload(input, file('{"format": "other"}'));
    expect(await within(dialog).findByText("Not imported: not a valid template: format")).toBeVisible();
    await userEvent.upload(input, file('{"format": "praxito-template", "name": "Shared"}'));
    expect(await within(dialog).findByRole("button", { name: "Use Shared" })).toBeVisible();
    expect(within(dialog).queryByText(/Not imported/)).toBeNull();
  });

  it("saves a project as a new template", async () => {
    const { bodies } = setup();
    const dialog = await openSave("/projects/HOME");
    const name = await within(dialog).findByRole("textbox", { name: "Template name" });
    await within(dialog).findByRole("combobox", { name: "Save to" });
    await userEvent.clear(name);
    await userEvent.type(name, "Trip");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: /Include completed/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("a template is already named 'Trip'")).toBeVisible();
    await userEvent.type(name, " 2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Template “Trip 2” saved")).toBeVisible();
    expect(bodies.at(-1)).toEqual({ project_id: "HOME", include_completed: true, name: "Trip 2" });
  });

  it("offers to replace the template that has the project's name", async () => {
    const { bodies } = setup();
    const dialog = await openSave("/projects/TRIP");
    await userEvent.click(await within(dialog).findByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Template “Trip” saved")).toBeVisible();
    expect(bodies).toEqual([{ project_id: "TRIP", include_completed: false }]);
  });
});
