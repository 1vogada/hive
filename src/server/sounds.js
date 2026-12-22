import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { rand, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { fmtDate, renderServerSettings, srvCard } from "./settings-dialog.js";
import { normImg } from "../people/profiles.js";
import { uploadImage } from "../people/pictures.js";
import { decryptFile } from "../chat/files.js";
import { confirmBox } from "../ui/dialogs.js";
import { sbHear } from "../calls/board.js";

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
export const sndList = (s) => (s && !s.dm && s.g && s.g.sounds ? [...s.g.sounds.values()].sort((a, b) => a.name.localeCompare(b.name)) : []);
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

// --- Server settings → Sounds
export function srvSounds(s, el) {
  const list = sndList(s), may = maySound(s);
  const nameIn = mkEl("input", { maxLength: 32, placeholder: "name (optional: else from the file name)", "aria-label": "Name for the new sound", autocomplete: "off" });
  const file = mkEl("input", { type: "file", accept: "audio/*", hidden: true, "aria-label": "Sound file" });
  const up = mkEl("button", { type: "button", class: "primary", text: "Add a sound", "data-fb": "snd-upload", disabled: list.length >= SND_MAX, onclick: () => file.click() });
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    const name = sndName(nameIn.value) || sndName(f.name.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/_+/g, " ")) || "Sound";
    const ok = await withFeedback(up, async () => {
      const { bytes, cut } = await sndMake(f), ref = await uploadImage(s, bytes, false);
      await sendGov(s, { k: "sound", id: rand(9), name, f: ref });
      return cut ? `Added its first ${SND_SECS} seconds` : "Added";
    }, { busy: "Adding…", fail: "Not added" });
    if (ok) renderServerSettings();
  };
  const rows = mkEl("div", { class: "cemo-list" });
  for (const x of list) {
    const nm = mkEl("input", { value: x.name, maxLength: 32, "aria-label": `Name of ${x.name}`, autocomplete: "off" });
    const save = mkEl("button", { type: "button", text: "Rename", "data-fb": "snd-ren-" + x.id, onclick: () => withFeedback(save, async () => {
      const n = sndName(nm.value);
      if (!n) throw quietError("Give it a name");
      if (n === x.name) return "No change";
      await sendGov(s, { k: "sound", id: x.id, name: n });
      return "Renamed";
    }, { busy: "Saving…", fail: "Not renamed" }) });
    nm.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save.click(); } };
    const del = mkEl("button", { type: "button", class: "ghost danger", text: "Delete", onclick: async () => {
      if (await confirmBox({ title: `Delete "${x.name}"?`, text: "Nobody can play it anymore.", ok: "Delete",
        run: () => sendGov(s, { k: "sound-delete", id: x.id }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } })) renderServerSettings();
    } });
    rows.append(mkEl("div", { class: "cemo-row", "data-id": x.id },
      mkEl("button", { type: "button", class: "icon-btn", ico: "play", title: "Hear it (only you)", "aria-label": `Hear ${x.name}, only you`, onclick: () => sbHear(s, x.id).catch(() => toast("That sound didn't load")) }),
      mkEl("div", { class: "cemo-name" }, may ? nm : mkEl("b", { text: x.name }), mkEl("small", { class: "muted", text: `by ${x.by ? nameOf(s, x.by) : "someone"}${x.at ? " · " + fmtDate(x.at) : ""}` })),
      may ? mkEl("div", { class: "cemo-acts" }, save, del) : null));
  }
  if (!list.length) rows.append(mkEl("p", { class: "muted", text: "No sounds yet." }));
  el.append(
    srvCard("Soundboard",
      mkEl("p", { class: "muted", text: `Up to ${SND_MAX} sounds everyone here can play in this server's voice channels, next to Hive's own. Stored encrypted with the server's key.` }),
      may ? mkEl("div", { class: "cemo-up" }, nameIn, up, file) : mkEl("p", { class: "muted", text: "You need Manage emoji and sounds to add, rename or delete them." }),
      may ? mkEl("p", { class: "muted small", text: `Any sound file your browser can play. Of a longer one, the first ${SND_SECS} seconds.` }) : null),
    srvCard(`Sounds — ${list.length} of ${SND_MAX}`, rows));
}
