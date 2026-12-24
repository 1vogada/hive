import { $, DEMO } from "../core/constants.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { quietError } from "../server/role-picker.js";
import { prefs } from "../settings/prefs.js";
import { cbAnchor } from "../composer/drawer.js";
import { nowSrv } from "./disappearing.js";
import { BOX, draftPick } from "../composer/boxes.js";
import { boxOff } from "../chat/extras.js";
import { cmpButton } from "../composer/extra-buttons.js";
import { logFor } from "./split.js";

// ---------- message effects ----------
// {k:"msg", t, ef: "confetti"}: the message plays an effect over the chat, once, for everyone who has that channel open
// when it comes in (or comes back to the tab within MFX_LATE of it). A small button under the message plays it again.
// The ✨ button picks the effect for the next message; "/effect confetti Happy birthday!" does the same.
// Off for me: Settings → Messages → Message effects, or Animations: Reduce (the system's setting too); the button under
// the message still plays it. (Not the effect themes, "fx" in the code: those are the look of the whole app.)
const MFX = { confetti: ["Confetti", "🎉"], fireworks: ["Fireworks", "🎆"], hearts: ["Hearts", "💕"], balloons: ["Balloons", "🎈"], snow: ["Snow", "❄️"], shake: ["Shake", "🫨"] };
const MFX_LATE = 10 * 60e3, MFX_GAP = 1500; // a burst of effect messages: one at a time, the rest only have the button
export const MFX_OPTS = Object.entries(MFX).map(([k, [name]]) => [k, name]);
const mfxFresh = new Map(); // live messages whose effect hasn't played here yet → their server
const mfxPlayed = new WeakSet();
export const cleanMfx = (v) => (typeof v === "string" && Object.prototype.hasOwnProperty.call(MFX, v) ? v : null);
const mfxOf = (m) => m.mfx || (m.local && m.send && cleanMfx(m.send.payload.ef)) || null;

