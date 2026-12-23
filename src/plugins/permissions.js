import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmBtn, fmBtns, fmDrop, fmMore, fmPill, fmPoints, fmText, fmTick, focusBack, focusSpot } from "../kit/form.js";
import { lsEmpty, lsFind, lsTabs } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { confirmBox } from "../ui/dialogs.js";
import { fmtAgo } from "../threads/rules.js";
import { usIsOpen, usRefresh } from "../settings/page.js";
import { vtxSoon } from "../features/voice-transcripts.js";
import { dmTitle } from "../dm/names.js";
import {
  PL, PL_NEVER, PL_PERM_UI, PL_STATES, plCfg, plDeclared, plErr, plGranted, plIsOpt, plLine, plPermsOf, plRecState,
  plReg, plSave, plStateOk, PLUGIN_PERMS,
} from "./plugins.js";
import { hasOwn } from "./source.js";
import { plLoadBuiltin } from "./pictures.js";
import { plPost, plStop } from "./runtime.js";
import { plCurrent } from "./rpc.js";
import { plSlashChanged } from "./commands.js";
import { plComposerBtn, plToolbar } from "./surfaces.js";
import { plByRisk, plCareful, plFace, plMeans, plNamed, plPermRow, plQuestion, plWords } from "./parts.js";
import { plRestart, plSetOn } from "./install.js";
import {
  plServerable, splCfg, splDescOf, splKey, splList, splMine, splSavePrefs, splSetMine, splSoon, splWant,
} from "./server-plugins.js";
import { plStateBadge } from "./plugin-page.js";
import { plGallery } from "./gallery.js";

