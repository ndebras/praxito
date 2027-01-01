import { isoToday } from "../tasks/format";
import { copy } from "./copy";
import { OfflineError } from "./network";
import * as views from "./views";

/** A query that is only a label: the device can run it. */
const LABEL = /^\s*@([^&|!(),*]+)$/;

/** What a filter found last, with its tasks as they are now: those completed since are gone. */
function lastResult(query: string) {
  const found = copy.results.get(query);
  if (!found) throw new OfflineError("You are offline, and this filter has no result kept on this device.");
  return found.groups.map((group) => ({ ...group, tasks: group.tasks.flatMap((t) => copy.data.task.get(t.id) ?? []) }));
}

type Answer = (found: { params: URLSearchParams; id: string; zone: string; today: string }) => unknown;

/** What the device can answer in place of the server, from its copy. */
const ROUTES: [RegExp, Answer][] = [
  [/^\/me$/, () => copy.me],
  [/^\/projects$/, ({ params }) => views.projects(copy.data, params.get("include_archived") === "true")],
  [/^\/sections$/, ({ params }) => views.sections(copy.data, params.get("project_id"), params.get("include_archived") === "true")],
  [/^\/labels$/, () => views.labels(copy.data)],
  [/^\/filters$/, () => views.filters(copy.data)],
  [/^\/views\/inbox$/, () => views.projectTasks(copy.data, [...copy.data.project.values()].find((p) => p.is_inbox)?.id ?? "")],
  [/^\/views\/today$/, ({ zone, today }) => views.today(copy.data, zone, today)],
  [/^\/views\/upcoming$/, ({ params, zone, today }) => views.upcoming(copy.data, zone, today, params.get("start") ?? today, Number(params.get("days") ?? 14))],
  [
    /^\/views\/filter$/,
    ({ params, zone }) => {
      const query = params.get("query") ?? "";
      const tasks = views.labelled(copy.data, zone, LABEL.exec(query)?.[1] ?? "");
      return tasks ? [{ query, tasks }] : lastResult(query);
    },
  ],
  [/^\/search$/, ({ params, zone }) => views.search(copy.data, zone, params.get("q") ?? "")],
  [/^\/projects\/([^/]+)\/tasks$/, ({ id }) => views.projectTasks(copy.data, id)],
  [/^\/projects\/([^/]+)\/comments$/, ({ id }) => views.comments(copy.data, { project: id })],
  [/^\/tasks\/([^/]+)\/comments$/, ({ id }) => views.comments(copy.data, { task: id })],
  [
    /^\/tasks\/([^/]+)$/,
    ({ id }) => {
      const task = copy.data.task.get(id);
      if (!task) throw new OfflineError("You are offline, and this task is not on this device: it is completed, deleted or new.");
      return task;
    },
  ],
];

const routeOf = (url: URL) => {
  const path = url.pathname.replace("/api/v1", "");
  for (const [pattern, answer] of ROUTES) {
    const match = pattern.exec(path);
    if (match) return { answer, id: decodeURIComponent(match[1] ?? "") };
  }
  return null;
};

/** Whether the device has an answer of its own for this address. */
export const isLocal = (url: URL) => routeOf(url) !== null;

/** The answer of the device; throws what needs the network. Call it once the copy is loaded. */
export function answerLocally(url: URL, now = new Date()): unknown {
  const route = routeOf(url);
  if (!route) throw new OfflineError();
  const zone = copy.me?.timezone ?? "Europe/Brussels";
  return route.answer({ params: url.searchParams, id: route.id, zone, today: isoToday(zone, now) });
}
