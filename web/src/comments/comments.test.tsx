import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { paste } from "../test/paste";

const comment = (id: string, content: string, fields = {}) => ({
  id,
  task_id: "T",
  project_id: null,
  content,
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  attachments: [] as unknown[],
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
    const text = await panel.findByRole("textbox", { name: "Add a comment" });
    paste(text, "Ask Ann");
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true });
    expect(await panel.findByText("Ask Ann")).toBeInTheDocument();
    expect(panel.getByRole("textbox", { name: "Add a comment" })).toHaveTextContent(/^$/);

    await userEvent.click(panel.getAllByRole("button", { name: "Edit comment" })[0]);
    const field = await panel.findByRole("textbox", { name: "Edit comment" });
    paste(field, "Red");
    await userEvent.click(panel.getByRole("button", { name: "Save" }));
    expect(await panel.findByText("Red")).toBeInTheDocument();
    expect(panel.getByText(/edited/)).toBeInTheDocument();

    await userEvent.click(panel.getAllByRole("button", { name: "Delete comment" })[0]);
    await waitFor(() => expect(panel.queryByText("Red")).not.toBeInTheDocument());
    await userEvent.click(await screen.findByRole("button", { name: "Undo", hidden: true }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/comments/C1/restore"))).toBe(true));
  });

  it("attaches files, refuses large ones, shows images and removes files", async () => {
    const photo = { id: "F1", name: "wall.png", mime_type: "image/png", size: 2048, created_at: "2026-12-20T10:00:00Z" };
    const quote = { ...photo, id: "F2", name: "quote.pdf", mime_type: "application/pdf", size: 3 * 1024 * 1024 };
    let comments = [comment("C1", "Photos", { attachments: [photo, quote] })];
    const sent: Record<string, unknown>[] = [];
    const save = async (request: Request) => {
      sent.push((await request.clone().json()) as Record<string, unknown>);
      comments = [comment("C1", "Photos", { attachments: [photo] })];
      return comments[0];
    };
    fakeApi({
      ...base,
      "GET /api/v1/tasks/T/comments": () => comments,
      "POST /api/v1/attachments": { ...photo, id: "F3", name: "note.txt", mime_type: "text/plain" },
      "POST /api/v1/tasks/T/comments": save,
      "PATCH /api/v1/comments/C1": save,
    });
    renderAt("/projects/HOME?task=T");
    const panel = within(await screen.findByRole("region", { name: "Comments" }));
    expect(await panel.findByRole("link", { name: "quote.pdf (3.0 MB)" })).toHaveAttribute("download", "quote.pdf");
    await userEvent.click(panel.getByRole("button", { name: "Open wall.png" }));
    const image = within(await screen.findByRole("dialog", { name: "wall.png" }));
    expect(image.getByRole("img", { name: "wall.png" })).toHaveAttribute("src", "/api/v1/attachments/F1");
    await userEvent.click(image.getByRole("button", { name: "Close image" }));

    const big = new File(["x"], "film.mp4");
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });
    await userEvent.upload(panel.getByLabelText("Files to attach"), [big, new File(["hi"], "note.txt", { type: "text/plain" })]);
    expect(await panel.findByText("Not attached: film.mp4: larger than 5 MB")).toBeInTheDocument();
    expect(await panel.findByText("note.txt")).toBeInTheDocument();
    await userEvent.click(panel.getByRole("button", { name: "Comment" })); // no text needed
    await waitFor(() => expect(sent).toEqual([{ content: "", attachment_ids: ["F3"] }]));

    comments = [comment("C1", "Photos", { attachments: [photo, quote] })];
    await userEvent.click(panel.getByRole("button", { name: "Edit comment" }));
    await userEvent.click(panel.getByLabelText("Remove wall.png"));
    paste(await panel.findByRole("textbox", { name: "Edit comment" }), "!");
    await userEvent.click(panel.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent[1]).toEqual({ content: "Photos!", attachment_ids: [] }));
  });

  it("keeps an unsent comment and its files when the panel closes, with Undo", async () => {
    const photo = { id: "F1", name: "wall.png", mime_type: "image/png", size: 2048, created_at: "2026-12-20T10:00:00Z" };
    const sent: unknown[] = [];
    let uploaded = () => {};
    const { calls } = fakeApi({
      ...base,
      "GET /api/v1/tasks/T/comments": [comment("C1", "Old")],
      "POST /api/v1/attachments": () => new Promise<Response>((resolve) => (uploaded = () => resolve(Response.json(photo)))),
      "POST /api/v1/tasks/T/comments": async (request: Request) => {
        sent.push(await request.clone().json());
        return comment("C2", "");
      },
      "DELETE /api/v1/comments/C2": () => new Response(null, { status: 204 }),
    });
    renderAt("/projects/HOME?task=T");
    const panel = within(await screen.findByRole("region", { name: "Comments" }));
    await userEvent.upload(await panel.findByLabelText("Files to attach"), [new File(["x"], "wall.png", { type: "image/png" })]);
    // Closed while the file is still on its way.
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Comments" })).not.toBeInTheDocument());
    expect(sent).toEqual([]);
    uploaded();
    await waitFor(() => expect(sent).toEqual([{ content: "", attachment_ids: ["F1"] }]));
    expect(await screen.findByText("Comment added")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo", hidden: true }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/comments/C2"))).toBe(true));
  });

  it("drops a cancelled change, and keeps one left open", async () => {
    const sent: unknown[] = [];
    fakeApi({
      ...base,
      "GET /api/v1/tasks/T/comments": [comment("C1", "Old")],
      "PATCH /api/v1/comments/C1": async (request: Request) => {
        sent.push(await request.clone().json());
        return comment("C1", "Old new");
      },
    });
    renderAt("/projects/HOME?task=T");
    const panel = within(await screen.findByRole("region", { name: "Comments" }));
    const edit = async () => {
      await userEvent.click(await panel.findByRole("button", { name: "Edit comment" }));
      paste(await panel.findByRole("textbox", { name: "Edit comment" }), " new");
    };
    await edit();
    await userEvent.click(panel.getByRole("button", { name: "Cancel" }));
    await edit();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(await screen.findByText("Comment saved")).toBeInTheDocument();
  });

  it("shows the number of comments on a task and those of the project", async () => {
    fakeApi({ ...base, "GET /api/v1/projects/HOME/comments": [comment("P1", "Budget: 500", { task_id: null, project_id: "HOME" })] });
    renderAt("/projects/HOME");
    expect(await screen.findByLabelText("1 comment")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Project comments (1)" }));
    expect(await within(screen.getByRole("dialog", { name: "Comments of Home" })).findByText("Budget: 500")).toBeInTheDocument();
  });
});
