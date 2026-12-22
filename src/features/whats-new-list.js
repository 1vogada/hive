// ---------- What's new: the list ----------
// One entry per new thing people can use, NEWEST FIRST. Add yours at the top in the same pull request as the feature.
//   id     short and never used before (it marks the entry as seen on people's accounts)
//   at     the day it goes live, "YYYY-MM-DD"
//   title  what it's called, like in the app
//   text   one or two plain sentences: what it does for you and where it is
//   go     (optional) where "Show me" leads: ["user", page id, heading or row title] in User settings (US_TABS),
//          ["server", page id, title] in the open server's settings (SRV_TABS)
// Entries older than a few months can go; ids stay retired.
export const NEWS = [
  { id: "video-msg", at: "2026-12-22", title: "Video messages",
    text: "Record a clip of up to a minute and send it like a voice message: the ^ button in the message box, then the camera." },
  { id: "tables-maths", at: "2026-12-22", title: "Tables and formulas",
    text: "Both are drawn properly in messages. The ^ button in the message box, then Σ, helps you write one." },
  { id: "inviterole", at: "2026-12-22", title: "Invites that give a role",
    text: "Everyone who joins with the link gets the role you picked. Press Invite at the top of a channel: Gives the role and Label are below Max uses." },
  { id: "ends", at: "2026-12-22", title: "Bans and roles that end by themselves",
    text: "Ban someone for a day, or give a role for a week: right-click a person, then Ban… or Roles → Role for a while…" },
  { id: "keys", at: "2026-12-22", title: "Change the shortcuts", go: ["user", "keybinds", ""],
    text: "Pick your own keys for the quick switcher, moving between channels and the rest, or turn one off." },
  { id: "sizes", at: "2026-12-22", title: "Message sizes are hidden",
    text: "The database can no longer tell a one-word answer from a paragraph. This happens by itself in encrypted channels and DMs." },
  { id: "edit-picture", at: "2026-12-22", title: "Edit a picture before sending",
    text: "Add a picture, then click it above the message box: crop, draw, arrows, text, blur or cover something." },
  { id: "outbox", at: "2026-12-22", title: "Sends when you're back online",
    text: "Messages you write without internet wait in the chat and go out by themselves, also after closing Hive." },
  { id: "tasks", at: "2026-12-22", title: "Tasks",
    text: "Point at a checklist item and click the person icon to give it to someone with a day (issues have it in their status menu). The checklist button at the top right lists everything that is yours." },
  { id: "dm-turns", at: "2026-12-22", title: "DM keys that keep changing",
    text: "A direct message gets a new key every day you both use it, so a stolen key can't open your old messages. It starts by itself once both of you have opened this Hive. The conversation's menu says when the key last changed." },
  { id: "effects", at: "2026-12-22", title: "Message effects", go: ["user", "messages", "Message effects"],
    text: "Send a message with confetti, fireworks, hearts, balloons, snow or a shake: the ^ button in the message box, then 🎉." },
  { id: "times", at: "2026-12-22", title: "Times in everyone's own time zone",
    text: "Write a time once and everyone reads it on their own clock: the ^ button in the message box, then 🕒, or type /time." },
  { id: "jump-date", at: "2026-12-22", title: "Jump to a date",
    text: "Click a day line in the chat, or right-click a channel, and pick the day to scroll to." },
  { id: "swipe-reply", at: "2026-12-22", title: "Swipe to reply", go: ["user", "messages", "Swipe to reply"],
    text: "On a phone, drag a message to the left to answer it." },
  { id: "quiet", at: "2026-12-22", title: "Quiet hours", go: ["user", "notifications", "Quiet hours"],
    text: "Do not disturb turns on by itself every day between two times you pick." },
  { id: "friend-online", at: "2026-12-22", title: "Friend is online alert", go: ["user", "notifications", "When a friend comes online"],
    text: "Get a ping when a friend comes online: all of them, or only the ones you pick." },
  { id: "look-away", at: "2026-12-22", title: "Hide the chat when you look away", go: ["user", "privacy", "Hide the chat when I look away"],
    text: "Messages blur while Hive isn't the window in front. Off until you turn it on." },
  { id: "badge", at: "2026-12-22", title: "Unread number on the app icon", go: ["user", "notifications", "Number on the app icon"],
    text: "The installed app shows how many mentions and direct messages are waiting." },
  { id: "no-location", at: "2026-12-22", title: "No location in your photos",
    text: "Photos and videos you send no longer carry the place they were taken. This happens by itself." },
];
