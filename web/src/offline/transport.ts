import { copy } from "./copy";
import { answerLocally, isLocal } from "./local";
import { isOffline, setOffline } from "./network";
import { queue } from "./queue";
import { CHANGE_ID, canWait, doLocally } from "./writes";

/** Longer than that without an answer, the device gives its own: a Wi-Fi without Internet never answers. */
const PATIENCE_MS = 8000;
const REACH_MS = 60_000;
/** A server that restarts: its proxy answers in its place. */
const DOWN = new Set([502, 503, 504]);

/** Whether the app can work without the server: it has a copy, and knows whose it is. */
const canWorkOffline = () => copy.meta !== null && copy.me !== null;

/** The server answered: back online, unless it still lacks changes that the device shows. */
const heard = () => void (queue.items.length === 0 && setOffline(false));

/** Asks the server whatever is known of the network, as what finds out that it is back. */
export async function reach(request: Request): Promise<Response> {
  let response: Response | null = null;
  let problem: unknown = null;
  try {
    response = await globalThis.fetch(new Request(request, { signal: AbortSignal.timeout(REACH_MS) }));
  } catch (error) {
    problem = error;
  }
  if (response && !DOWN.has(response.status)) {
    if (new URL(request.url).pathname === "/api/v1/sync") heard();
    return response;
  }
  await copy.load();
  if (canWorkOffline()) setOffline(true);
  if (response) return response;
  throw problem;
}

/**
 * Every request of the app: to the server, or done by the device when it cannot be reached. While
 * changes wait to be sent, the device goes on answering, as the server does not have them yet.
 */
export async function send(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const reading = request.method === "GET";
  await copy.load();
  const local = canWorkOffline() && (reading ? isLocal(url) : canWait(request));
  // Read now: a request can be read once.
  const text = local && !reading ? await request.clone().text() : "";
  if (local && request.method === "POST") request.headers.set(CHANGE_ID, crypto.randomUUID());
  const locally = () => (reading ? Response.json(answerLocally(url)) : doLocally(request, text));
  // But only the server knows whether the session is still open.
  if (isOffline() || (local && queue.items.length > 0 && url.pathname !== "/api/v1/me")) return locally();

  const patient = !local && !url.pathname.endsWith("/quick-add/parse");
  let response: Response | null = null;
  let problem: unknown = null;
  try {
    response = await globalThis.fetch(patient ? request : new Request(request, { signal: AbortSignal.timeout(PATIENCE_MS) }));
  } catch (error) {
    problem = error;
  }
  if (response && !DOWN.has(response.status)) return response;
  if (canWorkOffline()) {
    setOffline(true);
    return locally();
  }
  if (response) return response;
  throw problem;
}
