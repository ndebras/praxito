import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeApi, me as user, project, task } from "../test/fakeApi";
import { api, unwrap, type Me, type Task } from "../api/client";
import { copy, type Sync } from "./copy";
import { isOffline, setOffline } from "./network";
import { isWaiting, queue } from "./queue";
import { newsOf, sendChanges } from "./sendChanges";
import { TYPED } from "./writes";

const tasks = [
  task({ id: "A", content: "Call", child_order: 0, labels: ["phone"], due_date: "2027-01-04" }),
  task({ id: "B", content: "Parent", child_order: 1, subtasks: { completed: 0, total: 1 } }),
  task({ id: "C", content: "Child", parent_id: "B", parent_content: "Parent" }),
  task({ id: "D", content: "Water", child_order: 2, due_date: "2027-01-01", recurrence_rule: "FREQ=DAILY", recurrence_text: "every day" }),
];
const sync = (fields = {}) =>
  ({
    cursor: "1",
    full: true,
    projects: [project({ id: "INBOX", is_inbox: true }), project({ id: "HOME", name: "Home" })],
    sections: [{ id: "S", project_id: "HOME", name: "Garden" }],
    labels: [],
    filters: [],
    tasks,
    comments: [],
    deleted: [],
    ...fields,
  }) as unknown as Sync;

const path = (task_id: string) => ({ params: { path: { task_id } } });
const patch = (id: string, body: object, typed?: string) => unwrap(api.PATCH("/api/v1/tasks/{task_id}", { ...path(id), headers: typed ? { [TYPED]: typed } : undefined, body: body as never }));
const complete = (id: string) => unwrap(api.POST("/api/v1/tasks/{task_id}/complete", path(id)));
const batch = (operations: object[]) => unwrap(api.POST("/api/v1/tasks/batch", { body: { operations: operations as never } }));
const move = (id: string, body: object) => unwrap(api.POST("/api/v1/tasks/{task_id}/move", { ...path(id), body: body as never }));
const shown = (id: string) => copy.data.task.get(id);
const order = () => [...copy.data.task.values()].filter((t) => !t.parent_id && t.project_id === "INBOX").sort((a, b) => a.child_order - b.child_order).map((t) => t.id);
const queued = () => queue.items.map((i) => i.change);

beforeEach(async () => {
  await copy.clear();
  await copy.setMe(user as Me);
  await copy.apply(sync(), user.id);
  setOffline(true);
});
afterEach(() => {
  setOffline(false);
  vi.unstubAllGlobals();
});

it("shows a change at once, and keeps it for the next launch", async () => {
  expect(await patch("A", { content: "Call Anna", priority: 1, labels: ["home"] })).toMatchObject({ content: "Call Anna", labels: ["home"] });
  expect(queued()).toMatchObject([{ kind: "update", task_id: "A", changes: { content: "Call Anna", priority: 1 }, add_labels: ["home"], remove_labels: ["phone"], task: { due_date: "2027-01-04" } }]);
  expect(queue.isPending("A")).toBe(true);
  queue.items = [];
  await queue.read();
  expect(queue.items).toHaveLength(1);

  // What the server says meanwhile keeps the change on top.
  await copy.apply(sync({ tasks: [task({ id: "A", content: "Call", description: "New", priority: 4 })] }), user.id);
  expect(shown("A")).toMatchObject({ content: "Call Anna", description: "New", priority: 1, labels: ["home"] });
});

it("forgets a change that is undone, or that changes nothing", async () => {
  await patch("A", { priority: 1 });
  await patch("A", { priority: 4 });
  await patch("A", { content: "Call", labels: ["phone"] });
  await complete("B");
  expect(shown("C")).toBeUndefined();
  await unwrap(api.POST("/api/v1/tasks/{task_id}/reopen", path("B")));
  await unwrap(api.DELETE("/api/v1/tasks/{task_id}", path("B")));
  await unwrap(api.POST("/api/v1/tasks/{task_id}/restore", path("B")));
  expect(shown("C")).toMatchObject({ parent_content: "Parent" });
  expect(shown("B")).toMatchObject({ subtasks: { completed: 0, total: 1 } });
  expect(queued()).toEqual([]);
});

it("counts a date of a recurring task, which comes back with its next one", async () => {
  expect(await complete("D")).toMatchObject({ is_completed: true });
  expect(queued()).toMatchObject([{ kind: "complete", occurrence: "2027-01-01" }]);
  expect(shown("D")).toBeUndefined();
  await patch("D", { due_date: "2027-01-01" }); // Undo
  expect(queued()).toEqual([]);
  expect(shown("D")).toBeDefined();
});

