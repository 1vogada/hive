import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { confirmBox } from "../ui/dialogs.js";
import { fmtAgo } from "../threads/rules.js";
import { usBtn, usId, usIsOpen, usP, usPill, usRefresh, usSelect, usSwitch } from "../settings/page.js";
import { vtxSoon } from "../features/voice-transcripts.js";
import { dmTitle } from "../dm/names.js";
import {
  PL, PL_NEVER, PL_PERM_UI, PL_STATES, plCfg, plDeclared, plErr, plGranted, plIsOpt, plLine, plPermsOf, plRecState,
  plReg, plSave, plStateOk, PLUGIN_PERMS,
} from "./plugins.js";
import { hasOwn } from "./source.js";
import { plIconEl, plLoadBuiltin, plRegEntry } from "./pictures.js";
import { plPost, plStop } from "./runtime.js";
import { plCurrent } from "./rpc.js";
import { mkElIn, plSlashChanged } from "./commands.js";
import { plComposerBtn, plToolbar } from "./surfaces.js";
import { plRestart, plSetOn } from "./install.js";
import {
  plServerable, splCfg, splDescOf, splKey, splList, splMine, splSavePrefs, splSetMine, splSoon, splWant,
} from "./server-plugins.js";
import { PL_RISK } from "./gallery.js";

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
// Hive's question, drawn by Hive (in the plugin's window when it came from there, else a dialog on the page): what,
// where, the plugin's reasons as text, Allow / Only this time / Deny, and after one Deny "Don't ask again". The buttons
// wait 0.7 s, like the send question, so a plugin can't time one of your clicks onto them.
function plAskPerm(r, fr, p, reason, denied) {
  const surf = fr.surface === "pip" ? r.pip : fr.surface === "panel" ? r.panel : null;
  const d = PLUGIN_PERMS[p], ui = PL_PERM_UI[p] || {}, why = (r.man.reasons && r.man.reasons[p]) || "", risk = PL_RISK[d.risk] || PL_RISK[1];
  const title = `Allow ${r.man.name}${r.sid ? " (server plugin)" : ""} to ${plAskText(r, p)}?`;
  return new Promise((resolve) => {
    let done = false, tidy = () => {};
    const finish = (v) => { if (done) return; done = true; r.asking = null; if (PL.asking === r) PL.asking = null; tidy(); resolve(v); };
    r.asking = finish; PL.asking = r;
    const box = (doc) => {
      const never = denied >= 1 ? mkElIn(doc, "input", { type: "checkbox", id: "plAskNever" + ++PL.seq }) : null;
      const b = (text, cls, v) => { const x = mkElIn(doc, "button", { type: "button", class: cls, text, disabled: true, "data-pl-ask": v }); x.onclick = () => finish(v === "deny" && never && never.checked ? "never" : v); return x; };
      const btns = [b("Deny", "ghost", "deny"), b("Only this time", "", "once"), b("Allow", "primary", "allow")];
      setTimeout(() => { for (const x of btns) x.disabled = false; }, 700);
      const parts = [
        mkElIn(doc, "div", { class: "pl-ask-head", ico: ui.ico || "puzzle", text: title }),
        mkElIn(doc, "div", { class: "pl-ask-pills" }, mkElIn(doc, "span", { class: "pl-risk " + risk.cls, ico: risk.ico, text: risk.text }), mkElIn(doc, "span", { class: "us-pill", text: d.label })),
        why && mkElIn(doc, "p", { class: "pl-ask-why", text: "Why it asks: " + why }),
        reason && mkElIn(doc, "p", { class: "pl-ask-why", text: `${r.man.name} says: “${reason}”` }),
        mkElIn(doc, "p", { class: "us-desc", text: r.sid ? splDescOf(p) : d.desc }),
        never && mkElIn(doc, "label", { class: "pl-ask-never", for: never.id }, never, mkElIn(doc, "span", { text: "Don't ask again" })),
        mkElIn(doc, "div", { class: "pl-ask-btns" }, ...btns),
      ].filter(Boolean);
      return { parts, first: btns[0] };
    };
    if (surf && surf.ask && surf.ask.hidden) {
      const { parts, first } = box(surf.ask.ownerDocument);
      surf.ask.textContent = "";
      surf.ask.setAttribute("aria-label", title);
      surf.ask.append(...parts);
      surf.ask.hidden = false;
      const was = surf.onClose;
      surf.onClose = () => finish(null);
      first.focus();
      tidy = () => { surf.ask.hidden = true; surf.ask.textContent = ""; surf.onClose = was || null; };
    } else {
      const dlg = mkEl("dialog", { class: "pl-ask-dlg pl-perm-ask", "aria-label": title });
      const { parts, first } = box(document);
      dlg.append(...parts);
      dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
      document.body.append(dlg);
      dlg.showModal();
      first.focus();
      tidy = () => { if (dlg.open) dlg.close(); dlg.remove(); };
    }
  });
}
// a plugin as the permission manager sees it: {key, id, sid, s, man, name, on, scope}
const plRecMan = (rec) => (rec.src === "builtin" && typeof rec.code !== "string" ? (PL.built.get(rec.id) && PL.built.get(rec.id).man) || rec.manifest : rec.manifest);
export const plTargetOf = (r) => ({ key: r.key, id: r.man.id, sid: r.sid, s: r.sid ? S.servers.get(r.sid) : null, man: r.man, name: r.man.name });
export function plTargets() {
  const out = [];
  for (const rec of Object.values(plReg().list)) {
    const man = plRecMan(rec);
    if (man) out.push({ key: rec.id, id: rec.id, sid: null, s: null, man, name: man.name, on: !!rec.on, scope: "Your plugin" });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  for (const sid of S.order) {
    const s = S.servers.get(sid);
    for (const e of splList(s)) {
      if (!plServerable(e.id)) continue;
      const b = PL.built.get(e.id);
      if (!b) { plLoadBuiltin(e.id).then(plmRedraw); continue; }
      if (b.man) out.push({ key: splKey(sid, e.id), id: e.id, sid, s, man: b.man, name: b.man.name, on: !splMine(sid, e.id).off, scope: "Server plugin · " + s.name });
    }
  }
  return out;
}
// every permission it declares with my setting; a server plugin also lists what the server doesn't give it ("nosrv")
// and what no server plugin ever gets ("never"), shown but never a switch
function plTargetCfg(t) {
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
// the dot in the channel header (like a phone's camera / microphone dot): which plugin is using what, click → Stop
export function plPrivacyDraw() {
  clearTimeout(PL.privT2);
  const live = [...PL.run.values()].map((r) => ({ r, act: plActive(r) })).filter((x) => x.act.length);
  let b = $("plPrivacyBtn");
  if (!b) {
    if (!live.length) return;
    const anchor = $("plToolbarBtn") || $("dmMenuBtn");
    if (!anchor) return;
    b = mkEl("button", { type: "button", class: "pl-privacy", id: "plPrivacyBtn" }, mkEl("span", { class: "pl-privacy-dot", "aria-hidden": "true" }), mkEl("span", { class: "pl-privacy-text" }));
    b.onclick = () => plPrivacyMenu(b);
    anchor.before(b);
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
  items.push("-", { label: "Permission manager", icon: "shield", run: () => plPermManager({ tab: "use" }) });
  openMenu(at, items, { kind: "plugin", label: "Plugins using your things now", align: "end", head: { title: "Using your things now", sub: "In the last 15 seconds", icon: "eye" } });
}

// --- the permission manager: Settings → Plugins → Permission manager, a plugin card's Permissions, the dot's menu
// By plugin (each permission: icon, plain name, risk, its reason, required / optional, my setting, last use), By
// permission (Android's: "Read the channel you have open" → which plugins have what), Recent use, Never available.
const PLM = { tab: "plugin", focus: "" };
function plmRedraw() { const d = document.querySelector("dialog.plm-dlg"); if (d && d.redraw) d.redraw(); }
export function plPermManager({ key = "", tab = "" } = {}) {
  const old = document.querySelector("dialog.plm-dlg");
  if (old) { if (old.open) old.close(); old.remove(); }
  PLM.focus = key || "";
  PLM.tab = tab || (key ? "plugin" : PLM.tab);
  const dlg = mkEl("dialog", { class: "pl-dlg plm-dlg", "aria-label": "Plugin permissions" });
  const tabs = mkEl("div", { class: "plm-tabs", role: "tablist", "aria-label": "Show permissions" });
  const body = mkEl("div", { class: "plm-body", role: "tabpanel" });
  const TABS = [["plugin", "By plugin"], ["perm", "By permission"], ["use", "Recent use"], ["never", "Never available"]];
  let first = true;
  const draw = () => {
    if (!dlg.isConnected) return;
    const fx = document.activeElement && dlg.contains(document.activeElement) ? document.activeElement.getAttribute("data-plm-ctl") : null;
    tabs.textContent = "";
    for (const [k, label] of TABS) {
      const b = mkEl("button", { type: "button", role: "tab", class: "plm-tab" + (PLM.tab === k ? " on" : ""), "aria-selected": String(PLM.tab === k), "data-plm-tab": k, text: label });
      b.onclick = () => { PLM.tab = k; PLM.focus = ""; draw(); };
      tabs.append(b);
    }
    body.textContent = "";
    const ts = plTargets();
    if (PLM.tab === "plugin") plmByPlugin(body, ts, draw);
    else if (PLM.tab === "perm") plmByPerm(body, ts, draw);
    else if (PLM.tab === "use") plmRecent(body, ts, draw);
    else plmNever(body);
    if (fx) { const n = body.querySelector(`[data-plm-ctl="${CSS.escape(fx)}"]`); if (n) n.focus({ preventScroll: true }); }
    if (first && PLM.focus) { const c = body.querySelector(`[data-plm="${CSS.escape(PLM.focus)}"]`); if (c) setTimeout(() => c.scrollIntoView({ block: "start" }), 30); }
    first = false;
  };
  dlg.redraw = draw;
  const done = mkEl("button", { type: "button", class: "primary", text: "Done" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  done.onclick = close;
  dlg.oncancel = (ev) => { ev.preventDefault(); close(); };
  dlg.append(mkEl("h3", { ico: "shield", text: "Plugin permissions" }),
    usP("What each plugin may do, like the permissions of apps on a phone. Required ones are what a plugin can't work without: to take one away, turn the plugin off. Optional ones are yours to set: Allowed, Only while its window is open, Ask every time (the plugin asks you when it needs it) or Denied."),
    tabs, body, mkEl("div", { class: "row end" }, done));
  document.body.append(dlg);
  dlg.showModal();
  draw();
}
const plmStateText = (x) => (x.st === "off" ? "Off (turned off before)" : x.st === "never" ? "Never for server plugins" : x.st === "nosrv" ? "Not allowed by the server" : PL_STATES[x.st] || x.st);
function plmBadge(t, x) {
  if (x.st === "never" || x.st === "nosrv") return usPill(x.st === "never" ? "Never here" : "Server: not allowed");
  if (x.srvReq) return usPill("Required here", "warn");
  return x.req ? usPill(x.careful && t.sid ? "Required · your OK" : "Required", "warn") : usPill("Optional");
}
// the control for one permission of one plugin: required → a switch that, turned off, offers to turn the plugin off
// instead; optional (and careful ones of a server plugin) → the states; the server's or Hive's limits → text only
function plmControl(t, x, draw) {
  const label = `${PLUGIN_PERMS[x.p].label} for ${t.name}${t.sid ? " in " + t.s.name : ""}`, ctl = t.key + "|" + x.p;
  if (x.st === "never" || x.st === "nosrv") return mkEl("span", { class: "plm-fixed", text: plmStateText(x) });
  if (x.req && !(t.sid && x.careful)) {
    const sw = usSwitch(usId(), x.st === "allow", async (v) => {
      if (v) { plSetPerm(t, x.p, "allow"); return draw(); }
      const ok = await confirmBox({ title: `${t.name} needs this`, ok: "Turn off the plugin", text: `"${PLUGIN_PERMS[x.p].label}" is required: ${t.name} can't work without it. Turn off the plugin instead${t.sid ? " (for you, in " + t.s.name + ")" : ""}?` });
      if (ok) { if (t.sid) splSetMine(t.sid, t.id, { off: true }); else await plSetOn(t.id, false); }
      draw();
    });
    sw.setAttribute("aria-label", label + (x.st === "allow" ? " (required: on while the plugin is on)" : ""));
    sw.setAttribute("data-plm-ctl", ctl);
    return mkEl("span", { class: "plm-sw" }, sw, mkEl("span", { class: "us-desc", text: x.st === "allow" ? "On" : "Off" }));
  }
  const opts = Object.entries(PL_STATES).filter(([k]) => plStateOk(x.p, k));
  const sel = usSelect(usId(), opts, x.st, (v) => { plSetPerm(t, x.p, v); draw(); });
  sel.setAttribute("aria-label", label);
  sel.setAttribute("data-plm-ctl", ctl);
  return sel;
}
function plmRow(t, x, draw, { name = false } = {}) {
  const d = PLUGIN_PERMS[x.p], ui = PL_PERM_UI[x.p] || {}, risk = PL_RISK[d.risk] || PL_RISK[1];
  const why = t.man.reasons && t.man.reasons[x.p], used = plLastUse(t.key, x.p);
  return mkEl("div", { class: "plm-row", "data-plm-perm": x.p },
    mkEl("span", { class: "plm-ico", ico: name ? "puzzle" : ui.ico || "puzzle", "aria-hidden": "true" }),
    mkEl("div", { class: "plm-text" },
      mkEl("div", { class: "plm-label" }, mkEl("b", { text: name ? t.name : d.label }), name && mkEl("span", { class: "us-desc", text: t.scope }),
        !name && mkEl("span", { class: "pl-risk " + risk.cls, ico: risk.ico, text: risk.text }), plmBadge(t, x)),
      why && mkEl("p", { class: "us-desc plm-why", text: "Why: " + why }),
      !name && mkEl("details", { class: "plm-more" }, mkEl("summary", { text: "What this means" }), mkEl("p", { text: t.sid ? splDescOf(x.p) : d.desc })),
      mkEl("p", { class: "us-desc small plm-used", text: (used ? "Used " + fmtAgo(used) : ui.sens ? "Not used yet" : "") + (x.st === "ask" && plDenials(t, x.p) ? ` · denied ${plDenials(t, x.p)}×` : "") })),
    plmControl(t, x, draw));
}
function plmCardHead(t) {
  const running = PL.run.has(t.key), stopped = PL.stopped.get(t.key);
  return mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" },
    plIconEl(plRegEntry(t.id), "sm"), mkEl("b", { text: t.name }), usPill(t.scope),
    !t.on ? usPill(t.sid ? "Off for you" : "Off") : stopped ? usPill("Stopped", "bad") : running ? usPill("Running", "ok") : null));
}
function plmByPlugin(body, ts, draw) {
  if (!ts.length) return body.append(usP("No plugins yet: none installed, and none on in your servers."));
  for (const t of ts) {
    const cfg = plTargetCfg(t);
    const card = mkEl("div", { class: "us-card plm-card", "data-plm": t.key }, plmCardHead(t));
    if (!cfg.length) card.append(usP("It asks for no permissions."));
    for (const x of cfg.filter((y) => y.req)) card.append(plmRow(t, x, draw));
    for (const x of cfg.filter((y) => !y.req)) card.append(plmRow(t, x, draw));
    if (t.sid) card.append(usP(`What ${t.s.name}'s admins allow is the most it can get. Careful ones also need your own OK; you can deny optional ones for yourself.`, "us-desc small"));
    body.append(card);
  }
}
function plmByPerm(body, ts, draw) {
  const unused = [];
  for (const p of Object.keys(PLUGIN_PERMS)) {
    const rows = ts.map((t) => [t, plTargetCfg(t).find((x) => x.p === p)]).filter((e) => e[1]);
    if (!rows.length) { unused.push(PLUGIN_PERMS[p].label); continue; }
    const d = PLUGIN_PERMS[p], risk = PL_RISK[d.risk] || PL_RISK[1];
    body.append(mkEl("div", { class: "us-card plm-card", "data-plm-p": p },
      mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, mkEl("span", { class: "plm-ico", ico: (PL_PERM_UI[p] || {}).ico || "puzzle", "aria-hidden": "true" }), mkEl("b", { text: d.label }), mkEl("span", { class: "pl-risk " + risk.cls, ico: risk.ico, text: risk.text }))),
      usP(d.desc),
      ...rows.map(([t, x]) => plmRow(t, x, draw, { name: true }))));
  }
  if (unused.length) body.append(usP("No plugin asks for: " + unused.join(", ") + "."));
}
function plmRecent(body, ts, draw) {
  let any = false;
  for (const t of ts) {
    const l = plUseLog()[t.key];
    if (!Array.isArray(l) || !l.length) continue;
    any = true;
    const clear = usBtn("Clear", () => { plUseForget((k) => k === t.key); draw(); }, "ghost");
    clear.setAttribute("aria-label", `Clear the recent use of ${t.name}`);
    body.append(mkEl("div", { class: "us-card plm-card", "data-plm": t.key }, plmCardHead(t),
      mkEl("ul", { class: "plm-log" }, ...l.slice().reverse().map((e) => mkEl("li", { title: new Date(e.at).toLocaleString() },
        mkEl("span", { class: "plm-ico", ico: (PL_PERM_UI[e.p] || {}).ico || "puzzle", "aria-hidden": "true" }),
        mkEl("span", { text: `${hasOwn(PLUGIN_PERMS, e.p) ? PLUGIN_PERMS[e.p].label : e.p} · ${fmtAgo(e.at)}${e.ch ? " · " + e.ch : ""}` })))),
      mkEl("div", { class: "row end" }, clear)));
  }
  if (!any) body.append(usP("Nothing yet. Each time a plugin reads messages, sees who's online, sends as you, uses your AI key or opens a floating window, it shows here (the last 50 per plugin, on this device, no message content)."));
}
function plmNever(body) {
  body.append(usP("These are never permissions: no plugin can get them, whatever you, an admin or the plugin say, so there is nothing to switch."),
    mkEl("ul", { class: "plm-never" }, ...PL_NEVER.map(([a, b]) => mkEl("li", {}, mkEl("span", { class: "plm-ico", ico: "lock", "aria-hidden": "true" }), mkEl("span", {}, mkEl("b", { text: a + ": " }), mkEl("span", { text: b }))))));
}
