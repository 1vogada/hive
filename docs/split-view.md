# Two chats side by side

One channel, direct message or group stays open on the right while you go around in the rest of Hive. It can be from another
server. On a computer; a phone has no room for it.

- The button with two halves at the top of the chat (next to the member button, in the
  [⋯ there](menus.md#the-buttons-on-top-of-a-channel) when the window is narrow): **Keep #channel open beside**, then open
  another chat, or **Open another chat beside…** and pick one. Or right-click a channel or DM → **Open beside this chat**,
  or Alt+Enter on one in the [quick switcher](shortcuts.md#the-quick-switcher).
- In it you can read, scroll back, reply, react, edit, attach files and use a message's whole menu. Names and emoji
  [come up while you type](emoji-and-gifs.md), and so do the commands that make a message: `/me`, `/spoiler`, `/silent`,
  `/later 1h`, `/effect hearts`, `/disappear 1h`, `/time`, the server's [own ones](commands.md). What opens a window, polls,
  GIFs, voice and video messages are for the main chat: **⇄** swaps the two (Hive offers that when you type such a
  command). Opening the side's chat in the main chat swaps them too.
- **⋯** on top of it is the menu of its channel or conversation. The buttons on top of the main chat (Search, Pinned messages,
  Saved messages...) are about the main chat.
- What you see there counts as read. What you are writing [stays with its chat](chat-box-settings.md#what-you-are-writing), also
  when you swap the two. What was picked for the next message with ⏰ ✨ ⏱ stands on top of the message box there, with
  **Take that off**.
- A click on the line above a reply goes to the message it answers in the same pane, also when that one has to be loaded first.
- Drag the line between them for the width, double-click it for half and half. Both together need 600 px: in a narrower window
  the side hides and comes back when there is room. It is there again after a reload; **✕** closes it.
- Post channels (forum, media) open only in the main chat, and an issue channel shows as a list. An
  [age-restricted](age-restricted.md) channel has to be opened in the main chat first.

Code: `src/features/split.js` (its comment names the hooks), `src/css/split.css`. Messages go out through `sendOptimistic` and
`sendEvent` like the main chat's.
