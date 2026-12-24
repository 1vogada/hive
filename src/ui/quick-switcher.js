import { $ } from "../core/constants.js";
import { isTouch, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "./icons.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { menuFor } from "../kit/menu-parts.js";
import { fuzzy, lsPick } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { sideGroups } from "../server/lifecycle.js";
import { memberAvatar, rosterAll } from "../server/settings-dialog.js";
import { chanIcon, chanIconEl } from "../channels/settings.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/age-warning.js";
import { createFlow, joinFlow } from "../server/new-server.js";
import { openProfile } from "../people/profile-card.js";
import { dispName } from "../people/profiles.js";
import { cur, serverPic, unreadOf } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { markRead, openServer, recentPlaces } from "./navigation.js";
import { channelCtx } from "../menus/channel.js";
import { threadsIn } from "../threads/rules.js";
import { openThread } from "../threads/panel.js";
import { mentionsOf } from "../settings/notify-levels.js";
import { railOrder } from "./server-folders.js";
import { openUserSettings, US_TABS, usTabOf } from "../settings/page.js";
import { chFindEntries, setFind, srvFindEntries, usFinds } from "../settings/search.js";
import { laterList } from "../features/send-later.js";
import { BOX } from "../composer/boxes.js";
import { boxShut } from "../chat/extras.js";
import { openSearchPanel } from "../chat/search.js";
import { peerOf } from "../dm/friends.js";
import { groupCreateFlow } from "../dm/groups.js";
import { openNotes } from "../notes/view.js";
import { dmMarkRead, dmQuickItems, openFriends } from "../dm/home.js";
import { openSplit } from "../features/split.js";

// ---------- quick switcher (Ctrl+K) ----------
// One box that goes anywhere and does anything: servers, channels, threads and people, the settings, and what the menus
// can do. The menus' entries come from kit/menu-parts.js (your own menu, this server's, this channel's), so what a
// feature adds to a menu is found here too. Nothing typed: what is unread, where you just were, then the rest.
const QS_KIND = { "#": "channel", "@": "dm", "*": "server", "~": "thread", ">": "action" }; // what a sign in front looks for
const QS_NAME = { server: "Servers", channel: "Channels", thread: "Threads", dm: "People", setting: "Settings", action: "Actions" };
const qsPart = (query) => { const t = query.trimStart(); return QS_KIND[t[0]] ? [QS_KIND[t[0]], t.slice(1).trim()] : [null, t.trim()]; };

// ---- places: servers in rail order (folders included), each with its channels (sidebar order) and their threads; then
// Friends, conversations, friends without one yet (dm/home.js), and the other people in my servers
function quickPlaces() {
  const out = [], seen = new Set();
  for (const id of railOrder()) {
    const s = S.servers.get(id), chs = sideGroups(s).flatMap((g) => g.chs);
    out.push({ kind: "server", key: "s:" + id, name: s.name, sub: "Server", pic: () => serverPic(s, "avatar sm"), unread: unreadOf(s), ment: chs.reduce((n, c) => n + mentionsOf(s, c), 0), go: () => openServer(s.id) });
    for (const chId of chs) {
      const c = s.channels.get(chId);
      out.push({ kind: "channel", key: "c:" + chId, name: c.name, sub: s.name, pic: () => mkEl("span", { class: "ch-pic" }, chanIcon(s, c) ? chanIconEl(s, c) : icon("hash")), unread: s.unread.get(chId) || 0, ment: mentionsOf(s, chId), here: S.current === s.id && s.current === chId, at: { s, ch: chId }, go: () => openServer(s.id, chId) });
      if (!nsfwBlocked(s, c)) for (const t of threadsIn(s, chId)) out.push({ kind: "thread", key: "t:" + t.id, name: t.name, sub: `#${c.name} · ${s.name}${t.closed ? " · closed" : ""}`, icon: "thread", unread: t.unread || 0, ment: 0, go: () => openThread(s, t.id) });
    }
  }
  for (const it of dmQuickItems()) { if (it.uid) seen.add(it.uid); out.push(it); }
  for (const id of railOrder()) {
    const s = S.servers.get(id);
    if (!s.g) continue;
    for (const r of rosterAll(s)) {
      if (seen.has(r.uid) || r.uid === s.me || (peerOf(r.uid) || {}).blk) continue;
      seen.add(r.uid);
      const name = dispName(s, r.uid, r.name);
      out.push({ kind: "dm", key: "p:" + r.uid, name, sub: s.name, far: true, pic: () => memberAvatar(r.name, r.uid, "avatar sm", s), unread: 0, ment: 0, go: () => openProfile(s, r.uid, r.name) });
    }
  }
  return out;
}

// ---- what can be done: the buttons over the chat, and every entry of these menus, also the ones in a submenu ("Theme ›
// Forest"); a switch is turned the other way
function menuActs(kind, c, group) {
  // (what the open menu would show, a switch that is on now or another tick, is said here; what takes a moment says so itself)
  const told = (words, f) => () => { const r = f(); if (!(r && r.then)) toast((kind === "me" ? "" : group + " › ") + words); };
  const flat = (items, path, ico, deep) => items.flatMap((x) => {
    if (!x || x === "-" || !x.label || x.off || x.range) return [];
    const label = [...path, x.label.replace(/…$/, "")].join(" › "), at = x.icon || ico, base = { kind: "action", key: `a:${kind}:${label}`, label, name: label, icon: at, pic: (x.by && x.pic) || (x.dot && (() => mkEl("i", { class: "fm-ch-dot", style: `background:${x.dot}` }))), path: x.by || (kind === "me" ? "" : group), by: x.by, group, words: `${x.hint || ""} ${kind === "me" ? "" : kind}`, kbd: x.kbd, inner: path.length > 0 };
    if (x.sub) { if (!deep || x.id === "pages") return []; let sub = []; try { sub = typeof x.sub === "function" ? x.sub() : x.sub; } catch (e) { console.error(e); } return Array.isArray(sub) ? flat(sub, [...path, x.label], at, false) : []; }
    if (x.seg) return x.seg.filter((v) => v && v[1]).map(([v, say]) => ({ ...base, key: base.key + " › " + say, label: label + " › " + say, name: label + " › " + say, go: told(label + " › " + say, () => x.pick(v)) })); // (Notify me › Mute for › 1 hour)
    if (x.set) return [{ ...base, say: x.on ? "On" : "Off", go: told(`${label}: ${x.on ? "off" : "on"}`, () => x.set(!x.on)) }];
    return x.run ? [{ ...base, say: x.picked ? "Now" : "", go: x.keep ? told(label, () => x.run()) : () => x.run() }] : [];
  });
  return flat(menuFor(kind, c, { plain: true, skip: ["find"] }), [], "chevright", true);
}
function quickActs() {
  const s = cur(), btn = (id, label, ico, words = "") => { const b = $(id); return b && !b.hidden && { label, icon: ico, words, go: () => b.click() }; };
  const own = [
    { label: "Create a server", icon: "plus", also: ["new server", "add server"], words: "new make add server", go: () => createFlow() }, // (also: what else people call it)
    { label: "Join with an invite", icon: "link", words: "join server link", go: () => joinFlow() },
    { label: "Add a friend", icon: "user-plus", words: "friend request username", go: () => openFriends("add") },
    { label: "New group", icon: "users", words: "group dm conversation", go: () => groupCreateFlow() },
    { label: "Notes to self", icon: "file-text", words: "private notes", go: () => openNotes() },
    unreadAll() > 0 && { label: "Mark everything as read", icon: "checks", words: "mark all read unread servers", say: `${unreadAll()} new`, go: () => { for (const x of S.servers.values()) if (unreadOf(x)) { if (x.dm) dmMarkRead(x); else markRead(x); } } },
    btn("inboxBtn", "Inbox", "inbox", "mentions replies"), btn("savedBtn", "Saved messages", "bookmark", "bookmarks reminders"), btn("tasksBtn", "My tasks", "checklist", "to do"), btn("calBtn", "Calendar", "calendar", "events birthdays"),
    s && s.current && { label: "Scheduled messages", icon: "alarm", words: "send later schedule", go: () => laterList(BOX.main.d) },
    // (what the message box makes, where one can write)
    ...(s && s.current && !boxShut($("text")) ? [btn("pollBtn", "New poll", "poll", "vote question"), btn("eventBtn", "Plan an event", "calendar", "new date meeting"), btn("checklistBtn", "New checklist", "checklist", "list task to do")] : []),
    btn("searchBtn", "Search messages", "search", "find"), btn("threadsBtn", "Threads in this channel", "thread"), btn("toggleMembers", "Show or hide the members", "users", "member list"),
  ].filter(Boolean).map((x) => ({ kind: "action", key: "a:" + x.label, name: x.label, group: "Hive", path: "", ...x }));
  const ch = s && s.g && !s.dm && s.current ? channelCtx(s, s.current) : null;
  return [...own, ...menuActs("me", {}, "You"), ...(ch ? menuActs("channel", ch, "#" + ch.c.name) : []), ...(s && s.g && !s.dm ? menuActs("server", { s }, s.name) : [])];
}
const unreadAll = () => [...S.servers.values()].reduce((n, s) => n + unreadOf(s), 0);
// every page of the settings, and what is on it (settings/search.js has the words)
function quickSettings() {
  const s = cur(), out = [];
  for (const t of US_TABS) if (t.id) out.push({ label: t.label, icon: t.icon, path: "Settings", words: t.lead || "", go: () => openUserSettings(t.id), page: true });
  for (const [id, title, words, label] of usFinds()) { const t = usTabOf(id); if (t && title) out.push({ label: label || title.split("|")[0], icon: t.icon, path: `Settings › ${t.label}`, words, go: () => openUserSettings(id, title) }); }
  if (s && s.g && !s.dm && !S.home) {
    out.push(...srvFindEntries(s, `${s.name} › `).map((x) => ({ ...x, go: x.run })));
    const c = s.channels.get(s.current);
    if (c) out.push(...chFindEntries(s, c, `#${c.name} › `).map((x) => ({ ...x, go: x.run })));
  }
  return out.map((x, i) => ({ ...x, kind: "setting", key: "o:" + i, name: x.label, group: "Settings" }));
}

// ---- finding. Places by their letters (fuzzy), the best first; settings and actions only by whole beginnings of words
const placeScore = (it, q) => { const sc = Math.max(fuzzy(q, it.name), fuzzy(q, it.name + " " + it.sub) - 200); return sc < 0 ? sc : Math.max(0, sc + (it.unread ? 5 : 0) - (it.far ? 20 : 0)); };
const wordScore = (it, q) => Math.max(...[it.name, ...(it.also || [])].map((x) => { const t = x.toLowerCase(); return t.startsWith(q) ? 1200 - t.length : t.includes(q) ? 900 - t.length : 300; }));
const MOST = 60;
// → [{group, items}], the best group first. src: {places, acts(), settings()}; keep: only places like these (two chats side by side)
function quickGroups(query, src, keep = null) {
  const [only, typed] = qsPart(query), q = typed.toLowerCase();
  const places = src.places.filter((it) => (!only || it.kind === only) && (!keep || keep(it)));
  if (!q) {
    if (only === "action") return byGroup([...src.acts().filter((x) => !x.inner), ...src.settings().filter((x) => x.page)]);
    if (only) return byGroup(places.map((it) => ({ ...it, group: only === "channel" || only === "thread" ? (it.at ? it.at.s.name : it.sub.replace(/^#.*? · | · closed$/g, "")) : only === "dm" ? (it.far ? "In your servers" : "Friends and conversations") : QS_NAME[only] })));
    // nothing typed: mentions, then unread; where I just was; this server's channels; conversations; the rest
    const s = cur(), left = new Set(places.filter((it) => !it.far)), take = (f, max = MOST) => { const out = [...left].filter(f).slice(0, max); for (const x of out) left.delete(x); return out; };
    const out = [{ group: "Unread", items: take((it) => it.kind !== "server" && (it.ment || it.unread) && !it.here).sort((a, b) => !!b.ment - !!a.ment).slice(0, 20) }];
    const been = recentPlaces().map((x) => (x.srv === "home" ? "home" : x.ch ? "c:" + x.ch : "")).map((k) => [...left].find((it) => (it.key === k || (it.at && "c:" + it.at.ch === k)) && !it.here)).filter(Boolean).slice(0, 5);
    for (const it of been) left.delete(it);
    out.push({ group: "Recent", items: been }, { group: s && !s.dm ? s.name : "", items: s && !s.dm ? take((it) => it.kind === "channel" && it.at.s === s) : [] });
    out.push({ group: "Friends and conversations", items: take((it) => it.kind === "dm", 12) }, { group: "Servers", items: take((it) => it.kind === "server") }, { group: "More channels", items: take((it) => it.kind === "channel") });
    let n = 0;
    return out.filter((g) => g.items.length && n < MOST).map((g) => { const items = g.items.slice(0, MOST - n); n += items.length; return { ...g, items }; });
  }
  const found = new Map(), add = (kind, it, sc) => { if (!found.has(kind)) found.set(kind, []); found.get(kind).push([it, sc]); };
  for (const it of places) { const sc = placeScore(it, q); if (sc >= 0) add(it.kind, it, sc); }
  if (!keep && (!only || only === "action")) {
    // (words like "my" are only left out when neither has them all)
    const words = q.split(/\s+/), all = [src.acts(), q.length > 1 || only ? src.settings() : []], whole = all.map((l) => setFind(l, words, true)), [acts, sets] = whole.some((l) => l.length) ? whole : all.map((l) => setFind(l, words));
    for (const it of acts) add("action", it, wordScore(it, q) - (it.by ? 200 : 50)); // (a plugin's after Hive's own that fits as well: Enter takes the first)
    for (const it of sets) add("setting", it, wordScore(it, q) - 100);
  }
  const groups = [...found].map(([kind, l]) => { l.sort((a, b) => b[1] - a[1]); return { group: QS_NAME[kind], items: l.map((x) => x[0]), best: l[0][1] }; }).sort((a, b) => b.best - a.best);
  // several kinds: a few of each, more of the one that fits best
  return groups.length === 1 ? [{ ...groups[0], items: groups[0].items.slice(0, MOST) }] : groups.map((g, i) => ({ ...g, items: g.items.slice(0, i ? 5 : 7) }));
}
const byGroup = (list) => { const m = new Map(); for (const it of list) { if (!m.has(it.group)) m.set(it.group, []); m.get(it.group).push(it); } return [...m].map(([group, items]) => ({ group, items })); };
// what a search comes to, as one list (the test hooks)
export const quickResults = (query, keep = null) => quickGroups(query, { places: quickPlaces(), acts: quickActs, settings: quickSettings }, keep).flatMap((g) => g.items);

// ---- the window. o: another use of the same list (two chats side by side): {title, only: item → bool, go: item → void}
export function quickSwitcher(o = null) {
  closeMenu();
  const once = (f) => { let v = null; return () => (v ||= f()); };
  const src = { places: quickPlaces(), acts: once(quickActs), settings: once(quickSettings) }, keep = o && o.only;
  const end = (it) => { const l = [it.say && mkEl("span", { text: it.say }), it.kbd && mkEl("kbd", { text: it.kbd }), it.here && mkEl("span", { text: "You're here" }), it.ment ? mkEl("span", { class: "ls-n hot", text: "@" + (it.ment > 1 ? it.ment : ""), title: "Mentions you" }) : it.unread > 0 && mkEl("span", { class: "ls-n", text: it.unread > 99 ? "99+" : String(it.unread), title: `${it.unread} unread` })].filter(Boolean); return l.length ? mkEl("span", { class: "qs-end" }, l) : null; };
  const signs = Object.entries(QS_KIND).filter(([, k]) => !keep || k === "channel" || k === "dm");
  const list = lsPick({ cls: "qs", label: "Results", search: o ? "Which chat?" : "Where to?", max: 200, grouped: true, tab: true, word: (q) => qsPart(q)[1],
    items: (q) => {
      const typed = qsPart(q)[1];
      const out = quickGroups(q, src, keep).flatMap((g) => g.items.map((it) => ({ value: it.key, label: it.name, sub: it.sub === g.group || it.path === g.group ? "" : it.sub || it.path, pic: it.pic, icon: it.icon, group: g.group, note: end(it), whole: it.kind === "action" || it.kind === "setting", it })));
      if (typed && !o && !QS_KIND[q.trimStart()[0]] && cur()) out.push({ value: "search", label: `Search messages for “${typed}”`, icon: "search", group: "In " + (cur().dm ? "this conversation" : cur().name), it: { go: () => openSearchPanel(typed) } });
      return out;
    },
    pick: ({ it }, e) => { w.close(); if (o) o.go(it); else if (e.altKey && it.at && !phoneLayout() && !isPostChan(it.at.s, it.at.ch)) openSplit(it.at.s, it.at.ch); else it.go(); $("app").classList.remove("show-side"); } });
  const input = list.input, bar = mkEl("div", { class: "qs-signs", role: "group", "aria-label": "Look only for" }, signs.map(([sign, kind]) => mkEl("button", { type: "button", class: "fm-chip", "data-sign": sign, "aria-pressed": "false", onclick: () => {
    const [now, typed] = qsPart(input.value);
    input.value = (now === kind ? "" : sign) + typed; input.dispatchEvent(new Event("input")); input.focus();
  } }, mkEl("b", { text: sign }), QS_NAME[kind])));
  input.addEventListener("input", () => { const now = qsPart(input.value)[0]; for (const b of bar.children) { const on = QS_KIND[b.dataset.sign] === now; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); if (on) b.scrollIntoView({ block: "nearest", inline: "center" }); } }); // (on a phone the signs are wider than the window)
  const w = dialogBox({ id: "dlgQuick", size: "md", top: true, cls: "qs-dlg", title: o ? o.title : "Quick switcher", icon: "search", body: list, focus: input,
    acts: [bar, !isTouch && mkEl("span", { class: "qs-keys" }, o ? "Enter opens it beside" : "Alt+Enter: beside")] });
}
