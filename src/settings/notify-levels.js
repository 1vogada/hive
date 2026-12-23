import { store } from "../core/helpers.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn } from "../kit/form.js";
import { muted } from "../features/gifs.js";
import { chanDefaultLevel } from "../channels/options.js";
import { cur, renderRail, renderSide } from "../render/render.js";
import { renderLog } from "../render/log.js";
import { fmtTime } from "../render/message.js";
import { LEVELS, normPrefs, prefs, savePrefs } from "./prefs.js";
import { openUserSettings } from "./page.js";

// ---------- notification levels: All messages / Only @mentions / Nothing ----------
// Server default + per-channel override. A mute flag (hive-mute-s-/c-, also what older versions
// wrote) means Nothing; choosing Nothing sets it, anything else clears it.
function serverLevel(sid) { return muted.server(sid) ? "none" : prefs.notif.s[sid] === "mentions" ? "mentions" : "all"; }
export function channelOverride(chId) {
  if (muted.channel(chId)) return "none";
  const l = prefs.notif.c[chId];
  return l === "all" || l === "mentions" ? l : null; // a stored "none" without the flag was unmuted elsewhere
}
export function notifLevel(s, chId) { return channelOverride(chId) || chanDefaultLevel(s, chId) || serverLevel(s.id); } // (the channel's default level: channel features)
// level null (channels only): follow the server's default. mins: only for that long, then it is what it was before
// (prefs.notif.u: when it ends, 0 for a mute without an end, and what it was)
export function setLevel(kind, id, level, mins = 0) {
  const map = kind === "s" ? prefs.notif.s : prefs.notif.c, key = kind + "-" + id;
  const now = kind === "s" ? serverLevel(id) : channelOverride(id), was = now === "none" ? (prefs.notif.u[key] || [])[1] || "" : now || "";
  if (level === "none" && (mins || was)) prefs.notif.u[key] = [mins ? Date.now() + mins * 60e3 : 0, was]; else delete prefs.notif.u[key];
  if (!level || (kind === "s" && level === "all")) delete map[id]; else map[id] = level;
  const k = `hive-mute-${kind}-${id}`;
  if (level === "none") store.set(k, mins ? String(prefs.notif.u[key][0]) : "1"); else store.del(k);
  savePrefs();
  renderRail(); if (cur()) renderSide();
}
// muted for a while: when that ends (0: until it is turned off by hand), and what puts it back then (every 30 seconds)
const mutedUntil = (l) => (l.now === "none" && (prefs.notif.u[l.srv ? "s-" + l.srv : l.kind + "-" + l.id] || [])[0]) || 0;
export function muteTick() {
  for (const [key, [until, after]] of Object.entries(prefs.notif.u)) {
    const kind = key[0], id = key.slice(2);
    if (prefs.notif[kind][id] !== "none") { delete prefs.notif.u[key]; savePrefs(); } else if (until && until <= Date.now()) setLevel(kind, id, after && after !== "none" ? after : kind === "s" ? "all" : null);
  }
}
const MUTE_FOR = [[15, "15 min"], [60, "1 hour"], [480, "8 hours"], [1440, "1 day"]];
const untilWords = (t) => { const d = new Date(t); return "until " + (d.toDateString() === new Date().toDateString() ? "" : d.toLocaleDateString([], { weekday: "short" }) + " ") + fmtTime(d); };
// the level a server I join starts at (servers I already have keep theirs)
export function setDefaultLevel(level) { if (!LEVELS[level]) return; prefs.notif.d = level; savePrefs(); }
export function setClock(v) { prefs.clock = v === "24" || v === "12" ? v : "auto"; savePrefs(); renderLog({ keep: true }); }
const LEVEL_ICON = { all: "bell", mentions: "at", none: "bell-off" };
const LEVEL_HINT = { all: "Every new message", mentions: "Only when someone mentions you or a word you watch", none: "Only /important still gets through" };
// in the menu of a channel, a server and a direct message (which is a server with one channel). srv: the server that a channel is muted with
const levelOf = ({ s, chId }) => (chId && !s.dm ? { kind: "c", id: chId, own: channelOverride(chId), now: notifLevel(s, chId), srv: !channelOverride(chId) && muted.server(s.id) ? s.id : "" } : { kind: "s", id: s.id, own: serverLevel(s.id), now: serverLevel(s.id) });
const levelWords = (l) => { const t = mutedUntil(l); return t ? "Muted " + untilWords(t) : LEVELS[l.now]; };
// its choices as menu items (also from Channel info): c = {s, chId}, or {s} for a whole server
export function levelItems(c) {
  const x = levelOf(c), pick = (v) => setLevel(x.kind, x.id, v), def = x.kind === "c" && (chanDefaultLevel(c.s, x.id) || serverLevel(c.s.id));
  return [def && { label: "As the server says", hint: muted.server(c.s.id) ? levelWords(levelOf({ s: c.s })) : LEVELS[def], icon: "undo", picked: !x.own, keep: true, run: () => pick(null) },
    ...Object.keys(LEVELS).map((k) => ({ label: LEVELS[k], hint: LEVEL_HINT[k], icon: LEVEL_ICON[k], picked: x.own === k, keep: true, run: () => pick(k) })),
    "-", { label: "Mute for", icon: "timer", right: !x.srv && mutedUntil(x) ? untilWords(mutedUntil(x)) : "", seg: MUTE_FOR, pick: (v) => setLevel(x.kind, x.id, "none", v) },
    "-", { label: "Notification settings", icon: "gear", run: () => openUserSettings("notifications") }];
}
// a button that says what a place does now and opens its choices (Settings → Notifications & Sounds, every server and chat)
export function levelButton(c, name) {
  const b = fmBtn({ small: true, cls: "lv-b", run: () => { openMenu(b, () => { paint(); return levelItems(c).slice(0, -2); }, { align: "end", label: name, onclose: paint }); } });
  const paint = () => { const l = levelOf(c), words = levelWords(l); b.replaceChildren(icon(LEVEL_ICON[l.now]), mkEl("span", { text: words }), icon("chevdown")); b.setAttribute("aria-label", `${name}: ${words}`); b.classList.toggle("quiet", l.now === "none"); };
  b.setAttribute("aria-haspopup", "menu");
  paint();
  return b;
}
// Mute turned off by hand: what it was before, else as the server says, unless that is silent too
const unmuted = (c, l) => (prefs.notif.u[l.kind + "-" + l.id] || [])[1] || (l.kind === "c" && (chanDefaultLevel(c.s, l.id) || serverLevel(c.s.id)) !== "none" ? null : "all");
menuAdd(["channel", "server", "dm"], "notify", [
  { id: "mute", name: "Mute", icon: "bell-off", at: 20, make: (c) => { const l = levelOf(c), t = mutedUntil(l); return { on: l.now === "none", hint: l.srv ? "Muted with the server" + (t ? " " + untilWords(t) : "") : t ? "Muted " + untilWords(t) : l.now === "none" ? "Until you switch it off" : "", set: (on) => setLevel(l.kind, l.id, on ? "none" : unmuted(c, l)) }; } },
  { id: "notify", name: "Notify me", icon: "bell", at: 30, make: (c) => { const l = levelOf(c); return { icon: LEVEL_ICON[l.now], value: levelWords(l), sub: () => levelItems(c) }; } },
]);
// mentions (and keyword alerts) since the channel was last read, for the quick switcher
export function countMention(s, chId) {
  const m = s.mentions || (s.mentions = new Map());
  m.set(chId, (s.unread.get(chId) || 0) <= 1 ? 1 : (m.get(chId) || 0) + 1); // unread just started: start over
}
export function mentionsOf(s, chId) { return s.unread.get(chId) && s.mentions ? s.mentions.get(chId) || 0 : 0; }

