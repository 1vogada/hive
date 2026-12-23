import { toast } from "../core/helpers.js";
import { closeMenu, openMenu } from "./menu.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import { applyLook } from "../settings/appearance.js";
import { openUserSettings } from "../settings/page.js";

// ---------- menus made of parts ----------
// The menu of a message, a channel, a server, a person... is not one long list in one file. Every feature adds its own
// entries to it, in its own module, and menuFor puts them together:
//
//   menuKind("channel", { name: "Channel", quick: ["read", "mute"], open: ["notify"], head: (c) => ({ title: "general" }) });
//   menuAdd("channel", "share", [
//     { id: "copy-name", name: "Copy name", icon: "copy", at: 10, make: ({ c }) => ({ run: () => copy("#" + c.name) }) },
//   ]);
//   openKind("channel", at, { s, chId, c });
//
// (["member", "friend"] as the kind: the same entries in both menus.)
// A kind:  name, icon, where (what opens it), at (its place) and title for Settings → Menus, head(c) (menuHead), top(c): rows above everything (the
//          quick reactions), quick: the ids that start in the quick row, open: the sections that start open while menus
//          are in sections, titles: other names for its sections, owner(c): the row it is about. changed(): the person
//          changed something in it. A kind that isn't a menu (the buttons on top of a channel: ui/top-bar.js) draws its parts
//          itself, and says in edit what the settings page calls things there (settings/tab-menus.js).
// A part:  id, name and icon (what it is called, also in the settings), at: its place in its section (10, 20...),
//          short: its name on a tile, calm: it isn't red in the settings' preview (danger sections are), make(c): the entry (menu-rows.js: run, sub, on...; it only has to say what differs
//          from name and icon), a list of entries, or nothing when it doesn't belong in the menu now.
// c is what the menu is about, the same object for every part. A part that throws is left out (and logged), the rest of
// the menu still opens.
// The person can hide parts, put up to five in the quick row, and change their order (Settings → Menus, or the small
// button at the top of the menu): prefs.menus.kinds. "Group long menus" there draws each section under a header that
// folds (prefs.menus.grouped), "Smaller menus" makes the rows lower (prefs.menus.small).
// What plugins add (the section "plugin") always stands together under its heading, also in a menu without sections, and is
// never a quick button: nobody should take it for one of Hive's own entries.
const MENU_GROUPS = [["main", "Actions"], ["notify", "Notifications"], ["org", "Organise"], ["edit", "Edit & settings"], ["share", "Copy & share"], ["plugin", "Plugins"], ["mod", "Moderation"], ["danger", "Danger zone"]];
const GROUP_AT = new Map(MENU_GROUPS.map(([k], i) => [k, i]));
const MENU_MIN = 6; // shorter menus are never put in sections
export const QUICK_MAX = 5;
const byPlace = (a, b) => (a.at || 500) - (b.at || 500) || a.n - b.n;
const menuKindsBy = new Map(); // kind → {name, ..., parts: [{id, sec, ...}]}
const kindOf = (kind) => {
  if (!menuKindsBy.has(kind)) menuKindsBy.set(kind, { parts: [] }); // (a feature may add to a menu before it is named)
  return menuKindsBy.get(kind);
};
export function menuKind(kind, o) { Object.assign(kindOf(kind), o); }
export function menuAdd(kinds, sec, parts) {
  for (const kind of [].concat(kinds)) {
    const K = kindOf(kind);
    for (const p of [].concat(parts)) K.parts.push({ ...p, sec, n: K.parts.length });
  }
}
// the kinds a person can change, for the settings page
export const menuKinds = () => [...menuKindsBy].filter(([, K]) => K.where).sort((a, b) => a[1].at - b[1].at).map(([kind, K]) => ({ kind, name: K.name, title: K.title || K.name + " menu", icon: K.icon, where: K.where, edit: K.edit || {} }));

