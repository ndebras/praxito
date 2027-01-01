import type { Task } from "../api/client";
import type { components } from "../api/schema";
import { isoToday } from "../tasks/format";
import { effect, fieldsOf, sameTask, siblingsOf, type Change, type Fields } from "./changes";
import { copy } from "./copy";
import { OfflineError } from "./network";
import { queue, WAITING, type Queued } from "./queue";
import { newId } from "./ulid";
import * as views from "./views";

type Operation = components["schemas"]["TaskOperation"];
type Draft = Omit<Change, "id" | "at">;
type Body = Record<string, unknown>;
type Asked = { id: string; body: Body; params: URLSearchParams; typed: string | null; changeId: string };

/** Says that the title or the repetition of a PATCH is words that only the server can read. */
export const TYPED = "X-Praxito-Typed";

/** The id of what a request creates: if its answer gets lost, it is sent again under the same. */
export const CHANGE_ID = "X-Praxito-Id";

const refused = (detail: string) => Response.json({ detail }, { status: 422 });
const unknown = () => new OfflineError("You are offline, and this task is not on this device: it is completed, deleted or new.");
const lastOf = (taskId: string) => queue.items.filter((i) => i.change.task_id === taskId).at(-1);

/** Keeps a change to send it later, and shows its effect at once. */
async function keep(draft: Draft & { id?: string }, typed?: Queued["typed"]): Promise<void> {
  const change: Change = { id: crypto.randomUUID(), at: new Date().toISOString(), ...draft };
  const id = change.task_id ?? "";
  let last = lastOf(id);
  // Undo of a recurring task moved to its next date: it gets the date back.
  const undone = last?.change.kind === "complete" && last.change.occurrence && change.changes?.due_date === last.change.occurrence;
  if (last && undone && (await queue.takeBack(last))) {
    copy.rebuild();
    last = lastOf(id);
  }
  const before = copy.data.task.get(id);
  const state = copy.state();
  effect(state, change);
  const after = state.task.get(id);
  // The order of a task says nothing alone: new tasks share the same number.
  const comparable = ({ kind, comment_id }: Change) => kind !== "move" && !comment_id;
  if (comparable(change) && !typed && sameTask(before, after)) return; // nothing changes
  if (comparable(change) && last && !last.typed && comparable(last.change) && sameTask(last.before, after) && (await queue.takeBack(last))) {
    return copy.rebuild(); // as it was before the last change: it is as if nothing was done
  }
  const shown = after ?? before;
  await queue.add({ change: { ...change, task: shown && fieldsOf(shown) }, before, typed });
  copy.rebuild();
}

function find(id: string): Task {
  const task = copy.data.task.get(id);
  if (task) return task;
  const gone = copy.gone.goneTasks.get(id);
  if (!gone) throw unknown();
  const { kind, at } = gone.by;
  return kind === "delete" ? { ...gone.item, deleted_at: at } : { ...gone.item, is_completed: true, completed_at: at };
}

/** A PATCH of a task, with its labels one by one. */
async function patch(id: string, { labels, ...changes }: Fields, typed: string | null = null, add: string[] = [], remove: string[] = []) {
  const task = find(id);
  if (changes.content !== undefined && !changes.content?.trim()) return refused("content must not be empty");
  const after = { ...task, ...changes };
  if (!after.due_date && after.due_time) return refused("a time needs a date");
  if (!after.due_date && after.recurrence_rule) return refused("a recurring task needs a first date");
  const has = (names: string[], name: string) => names.some((n) => n.toLowerCase() === name.toLowerCase());
  if (labels) {
    add = [...add, ...labels.filter((name) => !has(task.labels, name))];
    remove = [...remove, ...task.labels.filter((name) => !has(labels, name))];
  }
  let words: Queued["typed"];
  if (typed === "title") {
    // Typed in several times: what was typed is all that differs from the title the server knows.
    const first = queue.items.find((i) => i.change.task_id === id && i.typed && "title" in i.typed)?.typed;
    words = { title: first && "title" in first ? first.title : task.content };
  } else if (typed === "repeat") words = { repeat: changes.recurrence_text ?? "" };
  await keep({ kind: "update", task_id: id, changes, add_labels: add, remove_labels: remove }, words);
  return null;
}

