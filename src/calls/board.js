import { DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { openServerSettings } from "../server/settings-dialog.js";
import { CALL, sayCall } from "./core.js";
import { callEars, callPrefs, volumeOf } from "./room.js";
import { maySound, sndBuffer, sndList } from "../server/sounds.js";

// ---------- calls: the soundboard ----------
// Playing a sound sends no sound: the others get {k: "sb", x: id, ch, id: my name in the call} (sayCall: signed and sealed
// like the call's keys, over Hive's own channel) and each app plays its own copy. So the call server has no part in it, and
// everyone can turn it off or down for themselves (Settings → Voice & Video). x is one of the server's own sounds
// (server/sounds.js) or "b:<name>", one of Hive's own, which are drawn with WebAudio here: no files.
// A deafened person hears none, and someone I turned down in the call is quieter here too.
const SB_GAP = 900; // one person at most this often, checked by whoever sends and by whoever hears
const SB_AT_ONCE = 5;
const SB_MARK = 1600;
const SBS = { open: false, last: 0, live: new Set(), mark: new Map() };

// --- Hive's own sounds. Each draws itself into `to` from the time t on, and says how long it is
// (hold: as loud until near its end, like a horn; else it fades from the start, like something struck)
const env = (ctx, to, t, len, peak, up = 0.005, hold = false) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + up); if (hold) g.gain.setValueAtTime(peak, t + len * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + len); g.connect(to); return g; };
function tone(ctx, to, { t, len, f, f2 = f, wave = "sine", peak = 0.3, up, hold }) {
  const o = ctx.createOscillator();
  o.type = wave;
  o.frequency.setValueAtTime(f, t);
  if (f2 !== f) o.frequency.exponentialRampToValueAtTime(f2, t + len);
  o.connect(env(ctx, to, t, len, peak, up, hold));
  o.start(t); o.stop(t + len + 0.02);
  return o;
}
let sbNoise = null;
function hiss(ctx, to, { t, len, f, q = 1, type = "bandpass", peak = 0.3, up }) {
  if (!sbNoise) { sbNoise = new AudioBuffer({ length: 48000, sampleRate: 48000, numberOfChannels: 1 }); const d = sbNoise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const n = ctx.createBufferSource(), b = ctx.createBiquadFilter();
  n.buffer = sbNoise; n.loop = true;
  b.type = type; b.frequency.value = f; b.Q.value = q;
  n.connect(b); b.connect(env(ctx, to, t, len, peak, up));
  n.start(t, Math.random() * 0.9); n.stop(t + len + 0.02);
}
const horn = (ctx, to, t, len) => { for (const [f, w] of [[466, "sawtooth"], [587, "sawtooth"], [470, "square"]]) tone(ctx, to, { t, len, f, wave: w, peak: 0.16, up: 0.02, hold: true }); };
const SB_OWN = {
  horn: { label: "Air horn", draw(ctx, to, t) { horn(ctx, to, t, 0.16); horn(ctx, to, t + 0.2, 0.16); horn(ctx, to, t + 0.4, 0.9); return 1.4; } },
  drum: { label: "Ba dum tss", draw(ctx, to, t) {
    for (const [at, f] of [[0, 210], [0.18, 150]]) { tone(ctx, to, { t: t + at, len: 0.2, f, f2: f / 2.2, peak: 0.6 }); hiss(ctx, to, { t: t + at, len: 0.09, f: 1800, peak: 0.25 }); }
    hiss(ctx, to, { t: t + 0.5, len: 1, f: 6500, type: "highpass", peak: 0.35 });
    return 1.6;
  } },
  trombone: { label: "Sad trombone", draw(ctx, to, t) {
    const low = ctx.createBiquadFilter();
    low.type = "lowpass"; low.frequency.value = 1100; low.connect(to);
    [[293.7, 0.38], [277.2, 0.38], [261.6, 0.38], [246.9, 1.3]].forEach(([f, len], i) => {
      const o = tone(ctx, low, { t: t + i * 0.4, len, f, f2: i === 3 ? f * 0.94 : f, wave: "sawtooth", peak: 0.45, up: 0.05, hold: true });
      if (i === 3) { const v = ctx.createOscillator(), g = ctx.createGain(); v.frequency.value = 5.5; g.gain.value = 9; v.connect(g); g.connect(o.frequency); v.start(t + 1.2); v.stop(t + 2.5); }
    });
    return 2.6;
  } },
  clap: { label: "Applause", draw(ctx, to, t) { for (let i = 0; i < 90; i++) { const at = 2.3 * Math.random(); hiss(ctx, to, { t: t + at, len: 0.06, f: 900 + Math.random() * 1500, q: 1.6, peak: 0.7 * Math.min(1, (2.6 - at) / 1.2) }); } return 2.5; } },
  cricket: { label: "Crickets", draw(ctx, to, t) { for (const at of [0, 0.9, 1.8]) for (let i = 0; i < 4; i++) tone(ctx, to, { t: t + at + i * 0.06, len: 0.045, f: 4300, peak: 0.16 }); return 2.3; } },
  boing: { label: "Boing", draw(ctx, to, t) {
    const o = tone(ctx, to, { t, len: 0.9, f: 130, f2: 330, wave: "triangle", peak: 0.6 }), v = ctx.createOscillator(), g = ctx.createGain();
    v.frequency.setValueAtTime(22, t); v.frequency.linearRampToValueAtTime(9, t + 0.9); g.gain.value = 60;
    v.connect(g); g.connect(o.frequency); v.start(t); v.stop(t + 0.95);
    return 1;
  } },
  right: { label: "Correct", draw(ctx, to, t) { tone(ctx, to, { t, len: 0.25, f: 784, peak: 0.4 }); tone(ctx, to, { t: t + 0.13, len: 0.6, f: 1175, peak: 0.4 }); return 0.8; } },
  wrong: { label: "Wrong", draw(ctx, to, t) { for (const at of [0, 0.25]) for (const f of [138, 147]) tone(ctx, to, { t: t + at, len: at ? 0.55 : 0.2, f, wave: "square", peak: 0.16, up: 0.01, hold: true }); return 0.9; } },
};
const sbOwn = (x) => (x.startsWith("b:") && Object.hasOwn(SB_OWN, x.slice(2)) ? SB_OWN[x.slice(2)] : null);
const sbOf = (s, x) => (typeof x !== "string" ? null : sbOwn(x) || (!s.dm && s.g && s.g.sounds && s.g.sounds.get(x)) || null);

// --- playing one on this device, vol 0..1
async function sbPlay(s, x, vol) {
  const snd = sbOf(s, x);
  if (!snd || !(vol > 0) || SBS.live.size >= SB_AT_ONCE) return;
  const ctx = callEars(), job = {}, out = ctx.createGain();
  out.gain.value = vol;
  out.connect(ctx.destination);
  SBS.live.add(job);
  const end = () => { SBS.live.delete(job); out.disconnect(); };
  job.stop = end;
  try {
    if (ctx.state === "suspended") await ctx.resume();
    if (snd.draw) setTimeout(end, snd.draw(ctx, out, ctx.currentTime + 0.02) * 1000 + 300);
    else {
      const b = ctx.createBufferSource();
      b.buffer = await sndBuffer(s, snd);
      if (!SBS.live.has(job)) return;
      b.connect(out); b.onended = end; b.start();
    }
  } catch (e) { end(); throw e; }
}
export const sbStop = () => { for (const j of [...SBS.live]) j.stop(); }; // I left, or don't want to hear anything now
export const sbHear = (s, x) => sbPlay(s, x, sbVol()); // only for me
const sbVol = () => (Number.isFinite(callPrefs.sbVol) ? Math.min(100, Math.max(0, callPrefs.sbVol)) / 100 : 0.6);

// --- for the whole call
function sbSend(x) {
  const c = CALL.me, now = Date.now();
  if (!c || c.state !== "on" || !c.speaks || now - SBS.last < SB_GAP || !sbOf(c.s, x)) return;
  SBS.last = now;
  sayCall(c, { k: "sb", x }, 0).catch((e) => console.error(e));
  sbMark(c.id, sbOf(c.s, x));
  if (!c.deaf && callPrefs.sb !== false) sbPlay(c.s, x, sbVol()).catch(() => toast("That sound didn't load"));
}
// from p, who is in my call (core.js checked who it's from). m.ts: signed, so an old one played again doesn't count
export function sbIn(c, p, m) {
  const snd = Number.isFinite(m.ts) ? sbOf(c.s, m.x) : null;
  if (!snd || m.ts - (p.sbTs || 0) < SB_GAP * 0.8) return;
  p.sbTs = m.ts;
  if (c.deaf || callPrefs.sb === false) return;
  sbMark(p.id, snd);
  sbPlay(c.s, m.x, sbVol() * volumeOf(p.uid) / 100).catch((e) => console.warn("[calls] a sound didn't load:", String(e)));
}
// on their tile for a moment: who played what
function sbMark(id, snd) {
  clearTimeout(SBS.mark.get(id));
  const tiles = [...document.querySelectorAll(".call-tile")].filter((t) => t.dataset.tile === id + "|cam");
  for (const t of tiles) { const old = t.querySelector(".call-sb"); if (old) old.remove(); t.append(mkEl("div", { class: "call-sb", ico: "music", text: snd.label || snd.name })); }
  SBS.mark.set(id, setTimeout(() => { SBS.mark.delete(id); for (const t of tiles) { const x = t.querySelector(".call-sb"); if (x) x.remove(); } }, SB_MARK));
}

// --- the board: opens in the call's panel, over its buttons (so it's there in full screen too)
export const sbOpen = () => SBS.open;
export function sbToggle(draw) { SBS.open = !SBS.open; draw(); }
export function sbDraw(panel, c) {
  let el = panel.querySelector(".call-board");
  if (!c) SBS.open = false;
  if (!SBS.open) { if (el) el.remove(); return; }
  if (!el) { el = mkEl("div", { class: "call-board", role: "group", "aria-label": "Soundboard" }); panel.querySelector(".call-ctl").before(el); }
  const mine = sndList(c.s), sig = JSON.stringify([c.s.id, mine.map((x) => [x.id, x.name]), maySound(c.s), callPrefs.sb !== false]);
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  const b = (x, name) => mkEl("button", { type: "button", class: "call-snd", "data-snd": x, text: name, title: name, onclick: () => sbSend(x) });
  el.replaceChildren(...[
    callPrefs.sb === false && mkEl("p", { class: "muted small", text: "You turned soundboard sounds off, so you won't hear these. The others do." }),
    mkEl("div", { class: "call-snds" }, ...mine.map((x) => b(x.id, x.name)), ...Object.entries(SB_OWN).map(([k, x]) => b("b:" + k, x.label)),
      maySound(c.s) && mkEl("button", { type: "button", class: "call-snd add", ico: "plus", text: "Add your own", onclick: () => { if (document.fullscreenElement) document.exitFullscreen(); openServerSettings(c.s, "sounds"); } })),
  ].filter(Boolean));
}
if (DEMO) window.hiveSounds = { SB_OWN, SBS, sbSend: (x) => sbSend(x), sndList: (s) => sndList(s) }; // for tools/bench/calls.mjs
