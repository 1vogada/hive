// Only here so notifications also work on Android, where `new Notification()` is not allowed,
// and so clicking a notification jumps to the right channel.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (all.length) {
      const c = all[0];
      c.postMessage({ open: data });
      return c.focus();
    }
    return self.clients.openWindow(self.registration.scope);
  })());
});