async function complete(id: string, reset = false): Promise<void> {
  const task = copy.data.task.get(id);
  // Counted once if the same date is also completed elsewhere.
  const occurrence = task?.recurrence_rule && task.due_date ? { occurrence: task.due_date } : {};
  await keep({ kind: "complete", task_id: id, ...occurrence, ...(reset && { reset_subtasks: true }) });
}

async function move(id: string, body: Body): Promise<void> {
  const task = find(id);
  const { parent_id, index, project_id, section_id } = body as { parent_id: string | null; index: number; project_id?: string; section_id?: string | null };
  const changes: Fields = {};
  if (parent_id !== task.parent_id) changes.parent_id = parent_id;
  if (parent_id === null) {
    if (project_id && project_id !== task.project_id) changes.project_id = project_id;
    if (section_id !== undefined && section_id !== task.section_id) changes.section_id = section_id;
  }
  const state = copy.state();
  effect(state, { id: "", at: "", kind: "update", task_id: id, changes });
  const beside = siblingsOf(state, state.task.get(id) ?? task);
  await keep({ kind: "move", task_id: id, changes, after_id: beside[Math.min(index, beside.length) - 1]?.id ?? null });
}

/** Many changes at once: one each, as they may end differently. Returns those that undo them. */
async function batch(operations: Operation[]): Promise<Response> {
  const depth = (id: string): number => {
    const parent = copy.data.task.get(id)?.parent_id;
    return parent ? 1 + depth(parent) : 0;
  };
  const undo: Operation[] = [];
  const back = (task_id: string, action: Operation["action"], changes?: Fields) => undo.push({ task_id, action, changes } as Operation);
  for (const { task_id: id, action = "update", changes, add_labels, remove_labels } of [...operations].sort((a, b) => depth(a.task_id) - depth(b.task_id))) {
    if (action === "restore" || action === "reopen") {
      await keep({ kind: action, task_id: id });
      back(id, action === "restore" ? "delete" : "complete");
      continue;
    }
    const before = copy.data.task.get(id);
    if (!before) {
      // Left with its parent, unless it is the undo of a completed date.
      if (action === "update") await patch(id, changes as Fields);
      continue;
    }
    if (action === "update") {
      const no = await patch(id, (changes ?? {}) as Fields, null, add_labels, remove_labels);
      if (no) return no;
      const [old, now] = [fieldsOf(before), fieldsOf(find(id))];
      const keys = (Object.keys(old) as (keyof Fields)[]).filter((key) => key !== "child_order" && JSON.stringify(old[key]) !== JSON.stringify(now[key]));
      if (keys.length > 0) back(id, "update", Object.fromEntries(keys.map((key) => [key, old[key]])));
    } else if (action === "delete") {
      await keep({ kind: "delete", task_id: id });
      back(id, "restore");
    } else {
      await complete(id, action === "complete_and_reset");
      if (before.recurrence_rule) back(id, "update", { due_date: before.due_date });
      else back(id, "reopen");
    }
  }
  return Response.json({ undo });
}

async function rescheduleOverdue(): Promise<Response> {
  const zone = copy.me?.timezone ?? "Europe/Brussels";
  const day = isoToday(zone);
  const { overdue } = views.today(copy.data, zone, day);
  for (const { id } of overdue) await patch(id, { due_date: day });
  return Response.json(overdue.map(({ id }) => find(id)));
}

async function comment(id: string, draft: Pick<Change, "kind" | "content">, body: Body = {}): Promise<Response> {
  const known = copy.data.comment.get(id) ?? copy.gone.goneComments.get(id)?.item;
  if (!known?.task_id) throw new OfflineError();
  const files = (body.attachment_ids as string[] | undefined) ?? [];
  if (draft.kind === "edit_comment" && files.join() !== known.attachments.map((f) => f.id).join()) throw new OfflineError("You are offline. Files need the network.");
  await keep({ ...draft, comment_id: id, task_id: known.task_id });
  return Response.json(copy.data.comment.get(id) ?? known);
}

async function addComment({ id: taskId, body, changeId }: Asked): Promise<Response> {
  const { content = "", attachment_ids = [] } = body as { content?: string; attachment_ids?: string[] };
  if (attachment_ids.length > 0) throw new OfflineError("You are offline. Files need the network.");
  if (!content.trim()) return refused("content must not be empty");
  find(taskId);
  const id = newId();
  await keep({ id: changeId, kind: "comment", comment_id: id, task_id: taskId, content });
  return Response.json(copy.data.comment.get(id) ?? null, { status: 201 });
}

