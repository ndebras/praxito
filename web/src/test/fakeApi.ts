import { vi } from "vitest";

type Handler = (request: Request) => unknown;

/**
 * Stubs the global fetch with routes like "GET /api/v1/me". A handler returns a body
 * (200) or a Response; unknown routes answer 404.
 */
export function fakeApi(routes: Record<string, Handler | unknown>) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(new URL(String(input), "http://localhost"), init);
    calls.push(request);
    const key = `${request.method} ${new URL(request.url).pathname}`;
    if (!(key in routes)) return Response.json({ detail: "Not Found" }, { status: 404 });
    const route = routes[key];
    const body = typeof route === "function" ? await (route as Handler)(request) : route;
    return body instanceof Response ? body : Response.json(body);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

export const me = {
  id: "U1",
  github_login: "octocat",
  timezone: "Europe/Brussels",
  language: "en",
  csrf_token: "csrf-1",
  attachment_max_mb: 5,
  auto_reminder_minutes: 30,
  reminder_email: "fallback",
};

export function project(fields: Record<string, unknown>) {
  return {
    id: "P",
    name: "Project",
    description: "",
    color: "#808080",
    icon: null,
    parent_id: null,
    child_order: 0,
    is_inbox: false,
    is_favorite: false,
    is_archived: false,
    view_style: "list",
    ...fields,
  };
}

export function task(fields: Record<string, unknown>) {
  return {
    id: "T",
    ref: "T-1",
    content: "Task",
    description: "",
    project_id: "INBOX",
    section_id: null,
    parent_id: null,
    child_order: 0,
    priority: 4,
    due_date: null,
    due_time: null,
    due_timezone: null,
    recurrence_text: null,
    recurrence_rule: null,
    recurrence_from_completion: false,
    recurrence_until: null,
    recurrence_start: null,
    deadline_date: null,
    duration_minutes: null,
    auto_reminder: true,
    auto_sent_for: null,
    labels: [],
    is_completed: false,
    completed_at: null,
    created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
    subtasks: null,
    comment_count: 0,
    ...fields,
  };
}

export function section(fields: Record<string, unknown>) {
  return { id: "S", project_id: "P", name: "Section", description: "", section_order: 0, is_archived: false, ...fields };
}
