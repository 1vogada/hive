import { P } from "../shared/governance.js";
import { isTouch } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import {
  fmBtn, fmFlip, fmGroup, fmMore, fmNote, fmPill, fmPoints, fmRow, fmSwitch, focusBack, focusSpot,
} from "../kit/form.js";
import { lsList, lsWait } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import {
  fmtDate, openServerSettings, refreshServerSettings, renderServerSettings, SD, srvGo,
} from "../server/settings-dialog.js";
import { changeRows } from "../bots/changes.js";
import { otherName } from "../people/profiles.js";
import { frameLive } from "../settings/frame.js";
import { PL, plDeclared, plIsOpt, PLUGIN_BUILTIN_REG, PLUGIN_PERMS } from "./plugins.js";
import { plFail } from "./manifests.js";
import { plSource } from "./source.js";
import { plForgetBuilt, plLoadMissing, plName, plRegEntry } from "./pictures.js";
import { plPermText } from "./runtime.js";
import { PL_USER_ONLY } from "./overlay.js";
import { plAboutSay, plByRisk, plFace, plFrom, plNamed, plPermRow, plWords } from "./parts.js";
import { plUpdatesPart } from "./updates.js";
import {
  plServerable, splAllow, splAsks, splKey, splList, splMarkSeen, splMine, splNewPerms, splSetAsked, splSetMine, splSoon,
} from "./server-plugins.js";
import { plPage, plTargetBy } from "./plugin-page.js";
import { plGallery, splTurnOffFlow, splTurnOnFlow } from "./gallery.js";

// ---------- a server's plugins: the pages ----------
// What server-plugins.js keeps, to see and to change:
//   Server settings → Plugins    for people with Manage plugins: what is on for everyone, a page for each (what it may do
//                                here, saved together as one signed event), what was changed. Everyone else sees the same
//                                list with their own switches
//   splDialog(s)                 "Plugins in this server" in the server's menu: what is on here, as it is for me
//   splMineRow(s, e, ...)        one of them as a row with my own switch (also in Settings → Plugins)
const spgAgain = () => renderServerSettings();
const SPG = { off: false, log: false, rows: {} }; // (what is unfolded, and how much of the history was there)
// what one can and can't do in a server: the same words in all three places
const splRules = () => fmMore({ label: "What a plugin can and can't do here", icon: "shield" }, fmPoints([
  { icon: "users", title: "Nobody installs anything", text: "It comes with Hive. Each member's Hive runs it on their own device." },
  { icon: "lock", title: "It is walled off in a sandbox", text: "It never sees anyone's account or keys, other servers or direct messages, and here only what the server's admins allow." },
  { icon: "eye", title: "It runs only while this server is open", text: "What it saves stays on each member's device, and goes when they leave the server." },
  { icon: "hand", title: "Every member has the last word", text: "Anyone can turn it off for themselves. For the careful permissions (reading everything, sending messages as you) it also needs each member's own yes." }]));

// one that is on here but that this device's plugin list doesn't have: it was taken off, or the list here is older than the plugin
const SPL_GONE = "It isn't on this device's plugin list";
// ---- one that is on in server s, as it is for me. open(key): its page; where: say which server
export function splMineRow(s, e, redraw, open, where = false) {
  const known = plServerable(e.id), key = splKey(s.id, e.id), b = PL.built.get(e.id), man = known && b && b.man, on = known && !splMine(s.id, e.id).off, stopped = on && PL.stopped.get(key), name = plName(e.id);
  if (known) plLoadMissing([e.id], redraw);
  const about = !known ? `${SPL_GONE}, so it doesn't run here` : stopped ? `Stopped: ${stopped}` : man ? man.description : b ? `Couldn't be loaded: ${b.err}` : "Loading…";
  return { id: key, title: name, pic: plFace(known ? e.id : ""), sub: [where && [`In ${s.name}`, about && " · "], about].flat().filter(Boolean), page: man && key, run: man && (() => open(key)),
    badges: [stopped && fmPill("Stopped", "bad"), man && on && splAsks(s, e.id, man) && fmPill("Asks for your yes", "warn")],
    acts: [fmFlip({ on, off: !known && SPL_GONE, label: `${name} on for you in ${s.name}`, set: (v) => { splSetMine(s.id, e.id, { off: !v }); redraw(); } })] };
}

