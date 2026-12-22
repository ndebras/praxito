import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "../App";
import { DraftField } from "../calendar/DraftField";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { InlineAdd } from "../sections/SectionHeader";
import { fakeApi, me, project, task } from "../test/fakeApi";
import { paste } from "../test/paste";
import { plainTitle } from "./format";
import { replaceUrl, soleUrl, titledLink } from "./linkTitles";

const URL_A = "https://a.be/x_(1)";
const LINK_A = "[Page (1)](https://a.be/x_%281%29)";

/** The title comes when the test says so. */
let answer: (title: string | null) => void;
const routes = {
  "GET /api/v1/me": me,
  "GET /api/v1/projects": [project({ id: "INBOX", name: "Inbox", is_inbox: true })],
  "GET /api/v1/projects/INBOX/tasks": [],
  "GET /api/v1/views/inbox": [],
  "GET /api/v1/labels": [],
  "GET /api/v1/sections": [],
  "POST /api/v1/links/title": () => new Promise<Response>((resolve) => (answer = (title) => resolve(Response.json({ title })))),
};

/** Pastes in a plain field: jsdom gives the event but does not write the text. */
const pasteIn = (field: HTMLElement, text: string) => {
  fireEvent.paste(field, { clipboardData: { getData: () => text } });
  fireEvent.change(field, { target: { value: (field as HTMLInputElement).value + text } });
};
const asked = () => vi.waitFor(() => expect(answer).toBeTypeOf("function"));

describe("titles of pasted links", () => {
  beforeEach(() => {
    answer = undefined as never;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("knows an address alone, and writes links", () => {
    expect(soleUrl(` ${URL_A}\n`)).toBe(URL_A);
    for (const text of ["see https://a.be", "a.be", "https://", "javascript:alert(1)", "https://a.be https://b.be"]) expect(soleUrl(text)).toBeNull();
    expect(titledLink("Page [1]", URL_A)).toBe(LINK_A);
    expect(replaceUrl(`Read ${URL_A} today`, URL_A, "L")).toEqual({ text: "Read L today", at: 5 });
    expect(replaceUrl(`[mine](${URL_A})`, URL_A, "L")).toBeNull();
    expect(replaceUrl(`${URL_A}/more`, URL_A, "L")).toBeNull();
    expect(plainTitle(`Read ${LINK_A} [x]`)).toBe("Read Page (1) [x]");
  });

  it("waits for the title when Enter follows the paste, in quick add", async () => {
    const { calls } = fakeApi({
      ...routes,
      "POST /api/v1/quick-add/parse": { content: "", labels: [], new_labels: [], unknown_projects: [], reminders: [], untimed_reminders: [], tokens: [] },
      "POST /api/v1/quick-add": () => Response.json(task({ id: "N", content: LINK_A, project_id: "INBOX" }), { status: 201 }),
    });
    render(
      <Providers>
        <MemoryRouter initialEntries={["/inbox"]}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Add task" }));
    const field = within(await screen.findByRole("dialog", { name: "Add task" })).getByRole("textbox", { name: "Task" });
    pasteIn(field, URL_A);
    fireEvent.keyDown(field, { key: "Enter" });
    await asked();
    answer("Page [1]");
    expect(await screen.findByText("Added “Page (1)” to Inbox")).toBeInTheDocument();
    const sent = calls.find((c) => c.url.endsWith("/api/v1/quick-add"));
    expect(await sent?.json()).toMatchObject({ text: LINK_A });
  });

  it("names the link in the fields that add a task in place", async () => {
    fakeApi(routes);
    const add = vi.fn(async () => undefined);
    const { unmount } = render(<InlineAdd label="Add task" placeholder="" startOpen onSubmit={add} />, { wrapper: Providers });
    const field = screen.getByRole("textbox", { name: "Add task" });
    pasteIn(field, URL_A);
    fireEvent.submit(field);
    await asked();
    expect(add).not.toHaveBeenCalled();
    answer("Page [1]");
    await vi.waitFor(() => expect(add).toHaveBeenCalledExactlyOnceWith(LINK_A));
    unmount();

    answer = undefined as never;
    const save = vi.fn(async () => undefined);
    render(<DraftField onSave={save} onCancel={() => {}} />, { wrapper: Providers });
    const draft = screen.getByRole("textbox", { name: "New task" });
    pasteIn(draft, URL_A);
    fireEvent.keyDown(draft, { key: "Enter" });
    await asked();
    answer(null); // no title: the address stays
    await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith(URL_A));
  });

  it("names the link in the text editor, and saves it if the text was left", async () => {
    fakeApi(routes);
    const onSave = vi.fn();
    render(<MarkdownEditor label="Notes" value="" onSave={onSave} />);
    const text = await screen.findByRole("textbox", { name: "Notes" });
    paste(text, "https://a.be/x_y");
    await asked();
    answer("Page [1]");
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith("[Page [1]](https://a.be/x_y)"));
  });
});
