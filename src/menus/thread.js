import { copy, isTouch } from "../core/helpers.js";
import { menuAdd, menuKind, openKind } from "../kit/menu-parts.js";
import { postTagsList, taggable } from "../channels/forums.js";
import { threadArchived } from "../channels/options.js";
import { boxIn } from "../chat/loading.js";
import { curThread, fmtAgo, mayEditThread, threadCount, threadLastAt } from "../threads/rules.js";
import { renameThreadFlow, setThreadClosed } from "../threads/sending.js";
import { leaveThread, openThread } from "../threads/panel.js";
import { msgLinkUrl } from "../chat/message-links.js";

// ---------- a thread's menu ----------
// Right-click a thread: its bar under a message, its row in the list of threads, the name on top of the thread panel (there is
// a ⋯ too), or a post in a forum or media channel. c: {s, t}
export const threadSub = (s, t) => {
  const n = threadCount(t);
  return [boxIn(t.box) && `${n}${t.box.more ? "+" : ""} message${n === 1 && !t.box.more ? "" : "s"}`, fmtAgo(threadLastAt(t)), t.closed ? "closed" : threadArchived(s, t) && "archived"].filter(Boolean).join(" · ");
};
export const threadIcon = (s, t) => (t.closed ? "lock" : threadArchived(s, t) ? "archive" : "thread");
export const threadMenu = (s, t, at, o) => (t && !t.stub && !t.lost && !t.gone ? openKind("thread", at, { s, t }, o) : null);
menuKind("thread", { at: 50, name: "Thread", icon: "thread", where: `${isTouch ? "Hold" : "Right-click"} a thread or a post, or ⋯ on top of an open one`, quick: [], open: ["main", "edit"], head: ({ s, t }) => ({ title: t.name, sub: threadSub(s, t), icon: threadIcon(s, t) }) });
menuAdd("thread", "main", { id: "open", name: "Open thread", short: "Open", icon: "thread", at: 10, make: ({ s, t }) => (curThread() === t ? { label: "Close the panel", icon: "x", run: () => leaveThread() } : { run: () => openThread(s, t.id) }) });
menuAdd("thread", "edit", [
  { id: "rename", name: "Rename", icon: "edit", at: 10, make: ({ s, t }) => mayEditThread(s, t) && { run: () => renameThreadFlow(s, t) } },
  { id: "tags", name: "Tags", icon: "tag", at: 20, make: ({ s, t }) => taggable(s, t) && { value: String((t.tags || []).length || ""), sub: () => postTagsList(s, t) } },
  { id: "close", name: "Close thread", short: "Close", icon: "lock", at: 30, make: ({ s, t }) => { const shut = t.closed || threadArchived(s, t); return mayEditThread(s, t) && { label: shut ? "Reopen thread" : "Close thread", icon: shut ? "unlock" : "lock", hint: shut ? "" : "People can still read it", run: () => setThreadClosed(s, t, !shut) }; } },
]);
menuAdd("thread", "share", [
  { id: "link", name: "Copy link", icon: "link", at: 10, make: ({ s, t }) => t.ref && { run: () => copy(msgLinkUrl(s.id, t.chId, t.ref), "Link copied. It only works for people in this server") } },
  { id: "copy-name", name: "Copy name", icon: "copy", at: 20, make: ({ t }) => ({ run: () => copy(t.name, "Copied") }) },
]);
