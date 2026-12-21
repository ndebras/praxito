import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";

const comment = (id: string, content: string, fields = {}) => ({
  id,
  task_id: "T",
  project_id: null,
  content,
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  ...fields,
});
const home = project({ id: "HOME", name: "Home" });
const paint = task({ id: "T", content: "Paint", project_id: "HOME", comment_count: 1 });
const base = {
  "GET /api/v1/me": me,
  "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true }), home],
  "GET /api/v1/projects/HOME/tasks": [paint],
  "GET /api/v1/tasks/T": paint,
  "GET /api/v1/tasks/T/reminders": [],
  "GET /api/v1/sections": [],
  "GET /api/v1/labels": [],
};

function renderAt(path: string) {
  render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

describe("comments", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adds, edits, deletes and restores comments of a task", async () => {
    let comments = [comment("C1", "**Blue**, not green")];
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/tasks/T/comments": () => comments,
      "POST /api/v1/tasks/T/comments": async (request: Request) => {
        const added = comment("C2", ((await request.clone().json()) as { content: string }).content);
        comments = [...comments, added];
        return added;
      },
      "PATCH /api/v1/comments/C1": () => {
        comments = comments.map((c) => (c.id === "C1" ? { ...c, content: "Red", updated_at: "2026-12-20T11:00:00Z" } : c));
        return comments[0];
      },
      "DELETE /api/v1/comments/C1": () => {
        comments = comments.filter((c) => c.id !== "C1");
        return new Response(null, { status: 204 });
      },
      "POST /api/v1/comments/C1/restore": comment("C1", "Red"),
    });
    renderAt("/projects/HOME?task=T");
    const panel = within(await screen.findByRole("region", { name: "Comments" }));
    expect((await panel.findByText("Blue")).tagName).toBe("STRONG");
    const send = panel.getByRole("button", { name: "Comment" });
    expect(send).toBeDisabled();
    await userEvent.type(panel.getByRole("textbox", { name: "Add a comment" }), "Ask Ann{Control>}{Enter}{/Control}");
    expect(await panel.findByText("Ask Ann")).toBeInTheDocument();
    expect(panel.getByRole("textbox", { name: "Add a comment" })).toHaveValue("");

    await userEvent.click(panel.getAllByRole("button", { name: "Edit comment" })[0]);
    const field = panel.getByRole("textbox", { name: "Edit comment" });
    await userEvent.clear(field);
    await userEvent.type(field, "Red");
    await userEvent.click(panel.getByRole("button", { name: "Save" }));
    expect(await panel.findByText("Red")).toBeInTheDocument();
    expect(panel.getByText(/edited/)).toBeInTheDocument();

    await userEvent.click(panel.getAllByRole("button", { name: "Delete comment" })[0]);
    await waitFor(() => expect(panel.queryByText("Red")).not.toBeInTheDocument());
    await userEvent.click(await screen.findByRole("button", { name: "Undo", hidden: true }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/comments/C1/restore"))).toBe(true));
  });

  it("shows the number of comments on a task and those of the project", async () => {
    fakeApi({ ...base, "GET /api/v1/projects/HOME/comments": [comment("P1", "Budget: 500", { task_id: null, project_id: "HOME" })] });
    renderAt("/projects/HOME");
    expect(await screen.findByLabelText("1 comment")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Project comments (1)" }));
    expect(await within(screen.getByRole("dialog", { name: "Comments of Home" })).findByText("Budget: 500")).toBeInTheDocument();
  });
});
