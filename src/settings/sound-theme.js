import { store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { iconsRefresh } from "../ui/icons.js";
import { renderLog } from "../render/log.js";
import { prefs } from "./prefs.js";

// ---------- sound, theme, settings ----------
let audio = null;
// Notification sounds: a few built-in ones drawn with WebAudio, or your own file (kept in this browser).
// note = [frequency Hz, start s, length s]; wave = oscillator type
export const SOUNDS = {
  chime:  { label: "Hive chime", wave: "sine", notes: [[880, 0, 0.09], [1320, 0.08, 0.18]] },
  pop:    { label: "Pop", wave: "triangle", notes: [[620, 0, 0.06], [940, 0.03, 0.07]] },
  drop:   { label: "Honey drop", wave: "sine", notes: [[1400, 0, 0.05], [700, 0.04, 0.22]] },
  bell:   { label: "Soft bell", wave: "sine", notes: [[660, 0, 0.5], [990, 0, 0.35], [1320, 0, 0.2]] },
  buzz:   { label: "Bee buzz", wave: "sawtooth", notes: [[220, 0, 0.12], [233, 0.13, 0.12]] },
  custom: { label: "My own sound…" },
};
export const soundPref = {
  get name() { const n = store.get("hive-sound-name"); return SOUNDS[n] ? n : "chime"; },
  get vol() { const v = Number(store.get("hive-sound-vol")); return Number.isFinite(v) && v >= 0 && v <= 1 && store.get("hive-sound-vol") !== null ? v : 0.6; },
};
let customBuf = null, customBufSrc = null;
async function customBuffer() {
  const src = store.get("hive-sound-custom");
  if (!src || !audio) return null;
  if (customBufSrc === src && customBuf) return customBuf;
  const bytes = Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  customBuf = await audio.decodeAudioData(bytes.buffer);
  customBufSrc = src;
  return customBuf;
}
// which: play this sound instead of the chosen one (the ▶ previews in settings)
export async function ding(force, which) {
  if ((!S.sound && !force) || !audio || audio.state !== "running") return;
  const name = SOUNDS[which] ? which : soundPref.name, vol = soundPref.vol;
  try {
    const out = audio.createGain();
    out.gain.value = vol;
    out.connect(audio.destination);
    if (name === "custom") {
      const buf = await customBuffer();
      if (!buf) return;
      const src = audio.createBufferSource();
      src.buffer = buf;
      src.connect(out);
      src.start();
      src.stop(audio.currentTime + Math.min(buf.duration, 3)); // a notification, not a song
      return;
    }
    const def = SOUNDS[name], t0 = audio.currentTime;
    for (const [f, at, len] of def.notes) {
      const o = audio.createOscillator(), g = audio.createGain(), t = t0 + at;
      o.type = def.wave;
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(def.wave === "sawtooth" ? 0.05 : 0.2, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + len + 0.02);
    }
  } catch (e) { console.error(e); }
}
// the setters behind the sound list in my menu (menus/me.js) and Settings → Sounds
export function previewSound(k) { unlockAudio(); setTimeout(() => ding(true, k), 50); }
export function setSoundOn(on) {
  S.sound = on; store.set("hive-sound", on ? "1" : "0"); unlockAudio();
  if (on) setTimeout(() => ding(), 50);
  toast(on ? "Sound on" : "Sound off");
}
// false when it's "custom" without an uploaded sound (then upload one first)
export function setSoundName(k) {
  if (!SOUNDS[k] || (k === "custom" && !store.get("hive-sound-custom"))) return false;
  store.set("hive-sound-name", k); previewSound(k);
  toast("Notification sound: " + SOUNDS[k].label.replace("…", ""));
  return true;
}
export function setSoundVol(v) { store.set("hive-sound-vol", String(Math.min(1, Math.max(0, v)))); previewSound(); }
// your own sound: a short audio file (mp3/ogg/wav, max 400 KB), kept in this browser only.
// after: called once it is set
export function uploadSound(after) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "audio/*";
  inp.onchange = () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    if (f.size > 400 * 1024) return toast("Pick a sound under 400 KB (a short clip)");
    const rd = new FileReader();
    rd.onload = async () => {
      unlockAudio();
      try {
        const bytes = Uint8Array.from(atob(String(rd.result).split(",")[1]), (c) => c.charCodeAt(0));
        await audio.decodeAudioData(bytes.buffer.slice(0)); // make sure the browser can play it
      } catch { return toast("That file isn't a sound this browser can play"); }
      store.set("hive-sound-custom", String(rd.result));
      if (store.get("hive-sound-custom") !== String(rd.result)) return toast("Not saved: this browser's storage is full. Try a shorter sound");
      store.set("hive-sound-name", "custom");
      customBuf = null;
      toast("Your sound is set (kept in this browser only)");
      setTimeout(() => ding(true), 50);
      if (after) after();
    };
    rd.readAsDataURL(f);
  };
  inp.click();
}
// my own sound goes, and the first one plays again if it was in use
export function dropSound() { if (soundPref.name === "custom") store.set("hive-sound-name", "chime"); store.del("hive-sound-custom"); customBuf = null; }
// browsers only allow sound after the first click, so set it up then
export function unlockAudio() {
  try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === "suspended") audio.resume(); } catch {}
}
// themes and backgrounds live in theme.js (HiveTheme), which already applied them before first paint
export function applyTheme() {
  HiveTheme.setFxMode(prefs.fx, prefs.look.motion);
  HiveTheme.setMsPers(msPers()); // (message style: my own override)
  HiveTheme.apply(S.theme, prefs.themes, prefs.bg);
}
// prefs.chat's message style override in theme.js's form
export const msPers = () => ({ bub: prefs.chat.bub, bubR: prefs.chat.bubR, txt: prefs.chat.msTxt, card: prefs.chat.mcard });
// v: "system", a preset key or "c:" + a custom theme's id
export function setTheme(v) {
  if (!HiveTheme.known(v, prefs.themes)) return;
  S.theme = v; store.set("hive-theme", v); applyTheme();
}
export const themeName = (id) => HiveTheme.resolve(id, prefs.themes).name;
export function setEmojiStyle(k) {
  if (!PACK_KEYS.has(k)) return;
  S.emoji = k; store.set("hive-emoji", k); renderLog({ keep: true });
  iconsRefresh(); // the UI's emoji (Emoji icons, the settings preview) follow the style too (UI icons)
}
export function setEmojiMine(on) {
  S.emojiMine = on;
  store.set("hive-emoji-mode", on ? "mine" : "sender");
  renderLog({ keep: true });
  toast(on ? "Showing all emoji in your style" : "Showing emoji as each sender chose");
}