// ---- Server settings → Plugins
const mayPlug = (s) => iCan(s, P.MANAGE_PLUGINS);
// (nothing on here yet: the empty list has that button, for who may turn one on)
export const srvPluginsTools = (s) => ([...s.g.plugins.values()].some((e) => e.on) ? [fmBtn({ label: "Browse plugins", icon: "search", primary: mayPlug(s), run: () => { plGallery({ s }); } })] : null);
export function srvPluginsSub(s, id) {
  const e = s.g.plugins.get(id), b = PL.built.get(id);
  if (!e || !(e.on || (mayPlug(s) && plServerable(id)))) return null;
  return { label: plName(id), lead: (b && b.man && b.man.description) || "", pic: () => plFace(plServerable(id) ? id : "") };
}
export function srvPlugins(s, el, sub) {
  const may = mayPlug(s), all = [...s.g.plugins.values()].map((e) => [plName(e.id), e]).sort((a, b) => a[0].localeCompare(b[0])).map(([, e]) => e);
  const on = all.filter((e) => e.on), off = may ? all.filter((e) => !e.on && plServerable(e.id)) : [];
  plLoadMissing([...on, ...off].map((e) => e.id).filter(plServerable), () => { splSoon(); if (SD.s === s && SD.tab === "plugins") refreshServerSettings(); }); // (splSoon: one that is on here starts now, also after "Try again")
  if (sub) return el.append(...srvPluginPage(s, sub, may));
  const log = iCan(s, P.VIEW_AUDIT_LOG) && s.g.audit.filter((a) => a.k === "server-plugin");
  return el.append(...[
    fmGroup({ title: "On in this server", bare: true, foot: on.length > 0 && (may ? `The switch is for everyone here. ${isTouch ? "Tap" : "Click"} one to choose what it may do.` : "Turned on by the server's admins. The switch is only yours: off means off for you, on this device.") },
      lsList({ label: "Plugins that are on", cls: "pl-rows", rows: on.map((e) => (may ? srvPluginRow(s, e) : splMineRow(s, e, () => refreshServerSettings(), () => srvGo("plugins", e.id)))),
        empty: { icon: "puzzle", title: "No plugins are on here", text: may ? "Dice in the message box, games to play together: turn one on and everyone here has it." : "Someone with Manage plugins can turn them on for everyone.", act: may && { label: "Browse plugins", icon: "search", primary: true, run: () => { plGallery({ s }); } } } })),
    off.length > 0 && fmMore({ label: "Turned off", desc: "They were on here before. Turning one on starts with what it was allowed then.", icon: "moon", badge: String(off.length), open: SPG.off, toggle: (v) => { SPG.off = v; } }, lsList({ label: "Plugins that were on", cls: "pl-rows", plain: true, rows: off.map((e) => srvPluginRow(s, e)) })),
    on.length > 0 && plUpdatesPart("server"),
    splRules(),
    log && log.length > 0 && fmMore({ label: "What was changed", desc: `Last on ${fmtDate(log[log.length - 1].at)}`, icon: "history", open: SPG.log, toggle: (v) => { SPG.log = v; } }, changeRows(s, log, { kind: "server-plugin", seen: SPG.rows }))].filter(Boolean));
}
// one of them for its admins: the switch is for everyone
function srvPluginRow(s, e) {
  const id = e.id, known = plServerable(id), b = PL.built.get(id), man = known && b && b.man, name = plName(id), mine = splMine(s.id, id), neu = man && e.on ? splNewPerms(s, id) : [];
  return { id, title: name, pic: plFace(known ? id : ""), page: id, run: () => srvGo("plugins", id),
    sub: !known ? `${SPL_GONE}, so it doesn't run here` : man ? man.description : b ? `Couldn't be loaded: ${b.err}` : "Loading…",
    badges: [neu.length > 0 && fmPill("Could do more", "warn"), e.on && mine.off && fmPill("Off for you")],
    menu: known && e.on ? () => [{ label: "On for you", icon: "user", on: !splMine(s.id, id).off, set: (v) => { splSetMine(s.id, id, { off: !v }); spgAgain(); } },
      { label: "What it may do for you…", icon: "shield", run: () => { splDialog(s, id); } }] : null,
    acts: [fmFlip({ on: e.on, label: `${name} on for everyone in ${s.name}`, set: (v) => (v ? splTurnOnFlow(s, id) : splTurnOffFlow(s, id)) })] };
}
// its page. Members see it as it is for them; with Manage plugins it is what everyone gets here
function srvPluginPage(s, id, may) {
  const e = s.g.plugins.get(id), known = plServerable(id), b = PL.built.get(id), man = known && b && b.man, name = plName(id), t = man && e.on && plTargetBy(splKey(s.id, id));
  if (known && !b) return [lsWait(3)];
  const out = [];
  if (!known) out.push(fmNote({ tone: "warn", title: SPL_GONE, text: "So it doesn't run here. Either it was taken off the list, or this device couldn't get the newest one yet." }));
  else if (!man) out.push(fmNote({ tone: "bad", title: "It couldn't be loaded", text: b.err || "", act: { label: "Try again", run: () => { plForgetBuilt(id); spgAgain(); } } }));
  if (!may) return t ? plPage(t, spgAgain) : out;
  const neu = man && e.on ? splNewPerms(s, id) : [];
  if (neu.length) out.push(fmNote({ icon: "info", title: `Version ${man.version} could do more`, text: `It can ${neu.map((p) => plPermText(id, p)).join(", ")}, if you allow it here.`,
    act: { label: "Allow", primary: true, fbKey: `spl-${id}-new`, fb: { busy: "Saving…", done: "Allowed", fail: "Not saved" }, run: async () => { if (!(await splAllow(s, id, neu))) throw new Error("it wasn't changed"); } } }));
  if (man && b.stale) out.push(fmNote({ icon: "download", title: "A saved copy runs", text: `${b.stale}. This device keeps ${b.version}, the last version that was checked.` }));
  out.push(frameLive(() => {
    const e = s.g.plugins.get(id), who = `${e.by ? nameOf(s, e.by) : "someone"}, ${fmtDate(e.at)}`, later = e.on && e.since && e.since !== e.at; // (later: what it may do was changed after that, maybe by someone else)
    return fmGroup({},
      fmSwitch({ title: "On for everyone here", id: `spl-${id}-on`, on: e.on, desc: later ? `On since ${fmtDate(e.since)}. Last changed by ${who}.` : `${e.on ? "Turned on" : "Turned off"} by ${who}`, set: (v) => (v ? splTurnOnFlow(s, id) : splTurnOffFlow(s, id)) }),
      t && e.on && fmSwitch({ title: "On for you", on: !splMine(s.id, id).off, desc: "Only on this device. Everyone else keeps it.", set: (v) => splSetMine(s.id, id, { off: !v }) }));
  }));
  const perms = man && e.on ? srvPluginPerms(s, e, man) : {};
  if (perms.rows) out.push(...perms.rows);
  if (t) out.push(fmGroup({}, fmRow({ icon: "user", title: "What it may do for you", desc: "Your own choices, inside what is allowed here.", go: () => { splDialog(s, id); } })));
  if (man) out.push(fmMore({ label: "About it", desc: ["Version ", man.version, man.author && ", by ", man.author && plWords(man.author)], icon: "info" },
    plAboutSay(man), plFrom({ man, hash: b.hash, src: "builtin", url: (b.src || plSource().url || "") && (b.src || plSource().url) + id + "/" }), plRegEntry(id) && fmRow({ icon: "search", title: "See it in Browse plugins", desc: "What's new, earlier versions, its home page.", go: () => { plGallery({ s, id }); } })));
  if (perms.bar) out.push(perms.bar); // (last: it stays in view at the bottom)
  return out;
}
// what it may do here, for everyone: a switch each, one step in what the admins can require of members (only what the
// plugin itself can do without). One Save, one signed event with all of it → {rows, bar}
function srvPluginPerms(s, e, man) {
  const id = e.id, on = new Map(), req = new Map(), decl = plDeclared(man), here = plByRisk(decl).filter((p) => !PL_USER_ONLY.has(p)), never = decl.filter((p) => PL_USER_ONLY.has(p));
  const rows = here.map((p) => {
    const fid = `spl-${id}-${p.replace(/[^a-z]/g, "-")}`, careful = PLUGIN_PERMS[p].risk >= 2, opt = plIsOpt(man, p);
    const must = opt && fmSwitch({ title: "Required here", desc: careful ? "Members see that you want it, but each still decides for themselves." : "Members can't deny it for themselves.", id: fid + "-req", on: (e.req || []).includes(p), set: () => {} });
    const item = plPermRow({ p, man, srv: true, id: fid, badges: [opt && fmPill("Optional")], say: [careful && "Each member also has to say yes for themselves."], on: e.perms.includes(p), sub: must || undefined, set: (v) => show(v) });
    const show = (v) => { if (must) { item.lastChild.hidden = !v; if (!v) must.querySelector("input").checked = false; } };
    on.set(p, item.querySelector("input"));
    if (must) { const c = plNamed(must, `Required here: ${PLUGIN_PERMS[p].label}`).querySelector("input"); c.dataset.splReq = p; req.set(p, c); }
    show(e.perms.includes(p));
    return item;
  });
  if (!rows.length) return { rows: [fmGroup({ title: "What it may do here" }, fmRow({ icon: "check", title: "It asks for no permissions", desc: "It can't see or do anything here." }))] };
  const now = () => { const perms = decl.filter((p) => (on.has(p) ? on.get(p).checked : e.perms.includes(p))); return { perms, req: [...req].filter(([p, c]) => c.checked && perms.includes(p)).map(([p]) => p) }; };
  const same = (a, b) => a.length === b.length && a.every((p) => b.includes(p)), was = { perms: decl.filter((p) => e.perms.includes(p)), req: (e.req || []).filter((p) => req.has(p)) };
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "spl-" + id });
  save.onclick = () => withFeedback(save, async () => {
    const c = s.g.plugins.get(id), n = now(); // (c: as it is by now. Someone else may have changed it since this page was drawn)
    if (!c.on) throw plFail(`${c.by === s.me ? "You" : otherName(c.by, nameOf(s, c.by))} turned it off meanwhile. Turn it on again to choose what it may do`);
    // only what was changed here goes on top of that
    const put = (k) => [...c[k].filter((p) => n[k].includes(p) || !was[k].includes(p)), ...n[k].filter((p) => !was[k].includes(p) && !c[k].includes(p))], perms = put("perms");
    await sendGov(s, { k: "server-plugin", id, on: true, perms, req: put("req").filter((p) => perms.includes(p)) });
    splMarkSeen(s);
    if (PLUGIN_BUILTIN_REG[id] && PLUGIN_BUILTIN_REG[id].since) splSetAsked(s, id, Object.keys(PLUGIN_BUILTIN_REG[id].since)); // (decided here: no "allow?" notice later)
    setTimeout(() => { if (SD.s === s && SD.tab === "plugins") spgAgain(); }, 50);
    return "Saved";
  }, { busy: "Saving…", fail: "Not saved" });
  return { rows: [fmGroup({ title: "What it may do here", more: "This is the most it can get in this server, for anyone. Members can say no to the optional ones for themselves, unless you require them." }, rows),
    never.length > 0 && fmMore({ label: "What it never gets in a server", desc: "Only plugins that someone adds for themselves can have these.", icon: "block" }, never.map((p) => plPermRow({ p, man, srv: true, cls: "fixed" })))].filter(Boolean),
    bar: saveBar(save, { dirty: () => { const n = now(); return !same(n.perms, was.perms) || !same(n.req, was.req); }, discard: () => { fbReset("spl-" + id); spgAgain(); } }) };
}

