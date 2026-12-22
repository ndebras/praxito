import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { fakeApi, me, project, section, task } from "../test/fakeApi";

/** An API where adding a task creates the label "new". */
function renderHome(viewStyle: string) {
  const labels: object[] = [];
  const add = (body: unknown) => () => {
    labels.push({ id: "L", name: "new", color: "grey", item_order: 0, is_favorite: false });
    return Response.json(body, { status: 201 });
  };
  fakeApi({
    "GET /api/v1/me": me,
    "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true }), project({ id: "HOME", name: "Home", view_style: viewStyle })],
    "GET /api/v1/projects/HOME/tasks": [],
    "GET /api/v1/projects/HOME/sections": [section({ id: "K", project_id: "HOME", name: "Kitchen" })],
    "GET /api/v1/sections": [section({ id: "K", project_id: "HOME", name: "Kitchen" })],
    "GET /api/v1/filters": [],
    "GET /api/v1/labels": () => labels,
    "POST /api/v1/quick-add": add(task({ id: "N" })),
    "POST /api/v1/quick-add/many": add([task({ id: "A" }), task({ id: "B" })]),
  });
  render(
    <Providers>
      <MemoryRouter initialEntries={["/projects/HOME"]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const openQuickAdd = async () => {
  await userEvent.click(within(await screen.findByRole("banner")).getByRole("button", { name: "Add task" }));
  return within(await screen.findByRole("dialog", { name: "Add task" })).getByRole("textbox", { name: "Task" });
};
const addToKitchen = async () => {
  const kitchen = await screen.findByRole("region", { name: "Kitchen" });
  await userEvent.click(within(kitchen).getByRole("button", { name: "Add task" }));
  await userEvent.type(within(kitchen).getByRole("textbox", { name: "Add task" }), "Salt @new{Enter}");
};

describe("a label created with a task shows in the sidebar at once", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["quick add", "list", async () => userEvent.type(await openQuickAdd(), "Salt @new{Enter}")],
    [
      "several pasted lines",
      "list",
      async () => {
        fireEvent.paste(await openQuickAdd(), { clipboardData: { getData: () => "Salt @new\nPepper" } });
        await userEvent.click(await screen.findByRole("button", { name: "Add 2 tasks" }));
      },
    ],
    ["a section", "list", addToKitchen],
    ["a board column", "board", addToKitchen],
  ])("%s", async (_name, viewStyle, add) => {
    renderHome(viewStyle);
    expect(await screen.findByText("No label yet.")).toBeInTheDocument();
    await add();
    expect(await screen.findByRole("link", { name: "new", hidden: true })).toBeInTheDocument();
  });
});
