// Here so notifications also work on Android, where `new Notification()` is not allowed, so clicking one jumps to the
// right channel, and for notifications while Hive is closed (src/chat/push.js).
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

// A push is empty: it only means "there's something new". An open Hive shows its own notification, with the text, so it is
// asked first; no answer in 1.5 s (closed, or put to sleep by the phone) and this one shows.
function openHive(c) {
  return new Promise((yes) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => yes(true);
    c.postMessage({ pushed: 1 }, [ch.port2]);
    setTimeout(() => yes(false), 1500);
  });
}
// quiet hours by this device's clock (the rule: quietEnd in src/settings/quiet-hours.js)
function quietNow(q, now = new Date()) {
  if (!q || !q.on || q.from === q.to || q.skip > now.getTime()) return false;
  const hm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  return q.from < q.to ? hm >= q.from && hm < q.to : hm >= q.from || hm < q.to;
}
self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const here = (await Promise.all(wins.map(openHive))).some(Boolean);
    let st = {};
    try { st = await (await (await caches.open("hive-push")).match("push-state")).json(); } catch {}
    const hush = here || st.dnd || quietNow(st.quiet);
    // browsers want a notification for every push (Safari takes the permission away without one): a hushed one makes no
    // sound and goes again at once
    if (here && wins.some((c) => c.visibilityState === "visible") && !/apple/i.test(self.navigator.vendor || "")) return;
    await self.registration.showNotification("New message", { body: "Open Hive to read it.", tag: hush ? "hive-hush" : "hive-new", renotify: !hush, silent: hush, icon: "icon-192.png", data: {} });
    if (hush) { for (const n of await self.registration.getNotifications({ tag: "hive-hush" })) n.close(); return; }
    if (st.badge && self.navigator.setAppBadge) await self.navigator.setAppBadge().catch(() => {});
  })());
});
