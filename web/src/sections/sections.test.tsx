import { render, screen, within } from "@testing-library/react";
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
const sections = [section({ id: "K", project_id: "HOME", name: "Kitchen" }), section({ id: "G", project_id: "HOME", name: "Garden", section_order: 1 })];
const base = {
  "GET /api/v1/me": me,
  "GET /api/v1/projects": projects,
  "GET /api/v1/sections": sections,
  "GET /api/v1/projects/HOME/tasks": [
    task({ id: "A", content: "Pay rent", project_id: "HOME", subtasks: { completed: 1, total: 3 } }),
    task({ id: "B", content: "Cook", project_id: "HOME", section_id: "K" }),
  ],
};

describe("sections", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("groups a project's tasks by section, with sub-task counters", async () => {
    fakeApi(base);
    renderAt("/projects/HOME");
    const loose = await screen.findByRole("list", { name: "Home tasks" });
    expect(loose).toHaveTextContent("Pay rentT-11/3");
    expect(within(loose).getByLabelText("1 of 3 sub-tasks done")).toBeInTheDocument();
    const kitchen = await screen.findByRole("region", { name: "Kitchen" });
    expect(within(kitchen).getByRole("heading", { name: "Kitchen" })).toBeVisible();
    expect(within(kitchen).getByRole("list", { name: "Kitchen tasks" })).toHaveTextContent("Cook");
    expect(screen.getByRole("region", { name: "Garden" })).not.toHaveTextContent("Cook");
  });

  it("adds a section and a task in a section", async () => {
    const { calls } = fakeApi({
      ...base,
      "POST /api/v1/sections": section({ id: "N", name: "Garage" }),
      "POST /api/v1/quick-add": task({ id: "C" }),
    });
    renderAt("/projects/HOME");
    await userEvent.click(await screen.findByRole("button", { name: "Add section" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Add section" }), "Garage{Enter}");
    const created = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/sections"));
    expect(await created?.clone().json()).toEqual({ project_id: "HOME", name: "Garage" });

    const kitchen = screen.getByRole("region", { name: "Kitchen" });
    await userEvent.click(within(kitchen).getByRole("button", { name: "Add task" }));
    await userEvent.type(within(kitchen).getByRole("textbox", { name: "Add task" }), "Buy salt{Enter}");
    const added = calls.find((c) => c.url.endsWith("/api/v1/quick-add"));
    expect(await added?.clone().json()).toMatchObject({ text: "Buy salt", section_id: "K" });
  });

  it("renames, moves, archives and deletes a section", async () => {
    const { calls } = fakeApi({
      ...base,
      "PATCH /api/v1/sections/K": section({ id: "K", name: "Cuisine" }),
      "POST /api/v1/sections/K/move": section({ id: "K" }),
      "POST /api/v1/sections/G/move": section({ id: "G" }),
      "POST /api/v1/sections/K/archive": section({ id: "K" }),
      "DELETE /api/v1/sections/G": new Response(null, { status: 204 }),
    });
    renderAt("/projects/HOME");
    const menu = async (name: string, item: string) => {
      await userEvent.click(await screen.findByRole("button", { name: `Actions for section ${name}` }));
      await userEvent.click(screen.getByRole("menuitem", { name: item }));
    };
    await menu("Kitchen", "Rename");
    const field = screen.getByRole("textbox", { name: "Section name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Cuisine{Enter}");
    expect(calls.some((c) => c.method === "PATCH")).toBe(true);

    await menu("Kitchen", "Move down");
    await menu("Garden", "Move up");
    await menu("Kitchen", "Archive");
    await menu("Garden", "Delete section");
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    const paths = calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${new URL(c.url).pathname}`);
    expect(paths).toEqual([
      "PATCH /api/v1/sections/K",
      "POST /api/v1/sections/K/move",
      "POST /api/v1/sections/G/move",
      "POST /api/v1/sections/K/archive",
      "DELETE /api/v1/sections/G",
    ]);
  });

  it("shows the description of a section, and changes it", async () => {
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/sections": [section({ id: "K", project_id: "HOME", name: "Kitchen", description: "Before the works" }), section({ id: "G", project_id: "HOME", name: "Garden", section_order: 1 })],
      "PATCH /api/v1/sections/K": section({ id: "K" }),
    });
    renderAt("/projects/HOME");
    expect(await screen.findByText("Before the works")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Actions for section Garden" }));
    expect(screen.getByRole("menuitem", { name: "Add description" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await screen.findByRole("button", { name: "Actions for section Kitchen" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit description" }));
    const dialog = await screen.findByRole("dialog", { name: "Description of “Kitchen”" });
    const field = within(dialog).getByRole("textbox", { name: "Description" });
    await userEvent.clear(field);
    await userEvent.type(field, "After the works");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const sent = calls.find((c) => c.method === "PATCH");
    expect(await sent?.clone().json()).toEqual({ description: "After the works" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
