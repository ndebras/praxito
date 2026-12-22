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

const projects = [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "WORK", name: "Work" })];
const urgent = { id: "F1", name: "Urgent", query: "p1, @phone", color: "red", item_order: 0, is_favorite: false };
const label = { id: "L1", name: "phone", color: "grey", item_order: 0, is_favorite: false };
const refused = (message: string, position: number, length = 1) =>
  Response.json({ error: { message, field: "query", expected: "a filter", position, length } }, { status: 422 });

describe("filters", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists saved filters and labels, and shows a filter's groups", async () => {
    const { calls } = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/filters": [urgent],
      "GET /api/v1/labels": [label],
      "GET /api/v1/views/filter": (request: Request) => {
        const query = new URL(request.url).searchParams.get("query");
        if (query === "@phone") return [{ query: "@phone", tasks: [task({ id: "T2", content: "Call the bank" })] }];
        return [
          { query: "p1", tasks: [task({ id: "T1", content: "Send the report", priority: 1 })] },
          { query: "@phone", tasks: [] },
        ];
      },
    });
    renderAt("/today");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(await within(nav).findByRole("link", { name: "Urgent" }));
    expect(await screen.findByRole("heading", { name: "Urgent", level: 1 })).toBeVisible();
    expect(screen.getByText("p1, @phone")).toBeVisible();
    const p1 = await screen.findByRole("region", { name: "p1" });
    expect(within(p1).getByText("Send the report")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "@phone" })).getByText("No task matches.")).toBeVisible();

    await userEvent.click(within(nav).getByRole("link", { name: "phone" }));
    expect(await screen.findByRole("heading", { name: "@phone" })).toBeVisible();
    expect(await screen.findByText("Call the bank")).toBeVisible();
    expect(calls.some((c) => new URL(c.url).searchParams.get("query") === "@phone")).toBe(true);
  });

  it("underlines where a saved query is wrong, then saves it once fixed", async () => {
    let saved: (typeof urgent)[] = [];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": () => saved,
      "GET /api/v1/views/filter": [{ query: "today & p1", tasks: [] }],
      "POST /api/v1/filters": async (request: Request) => {
        const body = (await request.json()) as { name: string; query: string };
        if (body.query.includes("(")) return refused("missing ')' for the '(' opened here (at character 9)", 8);
        saved = [{ ...urgent, id: "F2", name: body.name, query: body.query }];
        return Response.json(saved[0], { status: 201 });
      },
    });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("button", { name: "Add filter" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Focus");
    const query = within(dialog).getByRole("textbox", { name: "Query" });
    await userEvent.type(query, "today & (p1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add filter" }));
    expect(await within(dialog).findByText("missing ')' for the '(' opened here (at character 9)")).toBeVisible();
    expect(within(dialog).getByTestId("query-problem")).toHaveTextContent("(");

    await userEvent.clear(query);
    await userEvent.type(query, "today & p1");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add filter" }));
    expect(await screen.findByRole("heading", { name: "Focus", level: 1 })).toBeVisible();
  });

  it("edits and deletes a saved filter", async () => {
    let saved = [urgent];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": () => saved,
      "GET /api/v1/views/filter": [{ query: "p1", tasks: [] }],
      "PATCH /api/v1/filters/F1": async (request: Request) => {
        saved = [{ ...urgent, ...((await request.json()) as object) }];
        return saved[0];
      },
      "DELETE /api/v1/filters/F1": () => {
        saved = [];
        return new Response(null, { status: 204 });
      },
      "GET /api/v1/views/today": { day: "2027-01-06", overdue: [], today: [], completed: [] },
    });
    renderAt("/filters/F1");
    await userEvent.click(await screen.findByRole("button", { name: "Filter actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit filter" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Hot");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Hot", level: 1 })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Filter actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete filter" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  });

  it("adds a label from the sidebar", async () => {
    let labels: (typeof label)[] = [];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/filters": [],
      "GET /api/v1/labels": () => labels,
      "GET /api/v1/views/filter": [{ query: "@errand", tasks: [] }],
      "POST /api/v1/labels": async (request: Request) => {
        labels = [{ ...label, ...((await request.json()) as object) }];
        return Response.json(labels[0], { status: 201 });
      },
    });
    renderAt("/today");
    expect(await screen.findByText("No label yet.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Add label" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "@errand");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add label" }));
    expect(await screen.findByRole("heading", { name: "@errand", level: 1 })).toBeVisible();
    expect(await screen.findByRole("link", { name: "errand" })).toBeVisible();
  });

  it("renames, recolors and deletes a label", async () => {
    let labels = [label];
    const bodies: unknown[] = [];
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/filters": () => [{ ...urgent, query: `p1, @${labels[0]?.name}` }],
      "GET /api/v1/labels": () => labels,
      "GET /api/v1/views/filter": [{ query: "@x", tasks: [] }],
      "PATCH /api/v1/labels/L1": async (request: Request) => {
        const body = (await request.json()) as { name: string };
        bodies.push(body);
        if (body.name === "taken") return Response.json({ error: { message: "label 'taken' already exists", field: "name" } }, { status: 422 });
        labels = [{ ...label, ...body }];
        return labels[0];
      },
      "DELETE /api/v1/labels/L1": () => {
        labels = [];
        return new Response(null, { status: 204 });
      },
      "GET /api/v1/views/today": { day: "2027-01-06", overdue: [], today: [], completed: [] },
    });
    localStorage.setItem("praxis.view.label:phone", JSON.stringify({ layout: "table" }));
    renderAt("/labels/phone");
    await userEvent.click(await screen.findByRole("button", { name: "Label actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit label" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "taken");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("label 'taken' already exists")).toBeVisible();

    await userEvent.clear(name);
    await userEvent.type(name, "calls");
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Color" }));
    await userEvent.click(await screen.findByRole("option", { name: "Red" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "@calls", level: 1 })).toBeVisible();
    expect(bodies.at(-1)).toEqual({ name: "calls", color: "red" });
    expect(localStorage.getItem("praxis.view.label:calls")).toContain("table");
    expect(localStorage.getItem("praxis.view.label:phone")).toBeNull();

    await userEvent.click(await screen.findByRole("button", { name: "Label actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete label" }));
    expect(await screen.findByText(/will stop working: “Urgent”/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { name: "Today", level: 1 })).toBeVisible();
    expect(await screen.findByText("No label yet.")).toBeVisible();
  });

  it("searches words, runs a typed filter and saves it", async () => {
    fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "GET /api/v1/labels": [],
      "GET /api/v1/filters": [],
      "GET /api/v1/search": (request: Request) =>
        new URL(request.url).searchParams.get("q") === "bank" ? [task({ id: "T2", content: "Call the bank" })] : [],
      "GET /api/v1/views/filter": (request: Request) =>
        new URL(request.url).searchParams.get("query") === "tday" ? refused("unknown term 'tday' (at character 1)", 0, 4) : [{ query: "p1", tasks: [] }],
      "GET /api/v1/views/today": { day: "2027-01-06", overdue: [], today: [], completed: [] },
    });
    renderAt("/today");
    await screen.findByRole("heading", { name: "Today", level: 1 });
    await userEvent.keyboard("/");
    const box = await screen.findByRole("textbox", { name: "Words in titles and descriptions" });
    await userEvent.type(box, "bank{Enter}");
    expect(await screen.findByText("Call the bank")).toBeVisible();
    await userEvent.clear(box);
    await userEvent.type(box, "nothing{Enter}");
    expect(await screen.findByText("No task holds these words.")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    const query = await screen.findByRole("textbox", { name: "Filter query" });
    await userEvent.clear(query);
    await userEvent.type(query, "tday{Enter}");
    expect(await screen.findByText("unknown term 'tday' (at character 1)")).toBeVisible();
    expect(screen.getByTestId("query-problem")).toHaveTextContent("tday");
    await userEvent.clear(query);
    await userEvent.type(query, "p1{Enter}");
    expect(await screen.findByText("No task matches.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Save as a filter" }));
    expect(within(await screen.findByRole("dialog")).getByRole("textbox", { name: "Query" })).toHaveValue("p1");
  });
});