// ---------- keyword alerts ----------
// prefs.keywords: whole words or phrases, any case. A message with one notifies like a mention
// (see shouldNotify) and the word is highlighted.
let kwCache = { key: null, re: null };
function keywordRe() {
  const key = prefs.keywords.join("\n");
  if (kwCache.key !== key) {
    const alts = prefs.keywords.slice().sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    kwCache = { key, re: alts ? new RegExp("(?<![\\p{L}\\p{N}_])(?:" + alts + ")(?![\\p{L}\\p{N}_])", "giu") : null };
  }
  return kwCache.re;
}
export function keywordHit(text) {
  const re = keywordRe();
  if (!re || !text) return false;
  re.lastIndex = 0;
  return re.test(text);
}
// wraps keywords in <mark class="kw"> (not in code or links); true when there was one
export function highlightKeywords(el) {
  const re = keywordRe();
  if (!re) return false;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest("code, pre, a, mark") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  let hit = false;
  for (const n of nodes) {
    const t = n.nodeValue;
    re.lastIndex = 0;
    if (!re.test(t)) continue;
    const frag = document.createDocumentFragment();
    let i = 0;
    re.lastIndex = 0;
    for (const m of t.matchAll(re)) {
      if (m.index > i) frag.append(t.slice(i, m.index));
      frag.append(mkEl("mark", { class: "kw", text: m[0] }));
      i = m.index + m[0].length;
    }
    if (i < t.length) frag.append(t.slice(i));
    n.replaceWith(frag);
    hit = true;
  }
  return hit;
}
// list: words or phrases; saves them and redraws the highlights
export function setKeywords(list) {
  prefs.keywords = normPrefs({ keywords: list }).keywords;
  savePrefs();
  renderLog({ keep: true });
}
