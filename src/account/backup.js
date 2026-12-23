import { clean, enc } from "../shared/basics.js";
import { $, HISTORY } from "../core/constants.js";
import { DEMO_USER, store, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmFacts, fmField, fmGroup, fmNote, fmPick, fmPoints, fmProgress, fmRow } from "../kit/form.js";
import { lsEmpty, lsFind, lsList, lsRow } from "../kit/list.js";
import { dayText, dayValue, whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { account, accountRpc } from "./accounts.js";
import { idVault } from "./vault.js";
import { accountDialog, pwWeak, signOutRun } from "./server-list.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { canSee } from "../channels/private.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { pushOff } from "../chat/push.js";
import { fmtSize, snippet } from "../chat/files.js";
import { fmtTime } from "../render/message.js";
import { confirmBox } from "../ui/dialogs.js";
import { loadThread, threadsIn, trackThreadIds } from "../threads/rules.js";
import { usRefresh } from "../settings/page.js";
import { usLocalKeys } from "../settings/tab-data.js";
import { DM } from "../dm/friends.js";
import { dmkSync } from "../dm/turns.js";
import { dmTitle } from "../dm/names.js";
import { noteList, notesLoad, notesOk, NV } from "../notes/notes.js";
import { SETUP_DONE } from "./setup.js";
import { clearedId } from "../channels/clear.js";
import { askStrip } from "./strip.js";
import { deviceName } from "./devices.js";

// ---------- encrypted backup: keys and chats as one locked file ----------
// Settings → Devices & Data → Encrypted backup. The file holds what this browser keeps for you (identity, server list and
// keys, DM keys, friends, drafts, settings) and the text of every chat you can read. What's in it can be used by whoever
// opens it, for good, so making one is never quiet: every device signed in to the account shows a red strip that the
// Hive was exported, until it's answered there, and Settings keeps the list. The note about it is saved BEFORE the file
// is handed out: no note, no file.
//
// The file: "HIVEBACKUP1" | salt (16) | rounds (4, big endian) | iv (12) | AES-GCM(gzip(JSON)), all in front of the
// ciphertext is its AAD. Key: PBKDF2-SHA256(password, salt, rounds). JSON: {v: 1, at, name, uid, acct, keys: {store key:
// value}, chats: [{id, where, ch, dm, m: [{at, n, s, t, f, re}]}], notes: [{at, t}]}
//
// Not in it: the sign-in and the account's vault key, the AI key, plugins, unsent messages waiting to go out, view-once
// and disappearing messages, files (their names are), hidden notes.
const BK_MAGIC = "HIVEBACKUP1", BK_HEAD = BK_MAGIC.length + 32, BK_ROUNDS = 600000, BK_MAX = 400e6, BK_PAGES = 500;
const BK_SKIP = /^hive-(session|session-user|vault-key|devices|exports|settings-of|ai|ai-moved|outbox|joins|kdf2|guest.*|demo.*|reset-.*|setup-.*|plugin.*|knock-.*|invite-ask.*|push.*)$/;
const EXP_KEY = "hive-exports", EXP_ACC = "exports"; // {acct, list: [{at, dev}], ok: [at]}: the exports I know of, and those answered here
const EXP = { tried: 0 };

async function bkKey(pw, salt, rounds, use) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(pw).normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, [use]);
}
const bkPipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
async function bkSeal(obj, pw) {
  const head = new Uint8Array(BK_HEAD), at = BK_MAGIC.length;
  head.set(enc.encode(BK_MAGIC));
  crypto.getRandomValues(head.subarray(at, at + 16));
  new DataView(head.buffer).setUint32(at + 16, BK_ROUNDS);
  crypto.getRandomValues(head.subarray(at + 20));
  const key = await bkKey(pw, head.slice(at, at + 16), BK_ROUNDS, "encrypt");
  const zip = await bkPipe(enc.encode(JSON.stringify(obj)), new CompressionStream("gzip"));
  return new Blob([head, await crypto.subtle.encrypt({ name: "AES-GCM", iv: head.slice(at + 20), additionalData: head }, key, zip)], { type: "application/octet-stream" });
}
const bkIs = (b) => b.length > BK_HEAD + 16 && new TextDecoder().decode(b.subarray(0, BK_MAGIC.length)) === BK_MAGIC;
async function bkOpen(b, pw) {
  const head = b.slice(0, BK_HEAD), at = BK_MAGIC.length, rounds = new DataView(head.buffer).getUint32(at + 16);
  if (rounds < 100000 || rounds > 10e6) throw new Error("This backup file is damaged.");
  const key = await bkKey(pw, head.slice(at, at + 16), rounds, "decrypt");
  let zip;
  try { zip = await crypto.subtle.decrypt({ name: "AES-GCM", iv: head.slice(at + 20), additionalData: head }, key, b.subarray(BK_HEAD)); }
  catch { throw new Error("Wrong password, or the file is damaged."); }
  const o = JSON.parse(new TextDecoder().decode(await bkPipe(zip, new DecompressionStream("gzip"))));
  if (!o || o.v !== 1 || !o.keys || typeof o.keys !== "object" || !Array.isArray(o.chats)) throw new Error("This backup is from a newer Hive. Reload the page and try again.");
  return o;
}

