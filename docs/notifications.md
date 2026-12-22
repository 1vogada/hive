# Notifications

Click the bell to allow notifications. You get one for new messages while the tab is in the background or you're in another channel. The tab has to stay open (any tab, minimized is fine). Push while the browser is fully closed would need a push server, which this doesn't have.

**Mute for a while**: right-click a channel, a server or a direct message → **Notify me** → **Mute for** 15 minutes, 1 hour,
8 hours or 1 day. After that it notifies you the way it did before. The Mute entry says until when. (`prefs.notif.u`,
`muteTick` in `src/settings/notify-levels.js`; it syncs with your account like the levels.)

Settings → Notifications & Sounds has the rest:

- **Number on the app icon** (on): the installed app shows how many @mentions, keyword alerts and unread direct messages
  (not muted ones) are waiting. Chrome and Edge on a computer and iPhones can show it; other systems show nothing.
- **Quiet hours** (off): your status turns to Do not disturb every day between two times, on this device's clock. Picking
  Online or Idle meanwhile ends them for that time. With "Let /important through Do not disturb" on, those still come.
- **When a friend comes online** (off): a popup and a sound, for all friends or only the ones you pick there or in a
  friend's right-click menu. Nobody who was online already when Hive started, no more than once in 10 minutes per friend,
  not after a drop shorter than a minute, and never for someone who is Invisible (their app sends no presence at all).

Code: `src/chat/notifications.js` (`appBadge`), `src/settings/quiet-hours.js`, `src/dm/friend-online.js`.
