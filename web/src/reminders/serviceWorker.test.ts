import source from "../../public/sw.js?raw";
import { describe, expect, it, vi } from "vitest";

type Handler = (event: Record<string, unknown>) => void;

/** Runs the service worker with a fake `self` and `fetch`. */
function start(fetch: ReturnType<typeof vi.fn>) {
  const handlers: Record<string, Handler> = {};
  const showNotification = vi.fn(() => Promise.resolve());
  const openWindow = vi.fn(() => Promise.resolve());
  const self = {
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
    registration: { showNotification },
    clients: { matchAll: () => Promise.resolve([]), openWindow },
  };
  new Function("self", "fetch", source)(self, fetch);
  const send = async (type: string, event: Record<string, unknown>) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]({ ...event, waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  return { send, showNotification, openWindow };
}

const notification = { title: "Call Anna", tag: "reminder-R1", data: { url: "/today?task=T1", taskId: "T1", reminderId: "R1" }, close: () => {} };

describe("service worker", () => {
  it("offers to postpone a reminder, not another notification", async () => {
    const { send, showNotification } = start(vi.fn());
    const push = (data: object) => send("push", { data: { json: () => data } });
    await push({ title: "Call Anna", url: "/today?task=T1", tag: "reminder-R1", task_id: "T1", reminder_id: "R1" });
    expect(showNotification).toHaveBeenLastCalledWith(
      "Call Anna",
      expect.objectContaining({ data: notification.data, actions: [expect.objectContaining({ action: "10" }), expect.objectContaining({ action: "60" })] }),
    );
    await push({ title: "Test", task_id: null });
    expect(showNotification).toHaveBeenLastCalledWith("Test", expect.objectContaining({ actions: [] }));
  });

  it("postpones from the notification, and opens the task on a tap", async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => Promise.resolve(Response.json(url === "/api/v1/me" ? { csrf_token: "c" } : init)));
    const { send, showNotification, openWindow } = start(fetch);
    await send("notificationclick", { action: "10", notification });
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe("/api/v1/tasks/T1/reminders/postpone");
    expect(init?.headers).toMatchObject({ "X-CSRF-Token": "c" });
    expect(JSON.parse(init?.body as string)).toEqual({ minutes: 10, reminder_id: "R1" });
    expect(showNotification).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
    await send("notificationclick", { action: "", notification });
    expect(openWindow).toHaveBeenCalledWith("/today?task=T1");
  });

  it("says so when the reminder could not be postponed", async () => {
    const { send, showNotification } = start(vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))));
    await send("notificationclick", { action: "60", notification });
    expect(showNotification).toHaveBeenCalledWith("Call Anna", expect.objectContaining({ body: expect.stringContaining("not postponed") }));
  });
});