// ---- what a person made of it
const mineOf = (kind) => prefs.menus.kinds[kind] || {};
// ids in the person's order: one they never saw (a new feature's) stays behind the one it follows by default
function inMyOrder(ids, mine = []) {
  const out = mine.filter((id) => ids.includes(id));
  ids.forEach((id, i) => {
    if (out.includes(id)) return;
    let j = i - 1;
    while (j >= 0 && !out.includes(ids[j])) j--;
    out.splice(j < 0 ? 0 : out.indexOf(ids[j]) + 1, 0, id);
  });
  return out;
}
// a kind's parts by section: [{sec, title, parts}], as the person arranged them
export function menuSections(kind) {
  const K = kindOf(kind), my = mineOf(kind);
  return MENU_GROUPS.map(([sec, name]) => {
    const title = (K.titles && K.titles[sec]) || name;
    const list = K.parts.filter((p) => p.sec === sec).sort(byPlace);
    const ids = inMyOrder(list.map((p) => p.id), my.order);
    return { sec, title, parts: ids.map((id) => list.find((p) => p.id === id)) };
  }).filter((g) => g.parts.length);
}
const ofPlugins = (kind, id) => kindOf(kind).parts.some((p) => p.id === id && p.sec === "plugin");
export const menuQuick = (kind) => (mineOf(kind).quick || kindOf(kind).quick || []).filter((id) => !ofPlugins(kind, id));
export const menuHidden = (kind) => mineOf(kind).hide || [];
export const menuChanged = (kind) => !!prefs.menus.kinds[kind];
const partIds = (kind) => { const l = kindOf(kind).parts; return MENU_GROUPS.flatMap(([sec]) => l.filter((p) => p.sec === sec).sort(byPlace).map((p) => p.id)); };
const kindSaved = (kind) => { const K = kindOf(kind); savePrefs(); if (K.changed) K.changed(); };
function setMine(kind, o) {
  const now = { ...mineOf(kind), ...o };
  for (const k of ["hide", "order"]) if (now[k] && !now[k].length) delete now[k];
  if (now.order && now.order.join() === partIds(kind).join()) delete now.order;
  if (now.quick && now.quick.join() === (kindOf(kind).quick || []).join()) delete now.quick;
  if (Object.keys(now).length) prefs.menus.kinds[kind] = now; else delete prefs.menus.kinds[kind];
  kindSaved(kind);
}
export function menuHide(kind, id, hide) {
  setMine(kind, { hide: [...menuHidden(kind).filter((x) => x !== id), ...(hide ? [id] : [])], ...(hide && menuQuick(kind).includes(id) ? { quick: menuQuick(kind).filter((x) => x !== id) } : {}) });
}
export function menuSetQuick(kind, ids) {
  if (ids.length > QUICK_MAX) return toast(`The quick row holds ${QUICK_MAX}. Take one out first`);
  return setMine(kind, { quick: ids });
}
// the parts of one section in another order (the quick row's: menuSetQuick)
export function menuOrder(kind, sec, ids) {
  setMine(kind, { order: menuSections(kind).flatMap((g) => (g.sec === sec ? ids : g.parts.map((p) => p.id))) });
}
export function menuReset(kind) { delete prefs.menus.kinds[kind]; kindSaved(kind); }

