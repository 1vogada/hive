import { clean, enc } from "../shared/basics.js";
import { $, HISTORY } from "../core/constants.js";
import { DEMO_USER, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { account, accountRpc } from "./accounts.js";
import { idVault } from "./vault.js";
import { accountDialog, pwWeak, signOut } from "./server-list.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { mkEl } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { pushOff } from "../chat/push.js";
import { fmtSize, snippet } from "../chat/files.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { loadThread, threadsIn, trackThreadIds } from "../threads/rules.js";
import { cfDialog } from "../settings/prefs.js";
import { usBtn, usH, usRow } from "../settings/page.js";
import { usLocalKeys } from "../settings/tab-account.js";
import { fmtWhen } from "../chat/side-panels.js";
import { DM } from "../dm/friends.js";
import { dmkSync } from "../dm/turns.js";
import { dmTitle } from "../dm/names.js";
import { noteList, notesLoad, notesOk } from "../notes/notes.js";
import { SETUP_DONE } from "./setup.js";
import { clearedId } from "../channels/clear.js";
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
    say(`Reading your chats: ${n++} of ${todo.length}`);
    const c = s.channels.get(chId), box = boxFor(s, chId), where = s.dm ? dmTitle(s) : s.name;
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
function backupFlow() {
  const dlg = cfDialog("dlgBackup");
  let live = true;
  const field = (label) => { const i = mkEl("input", { type: "password", autocomplete: "new-password", maxLength: 200 }); return { i, el: mkEl("label", { class: "acc-field" }, mkEl("span", { text: label }), i) }; };
  const pw = field("Password for this file"), pw2 = field("Password again");
  const chats = mkEl("input", { type: "checkbox", id: "bkChats", checked: true });
  const say = mkEl("p", { class: "muted small", role: "status" });
  const ok = mkEl("button", { type: "submit", class: "danger-fill", text: "Make the backup" });
  const shut = () => { live = false; if (dlg.open) dlg.close(); };
  const form = mkEl("form", { noValidate: true }, mkEl("h3", { text: "Back up your keys and chats" }),
    mkEl("div", { class: "exported-box" }, mkEl("b", { text: "This takes your whole Hive out of Hive." }),
      mkEl("p", { text: "Whoever has the file and its password can read everything in it and write as you, and that can't be taken back." + (account.token ? " All your devices will show that you exported it." : "") })),
    pw.el, pw2.el,
    mkEl("label", { class: "check", for: "bkChats" }, chats, mkEl("span", { text: "Put the text of all my chats in it too. Without it: only the keys, which open the chats again as long as this Hive's database is there." })),
    mkEl("p", { class: "muted small", text: "Nobody can open the file without the password, you included. Pictures and other files, view-once and disappearing messages aren't in it." }),
    say, mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: shut }), ok));
  dlg.oncancel = () => { live = false; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    let file = null, res = null;
    const worked = await withFeedback(ok, async () => {
      const weak = pwWeak(account.user, pw.i.value);
      if (weak) throw quietError(weak);
      if (pw.i.value !== pw2.i.value) throw quietError("the two passwords don't match");
      const go = () => live;
      if (DM.ready) await dmkSync(); // the newest DM keys first
      res = chats.checked ? await bkChats((t) => { say.textContent = t; }, go) : { chats: [], bad: [] };
      if (!live) return;
      let notes = [];
      if (notesOk()) { say.textContent = "Reading your notes"; await notesLoad(); notes = noteList(false).map((r) => ({ at: r.at, t: r.t })); }
      say.textContent = "Locking the file";
      const at = Date.now();
      file = await bkSeal({ v: 1, at, name: S.name, uid: ID.uid, acct: account.user, keys: bkKeys(), chats: res.chats, notes }, pw.i.value);
      if (!live) return;
      await exportNoted(at); // first the note, then the file
    }, { busy: "Making it…", done: "Made", fail: "Not made" });
    say.textContent = "";
    if (!worked || !live || !file) return;
    const a = mkEl("a", { href: URL.createObjectURL(file), download: `hive-${new Date().toISOString().slice(0, 10)}.hivebackup` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    shut();
    exportBar();
    exportedBox(file.size, res);
  };
  dlg.append(form);
  dlg.showModal();
  pw.i.focus();
}
// right after: what's out there now
function exportedBox(size, res) {
  const dlg = cfDialog("dlgBackup"), n = res.chats.reduce((k, c) => k + c.m.length, 0);
  const ok = mkEl("button", { type: "button", class: "danger-fill", text: "I understand", onclick: () => dlg.close() });
  dlg.append(mkEl("div", { class: "exported-box big" }, mkEl("b", { text: "⚠ YOUR HIVE HAS BEEN EXPORTED" }),
      mkEl("p", { text: `A ${fmtSize(size)} file with your keys${n ? ` and ${n.toLocaleString()} message${n === 1 ? "" : "s"}` : ""} is now outside Hive, in this device's downloads.` })),
    mkEl("ul", { class: "us-list" }, mkEl("li", { text: "Whoever gets the file and its password can read all of it and write as you. Changing your Hive password doesn't undo that." }),
      mkEl("li", { text: "Keep it somewhere only you can get to, and don't keep the password next to it. Delete copies you don't need." }),
      account.token ? mkEl("li", { text: "Every device signed in to your account shows that this happened." }) : null,
      res.bad.length ? mkEl("li", { class: "warn-text", text: `Not complete, couldn't be read to the start: ${res.bad.slice(0, 6).join(", ")}${res.bad.length > 6 ? ` and ${res.bad.length - 6} more` : ""}.` }) : null),
    mkEl("div", { class: "row end" }, ok));
  dlg.showModal();
  ok.focus();
}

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
  let bar = $("exportBar");
  const k = expLoad(), x = k.list.filter((e) => !k.ok.includes(e.at)).pop();
  if (!x) { if (bar) bar.remove(); return; }
  if (!bar) { bar = mkEl("div", { id: "exportBar", class: "banner exported", role: "alert" }); $("demo").after(bar); }
  const done = () => { const now = expLoad(); now.ok = now.list.map((e) => e.at); expSave(now); exportBar(); };
  bar.replaceChildren(mkEl("span", {}, mkEl("b", { text: "⚠ YOUR HIVE HAS BEEN EXPORTED. " }),
      `A file with your keys and chats was made on ${x.dev || "one of your devices"}, ${fmtWhen(x.at)}. Whoever opens it can read everything and write as you.`),
    usBtn("That was me", done), usBtn("It wasn't me", async () => {
      if (await confirmBox({ title: "Someone took a copy of your Hive", ok: "Change password", danger: false,
        text: "Your keys are in that file, and a new password alone doesn't change them. 1: Change your password, which signs your other devices out. 2: Tell the people in your servers; an admin can remove your old self and change a protected server's key. 3: Make a new account, and join again from there. 4: Don't trust new messages from your old one." })) {
        done();
        if (account.token) accountDialog("change");
      }
    }));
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
  let o = null;
  const r = await ask({ title: "Open a backup", hint: "The password you gave this file when it was made.", ok: "Open", max: 200, password: true,
    run: async (pw) => { o = await bkOpen(bytes, pw); }, fb: { busy: "Opening…", done: "Open", fail: "Not opened" } });
  if (r === null || !o) return;
  const dlg = cfDialog("dlgBackup"), n = o.chats.reduce((k, c) => k + c.m.length, 0);
  let servers = [];
  try { servers = JSON.parse(o.keys["hive-servers"] || "[]"); } catch {}
  const row = (k, v) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: k }), mkEl("span", { text: v }));
  const read = mkEl("button", { type: "button", text: "Read the chats", onclick: () => { dlg.close(); backupRead(o); } });
  read.disabled = !n && !(o.notes || []).length;
  dlg.append(mkEl("h3", { text: "Backup of " + (clean(o.name, 40) || "a Hive without a name") }),
    mkEl("ul", { class: "us-kv" }, row("Made", new Date(o.at).toLocaleString()), row("Servers", String(Array.isArray(servers) ? servers.length : 0)), row("Messages", n.toLocaleString()), o.acct ? row("Account", clean(o.acct, 24)) : null),
    mkEl("p", { class: "muted small", text: "Restoring replaces the Hive on this device: its identity, servers and settings. It doesn't bring back a deleted account or messages that are gone from the database; those you can read here." }),
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Close", onclick: () => dlg.close() }), read,
      mkEl("button", { type: "button", class: "primary", text: "Restore on this device…", onclick: () => backupRestore(o) })));
  dlg.showModal();
}
async function backupRestore(o) {
  const has = !!store.get("hive-identity") && (S.servers.size > 0 || !!account.token);
  if (!(await confirmBox({ title: "Restore this backup?", ok: "Restore", danger: has,
    text: (has ? "The Hive on this device now is replaced: " + (account.token && idVault.key ? "you're signed out, and signing in again brings that one back. " : "it's gone unless you back it up first. ") : "")
      + "The page reloads afterwards. If you have a Hive account, sign in again then." }))) return;
  await pushOff();
  if (account.token) await signOut();
  for (const k of usLocalKeys()) if (!/^hive-(reset-|demo|kdf2)/.test(k)) store.del(k); // (which resets this browser knows of stays: an older backup isn't from before the last one)
  try { if (window.indexedDB && !DEMO_USER) indexedDB.deleteDatabase("hive-meta"); } catch {}
  for (const [k, v] of Object.entries(o.keys)) if (/^hive-[\w-]/.test(k) && typeof v === "string" && !BK_SKIP.test(k)) store.set(k, v);
  const id = store.json("hive-identity", null);
  if (id && id.acct) { delete id.acct; store.set("hive-identity", JSON.stringify(id)); } // no account has it here yet: the next sign-in decides
  store.set(SETUP_DONE, "1");
  store.frozen = true; // nothing this tab still has in memory is written over it
  location.reload();
}
// the chats in a backup, read from the file: nothing goes online
function backupRead(o) {
  const dlg = cfDialog("dlgBackup"), list = mkEl("div", { class: "bk-log", tabindex: "0" });
  const chats = [...o.chats, ...((o.notes || []).length ? [{ where: "Notes to self", ch: "", dm: true, m: o.notes }] : [])];
  const pick = mkEl("select", { "aria-label": "Chat" });
  for (const g of new Set(chats.map((c) => c.where + (c.dm ? "" : " ")))) { // (a DM and a server with one name stay apart)
    const own = chats.map((c, i) => [c, i]).filter(([c]) => c.where + (c.dm ? "" : " ") === g);
    pick.append(mkEl("optgroup", { label: g.trim() }, own.map(([c, i]) => mkEl("option", { value: String(i), text: (c.ch ? `#${c.ch} · ${g.trim()}` : g.trim()) + ` (${c.m.length.toLocaleString()})` }))));
  }
  let from = 0;
  const line = (m) => mkEl("div", { class: "bk-msg" }, mkEl("div", {}, m.n ? mkEl("b", { text: m.n }) : null, mkEl("span", { class: "muted small", text: new Date(m.at).toLocaleString() })),
    m.t ? mkEl("p", { text: m.t }) : null, (m.f || []).map((f) => mkEl("p", { class: "muted small", text: "File: " + f })));
  const more = usBtn("Show older", () => { const h = list.scrollHeight; older(); list.scrollTop += list.scrollHeight - h; });
  const older = () => {
    const c = chats[Number(pick.value)], to = from; from = Math.max(0, to - 200);
    more.remove();
    list.prepend(...(from ? [more] : []), ...c.m.slice(from, to).map(line));
  };
  const show = () => { list.textContent = ""; from = chats[Number(pick.value)].m.length; older(); list.scrollTop = list.scrollHeight; };
  pick.onchange = show;
  dlg.append(mkEl("h3", { text: "Chats in this backup" }), pick, list, mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() })));
  dlg.showModal();
  show();
}

// --- the section in Settings → Devices & Data
export function usBackup(el) {
  const k = expLoad();
  el.append(usH("Encrypted backup"),
    usRow({ title: "Back up your keys and chats", desc: "One file, locked with a password: your identity, servers and their keys, friends, settings and the text of your chats.", ctl: usBtn("Make a backup…", backupFlow, "primary") }),
    usRow({ title: "Open a backup", desc: "Restore it on this device, or only read the chats in it.", ctl: usBtn("Open…", backupPick) }));
  if (k.list.length) el.append(mkEl("div", { class: "exported-box" }, mkEl("b", { text: `⚠ Exported ${k.list.length === 1 ? "once" : k.list.length + " times"}` }),
    mkEl("p", { text: "Copies of your Hive may still exist: " + k.list.slice(-5).reverse().map((x) => `${fmtWhen(x.at)} on ${x.dev || "a device"}`).join("; ") + (k.list.length > 5 ? " and earlier" : "") + "." })));
}