// ---- permissions, Android-style (PLUGINS.md "Permissions"): required and optional permissions, the states (Allowed,
// Only while its window is open, Ask every time, Denied), Hive's runtime question, the permission manager, recent use
// and the privacy dot. Stored (this device only): a user plugin's record keeps rec.granted (what is Allowed; what every
// Hive before this one reads), rec.states {optional permission: state} and rec.denials {permission: Denys so far}; a
// server plugin's are in my choices for it (hive-plugin-srv: st, denials, and ok as before for careful ones). The last
// 50 uses of sensitive permissions per plugin: "hive-plugin-use" {key: [{p, at, ch}]} (no message content).
const PLUGIN_USE = "hive-plugin-use", PL_USE_MAX = 50, PL_USE_GAP = 15000, PL_LIVE_MS = 15000;
const PL_ASK_GAP = 5000, PL_ASK_HOUR = 10, PL_DENY_MAX = 2;
// a click of the person's in r's own things: its entry, bar or command (r.clickUntil), or in this very frame (its panel
// or window has the focus and the browser says there was a click: a click elsewhere in Hive doesn't count)
export const plGesture = (r, fr) => Date.now() <= r.clickUntil || !!(fr && fr.surface !== "background" && navigator.userActivation && navigator.userActivation.isActive && fr.doc.activeElement === fr.f);
// the question's wording for p, with the open channel and server filled in
export function plAskText(r, p) {
  const x = plCurrent(r), here = x ? (x.s.dm ? dmTitle(x.s) : "#" + x.c.name) : "the channel you have open";
  const srv = x && !x.s.dm ? x.s.name : "the server you have open";
  const t = r.sid && p === "messages:read:all" ? "read new messages in every channel of {server}" : (PL_PERM_UI[p] && PL_PERM_UI[p].ask) || PLUGIN_PERMS[p].label.toLowerCase();
  return t.replace("{here}", here).replace("{server}", srv);
}
// "granted" | "prompt" (it may ask) | "denied" (not declared, not allowed by the server, Denied, or only while its window
// is open and none is)
export function plQuery(r, p) {
  if (!hasOwn(PLUGIN_PERMS, p) || !plDeclared(r.man).includes(p)) return "denied";
  if (plGranted(r, p)) return "granted";
  const x = plCfg(r).find((y) => y.p === p);
  return x && x.st === "ask" ? "prompt" : "denied";
}
export async function plRequest(r, fr, a) {
  const p = a.name, q = plQuery(r, p);
  if (q !== "prompt") return q;
  // no question out of the blue: only right after a click in its own things (its panel or window, its entry, bar or
  // command), one at a time (on the whole page), at most one every 5 s and 10 an hour per plugin
  if (!plGesture(r, fr)) throw plErr("needs_click", "Hive only asks you right after you click something of the plugin's own");
  if (r.asking || PL.asking) throw plErr("busy");
  const now = Date.now();
  r.prompts = r.prompts.filter((t) => now - t < 3600e3);
  if (r.prompts.length >= PL_ASK_HOUR || (r.prompts.length && now - r.prompts[r.prompts.length - 1] < PL_ASK_GAP)) throw plErr("rate_limited");
  r.prompts.push(now);
  const t = plTargetOf(r);
  const ans = await plAskPerm(r, fr, p, plLine(a.reason, 200), plDenials(t, p));
  if (PL.run.get(r.key) !== r) return "denied";
  if (plQuery(r, p) !== "prompt") return plQuery(r, p) === "granted" ? "granted" : "denied"; // changed meanwhile (Settings)
  if (ans === "allow") plSetPerm(t, p, "allow", { restart: false });
  else if (ans === "once") { r.once.add(p); plPermsChanged(r); }
  else if (ans === "deny" || ans === "never") { if (plDenials(t, p, 1) >= PL_DENY_MAX || ans === "never") plSetPerm(t, p, "deny", { restart: false }); }
  // (no answer: closed with Escape or ✕, the plugin stopped; nothing is counted)
  return plQuery(r, p) === "granted" ? "granted" : "denied";
}
// Hive's question, drawn by Hive (parts.js plQuestion: in the plugin's window when it came from there, else one on the page):
// what and where, the plugin's reasons in quotes, what the permission means. Two answers of the same weight, and one tick
// that keeps the answer: without it a yes lasts until the plugin stops, and after a no it may ask again (PL_DENY_MAX times)
function plAskPerm(r, fr, p, reason, denied) {
  const d = PLUGIN_PERMS[p], why = (r.man.reasons && hasOwn(r.man.reasons, p) && r.man.reasons[p]) || "", last = denied + 1 >= PL_DENY_MAX, s = r.sid && S.servers.get(r.sid);
  const keep = fmTick({ title: "Remember my answer", desc: `You can change it at any time in ${r.sid ? "the server's menu → Plugins in this server" : "Settings → Plugins"}.`, cls: "pl-ask-keep", set: (on) => { q.say("deny", on || last ? "Never" : "Not now"); q.say("allow", on ? "Always allow" : "Allow this time"); } });
  const q = plQuestion(r, fr, {
    head: `Allow ${r.man.name}${r.sid ? " (server plugin)" : ""} to ${plAskText(r, p)}?`,
    sub: s ? `Turned on for everyone in ${s.name}` : r.rec.src === "builtin" ? "A plugin you added, hosted with Hive" : r.rec.src === "url" ? "A plugin you added from a link" : "A plugin you added from a file",
    body: [
      (why || reason) && mkEl("div", { class: "pl-ask-says" }, mkEl("b", {}, r.man.name, " says"), [why, reason].filter(Boolean).map((x) => mkEl("p", {}, "“", x, "”"))),
      mkEl("p", { class: "pl-ask-means" + (d.risk >= 2 ? " careful" : ""), ico: d.risk >= 2 ? "warn" : "info" }, mkEl("span", {}, d.risk >= 2 && mkEl("b", {}, "Careful. "), r.sid ? splDescOf(p) : d.desc)),
      denied > 0 && mkEl("p", { class: "pl-ask-means", ico: "history" }, mkEl("span", {}, "You said no to this before. Say no again and it won't ask any more.")),
      keep],
    acts: [{ v: "deny", label: last ? "Never" : "Not now", wait: true }, { v: "allow", label: "Allow this time", wait: true }], cls: "pl-perm-ask",
    ends: () => { r.asking = null; if (PL.asking === r) PL.asking = null; },
  });
  r.asking = q.close; PL.asking = r;
  return q.done.then((v) => (v === "allow" ? (keep.input.checked ? "allow" : "once") : v === "deny" ? (keep.input.checked ? "never" : "deny") : null));
}
// a plugin as the permission manager sees it: {key, id, sid, s, man, name, on, scope}
const plRecMan = (rec) => (rec.src === "builtin" && typeof rec.code !== "string" ? (PL.built.get(rec.id) && PL.built.get(rec.id).man) || rec.manifest : rec.manifest);
export const plTargetOf = (r) => ({ key: r.key, id: r.man.id, sid: r.sid, s: r.sid ? S.servers.get(r.sid) : null, man: r.man, name: r.man.name });
export function plTargets() {
  const out = [];
  for (const rec of Object.values(plReg().list)) {
    const man = plRecMan(rec);
    if (man) out.push({ key: rec.id, id: rec.id, sid: null, s: null, man, name: man.name, on: !!rec.on, scope: "Your plugin", face: () => plFace(rec.id, rec.src !== "builtin") });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  for (const sid of S.order) {
    const s = S.servers.get(sid);
    for (const e of splList(s)) {
      if (!plServerable(e.id)) continue;
      const b = PL.built.get(e.id);
      if (!b) { plLoadBuiltin(e.id).then(plmRedraw); continue; }
      if (b.man) out.push({ key: splKey(sid, e.id), id: e.id, sid, s, man: b.man, name: b.man.name, on: !splMine(sid, e.id).off, scope: "In " + s.name, face: () => plFace(e.id) });
    }
  }
  return out;
}
// every permission it declares with my setting; a server plugin also lists what the server doesn't give it ("nosrv")
// and what no server plugin ever gets ("never"), shown but never a switch
export function plTargetCfg(t) {
  if (t.sid) return t.s ? splCfg(t.s, t.id, t.man, { all: true }) : [];
  const rec = plReg().list[t.id];
  return rec ? plDeclared(t.man).filter((p) => hasOwn(PLUGIN_PERMS, p)).map((p) => ({ p, req: !plIsOpt(t.man, p), st: plRecState(rec, t.man, p), careful: PLUGIN_PERMS[p].risk >= 2 })) : [];
}
// Denys so far for p (add: count one more)
function plDenials(t, p, add = 0) {
  const o = t.sid ? splMine(t.sid, t.id, true) : plReg().list[t.id];
  if (!o) return 0;
  if (!o.denials || typeof o.denials !== "object") o.denials = {};
  if (add) { o.denials[p] = (Number(o.denials[p]) || 0) + add; if (t.sid) splSavePrefs(); else plSave(); }
  return Number(o.denials[p]) || 0;
}
// set my state for p. Required ones can only be allowed (turning one off is turning the plugin off: plmControl); careful
// ones in a server plugin are always mine to decide. A running plugin gets the new set at once (the "permissions"
// event); one that loses a ui: permission (its menu entries, commands, bar) starts again unless restart is false.
export function plSetPerm(t, p, st, { restart = true } = {}) {
  if (!hasOwn(PLUGIN_PERMS, p) || !plStateOk(p, st)) return false;
  if (t.sid) {
    const x = t.s && splCfg(t.s, t.id, t.man, { all: true }).find((y) => y.p === p);
    if (!x || x.st === "never" || x.st === "nosrv" || (x.req && !x.careful)) return false; // the server's, or required: not mine to change
    const mine = splMine(t.sid, t.id, true);
    mine.st = { ...(mine.st && typeof mine.st === "object" ? mine.st : {}), [p]: st };
    if (x.careful) { const ok = new Set(Array.isArray(mine.ok) ? mine.ok : []); if (st === "allow" || st === "open") ok.add(p); else ok.delete(p); mine.ok = [...ok]; }
    if (st !== "deny" && mine.denials) delete mine.denials[p];
    splSavePrefs();
  } else {
    const rec = plReg().list[t.id];
    if (!rec) return false;
    if (!plIsOpt(t.man, p)) {
      if (st !== "allow") return false;
      rec.granted = [...new Set([...rec.granted, p])];
    } else {
      rec.states = { ...(rec.states && typeof rec.states === "object" ? rec.states : {}), [p]: st };
      rec.granted = st === "allow" ? [...new Set([...rec.granted, p])] : rec.granted.filter((x) => x !== p);
      if (st !== "deny" && rec.denials) delete rec.denials[p];
    }
    rec.seen = [...new Set([...(rec.seen || []), p])];
    plSave();
  }
  const r = PL.run.get(t.key);
  if (r) {
    const before = r.permSig.split(",").filter(Boolean);
    if (t.sid) { const w = splWant(t.s, t.id); if (w) r.sig = w.sig; } // (no restart by splSync for this)
    plPermsChanged(r);
    const after = plPermsOf(r);
    if (restart && before.some((x) => x.startsWith("ui:") && !after.includes(x))) { if (t.sid) { plStop(r.key); splSoon(); } else plRestart(t.id); }
  } else if (t.sid) splSoon();
  plmRedraw();
  if (usIsOpen()) usRefresh();
  return true;
}
// what r holds changed (a state, an answer, its window opened or closed): its frames get {granted} (hive.permissions and
// hive.has follow), Hive's menus, buttons and commands are drawn again
export function plPermsChanged(r) {
  const list = plPermsOf(r), sig = list.join(",");
  if (sig === r.permSig) return;
  r.permSig = sig;
  for (const fr of r.frames) plPost(fr, { ev: "permissions", d: { granted: list } });
  plToolbar(); plComposerBtn(); plSlashChanged(); vtxSoon(); // (voice transcripts)
}

// --- recent use (the last 50 sensitive uses per plugin, at most one per permission every 15 s) and the privacy dot
export function plUseLog() {
  if (!PL.use) { const o = store.json(PLUGIN_USE, null); PL.use = o && typeof o === "object" && !Array.isArray(o) ? o : {}; }
  return PL.use;
}
const plUseSave = () => { clearTimeout(PL.useT); PL.useT = setTimeout(() => store.set(PLUGIN_USE, JSON.stringify(plUseLog())), 800); };
export function plUse(r, p, at = null) {
  const now = Date.now();
  r.useAt[p] = now;
  plPrivacySoon();
  if (!r.logAt) r.logAt = {};
  if (now - (r.logAt[p] || 0) < PL_USE_GAP) return;
  r.logAt[p] = now;
  const x = at || plCurrent(r);
  const ch = x ? (x.s.dm ? (x.s.dm.kind === "group" ? "a group DM" : "a direct message") : `#${x.c.name} · ${x.s.name}`) : "";
  const log = plUseLog();
  if (!Array.isArray(log[r.key])) log[r.key] = [];
  log[r.key].push({ p, at: now, ch: plLine(ch, 120) });
  if (log[r.key].length > PL_USE_MAX) log[r.key].splice(0, log[r.key].length - PL_USE_MAX);
  plUseSave();
}
export function plLastUse(key, p) {
  const r = PL.run.get(key), live = r && r.useAt[p] ? r.useAt[p] : 0, l = plUseLog()[key];
  if (Array.isArray(l)) for (let i = l.length - 1; i >= 0; i--) if (l[i] && l[i].p === p) return Math.max(live, Number(l[i].at) || 0);
  return live;
}
export function plUseForget(pred) {
  const log = plUseLog();
  let any = false;
  for (const k of Object.keys(log)) if (pred(k)) { delete log[k]; any = true; }
  if (any) store.set(PLUGIN_USE, JSON.stringify(log));
}
const PL_ACT = { "messages:read:current": "reading messages", "messages:read:all": "reading messages", "messages:send": "sending as you", "presence:read": "seeing who's online", "ai:generate": "using your AI key", "ui:pip": "floating window open", "activity:read": "watching your message box for its words", "voice:transcribe": "transcribing a voice message on this device", "voice:attach": "writing down your voice message on this device" };
// what r is doing right now that the dot is for: a sensitive permission used in the last 15 s, an AI request, its
// floating window
export function plActive(r) {
  const now = Date.now(), out = [];
  if (r.ai) out.push(PL_ACT["ai:generate"]);
  for (const [p, at] of Object.entries(r.useAt)) if (now - at < PL_LIVE_MS && hasOwn(PL_ACT, p) && p !== "ui:pip") out.push(PL_ACT[p]);
  if (r.pip) out.push(PL_ACT["ui:pip"]);
  return [...new Set(out)];
}
export function plPrivacySoon() { if (PL.privT) return; PL.privT = setTimeout(() => { PL.privT = 0; plPrivacyDraw(); }, 150); }
// the light on top of the channel (like a phone's camera / microphone dot): which plugin is using what, click → Stop. In
// front of the buttons, so that none of them moves when it comes on
export function plPrivacyDraw() {
  clearTimeout(PL.privT2);
  const live = [...PL.run.values()].map((r) => ({ r, act: plActive(r) })).filter((x) => x.act.length);
  let b = $("plPrivacyBtn");
  if (!b) {
    if (!live.length) return;
    b = mkEl("button", { type: "button", class: "pl-privacy", id: "plPrivacyBtn" }, mkEl("span", { class: "pl-privacy-dot", "aria-hidden": "true" }), mkEl("span", { class: "pl-privacy-text" }));
    b.onclick = () => plPrivacyMenu(b);
    $("topBtns").prepend(b);
  }
  b.hidden = !live.length;
  if (!live.length) return;
  const what = live.map((x) => `${x.r.man.name}${x.r.sid ? " (server)" : ""}: ${x.act.join(", ")}`).join("; ");
  b.querySelector(".pl-privacy-text").textContent = live[0].r.man.name + (live.length > 1 ? ` +${live.length - 1}` : "");
  b.title = "Plugins using your things now: " + what;
  b.setAttribute("aria-label", "Plugins in use: " + what);
  b.classList.toggle("ai", live.some((x) => x.r.ai));
  PL.privT2 = setTimeout(plPrivacyDraw, 2000); // (goes out by itself once nothing was used for 15 s)
}
function plPrivacyMenu(at) {
  const items = [];
  for (const r of PL.run.values()) {
    const act = plActive(r);
    if (!act.length) continue;
    const nm = r.man.name + (r.sid ? " (server)" : "");
    items.push({ note: `${nm}: ${act.join(", ")}`, icon: "puzzle" }, { label: `Stop ${nm}`, icon: "stop", danger: true, run: () => plStop(r.key, "you stopped it") });
  }
  if (!items.length) items.push({ note: "Nothing was used in the last 15 seconds." });
  items.push("-", { label: "Recent use and permissions…", icon: "shield", run: () => plPermManager({ tab: "use" }) });
  openMenu(at, items, { kind: "plugin", label: "Plugins using your things now", align: "end", head: { title: "Using your things now", sub: "In the last 15 seconds", icon: "eye" } });
}


// ---- one permission of a plugin with my setting for it: on the plugin's page, in the permission manager.
// Optional ones (and the careful ones of a server plugin, required or not) are one of the four states. Required ones are a
// switch that is on: turned off, it offers to turn the whole plugin off instead. What the server or Hive doesn't give is
// only said. by: the row is about the plugin (a list of who has this permission); mark: say "Required" too
const plmStateText = (x) => (x.st === "off" ? "Off" : x.st === "never" ? "Never for server plugins" : x.st === "nosrv" ? "Not allowed by the server" : PL_STATES[x.st] || x.st);
const plMine = (t, x) => !x.req || !!(t.sid && x.careful); // (is it mine to decide?)
export function plPermLine(t, x, again, { by = false, mark = true } = {}) {
  const d = PLUGIN_PERMS[x.p], used = plLastUse(t.key, x.p), no = x.st === "ask" ? plDenials(t, x.p) : 0, fixed = x.st === "never" || x.st === "nosrv";
  const say = [by && t.scope, used ? "Used " + fmtAgo(used) : t.on && !fixed && PL_PERM_UI[x.p] && PL_PERM_UI[x.p].sens && "Not used yet", no > 0 && `You said no ${no === 1 ? "once" : no + " times"}`].filter(Boolean).join(" · ");
  const o = { p: x.p, man: t.man, srv: !!t.sid, say: [say], badges: [!fixed && x.req && (x.srvReq ? fmPill("Required here") : mark && fmPill("Required"))],
    ...(by ? { title: plWords(t.name), icon: null, pic: t.face(), more: null } : {}) };
  const name = `${d.label} for ${t.name}${t.sid && t.s ? " in " + t.s.name : ""}`;
  if (fixed) return plPermRow({ ...o, value: plmStateText(x), cls: "fixed" });
  if (!plMine(t, x)) return plNamed(plPermRow({ ...o, on: x.st === "allow", set: async (v) => {
    if (v) { plSetPerm(t, x.p, "allow"); again(); return true; }
    const ok = await confirmBox({ title: `${t.name} needs this`, ok: "Turn off the plugin", text: `It can't work without "${d.label}". Turn the plugin off instead${t.sid ? " (for you, in " + t.s.name + ")" : ""}?` });
    if (ok) { if (t.sid) splSetMine(t.sid, t.id, { off: true }); else await plSetOn(t.id, false); again(); }
    return ok;
  } }), name + (x.st === "allow" ? " (it can't work without this)" : ""));
  const sel = fmDrop({ options: Object.entries(PL_STATES).filter(([k]) => plStateOk(x.p, k)), value: x.st, set: (v) => { plSetPerm(t, x.p, v); again(); } });
  return plNamed(plPermRow({ ...o, ctl: sel, cls: "wide" }), name);
}
// what t may do, in two parts: mine to decide, and what comes with it (required, or not given by the server)
export function plPermParts(t) {
  const cfg = plByRisk(plTargetCfg(t), (x) => x.p);
  return { mine: cfg.filter((x) => plMine(t, x) && x.st !== "never" && x.st !== "nosrv"), fixed: cfg.filter((x) => !plMine(t, x) && x.st !== "never" && x.st !== "nosrv"), not: cfg.filter((x) => x.st === "never" || x.st === "nosrv") };
}
// "2 allowed · 1 asks first · 1 denied"
function plPermSum(t) {
  const n = { allow: 0, open: 0, ask: 0, deny: 0, off: 0 };
  for (const x of plTargetCfg(t)) if (x.st in n) n[x.st]++;
  const yes = n.allow + n.open, no = n.deny + n.off;
  return [yes && `${yes} allowed`, n.ask && `${n.ask} ${n.ask === 1 ? "asks" : "ask"} you first`, no && `${no} denied`].filter(Boolean).join(" · ") || (plTargetCfg(t).length ? "The server lets it do nothing" : "Asks for nothing");
}
// what t used lately, newest first: the same thing in the same place in a row counts as one line
export function plUseLines(key) {
  const out = [], l = plUseLog()[key];
  for (const e of Array.isArray(l) ? l.slice().reverse() : []) {
    const was = out[out.length - 1];
    if (was && was.p === e.p && was.ch === (e.ch || "")) was.n++; else out.push({ p: e.p, ch: e.ch || "", at: e.at, n: 1 });
  }
  return out;
}
export const plUseList = (key) => mkEl("ul", { class: "plm-log" }, plUseLines(key).map((e) => mkEl("li", { title: new Date(e.at).toLocaleString() }, mkEl("span", { class: "fm-ico" }, icon((hasOwn(PL_PERM_UI, e.p) && PL_PERM_UI[e.p].ico) || "puzzle")),
  mkEl("span", { class: "fm-text" }, mkEl("span", {}, hasOwn(PLUGIN_PERMS, e.p) ? PLUGIN_PERMS[e.p].label : e.p, e.n > 1 && ` (${e.n} times)`), e.ch && mkEl("span", { class: "fm-d", text: e.ch })), mkEl("span", { class: "fm-v", text: fmtAgo(e.at) }))));

// ---- the permission manager: "Permissions" in Settings → Plugins, the privacy light's menu
// Its tabs: Plugins, Permissions ("Read the channel you have open": who has it), Recent use, and Never: what no plugin can ever get.
const PLM = { tab: "plugin", open: new Set(), q: "", used: false };
const PLM_TABS = [{ id: "plugin", label: "Plugins" }, { id: "perm", label: "Permissions" }, { id: "use", label: "Recent use" }, { id: "never", label: "Never" }];
function plmRedraw() { const d = document.querySelector("dialog.plm-dlg"); if (d && d.redraw) d.redraw(); }
export function plPermManager({ key = "", tab = "" } = {}) {
  Object.assign(PLM, { tab: tab || (key ? "plugin" : PLM.tab), q: "", used: false });
  if (key) PLM.open = new Set([key]);
  const body = mkEl("div", { class: "plm-body", role: "tabpanel" });
  const draw = () => {
    const ts = plTargets(), spot = focusSpot(body);
    if (!key && ts.length === 1) PLM.open.add(ts[0].key);
    body.setAttribute("aria-label", PLM_TABS.find((t) => t.id === PLM.tab).label);
    body.replaceChildren(...(PLM.tab === "plugin" ? plmByPlugin(ts, draw) : PLM.tab === "perm" ? plmByPerm(ts, draw) : PLM.tab === "use" ? plmRecent(ts, draw) : plmNever()));
    emojify(body);
    if (spot) focusBack(body, spot);
  };
  const tabs = lsTabs({ label: "Show permissions", on: PLM.tab, set: (id) => { PLM.tab = id; draw(); }, tabs: PLM_TABS });
  for (const b of tabs.children) b.dataset.plmTab = b.dataset.id;
  const w = dialogBox({ id: "dlgPlPerms", cls: "plm-dlg", title: "Plugin permissions", sub: "What each plugin may do, and what it used lately.", icon: "shield", size: "lg", focus: "none", body: [tabs, body] });
  w.el.redraw = draw;
  draw();
  const at = key && body.querySelector(`[data-plm="${CSS.escape(key)}"]`);
  if (at) requestAnimationFrame(() => at.scrollIntoView({ block: "start" }));
}
function plmFold(t, o, ...rows) {
  const f = fmMore({ label: plWords(t.name), pic: t.face(), open: PLM.open.has(t.key), toggle: (on) => { if (on) PLM.open.add(t.key); else PLM.open.delete(t.key); }, ...o }, ...rows);
  f.dataset.plm = t.key;
  return f;
}
function plmByPlugin(ts, draw) {
  if (!ts.length) return [lsEmpty({ icon: "puzzle", title: "No plugins yet", text: "You have none, and none is on in your servers.", act: { label: "Browse plugins", icon: "search", run: () => { plGallery(); } } })];
  const list = mkEl("div", { class: "plm-folds" }), fill = () => {
    const q = PLM.q.trim().toLowerCase(), some = ts.filter((t) => !q || `${t.name} ${t.scope}`.toLowerCase().includes(q));
    list.replaceChildren(...some.map((t) => {
      const { mine, fixed, not } = plPermParts(t);
      return plmFold(t, { desc: [t.scope, " · ", plPermSum(t)], badge: plStateBadge(t) }, [...mine, ...fixed, ...not].map((x) => plPermLine(t, x, draw)),
        !mine.length && !fixed.length && !not.length && fmText("It asks for no permissions."),
        t.sid && fmText(`What the admins of ${t.s.name} allow is the most it can get. The careful ones also need your own yes.`));
    }));
    if (!some.length) list.append(lsEmpty({ small: true, icon: "search", title: "Nothing found", text: "Try another word." }));
    emojify(list);
  };
  fill();
  return [ts.length > 8 && lsFind({ label: "Find a plugin or a server", value: PLM.q, input: (v) => { PLM.q = v; fill(); } }), list, fmMore({ label: "What the choices mean", icon: "info" }, fmPoints([
    { icon: "check", title: PL_STATES.allow, text: "It can do this whenever it runs." },
    { icon: "pip", title: PL_STATES.open, text: "Not in the background: only while you see its panel or floating window." },
    { icon: "hand", title: PL_STATES.ask, text: "Hive asks you when it wants to do this, right after you clicked something of the plugin's. Yes lasts until it stops, unless you say to remember it." },
    { icon: "block", title: PL_STATES.deny, text: "It gets nothing, and it can't ask." },
    { icon: "lock", title: "Required", text: "It can't work without this. To take it away, turn the plugin off." }]))].filter(Boolean);
}
function plmByPerm(ts, draw) {
  const out = [], none = [];
  for (const p of plByRisk(Object.keys(PLUGIN_PERMS))) {
    const rows = ts.map((t) => [t, plTargetCfg(t).find((x) => x.p === p)]).filter((e) => e[1]), d = PLUGIN_PERMS[p], id = "p:" + p;
    if (!rows.length) { none.push(d.label); continue; }
    const f = fmMore({ label: d.label, icon: (PL_PERM_UI[p] || {}).ico || "puzzle", desc: rows.map(([t], i) => [i > 0 && ", ", t.name, t.sid && ` (${t.s.name})`]).flat().filter(Boolean), badge: d.risk >= 2 && plCareful(), open: PLM.open.has(id), toggle: (on) => { if (on) PLM.open.add(id); else PLM.open.delete(id); } },
      fmText(plMeans(p)), rows.map(([t, x]) => plPermLine(t, x, draw, { by: true })));
    f.dataset.plmP = p;
    out.push(f);
  }
  return [out.length ? mkEl("div", { class: "plm-folds" }, out) : lsEmpty({ icon: "shield", title: "Nothing asked for", text: "None of your plugins asks for a permission." }), none.length > 0 && fmMore({ label: "No plugin asks for these", icon: "minus", badge: String(none.length) }, fmText(none.join(", ") + "."))].filter(Boolean);
}
function plmRecent(ts, draw) {
  const used = ts.filter((t) => plUseLines(t.key).length);
  if (!used.length) return [lsEmpty({ icon: "history", title: "Nothing yet", text: "Each time a plugin reads messages, sees who's online, sends as you, uses your AI key or opens a floating window, it shows here. Only on this device, the last 50 per plugin, never what was written." })];
  used.sort((a, b) => plUseLines(b.key)[0].at - plUseLines(a.key)[0].at);
  if (!PLM.used) { PLM.used = true; if (!used.some((t) => PLM.open.has(t.key))) PLM.open.add(used[0].key); } // (the latest one is open to begin with)
  return [mkEl("div", { class: "plm-folds" }, used.map((t) => {
    const l = plUseLines(t.key);
    return plmFold(t, { desc: [t.scope, ` · used ${fmtAgo(l[0].at)}`] }, plUseList(t.key),
      fmBtns(fmBtn({ label: "Clear", icon: "broom", small: true, aria: `Clear the recent use of ${t.name}`, run: () => { plUseForget((k) => k === t.key); draw(); } })));
  })), mkEl("p", { class: "fm-foot" }, "Kept on this device only: the last 50 uses per plugin, never what was written.")];
}
const plmNever = () => [mkEl("p", { class: "fm-foot" }, "No plugin can ever get these, whatever you, an admin or the plugin say. So there is nothing to switch."), mkEl("div", { class: "plm-never fm-card" }, fmPoints(PL_NEVER.map(([title, text]) => ({ icon: "lock", title, text }))))];