// ---- putting one together
function madeOf(p, c) {
  let r = null;
  try { r = p.make(c); } catch (e) { console.error(`menu part ${p.id}:`, e); }
  const base = { id: p.id, label: p.name, icon: p.icon, short: p.short };
  return (Array.isArray(r) ? r : [r]).filter(Boolean).map((x) => (x === "-" || x.title || x.note || x.el ? x : { ...base, ...x }));
}
// the list of a kind's menu for c. plain: no quick row and no rows on top (a submenu made of another kind's parts)
export function menuFor(kind, c, { plain = false, skip = [], make = (p) => madeOf(p, c) } = {}) {
  const K = kindOf(kind), hidden = new Set([...menuHidden(kind), ...skip]), quickIds = plain ? [] : menuQuick(kind);
  const secs = menuSections(kind).map((g) => ({ ...g, items: g.parts.filter((p) => !hidden.has(p.id)).flatMap((p) => make(p, g.sec)) }));
  // the quick row: what it holds isn't in the list below too. One entry alone is no row.
  const all = secs.flatMap((g) => g.items);
  const tiles = quickIds.map((id) => all.find((it) => it.id === id && !it.off)).filter(Boolean);
  const inRow = tiles.length > 1 ? new Set(tiles) : new Set();
  const out = [...((!plain && c && K.top && K.top(c)) || [])];
  if (inRow.size) out.push({ tiles });
  const list = secs.map((g) => ({ ...g, items: g.items.filter((it) => !inRow.has(it)) })).filter((g) => g.items.some((it) => it !== "-"));
  const n = list.reduce((k, g) => k + g.items.length, 0), lined = (g) => ["-", ...(g.sec === "plugin" ? [{ title: g.title }] : []), ...g.items];
  if (!plain && prefs.menus.grouped && n >= MENU_MIN && list.length > 1) {
    const st = menuOpenState(kind, list.map((g) => g.sec));
    return [...out, ...list.flatMap((g) => (g.items.filter((it) => it !== "-").length < 2 ? lined(g) : ["-", { fold: { title: g.title, open: st[g.sec], set: (on) => { prefs.menus.open[kind] = { ...(prefs.menus.open[kind] || {}), [g.sec]: on }; savePrefs(); } }, items: g.items, danger: g.sec === "danger" || g.sec === "mod" }]))];
  }
  return [...out, ...list.flatMap(lined)];
}
const menuHas = (items, id) => items.some((it) => it && (it.id === id || (it.tiles && menuHas(it.tiles, id)) || (it.fold && menuHas(it.items, id))));
// which sections start open: as they were left; before that the kind's own (none of them here: the first)
function menuOpenState(kind, keys) {
  const saved = prefs.menus.open[kind] || {}, st = {};
  for (const k of keys) st[k] = k in saved ? saved[k] : (kindOf(kind).open || ["main"]).includes(k);
  if (!keys.some((k) => st[k]) && !keys.some((k) => k in saved)) { const f = keys.find((k) => k !== "danger" && k !== "mod"); if (f) st[f] = true; }
  return st;
}
// the menu as it would look now, from the parts' names alone (the settings page's preview)
export const menuSample = (kind) => menuFor(kind, null, { make: (p, sec) => [{ id: p.id, label: p.name, icon: p.icon, short: p.short, danger: sec === "danger" && !p.calm, run: () => {} }] });
// opens it. o: what openMenu takes; the head, the row it is about and its name come from the kind. skip: parts to leave out
// here; first, last: entries of whoever opens it, above and below the kind's own: (has) => items, has(id): is that one of
// the kind's parts in the menu now?
export function openKind(kind, at, c, o = {}) {
  const K = kindOf(kind), tune = K.where && { label: "Customise this menu", icon: "sliders", cls: "mn-tune", run: () => openUserSettings("menus", "", kind) };
  const head = () => { const h = K.head && K.head(c); return h ? { ...h, side: [...(h.side || []), tune] } : null; };
  // (a menu without a head has the way to its settings at the end instead)
  const items = () => {
    const own = menuFor(kind, c, { skip: o.skip }), has = (id) => menuHas(own, id);
    return [...(o.first ? o.first(has) : []), "-", ...own, "-", ...(o.last ? o.last(has) : []), ...(tune && !head() ? ["-", tune] : [])];
  };
  return openMenu(at, items, { kind, label: K.name, head, owner: K.owner && K.owner(c), wide: K.wide, ...o });
}

// ---- prefs.menus: {grouped, small, open: {kind: {section: open?}}, kinds: {kind: {hide: [ids], quick: [ids], order: [ids]}}}
// Kinds, sections and ids of a newer Hive are kept when they look like ours.
export function normMenus(o) {
  o = o && typeof o === "object" && !Array.isArray(o) ? o : {};
  const word = /^[a-z]{1,20}$/, name = /^[a-z0-9-]{1,30}$/, open = {}, kinds = {};
  const each = (x, n) => (x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x).slice(0, n).filter(([k, v]) => word.test(k) && v && typeof v === "object" && !Array.isArray(v)) : []);
  const ids = (l, n) => [...new Set(l.filter((x) => typeof x === "string" && name.test(x)))].slice(0, n);
  for (const [k, v] of each(o.open, 40)) {
    const g = {};
    for (const [gk, b] of Object.entries(v).slice(0, 20)) if (word.test(gk) && typeof b === "boolean") g[gk] = b;
    if (Object.keys(g).length) open[k] = g;
  }
  for (const [k, v] of each(o.kinds, 40)) {
    const m = {};
    if (Array.isArray(v.hide) && ids(v.hide, 80).length) m.hide = ids(v.hide, 80);
    if (Array.isArray(v.order) && ids(v.order, 120).length) m.order = ids(v.order, 120);
    if (Array.isArray(v.quick)) m.quick = ids(v.quick, QUICK_MAX); // (empty: no quick row)
    if (Object.keys(m).length) kinds[k] = m;
  }
  return { grouped: o.grouped === true, small: o.small === true, open, kinds };
}
export function setMenusGrouped(on) { prefs.menus.grouped = !!on; savePrefs(); closeMenu(); }
export function setMenusSmall(on) { prefs.menus.small = !!on; savePrefs(); applyLook(); closeMenu(); }
export function resetMenuSections() { prefs.menus.open = {}; savePrefs(); }
