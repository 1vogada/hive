import { UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { gifUrlsIn, isImage } from "../shared/messages.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { menuAsSheet, menuEl, menuShift } from "../kit/menu.js";
import { menuAdd, menuFor, menuKind, openKind } from "../kit/menu-parts.js";
import { gifFavs, toggleGifFav } from "../features/gifs.js";
import { iCan } from "../server/governance.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { openProfile } from "../people/profile-card.js";
import { otherName, saidBy, youOr } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { copyImage, downloadFile, snippet } from "../chat/files.js";
import { togglePin } from "../chat/read-markers.js";
import { insertAtCaret } from "../composer/mentions.js";
import { actsFill } from "../render/message.js";
import { emojiChip, quickRow } from "../ui/quick-reactions.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";
import { personCtx, personHead } from "./member.js";
import {
  canEdit, deleteMessage, insertMention, markUnreadFrom, react, startEdit, startReply,
} from "../chat/actions.js";
import { canStartThread, curThread, threadOf } from "../threads/rules.js";
import { startThreadFlow } from "../threads/sending.js";
import { openThread } from "../threads/panel.js";
import { localMenu } from "../chat/delivery.js";
import { prefs } from "../settings/prefs.js";
import { gtQuote } from "../settings/chatbox.js";
import { ehOpen, ehVersions } from "../features/edit-history.js";
import { answersIn, BOX } from "../composer/boxes.js";
import { boxOff, boxShut } from "../chat/extras.js";
import { inSplit, logFor } from "../features/split.js";

// ---------- a message's menu ----------
// Right-click a message (a long press on a phone), or the ⋯ in its buttons. c: {s, m, ch: its channel, mine, mod (may I
// delete and pin others' messages here), thread, row, link and gif and file: what was clicked in it, sel: the words of it
// that are marked, all: the marked words of every message}. Other features' entries: menuAdd("message", ...) in features/issues.js, plugins/activity.js...
const canAnswer = ({ m }) => !boxShut(BOX[answersIn(m)].ta); // (else its box couldn't take what the entry puts there)
// the marked words of a row, as everyone would read them: a person I gave a nickname has their own name (a link to a message its
// address, it is called after somebody here), a spoiler stays one until I have opened it, an emoji that is a picture has its name.
// Only what the message says, not the names and labels around it. The marking may go on into the next message
const AROUND = [".meta, .actions, .side-time, .reply-line, .fwd-head, .edited, .codeblock-bar, .show-more, img:not(.emoji), [aria-hidden=true]",
  ".poll-tag, .poll-sub, .poll-check, .poll-num, .poll-foot, .poll-anon, .evt-ans, .evt-who, .cl-by, .task-chip", // (cards)
  ".embeds, .voice, .vtx-head, .vtx-note, .files button, .files small, .fp-hint, .fp-open, .fp-wait, .fp-note", // (files: their names and what a preview shows stay)
  ".vostat, .reacts, .thread-bar, .seen-heads, .dstat, .local-status, .local-files, .pl-notes"].join(); // (under it)
const marking = () => { const x = getSelection(); return x && !x.isCollapsed ? x.getRangeAt(0) : null; };
function markedIn(row) {
  const r = marking();
  if (!row || !r) return "";
  const line = () => { if (out && !out.endsWith("\n")) out += "\n"; };
  let out = "";
  (function add(n) {
    if (!r.intersectsNode(n)) return;
    if (n.nodeType === 3) { out += n.data.slice(n === r.startContainer ? r.startOffset : 0, n === r.endContainer ? r.endOffset : n.length); return; }
    if (n.nodeType !== 1) return;
    const look = getComputedStyle(n).display, hid = n.matches(".spoiler:not(.shown)") ? "||" : "", own = !/^(inline|table-cell|contents)/.test(look); // (own: in a line of its own)
    if (look === "none" || n.matches(AROUND)) return;
    const as = n.matches("br") ? "\n" : n.matches("img") ? n.alt : n.matches(".at[title]") ? n.title : n.matches(".msg-chip") ? n.href : n.matches(".tex-block") ? `$$${n.title}$$` : n.matches(".tex") ? `$${n.title}$` : null;
    if (as !== null) { out += as; return; }
    if (own) line(); else if (look === "table-cell" && n.previousElementSibling) out += "\t";
    out += hid; n.childNodes.forEach(add); out += hid;
    if (own) line();
  })(row);
  return out.trim();
}
const markedAll = (log) => { const r = marking(); return r ? [...log.querySelectorAll(".msg")].filter((x) => r.intersectsNode(x)).map(markedIn).filter(Boolean).join("\n") : ""; };
function messageCtx(s, m, target) {
  const ch = m.th ? ((s.thr && s.thr.byId.get(m.th)) || {}).chId : m.vch || s.current;
  const log = logFor(s, m), row = log.querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`), sel = markedIn(row), at = (q) => (target && target.closest ? target.closest(q) : null);
  const a = at("a[href]"), g = at(".files .gif img"), f = at(".files > *");
  return {
    s, m, ch, row, mine: m.s === s.me, mod: !!s.g && s.g.secured && iCan(s, P.MANAGE_MESSAGES, ch), thread: m.th ? null : threadOf(s, m.id),
    link: a ? a.href : null, gif: g ? g.getAttribute("src") : null, file: (f && f._file) || null, sel: sel.slice(0, 2000), all: sel && markedAll(log),
  };
}
export function messageMenu(s, m, at, target = null) {
  if (m.local) return localMenu(s, m, at);
  const c = messageCtx(s, m, target);
  if (c.row) actsFill(c.row); // (its buttons show while the menu is open: made now if they weren't yet)
  return openKind("message", at, c);
}
export function emojiMenu(s, m, at) { openEmojiPicker(at, { title: "React", s, more: true, pick: (e) => react(s, m, e) }); }
menuKind("message", {
  at: 10, name: "Message", icon: "chat", where: isTouch ? "Hold a message" : "Right-click a message, or its ⋯", wide: false,
  quick: ["reply", "edit", "thread", "forward", "copy"], open: ["main", "edit", "share"],
  owner: (c) => c.row,
  // on a phone the sheet covers the message: say which one it is
  head: (c) => menuAsSheet() && { title: saidBy(c.s, c.m), sub: snippet(c.m, 90) || "Message", pic: () => memberAvatar(c.m.n, c.m.s, "avatar", c.s) },
  // Settings → Messages → Quick reactions
  top: ({ s, m }) => [{ emojis: [...quickRow(s), "…"], label: "Quick reactions", mine: new Set([...(m.reacts || [])].filter(([, who]) => who.has(s.me)).map(([e]) => e)), pick: (e) => {
    if (e !== "…") { react(s, m, e); return false; }
    const r = menuEl.getBoundingClientRect();
    emojiMenu(s, m, menuAsSheet() ? null : { x: r.left, y: r.top });
    return true;
  } }],
});

menuAdd("message", "main", [
  { id: "reply", name: "Reply", icon: "reply", at: 10, make: (c) => canAnswer(c) && { run: () => startReply(c.m) } },
  { id: "thread", name: "Start a thread", short: "Thread", icon: "thread", at: 20, make: ({ s, m, thread, ch }) => (thread ? { label: "Open thread", value: thread.name, run: () => openThread(s, thread.id) }
    : !m.th && canStartThread(s, ch, s.me) && { run: () => startThreadFlow(s, m) }) },
  { id: "quote", name: "Quote the marked words", short: "Quote", icon: "quote", at: 30, make: (c) => c.sel && canAnswer(c) && { hint: snippet({ t: c.sel }, 60), run: () => quoteIn(c.m, c.sel) } },
  { id: "gt", name: "Quote as >>number", short: ">>No.", icon: "quote", at: 40, make: (c) => prefs.chat.gt && canAnswer(c) && { label: "Quote as >>" + c.m.id, run: () => gtQuote(c.m) } }, // greentext post link (chat box settings)
  { id: "person", name: "The person who wrote it", short: "Person", icon: "user", at: 50, make: (c) => {
    const into = inSplit(c.s, c.m) ? "split" : !!c.m.th;
    if (!c.m.v) return [!c.mine && { label: "Mention " + c.m.n, icon: "at", run: () => insertMention(c.m.n, into) }, UID_RE.test(c.m.s || "") && { label: "View profile", run: () => openProfile(c.s, c.m.s, c.m.n) }]; // (not signed: only a name)
    const p = personCtx(c.s, c.m.s, c.m.n, into);
    return { label: p.me ? "You" : otherName(c.m.s, p.shown), pic: () => memberAvatar(c.m.n, c.m.s, "avatar", c.s), subHead: personHead(p), sub: () => menuFor("member", p, { plain: true }) };
  } },
  { id: "reacts", name: "Reactions", icon: "smile", at: 60, make: ({ s, m }) => m.reacts && m.reacts.size > 0 && { value: String([...m.reacts.values()].reduce((n, who) => n + who.size, 0)), sub: () => reactsList(s, m) } },
]);
menuAdd("message", "notify", { id: "unread", name: "Mark unread from here", short: "Unread", icon: "unread", at: 10, make: ({ s, m }) => !m.th && { run: () => markUnreadFrom(s, m) } });
menuAdd("message", "org", [
  { id: "pin", name: "Pin message", short: "Pin", icon: "pin", at: 10, make: ({ s, m, mod, ch }) => !m.th && (mod || !s.g.secured) && { label: boxFor(s, ch).pins.has(m.id) ? "Unpin message" : "Pin message", run: () => togglePin(s, m) } },
  // GIF favourites: the GIF that was right-clicked, else every GIF in the message
  { id: "gif", name: "Add GIF to favourites", short: "Save GIF", icon: "star", at: 40, make: ({ m, gif, row }) => {
    const all = gifUrlsIn(m.t), list = gif && all.includes(gif) ? [gif] : all;
    return list.map((u, i) => ({ label: (gifFavs.has(u) ? "Remove GIF from favourites" : "Add GIF to favourites") + (list.length > 1 ? ` (${i + 1})` : ""), icon: gifFavs.has(u) ? "star-fill" : "star", run: () => gifFav(u, row) }));
  } },
]);
menuAdd("message", "edit", [
  { id: "edit", name: "Edit message", short: "Edit", icon: "edit", at: 10, make: (c) => canEdit(c.s, c.m) && canAnswer(c) && { run: () => startEdit(c.m) } },
  { id: "history", name: "Edit history", short: "History", icon: "history", at: 20, make: ({ s, m }) => m.edited && ehVersions(s, m).length > 0 && { value: String(ehVersions(s, m).length), run: () => ehOpen(s, m, m.th ? (curThread() || {}).box : null) } },
]);
menuAdd("message", "share", [
  { id: "copy", name: "Copy text", short: "Copy", icon: "copy", at: 10, make: ({ m, all }) => [m.t && { run: () => copy(m.t, "Message copied") }, all && { id: "copy-sel", label: "Copy the marked words", hint: snippet({ t: all }, 60), run: () => copy(all, "Copied") }] },
  { id: "link-copy", name: "Copy link", icon: "link", at: 30, make: ({ link }) => link && { hint: shortUrl(link), run: () => copy(link, "Link copied") } },
  { id: "link-open", name: "Open link", icon: "external", at: 31, make: ({ link }) => link && { run: () => window.open(link, "_blank", "noopener,noreferrer") } },
  { id: "image", name: "Copy picture", short: "Picture", icon: "image", at: 40, make: ({ s, m, file }) => { const f = pictureOf(m, file); return f && !m.vo && { run: () => copyImage(s, f) }; } },
  { id: "save-file", name: "Save files", short: "Files", icon: "download", at: 50, make: ({ s, m, file }) => {
    const l = m.files || [];
    const one = file || (l.length === 1 && l[0]);
    return [one && { label: "Save " + one.name, run: () => downloadFile(s, one) },
      l.length > 1 && { id: "save-files", label: one ? "Save its files" : "Save files", value: String(l.length), sub: () => [{ label: "Save all", icon: "download", run: () => l.forEach((f) => downloadFile(s, f)) }, "-", ...l.map((f) => ({ label: f.name, icon: isImage(f) ? "image" : "file", run: () => downloadFile(s, f) }))] }];
  } },
]);
menuAdd("message", "danger", { id: "delete", name: "Delete message", short: "Delete", icon: "trash", at: 90, make: ({ s, m, mine, mod }) => (mine || mod) && { danger: true, tip: "Shift+click: delete without asking", run: () => deleteMessage(s, m, menuShift) } });

const pictureOf = (m, file) => (file ? isImage(file) && file : (m.files || []).length === 1 && isImage(m.files[0]) && m.files[0]) || null;
function shortUrl(u) { try { const x = new URL(u), t = x.host + (x.pathname === "/" ? "" : x.pathname); return t.length > 48 ? t.slice(0, 48) + "…" : t; } catch { return ""; } }
async function gifFav(u, row) {
  const im = row && [...row.querySelectorAll(".files .gif img")].find((el) => el.getAttribute("src") === u);
  const now = await toggleGifFav({ url: u, preview: u, w: im ? im.naturalWidth : 0, h: im ? im.naturalHeight : 0, title: "" });
  if (now != null) toast(now ? "Added to your GIF favourites" : "Removed from your GIF favourites");
}
// what was marked, as "> " lines in the message box it would be answered in
function quoteIn(m, text) {
  const { ta } = BOX[answersIn(m)];
  if (boxOff(ta)) return;
  const before = ta.value.slice(0, ta.selectionStart ?? ta.value.length);
  insertAtCaret((before && !before.endsWith("\n") ? "\n" : "") + text.split("\n").map((l) => "> " + l).join("\n") + "\n", ta);
}
// one line per reaction: the emoji and everyone who gave it; a click gives it too, or takes mine back
function reactsList(s, m) {
  return [...m.reacts].map(([e, who]) => {
    const names = [...who].map(([uid, n]) => youOr(s, uid, n));
    return { label: names.slice(0, 12).join(", ") + (names.length > 12 ? ` and ${names.length - 12} more` : ""), pic: () => mkEl("span", { class: "mn-emo" }, emojiChip(e)), value: String(who.size), cls: "wrap", tip: who.has(s.me) ? "Take yours back" : "React with it too", run: () => react(s, m, e) };
  });
}