// ---- sending: what was picked for the next message (its draft's ef), or "/effect <name> <text>"
export const EFFECT_RE = /^\s*\/effect(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i;
export function mfxCmd(text) {
  const m = EFFECT_RE.exec(text);
  if (!m) return { text, ef: "" };
  const ef = cleanMfx((m[1] || "").toLowerCase());
  if (!ef) throw quietError("Usage: /effect " + Object.keys(MFX).join("|") + " your message");
  return { text: (m[2] || "").trim(), ef };
}
export const mfxName = (ef) => MFX[ef][0].toLowerCase();
export function mfxShow(k) {
  const v = BOX[k].d.ef, b = $({ main: "effectBtn", thread: "tEffectBtn" }[k]);
  if (!b) return;
  b.classList.toggle("on", !!v);
  b.setAttribute("aria-pressed", String(!!v));
  b.title = v ? `Your next message comes with ${mfxName(v)}. Click to change` : "Send with an effect (or type /effect)";
}
function mfxMenu(k, b) {
  const { d } = BOX[k], now = d.ef, pick = (v) => () => { draftPick(d, { ef: v }); if (v) mfxPlay(v, $(k === "thread" ? "threadLog" : "log")); };
  openMenu(cbAnchor(b), [
    ...Object.entries(MFX).map(([v, [name, e]]) => ({ label: name, pic: () => mkEl("span", { class: "mn-emo", text: e }), picked: now === v, run: pick(v) })),
    "-", { label: "No effect", icon: "x", picked: !now, run: pick("") },
  ], { kind: "effect", side: "top", head: { title: "Effect for your next message", sub: "Plays when it arrives", icon: "party" } });
}
export function wireMfx() {
  for (const k of ["main", "thread"]) {
    cmpButton(k, { id: "effectBtn", tid: "tEffectBtn", ico: "party", title: "Send with an effect (or type /effect)", run: (b) => boxOff(BOX[k].ta) || mfxMenu(k, b) }).setAttribute("aria-pressed", "false");
  }
  document.addEventListener("visibilitychange", () => { // came back to the tab: the newest one on screen plays now
    if (document.hidden) return;
    const on = [...mfxFresh].filter(([m, s]) => logFor(s, m).querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`));
    for (const [m] of on.slice(0, -1)) mfxFresh.delete(m);
    if (on.length) mfxAuto(on[on.length - 1][1], on[on.length - 1][0]);
  });
}

// ---- receiving
// msgExtras' hook
export function mfxArrived(s, msg, p, live) {
  const ef = cleanMfx(p.ef);
  if (!ef) return;
  msg.mfx = ef;
  if (live) { mfxFresh.set(msg, s); if (mfxFresh.size > 50) mfxFresh.delete(mfxFresh.keys().next().value); }
}
// renderMsgExtras' hook: the button under it, and the effect itself the first time a live one is drawn
export function mfxDraw(s, m, body) {
  const ef = mfxOf(m);
  if (!ef) return;
  body.append(mkEl("button", { type: "button", class: "mfx-tag", title: "Play it again", "aria-label": `Sent with ${mfxName(ef)}. Play it again`, ico: "party", text: MFX[ef][0], onclick: (e) => { e.stopPropagation(); mfxPlay(ef, logFor(s, m), true); } }));
  if (mfxFresh.has(m) || (m.local && m.state === "sending" && !m.send.payload.at)) mfxAuto(s, m);
}
const mfxStill = () => { const h = document.documentElement; return h.classList.contains("reduce-motion") || (!h.classList.contains("full-motion") && matchMedia("(prefers-reduced-motion: reduce)").matches); };
let mfxLast = 0;
function mfxAuto(s, m) {
  if (mfxPlayed.has(m)) return;
  if (document.hidden) return; // when they come back (wireMfx)
  mfxFresh.delete(m);
  mfxPlayed.add(m);
  if (!prefs.chat.mfx || mfxStill() || Math.abs(nowSrv() - Date.parse(m.at)) > MFX_LATE || Date.now() - mfxLast < MFX_GAP) return;
  mfxPlay(mfxOf(m), logFor(s, m));
}

// ---- the drawing: one canvas over the message list, clicks go through it, gone after a few seconds
const TAU = Math.PI * 2, rnd = (a, b) => a + Math.random() * (b - a);
const MFX_COL = ["#f94144", "#f8961e", "#f9c74f", "#43aa8b", "#4d96ff", "#9b5de5", "#f15bb5"];
const colr = () => MFX_COL[Math.floor(Math.random() * MFX_COL.length)];
function heart(g, x, y, r) {
  g.beginPath(); g.moveTo(x, y + r * 0.9);
  g.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.8, y - r * 1.2, x, y - r * 0.4);
  g.bezierCurveTo(x + r * 0.8, y - r * 1.2, x + r * 1.6, y - r * 0.2, x, y + r * 0.9);
  g.fill();
}
// each: make(w, h) → particles {t0: when it starts (s), ...}; draw(g, p, t: its age in s, w, h) → false once it's over
const MFX_DRAW = {
  confetti: {
    make: (w, h) => Array.from({ length: Math.min(180, 60 + w / 6) }, (_, i) => ({ t0: rnd(0, 0.25), x: i % 2 ? 0 : w, y: h * 0.75, vx: (i % 2 ? 1 : -1) * rnd(0.15, 0.75) * Math.max(500, w), vy: -rnd(0.7, 1.35) * Math.max(420, h), r: rnd(4, 8), a: rnd(0, TAU), va: rnd(-9, 9), c: colr() })),
    draw: (g, p, t, w, h) => {
      const drag = (1 - Math.exp(-1.6 * t)) / 1.6, x = p.x + p.vx * drag, y = p.y + p.vy * drag + 260 * t * t * 0.5 + 40 * t;
      if (y > h + 20 && t > 1) return false;
      g.save(); g.translate(x + Math.sin(t * 3 + p.a) * 8, y); g.rotate(p.a + p.va * t); g.scale(1, Math.cos(t * 7 + p.a)); g.fillStyle = p.c; g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); g.restore();
    },
  },
  fireworks: {
    make: (w, h) => Array.from({ length: 6 }, (_, i) => ({ t0: i * 0.42 + rnd(0, 0.15), x: w * rnd(0.15, 0.85), y: h * rnd(0.15, 0.5), c: colr(), c2: colr(), s: Array.from({ length: 46 }, () => { const a = rnd(0, TAU), v = rnd(0.35, 1); return [Math.cos(a) * v, Math.sin(a) * v]; }) })),
    draw: (g, p, t, w, h) => {
      const up = 0.45, size = Math.min(w, h) * 0.32;
      if (t < up) { const k = t / up; g.fillStyle = p.c; g.beginPath(); g.arc(p.x, h - (h - p.y) * (1 - (1 - k) * (1 - k)), 2.5, 0, TAU); g.fill(); return; }
      const u = t - up;
      if (u > 1.5) return false;
      const k = 1 - Math.exp(-3.2 * u);
      g.globalAlpha = Math.max(0, 1 - u / 1.5);
      p.s.forEach(([x, y], i) => { g.fillStyle = i % 3 ? p.c : p.c2; g.beginPath(); g.arc(p.x + x * size * k, p.y + y * size * k + 60 * u * u, 3.4, 0, TAU); g.fill(); });
      g.globalAlpha = 1;
    },
  },
  hearts: {
    make: (w) => Array.from({ length: Math.min(46, 18 + w / 30) }, () => ({ t0: rnd(0, 1.5), x: rnd(0, w), r: rnd(7, 17), v: rnd(0.35, 0.65), a: rnd(0, TAU), c: ["#ff4d6d", "#ff758f", "#f15bb5", "#c9184a"][Math.floor(Math.random() * 4)] })),
    draw: (g, p, t, w, h) => { const y = h + 20 - p.v * h * t; if (y < -30) return false; g.globalAlpha = Math.min(1, Math.max(0, y / (h * 0.35))); g.fillStyle = p.c; heart(g, p.x + Math.sin(t * 2.4 + p.a) * 16, y, p.r); g.globalAlpha = 1; },
  },
  balloons: {
    make: (w) => Array.from({ length: Math.min(22, 9 + w / 80) }, () => ({ t0: rnd(0, 1.2), x: rnd(20, w - 20), r: rnd(17, 28), v: rnd(0.36, 0.56), a: rnd(0, TAU), c: colr() })),
    draw: (g, p, t, w, h) => {
      const y = h + 40 - p.v * h * t, x = p.x + Math.sin(t * 1.6 + p.a) * 12;
      if (y < -90) return false;
      g.strokeStyle = "rgba(128,128,128,.7)"; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y + p.r * 1.2); g.quadraticCurveTo(x + Math.sin(t * 3 + p.a) * 7, y + p.r * 2, x, y + p.r * 2.8); g.stroke();
      g.fillStyle = p.c; g.beginPath(); g.ellipse(x, y, p.r, p.r * 1.2, 0, 0, TAU); g.fill();
      g.beginPath(); g.moveTo(x - 4, y + p.r * 1.35); g.lineTo(x + 4, y + p.r * 1.35); g.lineTo(x, y + p.r * 1.15); g.fill();
      g.fillStyle = "rgba(255,255,255,.4)"; g.beginPath(); g.ellipse(x - p.r * 0.35, y - p.r * 0.45, p.r * 0.18, p.r * 0.3, 0.5, 0, TAU); g.fill();
    },
  },
  snow: {
    make: (w) => Array.from({ length: Math.min(150, 50 + w / 8) }, () => ({ t0: rnd(0, 2), x: rnd(0, w), r: rnd(2, 5.5), v: rnd(0.22, 0.45), a: rnd(0, TAU) })),
    draw: (g, p, t, w, h) => { const y = -10 + p.v * h * t * 1.4; if (y > h + 10 || t > 4) return false; g.globalAlpha = Math.min(1, (4 - t) * 1.5); g.fillStyle = "#fff"; g.strokeStyle = "rgba(80,115,165,.8)"; g.lineWidth = 0.8; g.beginPath(); g.arc(p.x + Math.sin(t * 1.8 + p.a) * 18, y, p.r, 0, TAU); g.fill(); g.stroke(); g.globalAlpha = 1; },
  },
};
let mfxStop = null;
// over that log. asked: pressed the button, so it plays whatever the settings say
function mfxPlay(ef, log, asked = false) {
  if (!asked && (!prefs.chat.mfx || mfxStill())) return;
  const host = log.parentElement;
  if (mfxStop) mfxStop();
  mfxLast = Date.now();
  if (ef === "shake") {
    const a = log.animate([0, -9, 8, -7, 7, -5, 4, -2, 0].map((x, i) => ({ transform: `translate(${x}px, ${i % 2 ? 3 : -3}px) rotate(${x / 14}deg)` })).concat({ transform: "none" }), { duration: 750, easing: "linear" });
    mfxStop = () => { a.cancel(); mfxStop = null; };
    a.onfinish = () => { mfxStop = null; };
    return;
  }
  const w = host.clientWidth, h = host.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (!w || !h) return;
  const cv = mkEl("canvas", { class: "mfx-cv", "aria-hidden": "true" }), g = cv.getContext("2d");
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  host.append(cv);
  const fx = MFX_DRAW[ef], t0 = performance.now();
  let list = fx.make(w, h), raf = 0;
  mfxStop = () => { cancelAnimationFrame(raf); cv.remove(); mfxStop = null; };
  const frame = () => {
    const t = Math.max(0, (performance.now() - t0) / 1000);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    list = list.filter((p) => t < p.t0 || fx.draw(g, p, t - p.t0, w, h) !== false);
    if (!list.length || t > 8 || !cv.isConnected) return mfxStop && mfxStop();
    raf = requestAnimationFrame(frame);
  };
  frame();
}
if (DEMO) window.hiveMfx = { play: mfxPlay, fresh: mfxFresh, MFX };
