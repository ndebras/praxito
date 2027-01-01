import { copy } from "./copy";
import { answerLocally, isLocal } from "./local";
import { isOffline, OfflineError, setOffline } from "./network";

/** Longer than that without an answer, the device gives its own: a Wi-Fi without Internet never answers. */
const PATIENCE_MS = 8000;
const SYNC_MS = 60_000;
/** A server that restarts: its proxy answers in its place. */
const DOWN = new Set([502, 503, 504]);

/** Whether the app can work without the server: it has a copy, and knows whose it is. */
const canWorkOffline = () => copy.meta !== null && copy.me !== null;

/** Every request of the app: to the server, or answered by the device when it cannot be reached. */
export async function send(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const reading = request.method === "GET";
  // Says by itself whether the server is back.
  const probe = url.pathname === "/api/v1/sync";
  if (isOffline() && !probe) return reading ? Response.json(answerLocally(url)) : refuse();

  let response: Response | null = null;
  let problem: unknown = null;
  const limit = probe ? SYNC_MS : reading && isLocal(url) && (await copy.load(), canWorkOffline()) ? PATIENCE_MS : null;
  try {
    response = await globalThis.fetch(limit === null ? request : new Request(request, { signal: AbortSignal.timeout(limit) }));
  } catch (error) {
    problem = error;
  }
  if (response && !DOWN.has(response.status)) {
    if (probe) setOffline(false);
    return response;
  }
  await copy.load();
  if (canWorkOffline()) setOffline(true);
  if (!probe && canWorkOffline()) {
    return reading ? Response.json(answerLocally(url)) : refuse();
  }
  if (response) return response;
  throw problem;
}

function refuse(): never {
  throw new OfflineError();
}
