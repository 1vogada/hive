import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { rand, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { nameOrder } from "../kit/list.js";
import { iCan } from "./governance.js";
import { quietError } from "./role-picker.js";
import { normImg } from "../people/profiles.js";
import { uploadImage } from "../people/pictures.js";
import { decryptFile } from "../chat/files.js";
import { sbHear } from "../calls/board.js";
import { ownTools } from "./own-list.js";
import { fileKind, filesPage } from "./own-files.js";

// ---------- a server's own sounds (the soundboard in its calls) ----------
// Server settings → Sounds adds, renames and deletes them, up to SND_MAX. Like the custom emoji (emoji.js) the list lives
// in the signed settings log, so everyone's app has the same one:
//   {k:"sound", id, name, f}     a new id adds one (f required); a known id renames it (f can't change)
//   {k:"sound-delete", id}
//     id: SND_ID, random   name: up to 32 characters   f: a file {p: "<server id>/<random>", iv}, encrypted with the
//     server's key like the server's icon
//   Who may: Manage emoji and sounds (P.MANAGE_EMOJI); signed; never in DMs.
// The file isn't the mp3 someone picked but plain samples made from it in the uploader's browser (SND_RATE a second, one
// channel, 16 bits, at most SND_SECS). So nobody's browser has to open a sound file made by a stranger, its size says how
// long it is, and what else was in the file (artist, comments) isn't in it.
const SND_MAX = 24, SND_SECS = 10, SND_RATE = 24000;
const SND_ID = /^[A-Za-z0-9_-]{8,24}$/;
const sndMap = (g) => g.sounds || (g.sounds = new Map()); // id -> {id, name, f, by, at}
export const sndList = (s) => (s && !s.dm && s.g && s.g.sounds ? [...s.g.sounds.values()].sort((a, b) => nameOrder(a.name, b.name)) : []);
export const maySound = (s) => !!s && !!s.g && !s.dm && !s.g.deleted && iCan(s, P.MANAGE_EMOJI);
const sndName = (x) => (typeof x === "string" ? clean(x, 32).trim() : "");
// authorize's part
export function sndWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (!(permsIn(g, actor) & P.MANAGE_EMOJI)) return "missing Manage emoji and sounds";
  if (typeof m.id !== "string" || !SND_ID.test(m.id)) return "bad sound id";
  const map = sndMap(g), old = map.get(m.id);
  if (m.k === "sound-delete") return old ? null : "no such sound";
  if (!sndName(m.name) || m.name.length > 32) return "bad sound name";
  if (old) return "f" in m ? "a sound can't be swapped" : null;
  const f = normImg(m.f);
  if (!f || f.k != null || !f.p.startsWith(s.id + "/")) return "bad sound file";
  return map.size >= SND_MAX ? `this server already has ${SND_MAX} sounds` : null;
}
// applyGov's part (entries are replaced, never changed in place)
export function sndApply(g, e, actor) {
  const m = e.m, map = sndMap(g), old = map.get(m.id);
  if (m.k === "sound-delete") map.delete(m.id);
  else map.set(m.id, old ? { ...old, name: sndName(m.name) } : { id: m.id, name: sndName(m.name), f: normImg(m.f), by: actor, at: e.at });
}
// the audit log's line (before it's applied)
export function sndDesc(s, m) {
  const old = s.g.sounds && s.g.sounds.get(m.id), n = sndName(m.name);
  return m.k === "sound-delete" ? `deleted the sound "${old ? old.name : "?"}"` : old ? `renamed the sound "${old.name}" to "${n}"` : `added the sound "${n}"`;
}

