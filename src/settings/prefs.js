import { clean } from "../shared/basics.js";
import { $, DEMO, QUICK } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { oneEmoji } from "../ui/emoji-packs.js";
import { icon, ICON_EMOJI, ICON_SVG, iconMode, iconName, iconsRefresh, setIconModeNow } from "../ui/icons.js";
import { normMenus } from "../kit/menu-parts.js";
import { setEmojiStyle, setTheme } from "./sound-theme.js";
import { cur } from "../render/render.js";
import { renderHead } from "../render/log.js";
import { normQuiet } from "./quiet-hours.js";
import { normFon } from "../dm/friend-online.js";
import { normNews } from "../features/whats-new.js";
import { normKeys } from "./keys.js";

// =====================================================================
// Comfort: your status, custom status, notification levels, keyword alerts, quick switcher,
// keyboard shortcuts, appearance, server folders, and settings synced to your account.
// =====================================================================

// ---------- prefs ----------
// Per-user settings in localStorage key hive-prefs (synced to the account, see settingsSync):
//   status: "online" | "idle" | "dnd" | "invisible"  (what you picked; "online" goes idle by itself)
//   dndImportant: bool          /important (and important channels) still notify during DND
//   custom: {t, e, until} | null custom status text, emoji, and when it clears (ms, 0 = never)
//   notif: {s: {serverId: level}, c: {channelId: level}, d: level for servers you join, u: {"c-<id>": [until, level after]}}
//                               level: "all" | "mentions" | "none"
//   clock: "auto" | "24" | "12" message times
//   keywords: [string]          words that notify you like a mention
//   look: {compact, font, spacing, motion}
//   folders: [{id, name, color, open, ids: [serverId]}]
//   themes: [{id, name, c: {bg, panel, text, accent, on}}]  custom themes, colours only (theme.js)
//   bg: {k, c, g, img, dim, blur, op, all}  the background; an image itself stays in this browser
//   dmFrom: "servers" | "friends" | "none"   who can start a DM with me (friends and direct messages)
//   frFrom: "everyone" | "fof" | "servers" | "none"   who can send me friend requests
//   badge: bool                  the number on the installed app's icon (chat/notifications.js)
//   blur: bool                   blur the chat while the window isn't in front (look-away.js)
//   quiet: {on, from, to, skip}  quiet hours (quiet-hours.js)
//   fon: {on, all, f: [uid]}     a ping when a friend comes online (dm/friend-online.js)
//   news: [id]                   What's new entries seen (features/whats-new.js)
//   keys: {action: shortcut}     changed shortcuts, "" for one that is off (settings/keys.js)
//   chat: {...CHAT_DEF}          the message box (Settings → Chat box, see "chat box settings")
//   menus: {grouped, small, open, kinds}  right-click menus: how they look and what is in them (kit/menu-parts.js)
//   qr: {mode: "hive" | "used" | "mine", picks: [6 emoji]}  the message menu's quick reactions (see "quick reactions")
// Theme, emoji style and sound keep their own older keys (hive-theme...). Mute data stays in
// hive-mute-s-/hive-mute-c- too: "none" and a mute flag are the same thing.
export const PREFS_KEY = "hive-prefs";
export const STATUSES = { online: "Online", idle: "Idle", dnd: "Do not disturb", invisible: "Invisible" };
export const LEVELS = { all: "All messages", mentions: "Only @mentions", none: "Nothing" };
// is v one of o's own keys? (settings come from a file or the account too: "constructor" is a key of every object)
export const isKey = (o, v) => typeof v === "string" && Object.prototype.hasOwnProperty.call(o, v);
const clampNum = (v, lo, hi, d) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
export function normCustom(c) {
  if (!c || typeof c !== "object") return null;
  const t = clean(c.t, 80), e = oneEmoji(c.e) || "";
  const until = Number(c.until) > 0 ? Number(c.until) : 0;
  if ((!t && !e) || (until && until <= Date.now())) return null;
  return { t, e, until };
}
function normFolders(l) {
  if (!Array.isArray(l)) return [];
  const seen = new Set();
  return l.filter((f) => f && typeof f.id === "string" && !seen.has(f.id) && seen.add(f.id)).slice(0, 100).map((f) => ({
    id: f.id.slice(0, 40), name: clean(f.name, 40), color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "#5865f2", open: f.open === true,
    ids: [...new Set((Array.isArray(f.ids) ? f.ids : []).filter((x) => typeof x === "string" && x.length < 100))].slice(0, 200),
  })).filter((f) => f.ids.length);
}
// (quick reactions) prefs.qr: mode "hive" = Hive's six (QUICK; also every prefs saved before this), "used" = the six I
// react with most (counted on this device only, qrCounts), "mine" = picks, six of my own in their order. picks stay as
// they are while another mode is on, so switching back finds them. A pick is one emoji (with its skin tone) or a
// server's <:name:id> token (shown only in that server). Always six, all different: gaps get Hive's defaults.
// Runs while prefs load, before the custom emoji consts exist (CEMO_ONE): its own copy of the token pattern.
const QR_MODES = ["hive", "used", "mine"];
const QR_TOK = /^<:[a-z0-9_]{2,32}:[A-Za-z0-9_-]{8,24}>$/;
export function normQr(o) {
  o = o && typeof o === "object" && !Array.isArray(o) ? o : {};
  const out = [];
  for (const e of Array.isArray(o.picks) ? o.picks.slice(0, 6) : []) {
    const v = oneEmoji(e) || (typeof e === "string" && QR_TOK.test(e) ? e : null);
    out.push(v && !out.includes(v) ? v : null);
  }
  while (out.length < 6) out.push(null);
  for (let i = 0; i < 6; i++) if (!out[i]) out[i] = QUICK.find((d) => !out.includes(d)); // six defaults: one is always free
  return { mode: QR_MODES.includes(o.mode) ? o.mode : "hive", picks: out };
}
// muted for a while: when it ends, and the level it goes back to ("" = as the server says)
function normMutes(o) {
  const out = {};
  if (o && typeof o === "object" && !Array.isArray(o)) for (const [k, v] of Object.entries(o).slice(0, 300)) if (/^[sc]-.{1,98}$/.test(k) && Array.isArray(v) && Number.isFinite(v[0]) && v[0] >= 0) out[k] = [v[0], isKey(LEVELS, v[1]) && v[1] !== "none" ? v[1] : ""];
  return out;
}
export function normPrefs(o) {
  o = o && typeof o === "object" ? o : {};
  const levels = (m) => {
    const r = {};
    if (m && typeof m === "object") for (const [k, v] of Object.entries(m)) if (isKey(LEVELS, v) && k.length < 100 && k !== "__proto__") r[k] = v;
    return r;
  };
  const look = o.look && typeof o.look === "object" ? o.look : {};
  return {
    status: isKey(STATUSES, o.status) ? o.status : "online",
    dndImportant: o.dndImportant === true,
    custom: normCustom(o.custom),
    notif: { s: levels(o.notif && o.notif.s), c: levels(o.notif && o.notif.c), d: o.notif && isKey(LEVELS, o.notif.d) ? o.notif.d : "all", u: normMutes(o.notif && o.notif.u) },
    keywords: Array.isArray(o.keywords) ? [...new Set(o.keywords.map((k) => clean(k, 60)).filter(Boolean))].slice(0, 50) : [],
    look: {
      compact: look.compact === true, font: clampNum(look.font, 12, 20, 15), spacing: clampNum(look.spacing, 0, 24, 10),
      motion: ["system", "reduce", "full"].includes(look.motion) ? look.motion : "system",
    },
    folders: normFolders(o.folders),
    clock: o.clock === "24" || o.clock === "12" ? o.clock : "auto",
    themes: HiveTheme.normThemes(o.themes),
    bg: HiveTheme.normWall(o.bg),
    dmFrom: ["servers", "friends", "none"].includes(o.dmFrom) ? o.dmFrom : "servers", // friends and direct messages (DM_FROM)
    frFrom: ["everyone", "fof", "servers", "none"].includes(o.frFrom) ? o.frFrom : "everyone", // (FR_FROM)
    chat: normChat(o.chat), // (chat box settings)
    icons: o.icons === "emoji" ? "emoji" : "hive", // (UI icons)
    menus: normMenus(o.menus), // (grouped menus)
    fx: HiveTheme.FX_MODES.includes(o.fx) ? o.fx : "full", // theme effects: full | calm (no motion) | off (effect themes)
    qr: normQr(o.qr), // (quick reactions)
    badge: o.badge !== false, // (the app icon's number)
    blur: o.blur === true, // (hide the chat when you look away)
    quiet: normQuiet(o.quiet), // (quiet hours)
    fon: normFon(o.fon), // (friend is online)
    news: normNews(o.news), // (what's new)
    keys: normKeys(o.keys), // (changed shortcuts)
  };
}
// prefs.chat. gt: my ">" lines go out as greentext (the flag travels with the message); gtView: how I see
// others' ">" lines; enter: "send" (Enter sends) | "ctrl" (Ctrl/Cmd+Enter sends); md, jumbo, embeds: how
// messages look for me; mention, emojiSug, emojiType, slash: the composer's helpers; emoticons: ":)" → 🙂
// on send; long: ask before sending more than that many characters (0: never); font (0: like messages),
// maxH: the box's size; b*: which composer buttons show (off: in neither the bar nor the drawer); pv: {serverId: 1},
// ask before every send there; cbLay: which buttons sit in the bar and which in the ^ drawer, "bar ids|drawer ids"
// ("" = the default, see "composer drawer" and cbLayNorm).
const CHAT_DEF = {
  gt: false, gtView: "sender", enter: "send", md: true, jumbo: true, embeds: true,
  mention: true, emojiSug: true, emojiType: true, slash: true, emoticons: false, spell: true, typing: true, drafts: true,
  long: 0, font: 0, maxH: 180, bAttach: true, bGif: true, bEmoji: true, bPoll: true, bCheck: true, bFmt: true, bSend: true, pv: {},
  nstyle: true, mfx: true, swipe: true, // (message effects) play them by themselves; (swipe to reply) on touch screens
  files: true, // files: file previews (bAi and cu, the old ✨ button and Catch up switches, went with the AI helper plugin)
  cbLay: "", // (composer drawer, 16 Nov 2026) prefs saved before it have none: the default layout
  // (message style, 17 Nov 2026) my own override of the theme's: bub, bubR "theme" | "on" | "off" (bubbles, mine on the
  // right), msTxt "theme" | "off" (the theme's message font, size and colours). Plain short strings, so an older Hive's
  // normChat keeps them when it saves.
  bub: "theme", bubR: "theme", msTxt: "theme",
  // (message cards, 20 Nov 2026) mcard "theme" | "on" | "off": messages as cards whatever the theme says (or never); the same
  // kind of short string, so an older Hive keeps it
  mcard: "theme",
};
const CHAT_LONG = [0, 500, 1000, 1500];
export function normChat(c) {
  c = c && typeof c === "object" && !Array.isArray(c) ? c : {};
  const out = {};
  // keys a newer Hive added: kept as they are (small plain values), so saving from this version doesn't drop them
  for (const [k, v] of Object.entries(c)) if (!(k in CHAT_DEF) && k.length < 40 && k !== "__proto__" && (typeof v === "boolean" || Number.isFinite(v) || (typeof v === "string" && v.length < 100))) out[k] = v;
  for (const [k, d] of Object.entries(CHAT_DEF)) if (typeof d === "boolean") out[k] = typeof c[k] === "boolean" ? c[k] : d;
  out.gtView = ["sender", "quote", "green"].includes(c.gtView) ? c.gtView : "sender";
  out.enter = c.enter === "ctrl" ? "ctrl" : "send";
  out.long = CHAT_LONG.includes(c.long) ? c.long : 0;
  out.font = c.font === 0 ? 0 : clampNum(c.font, 12, 22, 0);
  out.maxH = clampNum(c.maxH, 80, 600, 180);
  out.cbLay = cbLayNorm(c.cbLay); // (composer drawer)
  for (const k of ["bub", "bubR", "mcard"]) out[k] = ["theme", "on", "off"].includes(c[k]) ? c[k] : "theme"; // (message style, message cards)
  out.msTxt = c.msTxt === "off" ? "off" : "theme";
  out.pv = {};
  if (c.pv && typeof c.pv === "object") for (const [k, v] of Object.entries(c.pv).slice(0, 500)) if (v && k.length < 100 && k !== "__proto__") out.pv[k] = 1;
  return out;
}
// prefs.chat.cbLay (composer drawer): "voice,gif,emoji|poll,check,dis,later,fmt,plugins", the bar's slot ids in order,
// "|", the drawer's. A slot id is a CB_SLOTS key, or "pl:<plugin id>" / "pl:s.<plugin id>" for a (server) plugin's pinned
// button. Cleaned: unknown-looking ids dropped, each id once, at most 40 per side; "" when nothing is left (the default).
// A string, not two arrays, so an older Hive that saves the chat prefs keeps it (normChat keeps unknown strings under
// 100 characters; a longer one, many plugin slots, falls back to the default there). Runs while prefs load, before the
// composer drawer's own consts exist: nothing here may use them.
export function cbLayNorm(v) {
  if (typeof v !== "string" || !v.includes("|") || v.length > 2000) return "";
  const seen = new Set();
  const side = (p) => (p || "").split(",").filter((x) => /^(?:[a-z]{1,12}|pl:(?:s\.)?[\w.-]{1,64})$/.test(x) && !seen.has(x) && seen.add(x)).slice(0, 40).join(",");
  const [a, b] = v.split("|");
  const out = side(a) + "|" + side(b);
  return out === "|" ? "" : out;
}
export const prefs = normPrefs(store.json(PREFS_KEY, {}));
export function savePrefs() { store.set(PREFS_KEY, JSON.stringify(prefs)); }
// UI icons: prefs.icons → what's on screen (also after synced settings came in)
export function applyIcons() {
  const was = iconMode;
  setIconModeNow(prefs.icons);
  if (was !== iconMode || iconMode === "emoji") { iconsRefresh(); if (was !== iconMode && cur()) renderHead(); } // renderHead: the placeholders
}
export function setIconMode(m) { prefs.icons = m === "emoji" ? "emoji" : "hive"; savePrefs(); applyIcons(); }
if (DEMO) window.hiveIcons = { icon, iconName, setMode: setIconMode, ICON_SVG, ICON_EMOJI, setTheme: (v) => setTheme(v), setEmojiStyle: (k) => setEmojiStyle(k) };
// the dialogs of this section: <dialog class="acc-dlg cf-dlg">, made on first use
export function cfDialog(id) {
  let dlg = $(id);
  if (!dlg) { dlg = document.createElement("dialog"); dlg.id = id; dlg.className = "acc-dlg cf-dlg"; document.body.append(dlg); }
  if (dlg.open) dlg.close();
  dlg.textContent = "";
  return dlg;
}
export const elt = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
