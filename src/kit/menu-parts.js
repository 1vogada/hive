import { toast } from "../core/helpers.js";
import { closeMenu, openMenu } from "./menu.js";
import { prefs, savePrefs } from "../settings/prefs.js";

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
// A kind:  name, where (what opens it: both for Settings → Appearance → Menus), head(c) (menuHead), top(c): rows above
//          everything (the quick reactions), quick: the ids that start in the quick row, open: the sections that start
//          open while menus are in sections, owner(c): the row it is about.
// A part:  id, name and icon (what it is called, also in the settings), at: its place in its section (10, 20...),
//          short: its name on a tile, make(c): the entry (menu-rows.js: run, sub, on...; it only has to say what differs
//          from name and icon), a list of entries, or nothing when it doesn't belong in the menu now.
// c is what the menu is about, the same object for every part. A part that throws is left out (and logged), the rest of
// the menu still opens.
// The person can hide parts, put up to five in the quick row, and change their order (Settings → Appearance → Menus):
// prefs.menus.kinds. "Group long menus" there draws each section under a header that folds (prefs.menus.grouped).
const MENU_GROUPS = [["main", "Actions"], ["notify", "Notifications"], ["org", "Organise"], ["edit", "Edit & settings"], ["share", "Copy & share"], ["plugin", "Plugins"], ["mod", "Moderation"], ["danger", "Danger zone"]];
const GROUP_AT = new Map(MENU_GROUPS.map(([k], i) => [k, i]));
const MENU_MIN = 6; // shorter menus are never put in sections
const QUICK_MAX = 5;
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
const menuKinds = () => [...menuKindsBy].filter(([, K]) => K.where).map(([kind, K]) => ({ kind, name: K.name, where: K.where }));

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
function menuSections(kind) {
  const K = kindOf(kind), my = mineOf(kind);
  return MENU_GROUPS.map(([sec, title]) => {
    const list = K.parts.filter((p) => p.sec === sec).sort((a, b) => (a.at || 500) - (b.at || 500) || a.n - b.n);
    const ids = inMyOrder(list.map((p) => p.id), my.order);
    return { sec, title, parts: ids.map((id) => list.find((p) => p.id === id)) };
  }).filter((g) => g.parts.length);
}
const menuQuick = (kind) => mineOf(kind).quick || kindOf(kind).quick || [];
const menuHidden = (kind) => mineOf(kind).hide || [];
const menuChanged = (kind) => !!prefs.menus.kinds[kind];
function setMine(kind, o) {
  const now = { ...mineOf(kind), ...o };
  for (const k of ["hide", "order"]) if (now[k] && !now[k].length) delete now[k];
  if (now.quick && now.quick.join() === (kindOf(kind).quick || []).join()) delete now.quick;
  if (Object.keys(now).length) prefs.menus.kinds[kind] = now; else delete prefs.menus.kinds[kind];
  savePrefs();
}
function menuHide(kind, id, hide) {
  setMine(kind, { hide: [...menuHidden(kind).filter((x) => x !== id), ...(hide ? [id] : [])], ...(hide && menuQuick(kind).includes(id) ? { quick: menuQuick(kind).filter((x) => x !== id) } : {}) });
}
function menuSetQuick(kind, ids) {
  if (ids.length > QUICK_MAX) return toast(`The quick row holds ${QUICK_MAX}. Take one out first`);
  return setMine(kind, { quick: ids });
}
// a part moves to another place in its section (or in the quick row: menuSetQuick)
function menuMove(kind, id, to) {
  const all = menuSections(kind), g = all.find((x) => x.parts.some((p) => p.id === id));
  if (!g) return;
  const ids = g.parts.map((p) => p.id).filter((x) => x !== id);
  ids.splice(Math.max(0, Math.min(ids.length, to)), 0, id);
  setMine(kind, { order: all.flatMap((x) => (x === g ? ids : x.parts.map((p) => p.id))) });
}
function menuReset(kind) { delete prefs.menus.kinds[kind]; savePrefs(); }

// ---- putting one together
function madeOf(p, c) {
  let r = null;
  try { r = p.make(c); } catch (e) { console.error(`menu part ${p.id}:`, e); }
  const base = { id: p.id, label: p.name, icon: p.icon, short: p.short };
  return (Array.isArray(r) ? r : [r]).filter(Boolean).map((x) => (x === "-" || x.title || x.note || x.el ? x : { ...base, ...x }));
}
// the list of a kind's menu for c. plain: no quick row and no rows on top (a submenu made of another kind's parts)
export function menuFor(kind, c, { plain = false, skip = [] } = {}) {
  const K = kindOf(kind), hidden = new Set([...menuHidden(kind), ...skip]), quickIds = plain ? [] : menuQuick(kind);
  const secs = menuSections(kind).map((g) => ({ ...g, items: g.parts.filter((p) => !hidden.has(p.id)).flatMap((p) => madeOf(p, c)) }));
  // the quick row: what it holds isn't in the list below too. One entry alone is no row.
  const all = secs.flatMap((g) => g.items);
  const tiles = quickIds.map((id) => all.find((it) => it.id === id && !it.off)).filter(Boolean);
  const inRow = tiles.length > 1 ? new Set(tiles) : new Set();
  const out = [...((!plain && K.top && K.top(c)) || [])];
  if (inRow.size) out.push({ tiles });
  const list = secs.map((g) => ({ ...g, items: g.items.filter((it) => !inRow.has(it)) })).filter((g) => g.items.some((it) => it !== "-"));
  const n = list.reduce((k, g) => k + g.items.length, 0);
  if (!plain && prefs.menus.grouped && n >= MENU_MIN && list.length > 1) {
    const st = menuOpenState(kind, list.map((g) => g.sec));
    return [...out, ...list.flatMap((g) => ["-", { fold: { title: g.title, open: st[g.sec], set: (on) => { prefs.menus.open[kind] = { ...(prefs.menus.open[kind] || {}), [g.sec]: on }; savePrefs(); } }, items: g.items, danger: g.sec === "danger" || g.sec === "mod" }])];
  }
  return [...out, ...list.flatMap((g) => ["-", ...g.items])];
}
// which sections start open: as they were left; before that the kind's own (none of them here: the first)
function menuOpenState(kind, keys) {
  const saved = prefs.menus.open[kind] || {}, st = {};
  for (const k of keys) st[k] = k in saved ? saved[k] : (kindOf(kind).open || ["main"]).includes(k);
  if (!keys.some((k) => st[k]) && !keys.some((k) => k in saved)) { const f = keys.find((k) => k !== "danger" && k !== "mod"); if (f) st[f] = true; }
  return st;
}
// opens it. o: what openMenu takes; the head, the row it is about and its name come from the kind. skip: parts to leave out here
export function openKind(kind, at, c, o = {}) {
  const K = kindOf(kind);
  return openMenu(at, () => menuFor(kind, c, { skip: o.skip }), { kind, label: K.name, head: K.head && (() => K.head(c)), owner: K.owner && K.owner(c), wide: K.wide, ...o });
}

// ---- prefs.menus: {grouped, open: {kind: {section: open?}}, kinds: {kind: {hide: [ids], quick: [ids], order: [ids]}}}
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
  return { grouped: o.grouped === true, open, kinds };
}
export function setMenusGrouped(on) { prefs.menus.grouped = !!on; savePrefs(); closeMenu(); }
export function resetMenuSections() { prefs.menus.open = {}; savePrefs(); }