// --- making one
// every older page of a room (go: whether to carry on)
async function bkOlder(s, room, box, id, go) {
  for (let i = 0; box.more && box[id] != null && go() && i < BK_PAGES; i++) {
    const was = box[id], rows = await s.conn.history(room, { beforeId: was });
    box.more = rows.length >= HISTORY;
    if (id === "tFirstId") trackThreadIds(box, rows);
    await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
    if (box[id] === was) break;
  }
  return !box.more; // the whole of it
}
async function bkChats(say, go) {
  const out = [], bad = [], todo = [];
  for (const s of S.servers.values()) for (const id of s.chOrder) if (s.channels.has(id) && canSee(s, id)) todo.push([s, id]);
  const pack = (s, chId, box) => box.rows.filter((m) => !m.deleted && !m.local && !m.vo && !(m.vf && m.vf.length) && !m.exp && !clearedId(s, chId, m.id))
    .map((m) => ({ at: m.at, n: m.n, s: m.s, t: m.t || (m.files && m.files.length ? "" : snippet(m, 500)), ...(m.files && m.files.length ? { f: m.files.map((f) => clean(f.name, 120)) } : {}) }));
  let n = 0;
  for (const [s, chId] of todo) {
    if (!go()) return null;
    const c = s.channels.get(chId), box = boxFor(s, chId), where = s.dm ? dmTitle(s) : s.name;
    say(`Reading ${s.dm ? where : `#${c.name} in ${where}`} (${n + 1} of ${todo.length})`, n++ / todo.length);
    try {
      if (!box.loaded) await loadChannel(s, chId);
      if (!box.loaded || !(await bkOlder(s, c.room, box, "firstId", go))) bad.push(s.dm ? where : `#${c.name} in ${where}`);
      out.push({ id: s.id, where, ch: s.dm ? "" : c.name, dm: !!s.dm, m: pack(s, chId, box) });
      for (const t of threadsIn(s, chId)) {
        if (!go()) return null;
        await loadThread(s, t);
        if (!t.box.loaded || !(await bkOlder(s, t.room, t.box, "tFirstId", go))) bad.push(`${t.name} in ${where}`);
        out.push({ id: s.id, where, ch: (s.dm ? "" : c.name + " › ") + t.name, dm: !!s.dm, m: pack(s, chId, t.box) });
      }
    } catch (e) { console.error(e); bad.push(s.dm ? where : `#${c.name} in ${where}`); }
  }
  return { chats: out.filter((c) => c.m.length), bad };
}
function bkKeys() {
  const keys = {};
  for (const k of usLocalKeys()) if (!BK_SKIP.test(k)) keys[k] = store.get(k);
  return keys;
}
// the window: what goes in it and what that means, a password for the file, the work, and what is out there now
export function backupFlow() {
  let live = true, chats = true, stage = ""; // stage: "work" while it is being made, "told" once the account may know of it
  const pw = fmField({ id: "bkPw", label: "Password for this file", type: "password", max: 200, autocomplete: "new-password", hint: "Nobody can open the file without it, you included. A few random words work well.", check: (v) => pwWeak(account.user, v) });
  const pw2 = fmField({ id: "bkPw2", label: "The same password again", type: "password", max: 200, autocomplete: "new-password", check: (v) => (v === pw.value ? "" : "The two passwords don't match.") });
  const bar = fmProgress({ label: "Making your backup" }), cancel = { label: "Cancel", close: true };
  const what = fmPick({ title: "What goes in it", more: "Never in it: pictures and other files (their names are), view-once and disappearing messages, " + (NV.hk ? "hidden notes, " : "") + "your account's sign-in, AI keys and plugins.", value: "all", // (hidden notes are only named while they are open)
    options: [["all", "Keys and chats", "Also the text of all your chats, to read from the file itself.", "chat"], ["keys", "Only the keys", `They open your chats again, as long as this Hive exists. ${notesOk() ? "Your Notes to self and unsent drafts" : "Your unsent drafts"} are in it too.`, "key"]], set: (v) => { chats = v === "all"; } });
  const first = (dir = 0) => ({ title: "Back up your keys and chats", sub: "One file with your whole Hive, locked with a password.", icon: "archive", tone: "danger", step: [1, 3], back: null, dir,
    body: [fmNote({ tone: "bad", icon: "warn", title: "This takes your whole Hive out of Hive", text: "Whoever has the file and its password can read everything in it and write as you, and that can't be taken back." + (account.token ? " All your devices will show that you exported it." : "") }), what],
    acts: [cancel, { label: "Next", primary: true, danger: false, keep: true, run: () => { w.set(second(1)); } }] });
  const second = (dir) => ({ title: "Pick a password for the file", sub: "Not your Hive password: one of its own.", icon: "key", tone: "", step: [2, 3], back: () => w.set(first(-1)), dir, body: [pw, pw2],
    acts: [cancel, { label: "Make the backup", primary: true, danger: true, keep: true, run: () => (pw.ok() && pw2.ok() ? make().then(() => false) : false) }] });
  // (the window says itself what became of it: the button's own "Done" isn't true for one that was stopped or failed)
  const make = async () => {
    stage = "work";
    w.set({ title: "Making your backup", sub: "Leave this window open until it's done.", icon: "archive", tone: "", step: [3, 3], back: null, dir: 1, body: bar, acts: [{ label: "Stop", close: true }] });
    bar.set(null, "Getting ready");
    let file = null, res = { chats: [], bad: [] }, notes = [];
    const go = () => live;
    try {
      if (DM.ready) await dmkSync(); // the newest DM keys first
      if (chats) res = await bkChats((t, part) => bar.set(part * 0.9, t), go);
      if (!live) return;
      if (notesOk()) { bar.set(0.92, "Reading your notes"); await notesLoad(); notes = noteList(false).map((r) => ({ at: r.at, t: r.t })); if (NV.st === "error") res.bad.push("Notes to self"); }
      bar.set(0.95, "Locking the file");
      const at = Date.now();
      file = await bkSeal({ v: 1, at, name: S.name, uid: ID.uid, acct: account.user, keys: bkKeys(), chats: res.chats, notes }, pw.value);
      if (!live) return;
      // first the note, then the file. Too late to stop it now: every device may already say that there is one
      stage = "told";
      if (account.token) bar.set(0.98, "Telling your devices");
      w.set({ acts: [{ label: "Stop", close: true, off: "Too late to stop it" }] });
      await exportNoted(at);
    } catch (e) {
      console.error(e);
      if (live) { w.set(second(-1)); w.say(fbText(e, "Not made")); } else if (stage === "told") toast(fbText(e, "No backup was made"));
      stage = "";
      return;
    }
    stage = "";
    const a = mkEl("a", { href: URL.createObjectURL(file), download: `hive-${new Date().toISOString().slice(0, 10)}.hivebackup` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    exportBar();
    if (!live) { exportedBox(file.size, res); return; }
    w.el.classList.add("dlg-loud");
    w.set({ ...exportedLook(file.size, res), step: null, dir: 1 });
    const ok = $("dlgBackupOk"); if (ok) ok.focus();
  };
  const w = dialogBox({ id: "dlgBackup", size: "md", guard: true, ...first(), onclose: () => { live = false; if (stage === "work") toast("Stopped. No backup was made"); usRefresh(); } });
}
// right after: what's out there now
function exportedLook(size, res) {
  const n = res.chats.reduce((k, c) => k + c.m.length, 0);
  return { title: "YOUR HIVE HAS BEEN EXPORTED", icon: "warn", tone: "danger", sub: `A ${fmtSize(size)} file with your keys${n ? ` and ${n.toLocaleString()} message${n === 1 ? "" : "s"}` : ""} is now outside Hive, in this device's downloads.`,
    body: [
      fmPoints([
        { icon: "key", tone: "bad", title: "Whoever gets the file and its password is you", text: "They can read all of it and write as you. Changing your Hive password doesn't undo that." },
        { icon: "lock", tone: "bad", title: "Keep it where only you can get to it", text: "Not next to its password. Delete the copies you don't need." },
        account.token && { icon: "bell", title: "All your devices say so", text: "Every device signed in to your account shows that this happened." }]),
      res.bad.length > 0 && fmNote({ tone: "warn", title: "It isn't complete", text: `Couldn't be read to the start: ${res.bad.slice(0, 6).join(", ")}${res.bad.length > 6 ? ` and ${res.bad.length - 6} more` : ""}.` })],
    acts: [{ label: "I understand", primary: true, danger: true }] };
}
const exportedBox = (size, res) => dialogBox({ id: "dlgBackup", size: "md", cls: "dlg-loud", focus: "ok", ...exportedLook(size, res) });

// --- "your Hive was exported": on this device, and on every device of the account
const expNorm = (l) => (Array.isArray(l) ? l : []).filter((x) => x && Number.isFinite(x.at)).map((x) => ({ at: x.at, dev: clean(x.dev, 60) }));
const expMerge = (a, b) => [...new Map([...a, ...b].map((x) => [x.at, x])).values()].sort((x, y) => x.at - y.at).slice(-50);
function expLoad() {
  const k = store.json(EXP_KEY, null) || {};
  if (k.acct && account.user && k.acct !== account.user) return { list: [], ok: [] }; // another account's
  return { list: expNorm(k.list), ok: Array.isArray(k.ok) ? k.ok : [] };
}
const expSave = (k) => store.set(EXP_KEY, JSON.stringify({ acct: account.user, list: k.list, ok: k.ok.slice(-60) }));
const expAccount = async (token) => { const b = await accountRpc("hive_get", { p_token: token, p_key: EXP_ACC }); return expNorm(((b && await idVault.unseal(EXP_ACC, b)) || {}).list); };
// throws when the account can't be told
async function exportNoted(at) {
  const k = expLoad(), token = account.token;
  k.list = expMerge(k.list, [{ at, dev: deviceName() }]);
  if (token && idVault.key) {
    k.list = expMerge(k.list, await expAccount(token));
    await accountRpc("hive_set", { p_token: token, p_key: EXP_ACC, p_value: await idVault.seal(EXP_ACC, { v: 1, list: k.list }) });
  }
  expSave(k);
}
async function exportsCheck() {
  if (Date.now() - EXP.tried > 10 * 60000 && account.token && idVault.key) {
    EXP.tried = Date.now();
    try {
      const token = account.token, acc = await expAccount(token), k = expLoad(), had = k.list.length;
      if (token !== account.token) return;
      k.list = expMerge(k.list, acc);
      if (k.list.length !== had) expSave(k);
    } catch (e) { console.error(e); }
  }
  exportBar();
}
export function exportsStart() {
  exportsCheck();
  addEventListener("focus", () => exportsCheck());
  setInterval(() => exportsCheck(), 15 * 60000);
}
function exportBar() {
  const k = expLoad(), x = k.list.filter((e) => !k.ok.includes(e.at)).pop();
  const done = () => { const now = expLoad(); now.ok = now.list.map((e) => e.at); expSave(now); exportBar(); };
  askStrip("exportBar", x && { tone: "bad", icon: "warn", title: "YOUR HIVE HAS BEEN EXPORTED.", text: `A file with your keys and chats was made on ${x.dev || "one of your devices"}, ${whenText(x.at)}. Whoever opens it can read everything and write as you.`,
    acts: [{ label: "That was me", run: done }, { label: "It wasn't me", run: () => { exportStolen(done); } }] });
}
async function exportStolen(done) {
  if (!(await confirmBox({ title: "Someone took a copy of your Hive", ok: account.token ? "Change password…" : "I'll do that", icon: "alert", tone: "danger", danger: false, size: "md", text: "Your keys are in that file, and a new password alone doesn't change them. Do all of this:",
    extra: () => fmPoints([
      account.token && { icon: "key", title: "1. Change your password", text: "That signs your other devices out." },
      { icon: "users", title: `${account.token ? 2 : 1}. Tell the people in your servers`, text: "An admin can remove your old self and change a protected server's key." },
      { icon: "user-plus", title: `${account.token ? 3 : 2}. Make a new account`, text: "And join your servers again from there." },
      { icon: "block", title: `${account.token ? 4 : 3}. Don't trust new messages from your old one`, text: "Tell your friends the same." }]) }))) return;
  done();
  if (account.token) accountDialog("change");
}

// --- opening one
export function backupPick() {
  const f = mkEl("input", { type: "file", accept: ".hivebackup", hidden: true });
  f.onchange = () => { const x = f.files && f.files[0]; f.remove(); if (x) backupOpen(x); };
  document.body.append(f);
  f.click();
}
async function backupOpen(f) {
  if (f.size > BK_MAX) return toast("That file is too big for a Hive backup");
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (!bkIs(bytes)) return toast("That isn't a Hive backup file");
  const pw = fmField({ id: "bkOpenPw", label: "Its password", type: "password", max: 200, autocomplete: "off", hint: "The one this file got when it was made." });
  const w = dialogBox({ id: "dlgBackup", size: "sm", title: "Open a backup", icon: "unlock", sub: clean(f.name, 80), body: pw,
    acts: [{ label: "Cancel", close: true }, { label: "Open", primary: true, keep: true, fb: { busy: "Opening…", done: "Open", fail: "Not opened" }, run: async () => { const o = await bkOpen(bytes, pw.value); setTimeout(() => backupInside(o)); } }] });
  return w;
}
// what is in it, and what to do with it
function backupInside(o) {
  const chats = o.chats.filter((c) => c && Array.isArray(c.m)), n = chats.reduce((k, c) => k + c.m.length, 0), notes = (Array.isArray(o.notes) ? o.notes : []).length;
  let servers = [];
  try { servers = JSON.parse(o.keys["hive-servers"] || "[]"); } catch {}
  dialogBox({ id: "dlgBackup", size: "md", icon: "archive", title: "Backup of " + (clean(o.name, 40) || "a Hive without a name"), sub: `Made ${whenText(o.at)}.`, body: [
    fmFacts([o.acct && { icon: "user", label: "Account", value: "@" + clean(o.acct, 24) }, { icon: "home", label: "Servers", value: String(Array.isArray(servers) ? servers.length : 0) },
      { icon: "chat", label: "Messages", value: n ? `${n.toLocaleString()} in ${chats.length} chat${chats.length === 1 ? "" : "s"}` : "None" }, notes > 0 && { icon: "edit", label: "Notes to self", value: notes.toLocaleString() }]),
    fmGroup({ foot: "Restoring doesn't bring back a deleted account, or messages that are gone from the database. Those you can read here." }, fmRow({ title: "Read the chats", icon: "chat", desc: "From the file: nothing goes online.", off: !n && !notes ? "Only the keys are in this one." : "", go: () => backupRead(o) }),
      fmRow({ title: "Restore on this device…", icon: "upload", desc: "Puts its identity, servers and settings in place of the ones in this browser.", go: () => { backupRestore(o); } }))] });
}
async function backupRestore(o) {
  const has = !!store.get("hive-identity") && (S.servers.size > 0 || !!account.token);
  if (!(await confirmBox({ title: "Restore this backup?", ok: "Restore", danger: has, run: account.token ? signOutRun(() => true) : null, fb: { busy: "Signing out…", done: "Signed out", fail: "Not restored" }, text: "The page reloads afterwards. If you have a Hive account, sign in again then.",
    extra: () => has && fmNote({ tone: "bad", title: "It takes the place of what is here now", text: account.token && idVault.key ? "You're signed out too. Signing in again brings back what you have here now." : "What is here now is gone, unless you back it up first." }) }))) return;
  await pushOff();
  for (const k of usLocalKeys()) if (!/^hive-(reset-|demo|kdf2)/.test(k)) store.del(k); // (which resets this browser knows of stays: an older backup isn't from before the last one)
  try { if (window.indexedDB && !DEMO_USER) indexedDB.deleteDatabase("hive-meta"); } catch {}
  for (const [k, v] of Object.entries(o.keys)) if (/^hive-[\w-]/.test(k) && typeof v === "string" && !BK_SKIP.test(k)) store.set(k, v);
  const back = store.json("hive-servers", []); // joined now, not then: one that I left since the backup takes me back in (rosterLeft)
  if (Array.isArray(back)) store.set("hive-servers", JSON.stringify(back.map((x) => ({ ...x, at: Date.now() }))));
  const id = store.json("hive-identity", null);
  if (id && id.acct) { delete id.acct; store.set("hive-identity", JSON.stringify(id)); } // no account has it here yet: the next sign-in decides
  store.set(SETUP_DONE, "1");
  store.frozen = true; // nothing this tab still has in memory is written over it
  location.reload();
}
// the chats in a backup, read from the file: nothing goes online. Left the chats (a search looks through all of them),
// right the one that is open, newest at the bottom
const BK_PAGE = 200;
function backupRead(o) {
  const str = (x, n) => (typeof x === "string" ? x : "").slice(0, n);
  const chats = [...o.chats, ...((o.notes || []).length ? [{ where: "Notes to self", ch: "", dm: true, m: o.notes, note: true }] : [])].filter((c) => c && Array.isArray(c.m) && c.m.length)
    .map((c) => ({ dm: !!c.dm, note: !!c.note, where: str(c.where, 100) || "Without a name", ch: str(c.ch, 200), m: c.m }));
  for (const c of chats) { c.name = c.ch ? "#" + c.ch : c.where; c.g = c.note ? "Notes" : c.dm ? "Direct messages" : c.where; }
  const order = [...new Set(chats.map((c) => (c.dm ? "" : c.where)))]; // the servers as they come, then direct messages, then notes
  chats.sort((a, b) => a.dm - b.dm || a.note - b.note || (a.dm ? 0 : order.indexOf(a.where) - order.indexOf(b.where)));
  let on = chats[0], q = "", from = 0, tm = 0;
  const hits = (c) => (q ? c.m.filter((m) => str(m.t, 1e5).toLowerCase().includes(q) || str(m.n, 100).toLowerCase().includes(q)) : c.m);
  const side = mkEl("div", { class: "bk-side" }), log = mkEl("div", { class: "bk-log", tabindex: "0", role: "log", "aria-label": "Messages" }), head = mkEl("div", { class: "bk-head" });
  const words = (t) => { // the found words marked, as text
    if (!q) return [t];
    const out = [], low = t.toLowerCase();
    for (let i = 0; ;) { const j = low.indexOf(q, i); if (j < 0) { out.push(t.slice(i)); return out; } out.push(t.slice(i, j), mkEl("mark", {}, t.slice(j, j + q.length))); i = j + q.length; }
  };
  const line = (m) => mkEl("div", { class: "bk-msg" }, mkEl("div", { class: "bk-msg-h" }, m.n && mkEl("b", {}, str(m.n, 100)), mkEl("time", {}, fmtTime(new Date(m.at)))),
    m.t && mkEl("p", {}, words(str(m.t, 1e5))), (Array.isArray(m.f) ? m.f : []).map((f) => mkEl("p", { class: "bk-file" }, icon("file"), " ", str(f, 200))));
  const page = () => {
    const l = hits(on), to = from;
    from = Math.max(0, to - BK_PAGE);
    const out = from ? [fmBtn({ label: "Show older", small: true, cls: "bk-more", run: () => { const h = log.scrollHeight; const b = log.querySelector(".bk-more"); if (b) b.remove(); page(); log.scrollTop += log.scrollHeight - h; } })] : [];
    let day = "";
    for (const m of l.slice(from, to)) { const d = dayValue(new Date(m.at)); if (d !== day) out.push(mkEl("div", { class: "bk-day" }, mkEl("span", {}, dayText(day = d)))); out.push(line(m)); }
    log.prepend(...out);
  };
  const count = () => { const n = hits(on).length; return `${on.dm ? "" : on.where + " · "}${n.toLocaleString()} ${q ? "found" : n === 1 ? "message" : "messages"}`; };
  const show = () => {
    const l = hits(on);
    head.replaceChildren(mkEl("b", {}, on.name), mkEl("span", {}, count()));
    log.replaceChildren(); from = l.length;
    if (l.length) page(); else log.append(lsEmpty({ small: true, icon: "search", text: "Nothing in this chat." }));
    log.scrollTop = log.scrollHeight;
  };
  // a phone has room for one of the two: the chat that is open has its name on top of the window, and ← leads back to all
  const all = { title: "Chats in this backup", sub: `${clean(o.name, 40) || "Without a name"}, ${whenText(o.at)}. Read from the file: nothing goes online.`, icon: "archive", back: () => backupInside(o) };
  let alone = false;
  const one = (yes) => {
    w.el.classList.toggle("bk-open", yes);
    if (!alone && !matchMedia("(max-width: 680px)").matches) return;
    w.set((alone = yes) ? { title: on.name, sub: count(), icon: null, back: () => one(false) } : all);
    const to = yes ? w.el.querySelector(".dlg-back") : side.querySelector(".ls-row.on button");
    if (to) to.focus({ preventScroll: true });
  };
  const row = (c, n) => lsRow({ icon: c.note ? "edit" : c.dm ? "chat" : "hash", title: c.ch || c.where, on: c === on, value: n.toLocaleString(), run: () => { on = c; draw(); one(true); show(); } }); // (shown first: only what is on screen can be scrolled to its end)
  const list = mkEl("div", { class: "bk-chats" });
  const draw = () => {
    const all = chats.map((c) => [c, hits(c).length]).filter(([c, n]) => n || (q && c.name.toLowerCase().includes(q))), out = [];
    let was = null;
    for (const [c, n] of all) { if (c.g !== was) out.push(mkEl("div", { class: "ls-og" }, was = c.g)); out.push(row(c, n)); }
    list.replaceChildren(...(out.length ? out : [lsEmpty({ small: true, icon: "search", text: "Nothing found." })]));
    if (q && all.length && !all.some(([c]) => c === on)) { on = all[0][0]; return draw(); }
  };
  side.append(lsFind({ label: "Search all chats", input: (v) => { clearTimeout(tm); tm = setTimeout(() => { q = v.trim().toLowerCase(); draw(); show(); }, 150); } }), list);
  const w = dialogBox({ id: "dlgBackup", size: "xl", cls: "bk-read", ...all, focus: "none",
    body: mkEl("div", { class: "bk-cols" }, side, mkEl("div", { class: "bk-main" }, head, log)) });
  draw(); show();
}

// --- the part of Settings → Devices & Data
export function backupPart() {
  const k = expLoad();
  return [fmGroup({ title: "Encrypted backup", desc: "Your whole Hive in one file, locked with a password.", more: "In it: your identity, servers and their keys, friends, private nicknames and notes, drafts, settings and, if you like, the text of every chat you can read. Not in it: pictures and other files, view-once and disappearing messages, your sign-in, AI keys and plugins." },
    fmRow({ title: "Back up your keys and chats", icon: "archive", desc: "Anyone with the file and its password can act as you.", ctl: fmBtn({ label: "Back up…", run: () => { backupFlow(); } }) }),
    fmRow({ title: "Open a backup", icon: "unlock", desc: "Restore it here, or only read its chats.", ctl: fmBtn({ label: "Choose a file…", aria: "Open a backup: choose a file", run: () => { backupPick(); } }) })),
  k.list.length > 0 && fmGroup({ title: `Exported ${k.list.length === 1 ? "once" : k.list.length + " times"}`, bare: true, level: 3, desc: "Copies of your Hive may still exist. Delete the ones you don't need." },
    lsList({ label: "Backups that were made", few: 3, rows: [...k.list].reverse().map((x) => ({ icon: "warn", tone: "bad", title: x.dev || "A device without a name", sub: `Made ${whenText(x.at)}` })) }))].filter(Boolean);
}
