import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";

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

describe("trash", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("deletes a task from its panel, with Undo", async () => {
    let current = [task({ id: "T1", content: "Buy milk" })];
    const { calls } = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/labels": [],
      "GET /api/v1/views/inbox": () => current,
      "GET /api/v1/tasks/T1": task({ id: "T1", content: "Buy milk" }),
      "DELETE /api/v1/tasks/T1": () => {
        current = [];
        return new Response(null, { status: 204 });
      },
      "POST /api/v1/tasks/T1/restore": () => {
        current = [task({ id: "T1", content: "Buy milk" })];
        return current[0];
      },
    });
    renderAt("/inbox?task=T1");
    const panel = await screen.findByRole("dialog", { name: "Task details" });
    await within(panel).findByRole("textbox", { name: "Title" });
    await userEvent.click(within(panel).getByRole("button", { name: "Delete task" }));
    expect(await screen.findByText("Task moved to the trash")).toBeVisible();
    expect(await screen.findByText("Your Inbox is empty.")).toBeVisible();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("button", { name: "Open Buy milk" })).toBeVisible();
    expect(calls.find((c) => c.method === "DELETE")?.headers.get("X-CSRF-Token")).toBe("csrf-1");
  });

  it("lists deleted tasks and restores one", async () => {
    let trash = [
      task({ id: "A", content: "Old idea", project_id: "HOME", deleted_at: "2026-12-20T10:00:00Z" }),
      task({ id: "B", content: "Draft", deleted_at: "2026-12-19T10:00:00Z" }),
    ];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/views/trash": () => trash,
      "POST /api/v1/tasks/A/restore": () => {
        trash = trash.filter((t) => t.id !== "A");
        return task({ id: "A" });
      },
    });
    renderAt("/trash");
    const list = await screen.findByRole("list", { name: "Deleted tasks" });
    expect(within(list).getAllByRole("listitem").map((i) => i.textContent)).toEqual([
      "Old ideaHome · deleted Sun 20 DecRestore",
      "DraftInbox · deleted Sat 19 DecRestore",
    ]);
    await userEvent.click(within(list).getByRole("button", { name: "Restore Old idea" }));
    await vi.waitFor(() => expect(within(list).queryByText("Old idea")).toBeNull());
  });

  it("says when the trash is empty, and reports errors", async () => {
    fakeApi({ "GET /api/v1/me": me, "GET /api/v1/projects": projects, "GET /api/v1/views/trash": [] });
    renderAt("/trash");
    expect(await screen.findByText("The trash is empty.")).toBeVisible();
  });

  it("reports a restore error", async () => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/views/trash": [task({ id: "A", content: "Old idea", deleted_at: "2026-12-20T10:00:00Z" })],
      "POST /api/v1/tasks/A/restore": () => Response.json({ error: { message: "task A not found in the trash" } }, { status: 404 }),
    });
    renderAt("/trash");
    await userEvent.click(await screen.findByRole("button", { name: "Restore Old idea" }));
    expect(await screen.findByText("Not restored: task A not found in the trash")).toBeVisible();
  });
});