// ---- Server menu → Plugins in this server: what is on here, as it is for me. id: one of them open
menuAdd("server", "main", { id: "plugins", name: "Plugins in this server", short: "Plugins", icon: "puzzle", at: 60, make: ({ s }) => { const n = splList(s).length; return n > 0 && { value: String(n), run: () => { splDialog(s); } }; } });
export function splDialog(s, id = "") {
  let key = id ? splKey(s.id, id) : "", at = 0;
  const head = { title: `Plugins in ${s.name}`, sub: "Its admins turned these on for everyone. The switches here are only yours.", icon: "puzzle", pic: null, back: null };
  const list = () => {
    const on = splList(s);
    return [lsList({ label: "Plugins that are on", cls: "pl-rows", rows: on.map((e) => splMineRow(s, e, draw, (k) => { at = w.body.scrollTop; key = k; draw(1); })), empty: { icon: "puzzle", title: "No plugins are on here", text: mayPlug(s) ? "Turn one on and everyone here has it." : "Someone with Manage plugins can turn them on for everyone.", act: mayPlug(s) && { label: "Browse plugins", icon: "search", primary: true, run: () => { w.close(); plGallery({ s }); } } } }),
      on.length > 0 && splRules(), mayPlug(s) && on.length > 0 && fmGroup({}, fmRow({ icon: "gear", title: "For everyone in this server", desc: "What each may do here, and turning it off for all.", go: () => { w.close(); openServerSettings(s, "plugins"); } }))].filter(Boolean);
  };
  // dir: 1 into one, -1 back to the list, 0 the same again (something changed)
  const draw = (dir = 0) => {
    if (dir !== 1 && dir !== -1) dir = 0;
    if (!w.el.isConnected) return;
    const t = key && plTargetBy(key), spot = dir ? null : focusSpot(w.body), top = dir ? 0 : w.body.scrollTop, was = dir < 0 && key;
    if (key && !t) key = "";
    w.set({ ...(t ? { title: plWords(t.name), sub: plWords(t.man.description || `On in ${s.name}`), icon: null, pic: t.face(), back: () => { const k = key; key = ""; draw(-1); const b = w.body.querySelector(`[data-sub="${CSS.escape(k)}"]`); if (b) b.focus({ preventScroll: true }); } } : head),
      body: t ? plPage(t, draw, { leave: () => w.close() }) : list(), ...(dir ? { dir, focus: "none" } : {}) });
    w.body.scrollTop = dir < 0 ? at : top;
    if (spot) focusBack(w.body, spot);
    return was;
  };
  const w = dialogBox({ ...head, id: "dlgSrvPlugins", cls: "spl-dlg", size: "lg", focus: "none", body: null });
  w.el.redraw = draw;
  draw();
  return w.el;
}