it("moves by the task before, and takes the sub-tasks along", async () => {
  await move("D", { parent_id: null, index: 0 });
  expect(order()).toEqual(["D", "A", "B"]);
  await move("D", { parent_id: null, index: 1 });
  expect(order()).toEqual(["A", "D", "B"]);
  expect(queued().map((c) => c.after_id)).toEqual([null, "A"]);
  await move("B", { parent_id: null, index: 0, project_id: "HOME", section_id: "S" });
  expect(shown("C")).toMatchObject({ project_id: "HOME", section_id: "S" });
  await move("A", { parent_id: "B", index: 99, project_id: "INBOX" });
  expect(shown("A")).toMatchObject({ parent_id: "B", project_id: "HOME", parent_content: "Parent" });
  expect(shown("B")).toMatchObject({ subtasks: { total: 2 } });
  expect(queued().at(-1)).toMatchObject({ kind: "move", after_id: "C", changes: { parent_id: "B" } });
});

it("moves tasks that share the same order, as new ones do", async () => {
  await copy.apply(sync({ tasks: ["X", "Y", "Z"].map((id, i) => task({ id, child_order: 0, created_at: `2027-01-01T10:00:0${i}Z` })) }), user.id);
  await move("Z", { parent_id: null, index: 0 });
  expect(order()).toEqual(["Z", "X", "Y"]);
  expect(queued()).toMatchObject([{ kind: "move", after_id: null }]);
});

it("does a selection one task at a time, and undoes it", async () => {
  const { undo } = await batch([
    { task_id: "C", action: "delete" },
    { task_id: "B", action: "delete" },
    { task_id: "A", add_labels: ["home"], changes: { project_id: "HOME" } },
    { task_id: "D", action: "complete" },
  ]);
  expect(queued().map((c) => [c.kind, c.task_id])).toEqual([["delete", "B"], ["update", "A"], ["complete", "D"]]);
  expect(shown("A")).toMatchObject({ project_id: "HOME", labels: ["phone", "home"] });
  await batch(undo);
  expect(queued()).toEqual([]);
  expect(order()).toEqual(["A", "B", "D"]);
});

it("comments", async () => {
  const added = await unwrap(api.POST("/api/v1/tasks/{task_id}/comments", { ...path("A"), body: { content: "Hello", attachment_ids: [] } }));
  expect(added.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  expect(shown("A")).toMatchObject({ comment_count: 1 });
  await unwrap(api.PATCH("/api/v1/comments/{comment_id}", { params: { path: { comment_id: added.id } }, body: { content: "Bye", attachment_ids: [] } }));
  expect(copy.data.comment.get(added.id)).toMatchObject({ content: "Bye" });
  await expect(unwrap(api.POST("/api/v1/tasks/{task_id}/comments", { ...path("A"), body: { content: "x", attachment_ids: ["F"] } }))).rejects.toThrow("Files need the network");
});

it("refuses what the server would", async () => {
  await expect(patch("A", { content: " " })).rejects.toThrow("must not be empty");
  await expect(patch("D", { due_date: null })).rejects.toThrow("needs a first date");
  await expect(patch("UNKNOWN", { priority: 1 })).rejects.toThrow("not on this device");
  expect(queued()).toEqual([]);
});

it("keeps a change whose request got lost", async () => {
  setOffline(false);
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("cut"))));
  expect(await patch("A", { priority: 2 })).toMatchObject({ priority: 2 });
  expect(isOffline()).toBe(true);
  expect(queued()).toHaveLength(1);
});

const outcome = (id: string, fields = {}) => ({ id, status: "applied", task_id: "A", title: "Call", notes: [], discarded: {}, message: null, ...fields });

it("sends the changes in order, and keeps what there is to know", async () => {
  await patch("A", { priority: 1 });
  await complete("B");
  const { calls } = fakeApi({
    "POST /api/v1/offline/changes": async (request: Request) => {
      const { changes } = (await request.clone().json()) as { changes: { id: string }[] };
      return [outcome(changes[0].id, { notes: ["restored", "discarded"], discarded: { priority: 1 } }), outcome(changes[1].id)];
    },
  });
  expect(await sendChanges()).toBe(true);
  expect(await calls[0].clone().json()).toMatchObject({ changes: [{ kind: "update" }, { kind: "complete" }] });
  expect(queue.items).toEqual([]);
  expect(queue.news).toMatchObject([{ text: expect.stringContaining("it is back") as string, lost: [{ name: "Priority", value: "P1" }] }]);
  // Shown until the synchronisation brings them.
  copy.rebuild();
  expect(shown("B")).toBeUndefined();
  await copy.apply(sync(), user.id);
  expect(shown("B")).toBeDefined();
  expect(await sendChanges()).toBe(false);
  await queue.dismiss(queue.news.map((n) => n.id));
  expect(queue.news).toEqual([]);
});

it("keeps everything when the session ended", async () => {
  await patch("A", { priority: 1 });
  fakeApi({ "POST /api/v1/offline/changes": () => Response.json({ detail: "sign in first" }, { status: 401 }) });
  await expect(sendChanges()).rejects.toThrow("sign in first");
  expect(queued()).toHaveLength(1);
});

