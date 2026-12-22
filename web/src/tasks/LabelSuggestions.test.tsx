import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import type { Label } from "../filters/filters";
import { fakeApi, me, project, section } from "../test/fakeApi";
import { matchingLabels, typedLabel } from "./LabelSuggestions";

const label = (name: string) => ({ id: name, name, color: "#808080", is_favorite: false, item_order: 0 }) as Label;
const labels = ["home", "phone", "Été", "homework"].map(label);

describe("typedLabel", () => {
  it("finds the label before the caret", () => {
    expect(typedLabel("Call @pho", 9)).toEqual({ query: "pho", start: 5, end: 9 });
    expect(typedLabel("@", 1)).toEqual({ query: "", start: 0, end: 1 });
    expect(typedLabel("Call @phone now", 7)).toEqual({ query: "p", start: 5, end: 11 });
  });
  it("leaves addresses, finished labels and other text alone", () => {
    for (const text of ["bob@pho", "Call @phone ", "Call", "@@a"]) expect(typedLabel(text, text.length)).toBeNull();
  });
});

describe("matchingLabels", () => {
  const names = (query: string) => matchingLabels(labels, query).map((l) => l.name);
  it("puts the exact name, then the names that start with the text, first", () => {
    expect(names("hom")).toEqual(["home", "homework"]);
    expect(names("ho")).toEqual(["home", "homework", "phone"]);
    expect(names("ete")).toEqual(["Été"]);
    expect(names("")).toHaveLength(4);
    expect(names("zzz")).toEqual([]);
  });
});

describe("label suggestions", () => {
  afterEach(() => vi.unstubAllGlobals());

  const routes = {
    "GET /api/v1/me": me,
    "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
    "GET /api/v1/labels": labels,
    "GET /api/v1/views/inbox": [],
  };
  async function open(extra = {}) {
    const api = fakeApi({ ...routes, ...extra });
    render(
      <Providers>
        <MemoryRouter initialEntries={["/inbox"]}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    await screen.findByRole("heading", { name: "Inbox" });
    await screen.findByRole("link", { name: "phone" });
    return api;
  }
  async function quickAdd() {
    fireEvent.keyDown(document.body, { key: "q" });
    const dialog = await screen.findByRole("dialog", { name: "Add task" });
    return within(dialog).getByRole("textbox", { name: "Task" });
  }

  it("completes with the keyboard, without adding the task", async () => {
    const { calls } = await open();
    const field = await quickAdd();
    await userEvent.type(field, "Call @ho");
    const list = await screen.findByRole("listbox", { name: "Labels" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["home", "homework", "phone"]);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(within(list).getByRole("option", { name: "phone" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(field).toHaveValue("Call @phone ");
    expect(screen.queryByRole("listbox")).toBeNull();
    await userEvent.keyboard("Bob");
    expect(field).toHaveValue("Call @phone Bob");
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/quick-add"))).toBe(false);
  });

  it("completes with a click, in the middle of the sentence", async () => {
    await open();
    const field = await quickAdd();
    await userEvent.type(field, "Call @p now", { initialSelectionStart: 0 });
    await userEvent.type(field, "h", { initialSelectionStart: 7 });
    await userEvent.click(await screen.findByRole("option", { name: "phone" }));
    expect(field).toHaveValue("Call @phone now");
    expect(field).toHaveFocus();
  });

  it("closes with Escape and keeps the dialog; Enter on a whole label adds the task", async () => {
    const { calls } = await open();
    const field = await quickAdd();
    await userEvent.type(field, "Call @pho");
    await screen.findByRole("listbox");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field).toBeVisible();
    await userEvent.keyboard("ne{Enter}");
    await vi.waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/quick-add"))).toBe(true));
  });

  it("serves the field of a section too, but not the name of a section", async () => {
    await open({ "GET /api/v1/projects/INBOX/sections": [section({ project_id: "INBOX" })], "GET /api/v1/sections": [section({ project_id: "INBOX" })] });
    const area = await screen.findByRole("region", { name: "Section" });
    await userEvent.click(within(area).getByRole("button", { name: "Add task" }));
    await userEvent.type(within(area).getByRole("textbox", { name: "Add task" }), "@pho{Tab}");
    expect(within(area).getByRole("textbox", { name: "Add task" })).toHaveValue("@phone ");
    await userEvent.click(screen.getByRole("button", { name: "Add section" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Add section" }), "@pho");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
