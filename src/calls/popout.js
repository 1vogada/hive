import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { dispName, otherName } from "../people/profiles.js";
import { openServer } from "../ui/navigation.js";
import { CALL, callPeople, callSpeaks } from "./core.js";
import { pttShown, pttWire } from "./room.js";
import { btn, callWhere, marks, popControls } from "./view.js";

// ---------- calls: the floating window ----------
// The "Pop out" button in a call opens a small window that stays on top of everything, with the people, cameras and
// shared screens and the main buttons (the browser's document picture-in-picture: Chrome, Edge and other Chromium
// browsers on a computer; elsewhere the button isn't there). Never opens by itself. Closing it changes nothing about
// the call; the call ending closes it.
let pop = null; // {w, tiles, ctl, head, vids: Map tile key → {t, el}, sig}
export const canPop = () => !!(window.documentPictureInPicture && window.documentPictureInPicture.requestWindow);
export async function popToggle() {
  if (pop) return pop.w.close();
  let w;
  try { w = await window.documentPictureInPicture.requestWindow({ width: 360, height: 300 }); }
  catch (e) { console.info("pop out:", e); return toast("The browser didn't open the window"); }
  if (!CALL.me) return w.close();
  const d = w.document;
  // nothing in it may load from anywhere else, and no scripts run in it
  d.head.append(mkEl("meta", { "http-equiv": "Content-Security-Policy", content: "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob: mediastream:; font-src 'self'" }),
    mkEl("link", { rel: "stylesheet", href: document.querySelector("link[rel=stylesheet]").href }));
  d.title = "Hive call";
  for (const at of ["data-theme", "style", "class"]) { const v = document.documentElement.getAttribute(at); if (v != null) d.documentElement.setAttribute(at, v); }
  d.body.className = "call-pop";
  pop = { w, head: mkEl("div", { class: "call-pop-head" }), tiles: mkEl("div", { class: "call-tiles" }), ctl: mkEl("div", { class: "call-ctl" }), vids: new Map(), sig: "" };
  d.body.append(pop.head, pop.tiles, pop.ctl);
  pttWire(d);
  pttShown((on) => { if (pop) pop.ctl.querySelectorAll(".call-talk").forEach((b) => b.classList.toggle("on", on)); });
  w.addEventListener("pagehide", () => {
    if (!pop || pop.w !== w) return;
    for (const v of pop.vids.values()) v.t.detach(v.el);
    pop = null;
    if (CALL.me) popDrawn();
  });
  popDraw();
  popDrawn();
}
let popDrawn = () => {}; // view.js: the panel's button changes
export const popWire = (fn) => { popDrawn = fn; };
export const popOpen = () => !!pop;
export function popTalking(on) { if (pop) for (const x of pop.tiles.children) x.classList.toggle("talking", on.has(x.dataset.id)); }

export function popDraw() {
  if (!pop) return;
  const c = CALL.me;
  if (!c) { if (!CALL.wait) pop.w.close(); return; } // (moving to a new room: it stays)
  const { s, ch } = c, want = [];
  for (const p of callPeople(s, ch)) {
    const mine = p.id === c.id;
    if (!callSpeaks(s, p.uid, ch)) continue; // (a stage's audience)
    if (c.tracks.has(p.id + "|screen") && !mine) want.unshift([p, "screen"]); // (my own screen in a window on my screen: mirrors in mirrors)
    want.push([p, "cam"]);
  }
  const keys = want.map(([p, k]) => p.id + "|" + k);
  for (const [k, v] of pop.vids) if (!keys.includes(k) || c.tracks.get(k)?.t !== v.t) { v.t.detach(v.el); v.el.remove(); pop.vids.delete(k); }
  const have = new Map([...pop.tiles.children].map((x) => [x.dataset.tile, x]));
  for (const [k, x] of have) if (!keys.includes(k)) x.remove();
  want.forEach(([p, kind], i) => {
    const key = p.id + "|" + kind, mine = p.id === c.id, name = mine ? "You" : otherName(p.uid, dispName(s, p.uid, p.n));
    let t = have.get(key);
    if (!t) t = mkEl("div", { class: "call-tile", "data-tile": key, "data-id": p.id }, mkEl("div", { class: "call-face" }), mkEl("div", { class: "call-name" }));
    if (pop.tiles.children[i] !== t) pop.tiles.insertBefore(t, pop.tiles.children[i] || null);
    const x = c.tracks.get(key), show = x && (kind === "screen" || p.v || mine), face = t.querySelector(".call-face");
    if (show && !pop.vids.has(key)) {
      const el = pop.w.document.createElement("video");
      el.muted = true; el.playsInline = true; el.autoplay = true;
      if (mine) el.classList.add("mirror");
      face.replaceChildren(el);
      x.t.attach(el);
      pop.vids.set(key, { t: x.t, el });
    } else if (!show && !face.querySelector(".avatar")) face.replaceChildren(memberAvatar(name, p.uid, "avatar lg", s));
    t.classList.toggle("video", !!show);
    t.classList.toggle("screen", kind === "screen");
    t.querySelector(".call-name").replaceChildren(...(kind === "screen" ? [] : marks({ ...p, sc: 0, v: 0 })), mkEl("span", { text: kind === "screen" ? name + "'s screen" : name }));
  });
  pop.tiles.classList.toggle("has-video", pop.vids.size > 0);
  const sig = JSON.stringify([s.id, ch, c.state, c.muted, c.deaf, c.cam, c.speaks, callWhere(s, ch)]);
  if (sig === pop.sig) return;
  pop.sig = sig;
  pop.head.replaceChildren(mkEl("span", { class: "call-where", text: callWhere(s, ch) + (s.dm ? "" : " · " + s.name) }),
    btn("external", "Back to Hive", () => { if (S.servers.has(s.id)) openServer(s.id, ch); window.focus(); pop && pop.w.close(); }));
  pop.ctl.replaceChildren(...popControls(c));
}
