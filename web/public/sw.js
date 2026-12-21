// Service worker: makes Praxito installable and shows Web Push notifications
// (reminders). It caches nothing, so every page and API call still goes to the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || "Praxito", {
      body: data.body || "",
      tag: data.tag,
      data: { url: data.url || "/today" },
      icon: "/icon-192.png",
      badge: "/icon-192.png",
    }),
  );
});

// A tap on the notification opens the task, in an open Praxito window when there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => "focus" in w);
      if (open) return open.navigate(url).then((w) => (w || open).focus());
      return self.clients.openWindow(url);
    }),
  );
});
