import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { movedProject, projectTree } from "../app/projects";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { projectColor } from "./colors";

function renderAt(path: string) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

/** A fake project store behind the projects routes. */
function setup(routes: Record<string, unknown> = {}) {
  let projects = [
    project({ id: "INBOX", name: "Inbox", is_inbox: true }),
    project({ id: "HOME", name: "Home", color: "green" }),
    project({ id: "GARDEN", name: "Garden", parent_id: "HOME" }),
    project({ id: "OLD", name: "Old", is_archived: true }),
  ];
  const bodies: unknown[] = [];
  const api = fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": (request: Request) =>
      new URL(request.url).searchParams.get("include_archived") ? projects : projects.filter((p) => !p.is_archived),
    "GET /api/v1/views/inbox": [],
    "GET /api/v1/projects/HOME/tasks": [],
    "GET /api/v1/projects/NEW/tasks": [],
    "POST /api/v1/projects": async (request: Request) => {
      const body = await request.json();
      bodies.push(body);
      const created = project({ id: "NEW", ...body });
      projects = [...projects, created];
      return Response.json(created, { status: 201 });
    },
    "PATCH /api/v1/projects/HOME": async (request: Request) => {
      const body = await request.json();
      bodies.push(body);
      projects = projects.map((p) => (p.id === "HOME" ? { ...p, ...body } : p));
      return projects.find((p) => p.id === "HOME");
    },
    "POST /api/v1/projects/HOME/archive": () => {
      projects = projects.map((p) => (p.id === "HOME" || p.id === "GARDEN" ? { ...p, is_archived: true } : p));
      return projects.find((p) => p.id === "HOME");
    },
    "POST /api/v1/projects/OLD/unarchive": () => {
      projects = projects.map((p) => (p.id === "OLD" ? { ...p, is_archived: false } : p));
      return projects.find((p) => p.id === "OLD");
    },
    "DELETE /api/v1/projects/HOME": () => {
      projects = projects.filter((p) => p.id !== "HOME" && p.id !== "GARDEN");
      return new Response(null, { status: 204 });
    },
    ...routes,
  });
  return { ...api, bodies };
}

const sidebar = () => screen.getByRole("navigation", { name: "Main" });

