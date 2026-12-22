// Service worker: makes Praxito installable and shows Web Push notifications
// (reminders). It caches nothing, so every page and API call still goes to the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Buttons of a reminder; the action is the number of minutes.
const POSTPONE = [
  { action: "10", title: "In 10 min" },
  { action: "60", title: "In 1 hour" },
];

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || "Praxito", {
      body: data.body || "",
      tag: data.tag,
      data: { url: data.url || "/today", taskId: data.task_id, reminderId: data.reminder_id },
      // Not shown on iPhone, where a tap opens the task and its reminders.
      actions: data.task_id ? POSTPONE : [],
      icon: "/icon-192.png",
      badge: "/icon-192.png",
    }),
  );
});

async function postpone(notification, minutes) {
  const { taskId, reminderId } = notification.data;
  try {
    const me = await fetch("/api/v1/me");
    if (!me.ok) throw new Error("signed out");
    const { csrf_token: csrf } = await me.json();
    const response = await fetch(`/api/v1/tasks/${taskId}/reminders/postpone`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ minutes, reminder_id: reminderId }),
    });
    if (!response.ok) throw new Error(`refused: ${response.status}`);
  } catch {
    await self.registration.showNotification(notification.title, {
      body: "The reminder was not postponed. Tap to open the task.",
      tag: notification.tag,
      data: notification.data,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
    });
  }
}

// A button postpones the reminder. A tap on the notification opens the task, in an open Praxito window when there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action) {
    event.waitUntil(postpone(event.notification, Number(event.action)));
    return;
  }
  const url = event.notification.data && event.notification.data.url;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => "focus" in w);
      if (open) return open.navigate(url).then((w) => (w || open).focus());
      return self.clients.openWindow(url);
    }),
  );
});
