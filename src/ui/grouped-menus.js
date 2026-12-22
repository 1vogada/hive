import { UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { gifFavs, gifUrlsIn, toggleGifFav } from "../features/gifs.js";
import { iCan } from "../server/governance.js";
import { rpOf } from "../server/role-picker.js";
import { mkEl } from "../server/settings-dialog.js";
import { openProfile } from "../people/profile-card.js";
import { dispName, srvName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { downloadFile } from "../chat/files.js";
import { togglePin } from "../chat/read-markers.js";
import { closeMenu, closeSub, menuEl, menuEmojiRow, menuItemBtn, menuShift, menuSub, openMenu } from "./menus.js";
import { openEmojiPicker, quickRow } from "./emoji-picker.js";
import { takeMenuTarget } from "./context-menus.js";
import { deleteMessage, insertMention, markUnreadFrom, react, startEdit, startReply } from "../chat/actions.js";
import { canStartThread, curThread, threadOf } from "../threads/rules.js";
import { startThreadFlow } from "../threads/sending.js";
import { openThread } from "../threads/panel.js";
import { localMenu } from "../chat/delivery.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import { gtQuote } from "../settings/chatbox.js";
import { ehOpen, ehVersions } from "../features/edit-history.js";
import { msgMenuExtras } from "../chat/extras-wiring.js";
import { crOf } from "../calls/record.js";
import { pluginMsgItems } from "../plugins/activity.js";
import { issueMsgMenu } from "../features/issues.js";
import { diceOf } from "../features/dice.js";
import { inSplit, logFor } from "../features/split.js";

// ---------- grouped menus ----------
// Settings → Appearance → Menus → "Group long menus" (prefs.menus: {grouped, open: {kind: {group: open?}}}, synced).
// Off (the default, also for settings saved before it existed): every menu is the flat list above, unchanged.
// On: a menu opened with a kind (openMenu's 5th argument) that has MENU_MIN items or more in two groups or more
// is drawn as one collapsible section per group, in MENU_GROUPS order (Danger zone always last); the "-"
// separators go, a leading {title} and emoji rows stay on top. A menu with a {title} between its items (it has
// its own sections) stays flat, and so do short ones. An item's group: its own `group`, else "danger" for a danger
// item, else the first MENU_RULES pattern its label matches, else "main". Which sections are open is remembered
// per kind; before the first toggle the MENU_OPEN[kind] groups are open and the rest closed (if none of them is in this
// menu: the first one). Headers are menuitems (a role="menu" may only hold menu items and groups) with aria-expanded and
// aria-controls; each section is a role="group" labelled by its header. Keys: ↑/↓ over the headers and the open
// items, Enter/Space on a header toggles it, ← closes the section the focus is in, → on a header opens it.
export const MENU_GROUPS = [["main", "Actions"], ["notify", "Notifications"], ["org", "Organise"], ["edit", "Edit & settings"], ["share", "Copy & share"], ["plugin", "Plugins"], ["danger", "Danger zone"]];
const MENU_GROUP_IDS = new Set(MENU_GROUPS.map(([k]) => k));
export const MENU_OPEN = { channel: ["notify"], category: ["org"], message: ["main", "edit", "share"], member: ["main"], server: ["notify", "edit"], dm: ["main"], friend: ["main"], plugin: ["main"] };
export const MENU_MIN = 6;
const MENU_RULES = [
  ["danger", /^(delete|clear|kick|ban\b|leave|block\b|remove friend|remove someone|transfer ownership|timeout\b|stop\b)/i],
  ["notify", /^(notify me|notification|mark (all )?(as )?read|mark unread|mute|unmute|remind me|change reminder)/i],
  ["org", /^(move|pin\b|unpin|folder|add to folder|new\b|collapse|expand|clone|save message|remove from saved|(add|remove) gif|issue status)/i],
  ["share", /^(copy|invite|show invite|show qr|export|forward|open link|save\b)/i],
  ["plugin", /^plugins? in this server/i],
  ["edit", /(settings\b|^rename|^change|^set topic|^edit|^reset|nickname|^roles$|\bbot\b|^encrypt|view-once|ai helper|claim ownership|^add people|^(add to|remove from) #|message receipts|disappearing|preview before sending|remove timeout)/i],
];
export function menuGroupOf(it) {
  if (MENU_GROUP_IDS.has(it.group)) return it.group;
  if (it.danger) return "danger";
  const label = String(it.label || "").replace(/^[✓\s]+/, "");
  for (const [g, re] of MENU_RULES) if (re.test(label)) return g;
  return "main";
}
// null: draw it flat. Else {head: [title / emoji rows], groups: [{k, label, items}]}
export function menuGroups(items, kind) {
  if (!kind || !prefs.menus.grouped) return null;
  const head = [], by = new Map();
  let n = 0;
  for (const it of items) {
    if (!it || it === "-") continue;
    if (it.title) { if (n) return null; head.push(it); continue; }
    if (it.emojis) { head.push(it); continue; }
    const g = menuGroupOf(it);
    if (!by.has(g)) by.set(g, []);
    by.get(g).push(it);
    n++;
  }
  if (n < MENU_MIN || by.size < 2) return null;
  return { head, groups: MENU_GROUPS.filter(([k]) => by.has(k)).map(([k, label]) => ({ k, label, items: by.get(k) })) };
}
// which of these sections start open in a menu of this kind
export function menuOpenState(kind, keys) {
  const saved = prefs.menus.open[kind] || {}, st = {};
  for (const k of keys) st[k] = k in saved ? saved[k] : (MENU_OPEN[kind] || []).includes(k);
  if (!keys.some((k) => st[k]) && !keys.some((k) => k in saved)) { const f = keys.find((k) => k !== "danger"); if (f) st[f] = true; }
  return st;
}
let menuSeq = 0;
export function menuFillGrouped(m, { head, groups }, kind) {
  m.classList.add("ctx-grouped");
  m.dataset.kind = kind;
  for (const it of head) {
    if (it.title) m.append(mkEl("div", { class: "label", text: it.title }));
    else m.append(menuEmojiRow(it));
  }
  const st = menuOpenState(kind, groups.map((g) => g.k));
  groups.forEach((g, i) => {
    if (i || head.some((it) => it.emojis)) m.append(mkEl("div", { class: "sep" }));
    const id = "ctxg" + ++menuSeq, n = g.items.length;
    const h = mkEl("button", { type: "button", role: "menuitem", class: "ctx-gh" + (g.k === "danger" ? " danger" : ""), id: id + "h", "aria-controls": id, "data-g": g.k,
      "aria-label": `${g.label}, ${n} item${n === 1 ? "" : "s"}` },
    mkEl("span", { class: "ctx-chev", "aria-hidden": "true" }), mkEl("span", { class: "ctx-gl", text: g.label }), mkEl("span", { class: "ctx-gn", "aria-hidden": "true", text: String(n) }));
    const box = mkEl("div", { class: "ctx-g", role: "group", id, "aria-labelledby": id + "h", "data-g": g.k });
    for (const it of g.items) box.append(menuItemBtn(it));
    h._set = (open, save = true) => {
      h.setAttribute("aria-expanded", String(open));
      box.hidden = !open;
      if (!save) return;
      closeSub();
      prefs.menus.open[kind] = { ...(prefs.menus.open[kind] || {}), [g.k]: open };
      savePrefs();
      // keep it on screen: up as far as needed, then the opened section scrolled into the menu
      const r = m.getBoundingClientRect();
      if (r.bottom > innerHeight - 8) m.style.top = Math.max(8, innerHeight - r.height - 8) + "px";
      if (open) { const mr = m.getBoundingClientRect(), br = box.getBoundingClientRect(); if (br.bottom > mr.bottom) m.scrollTop += Math.min(br.bottom - mr.bottom, br.top - mr.top - h.offsetHeight - 4); }
    };
    h._set(!!st[g.k], false);
    h.onclick = () => h._set(box.hidden);
    if (!isTouch) h.onmouseenter = () => { if (menuSub) closeSub(); };
    m.append(h, box);
  });
}
// prefs.menus; open: unknown kinds and groups (from a newer Hive) are kept when they look like ours
export function normMenus(o) {
  o = o && typeof o === "object" && !Array.isArray(o) ? o : {};
  const open = {};
  if (o.open && typeof o.open === "object" && !Array.isArray(o.open)) for (const [k, v] of Object.entries(o.open).slice(0, 40)) {
    if (!/^[a-z]{1,20}$/.test(k) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const g = {};
    for (const [gk, b] of Object.entries(v).slice(0, 20)) if (/^[a-z]{1,20}$/.test(gk) && typeof b === "boolean") g[gk] = b;
    if (Object.keys(g).length) open[k] = g;
  }
  return { grouped: o.grouped === true, open };
}
export function setMenusGrouped(on) { prefs.menus.grouped = !!on; savePrefs(); closeMenu(); }
export function resetMenuSections() { prefs.menus.open = {}; savePrefs(); }

export function messageMenu(s, m, x, y) {
  if (m.local) return localMenu(s, m, x, y);
  const mine = m.s === s.me;
  const mod = !!s.g && s.g.secured && iCan(s, P.MANAGE_MESSAGES, m.th ? ((s.thr && s.thr.byId.get(m.th)) || {}).chId : m.vch || s.current);
  const owner = logFor(s, m).querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`);
  const thread = m.th ? null : threadOf(s, m.id);
  const { link, gif: gifImg } = takeMenuTarget();
  // GIF favorites: the GIF that was right-clicked, else every GIF in the message
  const gifs = gifUrlsIn(m.t);
  const clicked = gifImg && gifImg.getAttribute("src");
  const favGifs = clicked && gifs.includes(clicked) ? [clicked] : gifs;
  const favItems = favGifs.map((u, i) => {
    const isFav = gifFavs.has(u);
    return {
      label: (isFav ? "Remove GIF from favorites" : "Add GIF to favorites") + (favGifs.length > 1 ? ` (${i + 1})` : ""), icon: isFav ? "☆" : "★",
      run: async () => {
        const im = owner && [...owner.querySelectorAll(".files .gif img")].find((el) => el.getAttribute("src") === u);
        const now = await toggleGifFav({ url: u, preview: u, w: im ? im.naturalWidth : 0, h: im ? im.naturalHeight : 0, title: "" });
        if (now != null) toast(now ? "Added to your GIF favorites" : "Removed from your GIF favorites");
      },
    };
  });
  openMenu(x, y, [
    { emojis: [...quickRow(s), "…"], label: "Quick reactions", pick: (e) => { if (e === "…") { const r = menuEl.getBoundingClientRect(); emojiMenu(s, m, r.left, r.top); return true; } react(s, m, e); } }, // (quick reactions)
    "-",
    { label: "Reply", icon: "↩", run: () => startReply(m) },
    thread && { label: `Open thread: ${thread.name}`, icon: "🧵", run: () => openThread(s, thread.id) },
    !m.th && !thread && canStartThread(s, m.vch || s.current, s.me) && { label: "Start thread", icon: "🧵", run: () => startThreadFlow(s, m) },
    mine && m.t && !m.wb && !diceOf(m) && !crOf(m) && !rpOf(m) && { label: "Edit message", icon: "✎", run: () => startEdit(m) }, // (dice)
    m.edited && ehVersions(s, m).length > 0 && { label: "Edit history", icon: "edit", run: () => ehOpen(s, m, m.th ? (curThread() || {}).box : null) },
    m.t && { label: "Copy text", icon: "⧉", run: () => copy(m.t, "Message copied") },
    prefs.chat.gt && { label: "Quote as >>" + m.id, icon: "»", run: () => gtQuote(m) }, // greentext post link (chat box settings)
    ...msgMenuExtras(s, m), // copy message link, forward, save
    ...pluginMsgItems(s, m), // (plugins)
    ...issueMsgMenu(s, m), // Issue status ▸ (issue mode)
    !m.th && (mod || !s.g.secured) && { label: boxFor(s, m.vch || s.current).pins.has(m.id) ? "Unpin message" : "Pin message", icon: "📌", run: () => togglePin(s, m) },
    ...(m.files || []).map((f) => ({ label: `Save ${f.name}`, icon: "⤓", run: () => downloadFile(s, f) })),
    ...favItems,
    link &&{ label: "Copy link", icon: "🔗", run: () => copy(link, "Link copied") },
    link && { label: "Open link", icon: "↗", run: () => window.open(link, "_blank", "noopener,noreferrer") },
    !mine && { label: `Mention ${m.v ? dispName(s, m.s, m.n) : m.n}`, icon: "@", run: () => insertMention(m.v ? srvName(s, m.s, m.n) : m.n, inSplit(s, m) ? "split" : !!m.th) },
    !m.th && { label: "Mark unread from here", icon: "●", run: () => markUnreadFrom(s, m) },
    UID_RE.test(m.s) && { label: "View profile", icon: "👤", run: () => openProfile(s, m.s, m.n) },
    (mine || mod) && "-",
    (mine || mod) && { label: "Delete message", icon: "🗑", danger: true, tip: "Shift+click: delete without asking", run: () => deleteMessage(s, m, menuShift) },
  ], owner, "message");
}

export function emojiMenu(s, m, x, y) {
  openEmojiPicker(x, y, { title: "React", pick: (e) => react(s, m, e) });
}
