import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { usIsOpen, usRefresh } from "../settings/page.js";
import { PL, plErr, plGranted, plLine, plReg, plSave } from "./plugins.js";
import { plName } from "./pictures.js";
import { plPost, plTheme } from "./runtime.js";
import { plCurrent } from "./rpc.js";
import { plToolbar } from "./surfaces.js";
import { plFace } from "./parts.js";
import { plgOpenUser } from "./gallery.js";

// ---- ui:overlay: a plugin drawn on top of the chat (Pip), since 16 Nov 2026 (PLUGINS.md, "Overlay plugins")
// The layer is Hive's own <canvas> inside #main, over the open channel's messages: from the top of the messages down
// to the top of the message box. The message box, the header, the side bars, the jump button, menus, popups, toasts,
// dialogs and Settings are never under it (z-index 4, below all of them). Hive draws it: the plugin only describes
// each frame (plOvDraw), as blits of PNG sheets it handed over (ui.overlay.sheet: PNG bytes, decoded by Hive), plain
// rectangles, a few soft glows, an alpha and a rotation, within budgets (OV) that keep it creature-sized, so a plugin
// can't paint a fake dialog over the chat. The layer has pointer-events: none except on the hit areas the plugin sends
// with each frame (at most 4, 256 × 256 each): input there goes to the plugin as "overlay.input" (where on its layer,
// never what's under it); its right-click menu is Hive's menu, built from its items, with Hive's "Hide" at the end.
// Frames: Hive asks for one ("overlay.tick", at most OV.fps a second) only while the layer is shown, so nothing runs
// while the tab is hidden, no channel is open (Home, the welcome page) or the person hid it (rec.ovOff, Settings →
// Plugins → "Show on the chat"). A frame Hive asked for doesn't count against the 40 calls a second.
// Why not an OffscreenCanvas handed to the plugin's frame: the transfer into the opaque-origin sandbox works, but in
// Chromium 152 the frame's event loop stalls right after its first commit (tested 16 Nov 2026); drawing here also lets
// Hive cap what is drawn. User plugins only (PL_USER_ONLY).
export const OV = { fps: 30, sheets: 48, sheetEdge: 4096, sheetPx: 1 << 20, ops: 700, /* (a message holds at most 5,000 values) */ edge: 320, blit: 160000, rect: 60000, glows: 4, glowA: 0.22, glowR: 720, hits: 4, hitEdge: 256, hitArea: 80000, items: 32 };
export const PL_USER_ONLY = new Set(["ai:generate", "ui:overlay", "activity:read", "voice:transcribe", "voice:attach"]); // never for a server plugin (splPerms)
const OV_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]{5,40}\))$/i, OV_RGB = /^\d{1,3},\d{1,3},\d{1,3}$/;
export const plOvOff = (r) => !!(r.rec && r.rec.ovOff);
// where the layer goes now ({left, top, w, h, floor} in #main's coordinates), or {why} it isn't shown
export function plOvBox() {
  if (document.hidden) return { why: "tab" };
  const main = $("main"), wrap = main && main.querySelector(".log-wrap"), log = $("log");
  if (!main || !wrap || !log || log.hidden || !plCurrent()) return { why: "nochat" };
  const m = main.getBoundingClientRect(), w = wrap.getBoundingClientRect(), cp = $("composer");
  const cr = cp && !cp.hidden ? cp.getBoundingClientRect() : null;
  const bottom = cr && cr.height ? Math.max(w.top, cr.top) : w.bottom;
  const box = { left: Math.round(w.left - m.left), top: Math.round(w.top - m.top), w: Math.round(w.width), h: Math.round(bottom - w.top), floor: null };
  if (box.w < 160 || box.h < 120) return { why: "small" };
  const ib = cr && cp.querySelector(".input-box"), ir = ib && ib.getBoundingClientRect();
  if (ir && ir.width) box.floor = { left: Math.round(ir.left - w.left), right: Math.round(ir.right - w.left) }; // the message box under its floor
  return box;
}
function plOvState(r) {
  const ov = r.ov, th = plTheme();
  return { shown: ov.shown, why: ov.why, w: ov.w, h: ov.h, dpr: ov.dpr, floor: ov.floor, dark: th.dark === "1", theme: th,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches };
}
export function plOvSoon() { if (!PL.ovPlaceT) PL.ovPlaceT = requestAnimationFrame(() => { PL.ovPlaceT = 0; plOvPlace(); }); }
export function plOvPlace() {
  if (PL.ovPlaceT) { cancelAnimationFrame(PL.ovPlaceT); PL.ovPlaceT = 0; }
  const list = [...PL.run.values()].filter((r) => r.ov);
  if (!list.length) return;
  const b = plOvBox(), main = $("main");
  for (const r of list) {
    const ov = r.ov, off = plOvOff(r) || !plGranted(r, "ui:overlay"), shown = !!b.w && !off;
    if (shown) {
      if (ov.el.parentNode !== main) main.append(ov.el);
      Object.assign(ov.el.style, { left: b.left + "px", top: b.top + "px", width: b.w + "px", height: b.h + "px" });
      const dpr = Math.min(3, Math.max(1, devicePixelRatio || 1)), pw = Math.round(b.w * dpr), ph = Math.round(b.h * dpr);
      if (ov.cv.width !== pw || ov.cv.height !== ph) { ov.cv.width = pw; ov.cv.height = ph; } // (clears it: repainted below)
      ov.w = b.w; ov.h = b.h; ov.dpr = dpr; ov.floor = b.floor;
    }
    ov.el.hidden = !shown;
    if (!shown) ov.wait = false;
    ov.shown = shown; ov.why = shown ? "" : off ? "off" : b.why;
    const st = plOvState(r), sig = JSON.stringify(st);
    if (sig !== ov.sig) { ov.sig = sig; plPost(ov.fr, { ev: "overlay", d: st }); }
    if (shown) plOvPaint(r);
  }
  plOvLoop();
}
// one rAF loop for every shown layer: a tick per frame Hive wants (≤ OV.fps), one outstanding at a time
function plOvLoop() {
  if (PL.ovRaf || ![...PL.run.values()].some((r) => r.ov && r.ov.shown)) return;
  const step = (now) => { PL.ovRaf = 0; if (plOvStep(now)) PL.ovRaf = requestAnimationFrame(step); };
  PL.ovRaf = requestAnimationFrame(step); // (no frames while the browser doesn't draw the page: a hidden tab, an occluded window)
}
export function plOvStep(now) {
  let more = false;
  for (const r of PL.run.values()) {
    const ov = r.ov;
    if (!ov || !ov.shown || document.hidden) continue;
    more = true;
    if (now - ov.at < 1000 / OV.fps - 3 || (ov.wait && now - ov.at < 1000)) continue; // too soon, or the last one isn't answered yet
    ov.wait = true; ov.at = now; ov.ticks++;
    plPost(ov.fr, { ev: "overlay.tick", d: { t: Math.round(now), n: ov.ticks } });
  }
  return more;
}
// in plRpc: is this draw the answer to a tick? (then it's outside the call budget)
export function plOvTicket(r, fr) { const ov = r.ov; if (!ov || ov.fr !== fr || !ov.wait || !ov.shown) return false; ov.wait = false; return true; }
export function plOvOpen(r, fr) {
  if (r.sid) throw plErr("denied");
  if (!r.ov) {
    const el = mkEl("div", { class: "pl-ov", "data-ov": r.man.id }), cv = mkEl("canvas", { class: "pl-ov-cv", "aria-hidden": "true" });
    const live = mkEl("span", { class: "pl-ov-live", role: "status", "aria-live": "polite" });
    el.append(cv, live);
    el.hidden = true;
    r.ov = { fr, el, cv, g: cv.getContext("2d"), live, hits: new Map(), frame: null, wait: false, at: 0, ticks: 0, draws: 0, menuAt: 0, menuXY: null,
      label: "", sayAt: 0, w: 0, h: 0, dpr: 1, floor: null, shown: false, why: "", sig: "" };
    if (!r.ovSheets) r.ovSheets = new Map();
    plOvWatch();
  }
  r.ov.fr = fr;
  r.ov.sig = "";
  plOvPlace();
  return plOvState(r);
}
export function plOvClose(r) {
  if (r.ov) { r.ov.el.remove(); r.ov = null; }
  if (r.ovSheets) { for (const b of r.ovSheets.values()) try { b.close(); } catch {} r.ovSheets.clear(); }
  if (r.watch) r.watch = null; // (activity:read: its words)
}
// what moves the layer: the window, #main, the message box (ResizeObserver), the tab, the theme, reduced motion
function plOvWatch() {
  if (PL.ovWatch) return;
  PL.ovWatch = true;
  const ro = new ResizeObserver(plOvSoon);
  for (const id of ["main", "composer", "log"]) if ($(id)) ro.observe($(id));
  addEventListener("resize", plOvSoon);
  document.addEventListener("visibilitychange", plOvSoon);
  new MutationObserver(plOvSoon).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", plOvSoon);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", plOvSoon);
  setInterval(() => { if ([...PL.run.values()].some((r) => r.ov)) plOvPlace(); }, 1500); // banners, the typing line...: cheap
}
// a frame: checked op by op, then drawn (and kept, to repaint after a resize). ops: [["s", sheet, sx, sy, sw, sh, dx, dy,
// scale, flip], ["r", colour, x, y, w, h], ["a", alpha], ["g", x, y, radius, "r,g,b", alpha], ["T", cx, cy, degrees] | ["T"]]
export function plOvDraw(r, ops, hit) {
  const ov = r.ov;
  if (!ov) throw plErr("bad_args");
  if (ops === undefined) { // the same picture as before (only the hit areas may move)
    if (hit !== undefined) { ov.frame = { ops: ov.frame ? ov.frame.ops : [], hit: plOvHitCheck(ov, hit) }; plOvHits(r); }
    return true;
  }
  if (!Array.isArray(ops) || ops.length > OV.ops) throw plErr("too_big");
  const num = (v, lo = -4000, hi = 8000) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const snap = (v) => Math.round(v * ov.dpr) / ov.dpr;
  let blit = 0, rect = 0, glows = 0;
  const out = [];
  for (const o of ops) {
    if (!Array.isArray(o)) throw plErr("bad_args");
    const k = o[0];
    if (k === "a") { if (o.length !== 2 || !num(o[1], 0, 1)) throw plErr("bad_args"); out.push(["a", o[1]]); }
    else if (k === "r") {
      const [, c, x, y, w, h] = o;
      if (o.length !== 6 || typeof c !== "string" || !OV_COLOR.test(c) || !num(x) || !num(y) || !num(w, 0, OV.edge) || !num(h, 0, OV.edge)) throw plErr("bad_args");
      rect += w * h;
      out.push(["r", c, snap(x), snap(y), snap(w) || w, snap(h) || h]);
    } else if (k === "s") {
      const [, id, sx, sy, sw, sh, dx, dy, sc, flip] = o, img = r.ovSheets && r.ovSheets.get(id);
      // sc: how many layer pixels per sheet pixel (whole numbers keep pixel art crisp; 1/2, 1/3 draw a sheet made at 2x, 3x)
      if (o.length !== 10 || !img || ![sx, sy, sw, sh].every(Number.isInteger) || sx < 0 || sy < 0 || sw < 1 || sh < 1 || sx + sw > img.width || sy + sh > img.height
        || !num(sc, 0.25, 8) || sw * sc > OV.edge || sh * sc > OV.edge || !num(dx) || !num(dy) || (flip !== 0 && flip !== 1)) throw plErr("bad_args");
      blit += sw * sc * sh * sc;
      out.push(["s", id, sx, sy, sw, sh, snap(dx), snap(dy), sc, flip]);
    } else if (k === "g") {
      const [, x, y, rad, c, a] = o;
      if (o.length !== 6 || !num(x) || !num(y) || !num(rad, 1, OV.glowR) || typeof c !== "string" || !OV_RGB.test(c) || !num(a, 0, OV.glowA) || ++glows > OV.glows) throw plErr("bad_args");
      out.push(["g", x, y, rad, c, a]);
    } else if (k === "T") {
      if (o.length === 1) out.push(["T"]);
      else if (o.length === 4 && num(o[1]) && num(o[2]) && num(o[3], -720, 720)) out.push(["T", o[1], o[2], o[3]]);
      else throw plErr("bad_args");
    } else throw plErr("bad_args");
  }
  if (blit > OV.blit || rect > OV.rect) throw plErr("too_big");
  ov.frame = { ops: out, hit: hit === undefined ? (ov.frame ? ov.frame.hit : []) : plOvHitCheck(ov, hit) };
  ov.draws++;
  plOvPaint(r);
  plOvHits(r);
  return true;
}
function plOvHitCheck(ov, hit) {
  if (!Array.isArray(hit) || hit.length > OV.hits) throw plErr("bad_args");
  let area = 0;
  const seen = new Set(), out = [];
  for (const h of hit) {
    if (!h || typeof h !== "object" || Object.keys(h).some((k) => !["id", "x", "y", "w", "h", "cursor"].includes(k))) throw plErr("bad_args");
    const { id, cursor = "" } = h;
    if (typeof id !== "string" || !/^[\w-]{1,16}$/.test(id) || seen.has(id) || !["", "grab", "grabbing", "pointer", "default"].includes(cursor)) throw plErr("bad_args");
    if (![h.x, h.y, h.w, h.h].every((v) => typeof v === "number" && Number.isFinite(v)) || h.w < 0 || h.h < 0 || h.w > OV.hitEdge || h.h > OV.hitEdge) throw plErr("bad_args");
    seen.add(id);
    // inside the layer: a hit area is cut to it (so it can never reach the message box or the header)
    const x = Math.max(0, Math.round(h.x)), y = Math.max(0, Math.round(h.y));
    const w = Math.max(0, Math.min(ov.w, Math.round(h.x + h.w)) - x), hh = Math.max(0, Math.min(ov.h, Math.round(h.y + h.h)) - y);
    area += w * hh;
    out.push({ id, x, y, w, h: hh, cursor });
  }
  if (area > OV.hitArea) throw plErr("too_big");
  return out;
}
export function plOvPaint(r) {
  const ov = r.ov, g = ov && ov.g, f = ov && ov.frame;
  if (!g || !ov.shown) return;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
  g.clearRect(0, 0, ov.cv.width, ov.cv.height);
  if (!f) return;
  const d = ov.dpr;
  g.setTransform(d, 0, 0, d, 0, 0);
  g.imageSmoothingEnabled = false;
  for (const o of f.ops) {
    if (o[0] === "a") g.globalAlpha = o[1];
    else if (o[0] === "r") { g.fillStyle = o[1]; g.fillRect(o[2], o[3], o[4], o[5]); }
    else if (o[0] === "s") {
      const [, id, sx, sy, sw, sh, dx, dy, sc, flip] = o, img = r.ovSheets.get(id), dw = sw * sc, dh = sh * sc;
      if (!img) continue;
      if (flip) { g.save(); g.translate(dx + dw, dy); g.scale(-1, 1); g.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh); g.restore(); }
      else g.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    } else if (o[0] === "g") {
      const [, x, y, rad, c, a] = o, gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(${c},${a})`); gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    } else if (o[0] === "T") {
      g.setTransform(d, 0, 0, d, 0, 0);
      if (o.length > 1) { g.translate(o[1], o[2]); g.rotate((o[3] * Math.PI) / 180); g.translate(-o[1], -o[2]); }
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
}
// the hit areas: the only parts of the layer that take the pointer. The first one is the keyboard's (a button).
export function plOvHits(r) {
  const ov = r.ov, list = (ov.frame && ov.frame.hit) || [], ids = new Set(list.map((h) => h.id));
  for (const [id, el] of ov.hits) if (!ids.has(id)) { el.remove(); ov.hits.delete(id); }
  list.forEach((h, i) => {
    let el = ov.hits.get(h.id);
    if (!el) { el = plOvHitEl(r, h.id); ov.hits.set(h.id, el); ov.el.append(el); }
    Object.assign(el.style, { left: h.x + "px", top: h.y + "px", width: h.w + "px", height: h.h + "px", cursor: h.cursor, zIndex: String(i + 1) });
    el.hidden = !h.w || !h.h;
    const main = i === 0;
    el.tabIndex = main ? 0 : -1;
    if (main) { el.setAttribute("role", "button"); el.setAttribute("aria-label", `${r.man.name} (plugin)${ov.label ? ": " + ov.label : ""}`); el.removeAttribute("aria-hidden"); }
    else { el.removeAttribute("role"); el.removeAttribute("aria-label"); el.setAttribute("aria-hidden", "true"); }
  });
}
function plOvHitEl(r, id) {
  const el = mkEl("div", { class: "pl-ov-hit" });
  let cap = null, moveAt = 0;
  const send = (type, e, extra = {}) => {
    const ov = r.ov;
    if (PL.run.get(r.key) !== r || !ov || !ov.shown) return;
    const c = ov.cv.getBoundingClientRect();
    plPost(ov.fr, { ev: "overlay.input", d: { type, target: id, x: e ? Math.round(e.clientX - c.left) : 0, y: e ? Math.round(e.clientY - c.top) : 0,
      button: e && typeof e.button === "number" ? e.button : 0, buttons: (e && e.buttons) || 0, shift: !!(e && e.shiftKey), pointer: (e && e.pointerType) || "", ...extra } });
  };
  const menuAt = (x, y) => { if (r.ov) { r.ov.menuAt = Date.now(); r.ov.menuXY = [x, y]; } };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    cap = e.pointerId;
    send("down", e, { id: e.pointerId });
  });
  el.addEventListener("pointermove", (e) => { if (cap !== e.pointerId) return; const t = performance.now(); if (t - moveAt < 12) return; moveAt = t; send("move", e, { id: e.pointerId }); });
  el.addEventListener("pointerup", (e) => { if (cap !== e.pointerId) return; cap = null; send("up", e, { id: e.pointerId }); });
  const lost = (e) => { if (cap !== e.pointerId) return; cap = null; send("cancel", e, { id: e.pointerId }); };
  el.addEventListener("pointercancel", lost);
  el.addEventListener("lostpointercapture", lost);
  el.addEventListener("pointerenter", (e) => send("enter", e));
  el.addEventListener("pointerleave", (e) => send("leave", e));
  el.addEventListener("click", (e) => send("click", e));
  el.addEventListener("contextmenu", (e) => { e.preventDefault(); menuAt(e.clientX, e.clientY); send("menu", e); });
  el.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); send("key", null, { key: k, shift: e.shiftKey }); }
    else if (k === "Enter" || k === " ") { e.preventDefault(); send("click", null, { key: k }); }
    else if (k === "ContextMenu" || (k === "F10" && e.shiftKey)) { e.preventDefault(); const b = el.getBoundingClientRect(); menuAt(b.left + b.width / 2, b.top + b.height / 2); send("menu", null, { key: k }); }
  });
  return el;
}
// its right-click menu: Hive's menu with its items (as text), within 1.5 s of the right-click; Hive adds "Hide" and settings
export function plOvMenu(r, raw) {
  const ov = r.ov;
  if (!ov || !ov.shown || !ov.menuXY || Date.now() - ov.menuAt > 1500) throw plErr("needs_click");
  if (!Array.isArray(raw) || raw.length > OV.items) throw plErr("bad_args");
  const items = [];
  // a pick is a click on the plugin's own thing: for 10 s it may ask for an optional permission (plGesture) or open its window
  const pick = (id) => () => { if (PL.run.get(r.key) === r && r.ov) { r.clickUntil = Date.now() + 10000; plPost(r.ov.fr, { ev: "overlay.menu", d: { id } }); } };
  for (const it of raw) {
    if (it === "-") { items.push("-"); continue; }
    if (!it || typeof it !== "object" || Array.isArray(it) || Object.keys(it).some((k) => !["id", "label", "title", "checked", "disabled"].includes(k))) throw plErr("bad_args");
    if (it.title != null) { const t = plLine(it.title, 60); if (t) items.push({ title: t }); continue; }
    const id = String(it.id || ""), label = plLine(it.label, 60);
    if (!/^[\w.:-]{1,32}$/.test(id) || !label) throw plErr("bad_args");
    items.push({ label, ...("checked" in it ? { picked: it.checked === true } : {}), off: it.disabled === true ? "Not possible right now" : "", run: pick(id) });
  }
  ov.menuAt = 0;
  items.push("-", { label: `Hide ${r.man.name}`, icon: "eye", run: () => plOvSetOff(r.key, true) }, { label: "Plugin settings", icon: "gear", run: () => plgOpenUser(r.key, () => {}) });
  openMenu({ x: ov.menuXY[0], y: ov.menuXY[1] }, items, { kind: "plugin", owner: ov.hits.values().next().value || null, head: { title: r.man.name, sub: "Plugin", pic: () => plFace(r.man.id, r.rec.src !== "builtin") } });
  return true;
}
// hide / show a user plugin's layer (Settings → Plugins → "Show on the chat", the 🧩 menu, its own menu's "Hide")
export function plOvSetOff(id, off) {
  const rec = plReg().list[id];
  if (!rec || !!rec.ovOff === !!off) return;
  rec.ovOff = !!off;
  plSave();
  plOvPlace();
  plToolbar();
  if (usIsOpen()) usRefresh();
  const nm = plName(id);
  if (off) toast(`${nm} is hidden. Settings → Plugins → ${nm} → Show on the chat brings it back.`, { action: "Undo", undo: true, ms: 8000, run: () => plOvSetOff(id, false) });
}