it("reads the typed words on the day they were written", async () => {
  vi.useFakeTimers({ now: new Date("2027-01-01T10:00:00Z"), toFake: ["Date"] });
  await patch("A", { content: "Call tomorrow" }, "title");
  await patch("A", { content: "Call Anna tomorrow" }, "title");
  await patch("D", { recurrence_text: "blah" }, "repeat");
  vi.setSystemTime(new Date("2027-01-03T10:00:00Z"));
  const nothing = { priority: null, labels: [], reminders: [], untimed_reminders: [], recurrence_rule: null, due_time: null };
  const { calls } = fakeApi({
    "POST /api/v1/quick-add/parse": async (request: Request) => {
      const { text } = (await request.clone().json()) as { text: string };
      const at = text.indexOf("tomorrow");
      if (at < 0) return { ...nothing, content: text, tokens: [] };
      return { ...nothing, content: text.slice(0, at - 1), due_date: "2027-01-02", tokens: [{ kind: "date", start: at, end: at + 8 }] };
    },
    "POST /api/v1/offline/changes": async (request: Request) => ((await request.clone().json()) as { changes: { id: string }[] }).changes.map((c) => outcome(c.id)),
  });
  await sendChanges();
  vi.useRealTimers();
  expect(await calls[0].clone().json()).toMatchObject({ today: "2027-01-01" });
  const sent = (await calls.find((c) => c.url.endsWith("/changes"))?.clone().json()) as { changes: unknown[] };
  expect(sent.changes).toMatchObject([{ changes: { content: "Call", due_date: "2027-01-02" } }, { changes: { content: "Call Anna", due_date: "2027-01-02" } }]);
  expect(queue.news).toMatchObject([{ text: expect.stringContaining("“blah”, typed offline, was not understood") as string }]);
});

it("says what was not expected", () => {
  const text = (fields: object) => newsOf(outcome("1", fields) as never)?.text;
  expect(text({})).toBeUndefined();
  expect(text({ notes: ["kept"], status: "ignored" })).toContain("it was kept");
  expect(text({ notes: ["recreated", "inbox"] })).toContain("created again, in the Inbox");
  expect(text({ notes: ["inbox"] })).toContain("is in the Inbox");
  expect(text({ notes: ["no_section"] })).toContain("without section");
  expect(text({ status: "refused", message: "too deep" })).toContain("(too deep)");
  const lost = (discarded: Partial<Task>) => newsOf(outcome("1", { notes: ["discarded"], discarded }) as never)?.lost?.map((l) => l.value);
  expect(lost({ due_date: null, due_time: "09:30:00", project_id: "HOME", section_id: "S", parent_id: "B", description: "Long" })).toEqual(["none", "09:30", "Home", "Garden", "Parent", "Long"]);
});

it("keeps the sentences of quick add in Waiting, and those that are refused", async () => {
  vi.useFakeTimers({ now: new Date("2027-01-01T22:30:00Z"), toFake: ["Date"] });
  expect(isWaiting(await unwrap(api.POST("/api/v1/quick-add", { body: { text: "Bins tomorrow", section_id: "S", parse_dates: true } })))).toBe(true);
  await unwrap(api.POST("/api/v1/quick-add/many", { body: { items: [{ text: "tomorrow", indent: 0 }] } }));
  vi.useRealTimers();
  expect(queue.waiting.map((i) => i.change)).toMatchObject([
    { kind: "quick_add", lines: [{ text: "Bins tomorrow", indent: 0 }], today: "2027-01-01", changes: { section_id: "S", project_id: "HOME" } },
    { lines: [{ text: "tomorrow" }] },
  ]);
  fakeApi({
    "POST /api/v1/offline/changes": async (request: Request) => {
      const { changes } = (await request.clone().json()) as { changes: { id: string }[] };
      return changes.map(({ id }, i) => (i === 1 ? outcome(id, { status: "refused", title: "tomorrow", message: "no title" }) : outcome(id)));
    },
  });
  await sendChanges();
  expect(queue.items).toEqual([]);
  expect(queue.waiting).toMatchObject([{ reason: "no title" }]);
  expect(queue.news).toMatchObject([{ text: "“tomorrow” could not be added (no title). It is in Waiting, to be corrected." }]);
  const [refused] = queue.waiting;
  await queue.read();
  expect(queue.waiting).toMatchObject([{ reason: "no title" }]);
  expect(await queue.rewrite(refused, [{ text: "Bins tomorrow", indent: 0 }])).toBe(true);
  expect(queue.items).toMatchObject([{ change: { lines: [{ text: "Bins tomorrow" }] } }]);
  expect(queue.items[0].change.id).not.toBe(refused.change.id);
  expect(await queue.takeBack(queue.items[0])).toBe(true);
  expect(queue.waiting).toEqual([]);
});

it("sends again what it creates under the id of the first try", async () => {
  setOffline(false);
  const ids: (string | null)[] = [];
  vi.stubGlobal("fetch", vi.fn(async (request: Request) => (ids.push(request.headers.get("X-Praxito-Id")), Promise.reject(new Error("cut")))));
  await unwrap(api.POST("/api/v1/quick-add", { body: { text: "Once", parse_dates: true } }));
  setOffline(false);
  expect(ids).toEqual([queue.items[0].change.id]);
});
