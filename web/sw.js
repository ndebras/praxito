// Service worker: makes Praxito installable, opens it without the network and shows Web Push
// notifications (reminders). The build fills in the two values below (vite.config.ts).
const FILES = self.__FILES__;
const CACHE = `praxito-${self.__BUILD__}`;
/** Addresses of the server, never answered here: what the API says is never cached. */
const SERVER = /^\/(api|auth|mcp|ical|cli|oauth|authorize|token|register|revoke|health|\.well-known)(\/|$)/;
/** Longer than that without an answer, the page comes from the cache. */
const PATIENCE_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(["/", ...FILES].map((file) => new Request(file, { cache: file.startsWith("/assets/") ? "default" : "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

// The files of the version before stay: a window open since then may still ask for some of them.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => names.filter((name) => name.startsWith("praxito-") && name !== CACHE).slice(0, -1))
      .then((old) => Promise.all(old.map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

/** The page from the server, so that a new version shows at once; from the cache when it does not answer. */
async function page(request) {
  const kept = await (await caches.open(CACHE)).match("/");
  if (!kept) return fetch(request);
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS));
  const answer = await Promise.race([fetch(request).catch(() => undefined), late]);
  return answer && answer.status < 500 ? answer : kept;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || SERVER.test(pathname)) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (pathname.startsWith("/assets/") || FILES.includes(pathname)) {
    event.respondWith(caches.match(pathname).then((kept) => kept || fetch(request)));
  }
});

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
