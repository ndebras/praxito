import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { me as user, project, task } from "../test/fakeApi";
import { api, server, unwrap, type Me } from "../api/client";
import { copy, type Sync } from "./copy";
import { isOffline, OfflineError, setOffline } from "./network";

const sync = { cursor: "1", full: true, projects: [project({ id: "INBOX", is_inbox: true })], sections: [], labels: [], filters: [], tasks: [task({ id: "A", content: "Kept" })], comments: [], deleted: [] } as unknown as Sync;
const inbox = () => unwrap(api.GET("/api/v1/views/inbox"));
const answers = (fetch: () => unknown) => vi.stubGlobal("fetch", vi.fn(async () => fetch()));
const down = () => new Response("Service Unavailable", { status: 503 });

beforeEach(async () => {
  setOffline(false);
  await copy.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function withCopy() {
  await copy.setMe(user as Me);
  await copy.apply(sync, user.id);
}

it("answers from the device when the server does not", async () => {
  await withCopy();
  answers(down);
  expect(await inbox()).toMatchObject([{ content: "Kept" }]);
  expect(isOffline()).toBe(true);
  // Known offline: the server is not asked again, but by the synchronisation.
  expect(await inbox()).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(unwrap(api.GET("/api/v1/activity"))).rejects.toThrow(OfflineError);
  await expect(unwrap(api.POST("/api/v1/projects", { body: { name: "New" } }))).rejects.toThrow("needs the network");

  answers(() => Response.json({ ...sync, full: false }));
  await unwrap(server.GET("/api/v1/sync"));
  expect(isOffline()).toBe(false);
});

it("does not wait for ever: a Wi-Fi without Internet", async () => {
  await withCopy();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  vi.stubGlobal("fetch", vi.fn((request: Request) => (request.signal.aborted ? Promise.reject(new Error("late")) : new Promise(() => {}))));
  expect(await inbox()).toHaveLength(1);
  expect(isOffline()).toBe(true);
});

it("without a copy, says what happened", async () => {
  answers(down);
  await expect(inbox()).rejects.toThrow("Request failed (503)");
  expect(isOffline()).toBe(false);
});

it("keeps an answer that is a refusal", async () => {
  await withCopy();
  answers(() => Response.json({ detail: "sign in first" }, { status: 401 }));
  await expect(inbox()).rejects.toThrow("sign in first");
  expect(isOffline()).toBe(false);
});
