import createClient, { type Middleware } from "openapi-fetch";
import { reach, send } from "../offline/transport";
import type { components, paths } from "./schema";

export type Me = components["schemas"]["MeOut"];
export type Project = components["schemas"]["ProjectOut"];
export type Task = components["schemas"]["TaskOut"];
export type Section = components["schemas"]["SectionOut"];
export type QuickAddPreview = components["schemas"]["QuickAddPreviewOut"];

/** Error raised for any non-2xx answer; `status` 401 means "sign in first". */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(errorMessage(status, body));
  }
}

function errorMessage(status: number, body: unknown): string {
  if (body && typeof body === "object") {
    const { error, detail } = body as { error?: { message?: string }; detail?: unknown };
    if (error?.message) return error.message;
    if (typeof detail === "string") return detail;
  }
  return `Request failed (${status})`;
}

let csrfToken: string | null = null;

/** Set from GET /api/v1/me; sent back on every unsafe request. */
export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const csrf: Middleware = {
  onRequest({ request }) {
    if (csrfToken && !SAFE_METHODS.has(request.method)) {
      request.headers.set("X-CSRF-Token", csrfToken);
    }
    return request;
  },
};

const options = { baseUrl: globalThis.location?.origin ?? "", credentials: "same-origin" as const };
/** Without the network, the device answers (docs/web.md). */
export const api = createClient<paths>({ ...options, fetch: send });
/** Always asks the server: for what brings the device up to date. */
export const server = createClient<paths>({ ...options, fetch: reach });
for (const client of [api, server]) client.use(csrf);

/** Unwraps an openapi-fetch result, throwing ApiError on failure. */
export async function unwrap<T>(
  call: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await call;
  if (!response.ok) throw new ApiError(response.status, error);
  return data as T;
}