describe("projects", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("shows the insights of a project, and its tasks at risk on request", async () => {
    const insights = { completed: 3, total: 8, percent: 37, this_week: 1, last_week: 3, at_risk: [task({ id: "LATE", content: "Late", due_date: "2020-01-01" })] };
    setup({ "GET /api/v1/projects/HOME/insights": insights });
    renderAt("/projects/HOME");
    const section = await screen.findByRole("region", { name: "Insights" });
    expect(section).toHaveTextContent("37% (3 of 8)1 completed this week, 2 to reach last week");
    expect(within(section).queryByText("Late")).not.toBeInTheDocument();
    await userEvent.click(within(section).getByRole("button", { name: "1 at risk" }));
    expect(within(section).getByRole("list", { name: "Tasks at risk" })).toHaveTextContent("Late");
  });

  it("maps color names", () => {
    expect(projectColor("green")).toBe("#299438");
    expect(projectColor("#123456")).toBe("#123456");
  });

  it("adds a project under a parent and opens it", async () => {
    const { bodies } = setup();
    renderAt("/inbox");
    await userEvent.click(await screen.findByRole("button", { name: "Add project" }));
    const dialog = await screen.findByRole("dialog", { name: "Add project" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Kitchen");
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Color" }));
    await userEvent.click(await screen.findByRole("option", { name: "Teal" }));
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Parent project" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["None", "Home", "Garden"]);
    await userEvent.click(screen.getByRole("option", { name: "Home" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add project" }));
    expect(await screen.findByRole("heading", { name: "Kitchen" })).toBeVisible();
    expect(bodies).toEqual([{ name: "Kitchen", color: "teal", icon: null, description: "", parent_id: "HOME" }]);
    expect(await within(sidebar()).findByRole("link", { name: "Kitchen" })).toBeVisible();
  });

  it("renames a project; it cannot move under its own sub-project", async () => {
    const { bodies } = setup();
    renderAt("/projects/HOME");
    await userEvent.click(await screen.findByRole("button", { name: "Project actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edit project" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit project" });
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Parent project" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["None"]);
    await userEvent.keyboard("{Escape}");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Maison{Enter}");
    expect(await screen.findByRole("heading", { name: "Maison" })).toBeVisible();
    expect(bodies).toEqual([{ name: "Maison", color: "green", icon: null, description: "", parent_id: null }]);
  });

  it("gives a project an emoji and a description, and makes it a favorite", async () => {
    const { bodies } = setup();
    renderAt("/projects/HOME");
    await userEvent.click(await screen.findByRole("button", { name: "Project actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Edit project" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit project" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Description" }), "Works of the house");
    await userEvent.click(within(dialog).getByRole("button", { name: "🌱" }));
    expect(within(dialog).getByRole("textbox", { name: "Emoji" })).toHaveValue("🌱");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Works of the house")).toBeVisible();
    expect(within(await screen.findByRole("navigation", { name: "Main" })).getByText("🌱")).toBeVisible();
    expect(bodies).toEqual([{ name: "Home", color: "green", icon: "🌱", description: "Works of the house", parent_id: null }]);

    expect(screen.queryByRole("list", { name: "Favorites" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Project actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add to favorites" }));
    const favorites = await screen.findByRole("list", { name: "Favorites" });
    expect(within(favorites).getByRole("link", { name: "Home" })).toBeVisible();
    expect(within(sidebar()).getAllByRole("link", { name: "Home" })).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Project actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove from favorites" }));
    await vi.waitFor(() => expect(screen.queryByRole("list", { name: "Favorites" })).toBeNull());
  });

  it("archives a project and restores another", async () => {
    setup();
    renderAt("/projects/HOME");
    await userEvent.click(await screen.findByRole("button", { name: "Project actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeVisible();
    await vi.waitFor(() => expect(within(sidebar()).queryByRole("link", { name: "Home" })).toBeNull());

    await userEvent.click(within(sidebar()).getByRole("button", { name: "Archived projects" }));
    const dialog = await screen.findByRole("dialog", { name: "Archived projects" });
    const list = await within(dialog).findByRole("list", { name: "Archived projects" });
    await within(list).findByText("Old");
    // Garden is archived with Home: only Home is listed, and restoring it restores both.
    expect(within(list).getAllByRole("listitem").map((i) => i.textContent)).toEqual(["HomeRestore", "OldRestore"]);
    await userEvent.click(within(list).getByRole("button", { name: "Restore Old" }));
    await vi.waitFor(() => expect(within(list).queryByText("Old")).toBeNull());
  });

  it("deletes a project after confirmation", async () => {
    const { calls } = setup();
    renderAt("/projects/HOME");
    await userEvent.click(await screen.findByRole("button", { name: "Project actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete project" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete “Home”?" });
    expect(dialog).toHaveTextContent("deleted for good");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeVisible();
    const deleted = calls.find((c) => c.method === "DELETE");
    expect(deleted?.headers.get("X-CSRF-Token")).toBe("csrf-1");
  });

  it("reorders the projects of one parent at once, whatever the order of the others", () => {
    const all = [
      project({ id: "INBOX", is_inbox: true }),
      project({ id: "A", child_order: 1 }),
      project({ id: "B", child_order: 2 }),
      project({ id: "C", child_order: 3 }),
      project({ id: "SUB", parent_id: "A", child_order: 5 }),
    ];
    const moved = movedProject(all, "C", 0);
    expect(projectTree(moved).map((p) => p.id)).toEqual(["C", "A", "SUB", "B"]);
    expect(moved.find((p) => p.id === "SUB")?.child_order).toBe(5);
  });

  it("folds the sub-projects in the sidebar, remembers it, and unfolds for a new one", async () => {
    setup();
    const { unmount } = renderAt("/inbox");
    await userEvent.click(await screen.findByRole("button", { name: "Sub-projects of Home" }));
    expect(within(sidebar()).queryByRole("link", { name: "Garden" })).toBeNull();
    unmount();
    renderAt("/inbox");
    expect(await screen.findByRole("button", { name: "Sub-projects of Home" })).toHaveAttribute("aria-expanded", "false");
    expect(within(sidebar()).queryByRole("link", { name: "Garden" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Add project" }));
    const dialog = await screen.findByRole("dialog", { name: "Add project" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Kitchen");
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Parent project" }));
    await userEvent.click(await screen.findByRole("option", { name: "Home" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add project" }));
    expect(await screen.findByRole("link", { name: "Garden" })).toBeVisible();
  });

  it("says when there is no project yet", async () => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
      "GET /api/v1/views/inbox": [],
    });
    renderAt("/inbox");
    expect(await screen.findByText("No project yet.")).toBeVisible();
  });
});
