# Notifications

You get a popup for new messages while Hive isn't in front or you're in another channel. The browser asks once: Settings → Notifications & Sounds → **Popups are off** → **Turn on**, or the bell next to your name at the bottom left. Hive has to stay open for them (any tab, minimized is fine); for a closed Hive see [Notifications when Hive is closed](push.md).

**How much a place notifies you**: right-click a channel, a server or a direct message → **Notify me** → All messages, Only @mentions or Nothing. A channel without a level of its own does what its server does.

**Mute for a while**: in the same menu → **Mute for** 15 minutes, 1 hour, 8 hours or 1 day. After that it notifies you the way it did before. The menu says until when, and in a channel of a muted server that it is the server. (`prefs.notif.u`, `muteTick` in `src/settings/notify-levels.js`; it syncs with your account like the levels.)

Settings → **Notifications & Sounds** has everything in one page, and each change works at once. While something is held back (Do not disturb, quiet hours), the page says so on top, with a button to end it.

- **On this device**: whether the browser lets popups through. When it blocks them, the page says where to allow them and changes by itself once you did. **Show me one** sends a sample popup with your sound: when nothing comes up, the system hides them.
- **Number on the app icon** (on): the installed app shows how many @mentions, words that alert you and unread direct
  messages (not muted ones) are waiting. Chrome and Edge on a computer and iPhones can show it; other systems show nothing.
- **Sounds**: on or off, which one (its play button lets you hear it before you choose it), how loud, or a short file of your own that stays in this browser.
- **Words that alert you**: up to 50 words or phrases that notify you like an @mention and are marked in the chat, except where the level is Nothing.
- **Servers you join**: the level a new server starts with.
- **Let /important through Do not disturb** (off): messages sent with `/important` and channels marked as important come anyway.
- **Quiet hours** (off): your status turns to Do not disturb every day between two times, on this device's clock. Picking
  Online or Idle meanwhile ends them for that time, and so does **End them now** on top of the page.
- **When a friend comes online** (off): a popup and a sound, for all friends or only the ones you pick there or in a
  friend's right-click menu. Nobody who was online already when Hive started, no more than once in 10 minutes per friend,
  not after a drop shorter than a minute, and never for someone who is Invisible (their app sends no presence at all).
- **Every server and chat**: what each one does now, with the channels that have a level of their own under their server. The button at the end of a row opens the same choices as the right-click menu, **Mute for** too.

Code: `src/settings/tab-notifications.js` (the page), `src/chat/notifications.js` (popups, `appBadge`), `src/settings/notify-levels.js`, `src/settings/quiet-hours.js`, `src/settings/sound-theme.js`, `src/dm/friend-online.js`.