type QuickAdd = components["schemas"]["QuickAddIn"];
type QuickAddMany = components["schemas"]["QuickAddManyIn"];

/** A sentence waits with the day and the place it was written, until the server can read it. */
async function quickAdd({ body, changeId }: Asked): Promise<Response> {
  const { text, items, parse_dates = true, ignored = [], section_id, project_id, due_date, due_time } = body as QuickAdd & QuickAddMany & Body;
  const lines = items?.map(({ text, indent = 0 }) => ({ text, indent })) ?? [{ text, indent: 0 }];
  if (lines.every((line) => !line.text.trim())) return refused("content must not be empty");
  const section = section_id ? { section_id, project_id: copy.data.section.get(section_id)?.project_id ?? project_id } : { project_id };
  const now = new Date();
  await queue.add({
    change: {
      id: changeId,
      at: now.toISOString(),
      kind: "quick_add",
      lines,
      today: isoToday(copy.me?.timezone ?? "Europe/Brussels", now),
      parse_dates,
      ignored: ignored as [number, number][],
      changes: Object.fromEntries(Object.entries({ ...section, due_date, due_time }).filter(([, value]) => value)),
    },
  });
  return Response.json(WAITING, { status: 202 });
}

const answer = (id: string) => Response.json(copy.data.task.has(id) || copy.gone.goneTasks.has(id) ? find(id) : {});

/** What can be done without the network: adding a task, and everything on tasks and their comments. */
const ROUTES: [string, RegExp, (asked: Asked) => Promise<Response>][] = [
  ["POST", /^\/quick-add(?:\/many)?$/, quickAdd],
  ["PATCH", /^\/tasks\/([^/]+)$/, async ({ id, body, typed }) => (await patch(id, body as Fields, typed)) ?? answer(id)],
  ["DELETE", /^\/tasks\/([^/]+)$/, async ({ id }) => (await keep({ kind: "delete", task_id: id }), new Response(null, { status: 204 }))],
  ["POST", /^\/tasks\/([^/]+)\/complete$/, async ({ id, params }) => (await complete(id, params.get("reset_subtasks") === "true"), answer(id))],
  ["POST", /^\/tasks\/([^/]+)\/reopen$/, async ({ id }) => (await keep({ kind: "reopen", task_id: id }), answer(id))],
  ["POST", /^\/tasks\/([^/]+)\/restore$/, async ({ id }) => (await keep({ kind: "restore", task_id: id }), answer(id))],
  ["POST", /^\/tasks\/([^/]+)\/move$/, async ({ id, body }) => (await move(id, body), answer(id))],
  ["POST", /^\/tasks\/([^/]+)\/comments$/, addComment],
  ["POST", /^\/tasks\/batch$/, ({ body }) => batch(body.operations as Operation[])],
  ["POST", /^\/views\/today\/reschedule-overdue$/, rescheduleOverdue],
  ["PATCH", /^\/comments\/([^/]+)$/, ({ id, body }) => comment(id, { kind: "edit_comment", content: body.content as string }, body)],
  ["DELETE", /^\/comments\/([^/]+)$/, async ({ id }) => (await comment(id, { kind: "delete_comment" }), new Response(null, { status: 204 }))],
  ["POST", /^\/comments\/([^/]+)\/restore$/, ({ id }) => comment(id, { kind: "restore_comment" })],
];

const routeOf = (method: string, url: URL) => {
  const path = url.pathname.replace("/api/v1", "");
  for (const [verb, pattern, run] of ROUTES) {
    const match = verb === method ? pattern.exec(path) : null;
    if (match) return { run, id: decodeURIComponent(match[1] ?? "") };
  }
  return null;
};

/** Whether this request can be kept for later. */
export const canWait = (request: Request) => routeOf(request.method, new URL(request.url)) !== null;

let previous: Promise<unknown> = Promise.resolve();

/** Does on the device what the request asks, one at a time, and keeps it to send it later. */
export function doLocally(request: Request, text: string): Promise<Response> {
  const url = new URL(request.url);
  const route = routeOf(request.method, url);
  if (!route) return Promise.reject(new OfflineError());
  const asked = { id: route.id, body: text ? (JSON.parse(text) as Body) : {}, params: url.searchParams, typed: request.headers.get(TYPED), changeId: request.headers.get(CHANGE_ID) ?? crypto.randomUUID() };
  const done = previous.then(() => route.run(asked));
  previous = done.catch(() => undefined);
  return done;
}
