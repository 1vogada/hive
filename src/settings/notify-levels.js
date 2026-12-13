import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { saveBar } from "../ui/save-bar.js";
import { muted } from "../features/gifs.js";
import { chanDefaultLevel } from "../channels/options.js";
import { cur, renderRail, renderSide } from "../render/render.js";
import { renderLog } from "../render/log.js";
import { openMenu } from "../ui/menus.js";
import { cfDialog, elt, LEVELS, normPrefs, prefs, savePrefs } from "./prefs.js";

// ---------- notification levels: All messages / Only @mentions / Nothing ----------
// Server default + per-channel override. A mute flag (hive-mute-s-/c-, also what older versions
// wrote) means Nothing; choosing Nothing sets it, anything else clears it.
export function serverLevel(sid) { return muted.server(sid) ? "none" : prefs.notif.s[sid] === "mentions" ? "mentions" : "all"; }
function channelOverride(chId) {
  if (muted.channel(chId)) return "none";
  const l = prefs.notif.c[chId];
  return l === "all" || l === "mentions" ? l : null; // a stored "none" without the flag was unmuted elsewhere
}
export function notifLevel(s, chId) { return channelOverride(chId) || chanDefaultLevel(s, chId) || serverLevel(s.id); } // (the channel's default level: channel features)
// level null (channels only): follow the server's default
export function setLevel(kind, id, level) {
  const map = kind === "s" ? prefs.notif.s : prefs.notif.c;
  if (!level || (kind === "s" && level === "all")) delete map[id]; else map[id] = level;
  const k = `hive-mute-${kind}-${id}`;
  if (level === "none") store.set(k, "1"); else store.del(k);
  savePrefs();
  renderRail(); if (cur()) renderSide();
}
// the level a server I join starts at (servers I already have keep theirs)
export function setDefaultLevel(level) { if (!LEVELS[level]) return; prefs.notif.d = level; savePrefs(); }
export function setClock(v) { prefs.clock = v === "24" || v === "12" ? v : "auto"; savePrefs(); renderLog({ keep: true }); }
const LEVEL_ICON = { all: "🔔", mentions: "@", none: "🔕" };
export function levelMenuItem(kind, s, id, x, y) {
  const lvl = kind === "s" ? serverLevel(id) : notifLevel(s, id);
  const own = kind === "c" && !channelOverride(id) ? " (server default)" : "";
  return { label: `Notify me: ${LEVELS[lvl]}${own}…`, icon: LEVEL_ICON[lvl], run: () => levelMenu(kind, s, id, x, y) };
}
function levelMenu(kind, s, id, x, y) {
  const c = kind === "c" ? s.channels.get(id) : null;
  if (kind === "c" && !c) return;
  const now = kind === "s" ? serverLevel(id) : channelOverride(id);
  const where = c ? "#" + c.name : s.name;
  const pick = (l) => {
    setLevel(kind, id, l);
    toast(l ? `${where}: ${LEVELS[l]}` + (l === "none" ? " (only /important still gets through)" : "") : `${where}: follows the server (${LEVELS[serverLevel(s.id)]})`);
  };
  openMenu(x, y, [
    { title: `Notify me in ${where}` },
    c && { label: `${now === null ? "✓ " : "   "}Use server default (${LEVELS[serverLevel(s.id)]})`, icon: "↺", run: () => pick(null) },
    ...Object.keys(LEVELS).map((l) => ({ label: (now === l ? "✓ " : "   ") + LEVELS[l], icon: LEVEL_ICON[l], run: () => pick(l) })),
  ], c ? $("channelList").querySelector(`li[data-channel="${CSS.escape(id)}"]`) : null);
}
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
      frag.append(elt("mark", { className: "kw", textContent: m[0] }));
      i = m.index + m[0].length;
    }
    if (i < t.length) frag.append(t.slice(i));
    n.replaceWith(frag);
    hit = true;
  }
  return hit;
}
// text: words or phrases, one per line (or comma separated); saves prefs and redraws the highlights
export function setKeywords(text) {
  prefs.keywords = normPrefs({ keywords: String(text).split(/\n|,/) }).keywords;
  savePrefs();
  renderLog({ keep: true });
  toast(prefs.keywords.length ? `${prefs.keywords.length} keyword alert${prefs.keywords.length > 1 ? "s" : ""} saved` : "Notification settings saved");
}
export function notifDialog() {
  const dlg = cfDialog("dlgNotif");
  const kw = elt("textarea", { className: "cf-text", rows: 5, value: prefs.keywords.join("\n"), placeholder: "release\nbeekeeping\nmy nickname" });
  kw.setAttribute("aria-label", "Keyword alerts, one per line");
  const imp = elt("input", { type: "checkbox", checked: prefs.dndImportant });
  const save = elt("button", { className: "primary", type: "submit", textContent: "Save" });
  const cancel = elt("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = () => dlg.close();
  const form = elt("form", { noValidate: true },
    elt("h3", { textContent: "Notifications" }),
    elt("div", { className: "acc-field" }, elt("span", { textContent: "Keyword alerts" }),
      elt("p", { className: "muted", textContent: "One word or phrase per line. A message with one of them notifies you like an @mention (unless the channel is set to Nothing) and the word is highlighted." }), kw),
    elt("label", { className: "check" }, imp, elt("span", { textContent: "Let /important messages and important channels through Do not disturb" })),
    elt("p", { className: "muted", textContent: "Per server or channel: right-click it → Notifications (All messages, Only @mentions, Nothing)." }),
    saveBar(save, { before: cancel }));
  form.onsubmit = (e) => {
    e.preventDefault();
    prefs.dndImportant = imp.checked;
    setKeywords(kw.value);
    dlg.close();
  };
  dlg.append(form);
  dlg.showModal();
  kw.focus();
}
