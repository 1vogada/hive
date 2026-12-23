import { BUCKET, clean, enc } from "../shared/basics.js";
import { DEMO } from "../core/constants.js";
import { b64u, hex, rand, store, toast, unb64u } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { seal, unseal } from "../core/crypto.js";
import { CLOCK } from "../core/identity.js";
import { getSb, netFetch } from "../core/transport.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { account, accountRpc } from "../account/accounts.js";
import { BIG_BUCKET, bigPath, maxFile, needsBig } from "../account/trusted.js";
import { idVault } from "../account/vault.js";
import { fmtSize } from "../chat/files.js";
import { DM } from "../dm/friends.js";
import { hidLock } from "./hidden.js";
import { notesDraw } from "./view.js";

// ---------- Notes to self: messages only you can ever read ----------
// Home → "Notes to self" (under Friends): a chat with yourself, like Discord's DM with yourself. Needs a Hive account
// (signed in on this device with the password, so the vault key is here). Every note is sealed in this browser before
// it leaves (AES-GCM) and kept in the table hive_notes (setup-notes.sql). The public key can't touch that table (RLS
// on, no policies, no grants): only hive_notes_list / hive_note_put / hive_note_del / hive_notes_count, which take my
// session token and only ever see that account's rows. So nobody else (other people, the Hive's admins, someone with
// the database) can read them, and they follow me to every device signed in to the account.
//   Normal notes: sealed with the account's vault key (AAD noteAad(id)). {v: 1, t: text}.
//   The AAD holds the note's id, so the database can't show one note's text in another note's place. Notes from before
//   22 Dec 2026 have the AAD without it (NOTE_AAD, HID_AAD): they still open, and get the new one when they're edited.
//   Hidden notes (tier 2): not shown, or even hinted at, until unlocked with their own password: type /unlock in Notes
//     to self (the first time it sets the password). Key = PBKDF2-SHA256(password, random 16-byte salt, 600 000
//     rounds) → AES-GCM (AAD hidAad(id)), kept in memory only, never stored or sent. In the database a hidden note's row
//     looks like a normal one ({iv, ct}), but the database can tell that hidden notes are set up (the account has the
//     "hidden" key), and a password change or reset touches all of them at once, which shows which rows they are.
//     Nobody can read them. The account keeps {v: 1, salt, it, chk} under key "hidden", sealed with the vault key;
//     chk = {ok: 1} sealed with the hidden key, to tell a wrong password. While a password change is moving the notes
//     over it also has old = the old key, sealed with the new one (AAD HID_OLD): a change that stops halfway (tab closed,
//     connection lost) is finished at the next unlock with the new password (hidFinish), so no note is ever left under
//     a key nobody can make again. A forgotten password can't be recovered: Reset deletes every note the vault key can't
//     open (the hidden ones). Locks again (key and decrypted text forgotten) after HID_IDLE without use, HID_AWAY in
//     another tab or window, when you leave Notes to self, type /lock, sign out, or close the tab.
export const NOTE_MAX = 4000, NOTE_AAD = "hive/note/v1", HID_AAD = "hive/note-hidden/v1", HID_CHK = "hive/hidden-check/v1", HID_OLD = "hive/hidden-old/v1";
const noteAad = (id) => "hive/note/v2|" + id;
export const hidAad = (id) => "hive/note-hidden/v2|" + id;
export const HID_ACC = "hidden", HID_ROUNDS = 600000, HID_IDLE = 5 * 60e3, HID_AWAY = 60e3, NOTES_PAGE = 500;
export const NV = {
  rows: new Map(), // id → {id, at, up (ms), b: {iv, ct} as stored, t: text (null: doesn't open, e.g. a hidden note while locked), h: hidden, wait: being saved}
  st: "", err: "", tok: "", busy: null, // st: "" (not loaded) | "loading" | "ok" | "missing" (no setup-notes.sql) | "error"
  att: [], // files picked for the next note (File objects; dropped when hidden notes lock or the tab changes)
  hk: null, hid: false, edit: null, el: null, idle: 0, away: 0, // hk: the hidden key while unlocked; hid: showing the hidden notes
  hko: null, // the previous password's key while a password change hasn't moved every hidden note over yet (hidFinish)
};
export const notesOk = () => !!account.token && !!idVault.key;
const notesMissing = (e) => !!e && (["PGRST202", "42883", "42P01"].includes(e.code) || /could not find the function|hive_note/i.test(e.message || ""));
export const notesOn = () => !!S.home && !S.current && DM.view === "notes";
export const noteList = (h) => [...NV.rows.values()].filter((r) => r.t != null && r.h === h).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
// everything gone (sign out, another account)
export function notesReset() {
  hidLock();
  for (const r of NV.rows.values()) noteFilesForget(r.f || []);
  NV.rows.clear(); NV.st = ""; NV.err = ""; NV.tok = ""; NV.edit = null; NV.att = [];
  if (NV.el) { const ta = NV.el.querySelector("textarea"); if (ta) ta.value = ""; }
}
export async function noteOpen(r) {
  r.f = [];
  if (!r.b || typeof r.b !== "object") { r.t = null; return; }
  const got = (o, h, old = false) => { r.t = typeof o.t === "string" ? o.t : ""; r.f = noteFilesOk(o.f); r.h = h; r.old = old; };
  for (const aad of [noteAad(r.id), NOTE_AAD]) try { return got(await unseal(idVault.key, aad, r.b.iv, r.b.ct), false); } catch {}
  for (const aad of [hidAad(r.id), HID_AAD]) {
    if (NV.hk) try { return got(await unseal(NV.hk, aad, r.b.iv, r.b.ct), true); } catch {}
    if (NV.hko) try { return got(await unseal(NV.hko, aad, r.b.iv, r.b.ct), true, true); } catch {} // (still under the old password)
  }
  r.t = null; r.h = false; r.old = false;
}
// ---- files in notes: each one encrypted here with its own random AES-GCM key (AAD "note-file:" + path) and uploaded to
// the "hive" bucket under a random 64-hex folder (setup-storage.sql's rule). The key, name and type only live inside the
// sealed note, so a normal note's files open with the vault key and a hidden note's only with the hidden password.
// The bucket only holds ciphertext under a random name. It's insert-only, so deleting a note leaves its file there,
// but nobody can open it any more (its key went with the note). {p, k, iv, name, type, size}
export const NOTE_FILES = 10;
function noteFilesOk(f) {
  if (!Array.isArray(f)) return [];
  return f.slice(0, NOTE_FILES).filter((x) => x && typeof x.p === "string" && /^[0-9a-f]{64}\/[\w-]{1,40}$/.test(x.p) && typeof x.k === "string" && typeof x.iv === "string")
    .map((x) => ({ p: x.p, k: x.k, iv: x.iv, name: clean(x.name, 200) || "file", type: clean(x.type, 100), size: Number(x.size) || 0, ...(x.b === 1 ? { b: 1 } : {}) }));
}
const noteDemoFiles = new Map();
async function noteUpload(path, bytes, big = false) {
  if (DEMO) { noteDemoFiles.set(path, bytes); if (bytes.length < 400000) try { store.set("hive-demo-file-" + path, b64u(bytes)); } catch {} return; }
  const { error } = await getSb().storage.from(big ? BIG_BUCKET : BUCKET).upload(path, new Blob([bytes], { type: "application/octet-stream" }), { contentType: "application/octet-stream", upsert: false });
  if (error) throw error;
}
async function noteDownload(path, big = false) {
  if (DEMO) {
    if (noteDemoFiles.has(path)) return noteDemoFiles.get(path);
    const kept = store.get("hive-demo-file-" + path);
    if (kept) return unb64u(kept);
    throw new Error("Demo mode: this file was only in another tab");
  }
  const r = await netFetch(getSb().storage.from(big ? BIG_BUCKET : BUCKET).getPublicUrl(path).data.publicUrl);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
async function noteFileUp(file) {
  if (file.size > maxFile()) throw new Error(`${file.name} is over ${fmtSize(maxFile())}`);
  const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const folder = hex(crypto.getRandomValues(new Uint8Array(32))), big = needsBig(file.size); // big: trusted accounts (bigPath)
  const path = big ? await bigPath(folder, 5) : folder + "/" + rand(18);
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("note-file:" + path) }, key, new Uint8Array(await file.arrayBuffer())));
  await noteUpload(path, data, big);
  return { p: path, k: b64u(raw), iv: b64u(iv), name: clean(file.name, 200) || "file", type: clean(file.type, 100), size: file.size, ...(big ? { b: 1 } : {}) };
}
const noteFileUrls = new Map(); // path → Promise<blob url> (forgotten when hidden notes lock: noteFilesForget)
function noteFileUrl(f) {
  if (!noteFileUrls.has(f.p)) noteFileUrls.set(f.p, (async () => {
    const key = await crypto.subtle.importKey("raw", unb64u(f.k), "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(f.iv), additionalData: enc.encode("note-file:" + f.p) }, key, await noteDownload(f.p, f.b === 1));
    return URL.createObjectURL(new Blob([plain], { type: /^image\/(png|jpe?g|gif|webp|avif)$/.test(f.type) ? f.type : "application/octet-stream" }));
  })().catch((e) => { noteFileUrls.delete(f.p); throw e; }));
  return noteFileUrls.get(f.p);
}
export function noteFilesForget(files) {
  for (const f of files) { const u = noteFileUrls.get(f.p); noteFileUrls.delete(f.p); if (u) u.then((x) => URL.revokeObjectURL(x), () => {}); }
}
const noteIsImg = (f) => /^image\/(png|jpe?g|gif|webp|avif)$/.test(f.type);
export function noteFileEl(f) {
  if (noteIsImg(f)) {
    const img = mkEl("img", { class: "note-img", alt: f.name, title: f.name, loading: "lazy" });
    const a = mkEl("a", { class: "note-img-wrap", target: "_blank", rel: "noopener", title: f.name }, img);
    noteFileUrl(f).then((u) => { img.src = u; a.href = u; }, () => { a.replaceWith(mkEl("span", { class: "muted small", text: f.name + " (couldn't load)" })); });
    return a;
  }
  return mkEl("button", { type: "button", class: "note-file", title: "Download " + f.name, onclick: async (e) => {
    const b = e.currentTarget;
    try { b.disabled = true; const u = await noteFileUrl(f); const a = mkEl("a", { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); }
    catch (err) { toast("Couldn't download: " + err.message); } finally { b.disabled = false; }
  } }, icon("file"), mkEl("span", { class: "nf-name", text: f.name }), mkEl("span", { class: "muted small", text: fmtSize(f.size) }), icon("download"));
}
const ms = (x) => { const t = Date.parse(x); return Number.isFinite(t) ? t : Date.now(); };
export async function notesLoad(force = false) {
  if (!notesOk()) return;
  if (NV.tok !== account.token) { notesReset(); NV.tok = account.token; }
  if (NV.busy) return NV.busy;
  if (NV.st === "ok" && !force) return;
  NV.busy = (async () => {
    const token = account.token;
    if (NV.st !== "ok") { NV.st = "loading"; notesDraw(); }
    try {
      const got = new Map();
      for (let before = null, i = 0; i < 40; i++) { // 40 × 500: more than the 10 000 the database allows
        const page = await accountRpc("hive_notes_list", { p_token: token, p_before: before, p_limit: NOTES_PAGE });
        if (token !== account.token) return;
        for (const x of Array.isArray(page) ? page : []) if (x && typeof x.id === "string") got.set(x.id, { id: x.id, at: ms(x.at), up: ms(x.up), b: x.b, t: null, h: false });
        if (!Array.isArray(page) || page.length < NOTES_PAGE) break;
        before = page[page.length - 1].at;
      }
      for (const r of got.values()) {
        const was = NV.rows.get(r.id);
        if (was && was.up === r.up && was.t != null) { got.set(r.id, was); continue; } // already open
        await noteOpen(r);
      }
      for (const r of NV.rows.values()) if (r.wait && !got.has(r.id)) got.set(r.id, r); // still being saved
      NV.rows = got; NV.st = "ok"; NV.err = "";
    } catch (e) {
      console.error(e);
      if (NV.st !== "ok") { NV.st = notesMissing(e) ? "missing" : "error"; NV.err = fbText(e, ""); }
    } finally { NV.busy = null; notesDraw(); }
  })();
  return NV.busy;
}
async function noteSeal(id, text, hidden, f = []) {
  const o = f.length ? { v: 1, t: text, f } : { v: 1, t: text };
  return hidden ? seal(NV.hk, hidAad(id), o) : seal(idVault.key, noteAad(id), o);
}
async function noteSave(r, text) {
  const hidden = r.h;
  if (hidden && !NV.hk) throw new Error("Hidden notes are locked.");
  const b = await noteSeal(r.id, text, hidden, r.f || []);
  r.wait = true; r.t = text; r.b = b; notesDraw();
  try {
    const res = await accountRpc("hive_note_put", { p_token: account.token, p_id: r.id, p_body: b });
    if (res && res.at) { r.at = ms(res.at); r.up = ms(res.up); }
  } finally { r.wait = false; notesDraw(); }
}
export async function notesSend(text, files = []) {
  text = String(text || "").replace(/\s+$/, "").replace(/^\s*\n/, "").slice(0, NOTE_MAX);
  if (!text.trim() && !files.length) return;
  const r = { id: crypto.randomUUID(), at: Date.now() + CLOCK.off, up: 0, b: null, t: text, f: [], up_n: files.length, h: !!(NV.hid && NV.hk), wait: true };
  NV.rows.set(r.id, r); notesDraw(true);
  try {
    for (const file of files) r.f.push(await noteFileUp(file)); // (uploaded before the note, which holds their keys)
    await noteSave(r, text);
  }
  catch (e) { NV.rows.delete(r.id); notesDraw(); throw e; }
}
export async function noteEdit(id, text) {
  const r = NV.rows.get(id);
  if (!r) return;
  text = String(text || "").replace(/\s+$/, "").slice(0, NOTE_MAX);
  if (!text.trim() && !(r.f && r.f.length)) return noteDelete(id);
  if (text === r.t) return;
  const old = { t: r.t, b: r.b };
  try { await noteSave(r, text); }
  catch (e) { Object.assign(r, old); notesDraw(); throw e; }
}
export async function noteDelete(id) {
  const r = NV.rows.get(id);
  if (!r) return;
  NV.rows.delete(id); notesDraw();
  try { await accountRpc("hive_note_del", { p_token: account.token, p_ids: [id] }); }
  catch (e) { NV.rows.set(id, r); notesDraw(); throw e; }
}