// --- samples
// a picked file → what gets uploaded. Longer than SND_SECS: its beginning, faded out at the end
async function sndMake(file) {
  if (file.size > 30e6) throw quietError("That file is too big: 30 MB at most");
  let buf;
  try { buf = await new OfflineAudioContext(1, 1, SND_RATE).decodeAudioData(await file.arrayBuffer()); } // (resamples too)
  catch { throw quietError("That file isn't a sound this browser can read"); }
  const n = Math.min(buf.length, SND_SECS * SND_RATE), mix = new Float32Array(n), cut = buf.length > n;
  if (n < SND_RATE / 20) throw quietError("That sound is too short");
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mix[i] += d[i] / buf.numberOfChannels; }
  let max = 0;
  for (const v of mix) max = Math.max(max, Math.abs(v));
  if (max < 0.001) throw quietError("That sound is silent");
  const up = Math.min(4, 0.8 / max), fade = SND_RATE / 4, out = new DataView(new ArrayBuffer(n * 2)); // everyone's about as loud
  for (let i = 0; i < n; i++) out.setInt16(i * 2, Math.round(mix[i] * up * (cut ? Math.min(1, (n - i) / fade) : 1) * 32767), true);
  return { bytes: new Uint8Array(out.buffer), cut };
}
const sndJobs = new Map(); // path → Promise<AudioBuffer>; the last few
export function sndBuffer(s, snd) {
  let job = sndJobs.get(snd.f.p);
  if (job) return job;
  job = (async () => {
    const data = await decryptFile(s, snd.f.p, snd.f.iv, await s.conn.download(snd.f.p));
    if (!data.length || data.length % 2 || data.length > SND_SECS * SND_RATE * 2) throw new Error("not a sound");
    return sndSamples(data);
  })();
  sndJobs.set(snd.f.p, job);
  if (sndJobs.size > SND_MAX * 2) sndJobs.delete(sndJobs.keys().next().value);
  job.catch(() => setTimeout(() => sndJobs.delete(snd.f.p), 10000)); // try again later
  return job;
}
function sndSamples(data) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), buf = new AudioBuffer({ length: data.length / 2, sampleRate: SND_RATE, numberOfChannels: 1 }), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = v.getInt16(i * 2, true) / 32768;
  return buf;
}

// --- Server settings → Sounds (the page itself: own-list.js, own-files.js)
const SND_PAGE = fileKind({
  id: "sounds", many: "sounds", icon: "music", max: SND_MAX, accept: "audio/*", box: "Sound file", add: "Add sounds",
  hint: "Drop sound files anywhere on this page to add them.", drop: "Drop them here to add them",
  none: "Add short sounds of your own. Everyone here can play them in this server's voice channels.", none2: "This server has no sounds of its own to play in its voice channels. Hive's own are always there.",
  about: `Everyone here can play them in this server's voice channels, next to Hive's own. They are stored encrypted with the server's key. Any sound file your browser can play works; of a longer one, the first ${SND_SECS} seconds are kept.`,
  list: sndList, may: maySound, title: (x) => x.name,
  face: (s, x) => mkEl("button", { type: "button", class: "icon-btn own-play", ico: "play", title: "Hear it (only you)", "aria-label": `Hear ${x.name}, only you`, onclick: (e) => { e.stopPropagation(); sbHear(s, x.id).catch(() => toast("That sound didn't load")); } }),
  make: async (s, f) => {
    const { bytes, cut } = await sndMake(f), id = rand(9), ref = await uploadImage(s, bytes, false);
    await sendGov(s, { k: "sound", id, name: sndName(f.name.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/_+/g, " ")) || "Sound", f: ref });
    return { id, note: cut ? `Only its first ${SND_SECS} seconds were kept` : "" };
  },
  fix: sndName, why: (s, name) => (name ? "" : "Give it a name"), send: (s, x, name) => sendGov(s, { k: "sound", id: x.id, name }), remove: (s, x) => sendGov(s, { k: "sound-delete", id: x.id }),
  gone: () => "Nobody can play it anymore.",
});
export const srvSounds = (s, el) => filesPage(s, el, SND_PAGE);
export const soundTools = (s) => ownTools(s, SND_PAGE);
