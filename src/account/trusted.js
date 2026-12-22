import { enc, MAX_FILE } from "../shared/basics.js";
import { hex, rand, store } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { fmMore, fmNote, fmPoints } from "../kit/form.js";
import { lsFind, lsList, lsRow, lsWait } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { account, accountRpc } from "./accounts.js";
import { fmtDate, memberAvatar } from "../server/settings-dialog.js";
import { fmtSize } from "../chat/files.js";
import { confirmBox } from "../ui/dialogs.js";

// ---- trusted accounts and Hive managers (setup-trusted.sql)
// A Hive manager (made only in the Supabase SQL editor) can mark accounts as trusted: Settings menu > Trusted accounts.
// Trusted accounts (managers too) get bigger limits, all enforced by the database: files up to BIG_FILE (in the
// "hive-big" bucket, one-time upload tickets from hive_big_ticket), more notes and saved settings, more username
// lookups. ACCF only decides what the app offers; without setup-trusted.sql everything stays false.
export const BIG_FILE = 50 * 1024 * 1024, BIG_BUCKET = "hive-big";
export const ACCF = { manager: false, trusted: false, tok: "" };
export const maxFile = () => (ACCF.trusted && account.token ? BIG_FILE : MAX_FILE);
export const fileCap = (f) => (f && f.b ? BIG_FILE : MAX_FILE);
// whether this many bytes (before encryption) have to go to the big bucket
export const needsBig = (n) => n > MAX_FILE - 64;
export async function accFlagsLoad() {
  const t = account.token;
  if (!t) return;
  try {
    const f = await accountRpc("hive_my_flags", { p_token: t });
    if (t !== account.token) return;
    ACCF.manager = !!(f && f.manager); ACCF.trusted = !!(f && f.trusted); ACCF.tok = t;
  } catch (e) { if (!/hive_my_flags|function/i.test(e.message || "")) console.warn("account flags:", e.message); } // no setup-trusted.sql: normal limits
}
// a path in the big files bucket: <folder>/<one-time ticket>-<random>. Throws when this account isn't trusted.
export async function bigPath(folder, n = 12) {
  if (!ACCF.trusted || !account.token) throw new Error(`Files can be ${fmtSize(MAX_FILE)} at most`);
  const r = await accountRpc("hive_big_ticket", { p_token: account.token });
  if (!r || !/^[0-9a-f]{32}$/.test(r.ticket || "")) throw new Error("Big file uploads aren't set up yet: run setup-trusted.sql in Supabase");
  return `${folder}/${r.ticket}-${rand(n)}`;
}
// Your menu → Account → Trusted accounts (managers only): find an account by the start of its username, give it trust or
// take it away. The empty search lists every trusted account and manager.
export function trustDialog() {
  const box = mkEl("div", { class: "trust-found" }, lsWait(3)), MANY = 200; // (hive_mgr_users gives 200 at most)
  let gen = 0, tm = 0;
  const row = (u) => {
    const el = lsRow({ id: u.username, title: u.username, pic: memberAvatar(u.username, u.username, "avatar sm"),
      badges: [u.manager ? { text: "Hive manager" } : u.trusted && { text: "Trusted", tone: "ok" }],
      sub: u.manager ? "Always trusted" : u.trusted ? `${u.by ? "By " + u.by : "Trusted"}${u.at ? " · " + fmtDate(u.at) : ""}` : "Normal limits",
      // the row stays where it is afterwards, so a wrong click can be put right
      acts: [!u.manager && (u.trusted ? { words: true, label: "Take away…", run: () => takeAway(u, el) } : { words: true, label: "Trust", icon: "check", run: () => give(u, true, el), fb: { busy: "Saving…", done: "Trusted" } })] });
    return el;
  };
  const give = async (u, on, el) => {
    const r = await accountRpc("hive_mgr_set_trusted", { p_token: account.token, p_username: u.username, p_on: on });
    // (after its button has said that it worked)
    setTimeout(() => {
      const to = row({ ...u, trusted: r.trusted, by: r.trusted ? account.user : null, at: r.trusted ? new Date().toISOString() : null }), had = el.contains(document.activeElement);
      el.replaceWith(to);
      if (had) to.querySelector("button").focus();
    }, on ? 900 : 0);
  };
  const takeAway = (u, el) => confirmBox({ title: `Take trust away from ${u.username}?`, text: `${u.username} goes back to the normal limits: files up to ${fmtSize(MAX_FILE)}, and fewer notes, saved settings and username lookups.`, ok: "Take away", icon: "shield", run: () => give(u, false, el), fb: { busy: "Saving…", done: "Taken away" } });
  const load = async () => {
    const g = ++gen, q = find.input.value.trim().toLowerCase();
    try {
      const rows = (await accountRpc("hive_mgr_users", { p_token: account.token, p_query: q })) || [];
      if (g !== gen) return;
      box.replaceChildren(...[lsList({ label: q ? "Accounts found" : "Trusted accounts", rows: rows.map(row), empty: q ? { icon: "search", title: `No account starts with “${q}”`, text: "It is the username they sign in with, not the name people see in chats." } : { icon: "shield", title: "No trusted accounts yet", text: "Find somebody by their username to trust them." } }),
        rows.length >= MANY && fmNote({ icon: "search", text: `These are the first ${MANY}. Type more of the name to find the others.` })].filter(Boolean));
    } catch (e) {
      if (g !== gen) return;
      console.error(e);
      box.replaceChildren(fmNote({ tone: "bad", icon: "alert", title: "The accounts couldn't be loaded", text: e.message, act: { label: "Try again", icon: "refresh", run: load } }));
    }
  };
  const find = lsFind({ label: "Start of a username", input: () => { clearTimeout(tm); tm = setTimeout(load, 250); } });
  find.input.maxLength = 24; find.input.setAttribute("autocapitalize", "none");
  dialogBox({ id: "dlgTrust", size: "md", title: "Trusted accounts", sub: "Bigger limits, for people you know won't abuse them.", icon: "shield", body: [find, box,
    fmMore({ label: "What trusted accounts get", icon: "info" }, fmPoints([
      { icon: "file", title: `Files up to ${fmtSize(BIG_FILE)}`, text: `Everyone else: ${fmtSize(MAX_FILE)}.` },
      { icon: "edit", title: "More notes to self and saved settings" },
      { icon: "search", title: "More username lookups", text: "For finding friends by their username." },
      { icon: "crown", title: "Hive managers always have it", text: "Managers are made in the database, not here." }]))] });
  load();
}
// Demo stand-in for setup-accounts.sql + setup-accounts-v2.sql with the same functions, messages
// and lockout rules. SHA-256 instead of bcrypt: only for trying the app out, never for real accounts.
export async function demoAccountRpc(fn, a) {
  await new Promise((r) => setTimeout(r, 120));
  const KEY = "hive-demo-accounts";
  const db = store.json(KEY, null) || {};
  db.users ||= {}; db.sessions ||= {}; db.data ||= {};
  const save = () => store.set(KEY, JSON.stringify(db));
  const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  const norm = (c) => String(c ?? "").replace(/[\s-]/g, "").toUpperCase();
  const pwHash = (n, p) => sha("pw:" + n + ":" + p);
  const codeHash = (n, c) => sha("rc:" + n + ":" + norm(c));
  const rcAuthHash = (n, x) => sha("rc2:" + n + ":" + String(x ?? "")); // v2: rc auth from the browser, as is
  const raise = (msg, code) => { const e = new Error(msg); if (code) e.code = code; throw e; };
  const checkPw = (p) => {
    if (typeof p !== "string" || [...p].length < 8) raise("The password needs at least 8 characters.");
    if (enc.encode(p).length > 72) raise("The password is too long (at most 72 bytes).");
  };
  const checkAuth = (x) => { if (typeof x !== "string" || !/^[0-9a-f]{64}$/.test(x)) raise("This needs the newest version of Hive. Please reload the page."); };
  const checkVault = (v) => { if (v != null && (typeof v !== "object" || Array.isArray(v) || JSON.stringify(v).length > 8192)) raise("Bad vault."); };
  const put = (n, k, v) => { if (v != null) (db.data[n] ||= {})[k] = v; };
  const kdfOf = (u) => u.kdf || 1;
  const newCode = () => {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i && i % 4 === 0 ? "-" : "") + A[x % 32]).join("");
  };
  const newToken = async (n) => {
    for (const [k, s] of Object.entries(db.sessions)) if (s.exp < Date.now()) delete db.sessions[k];
    const t = hex(crypto.getRandomValues(new Uint8Array(32)));
    db.sessions[await sha(t)] = { id: crypto.randomUUID(), u: n, at: Date.now(), exp: Date.now() + 90 * 864e5 };
    return t;
  };
  const sessionUser = async (t) => {
    if (typeof t !== "string" || !/^[0-9a-f]{64}$/.test(t)) return null;
    const s = db.sessions[await sha(t)];
    return s && s.exp > Date.now() && db.users[s.u] ? s.u : null;
  };
  const needUser = async (t) => (await sessionUser(t)) || raise("You are signed out. Please sign in again.", "28000");
  const lockedMsg = (u) => (u.locked_until > Date.now() ? `Too many wrong tries. This account is locked for ${Math.max(1, Math.ceil((u.locked_until - Date.now()) / 6e4))} more minute(s).` : null);
  const fail = (u, msg) => {
    u.failed = (u.failed || 0) + 1;
    if (u.failed >= 10) { u.failed = 0; u.locked_until = Date.now() + 15 * 6e4; msg = "Too many wrong tries. This account is locked for 15 minutes."; }
    save(); return { error: msg };
  };
  const checkKey = (k) => { if (typeof k !== "string" || !/^[a-z0-9_-]{1,40}$/.test(k)) raise("Bad key."); };
  const checkName = (n) => { if (!/^[a-z0-9_.-]{3,24}$/.test(n)) raise("Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore."); };
  const name = String(a.p_username ?? "").trim().toLowerCase();
  if (store.get("hive-demo-no-devices") && /^hive_(device|delete_account)/.test(fn)) raise("Not found", "PGRST202");
  switch (fn) {
    case "hive_signup": {
      checkName(name);
      checkPw(a.p_password);
      if (db.users[name]) raise("That username is taken.");
      const code = newCode();
      db.users[name] = { pass: await pwHash(name, a.p_password), rec: await codeHash(name, code), kdf: 1, failed: 0, locked_until: 0, at: Date.now() };
      const token = await newToken(name); save();
      return { token, recovery_code: code, username: name };
    }
    case "hive_login": {
      const u = db.users[name];
      if (!u) return { error: "Wrong username or password." };
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(name, String(a.p_password ?? ""))) return fail(u, "Wrong username or password.");
      u.failed = 0; u.locked_until = 0;
      const token = await newToken(name); save();
      return { token, username: name };
    }
    case "hive_recover": {
      checkPw(a.p_new_password);
      const u = db.users[name];
      if (!u) return { error: "Wrong username or recovery code." };
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.rec !== await codeHash(name, a.p_code)) return fail(u, "Wrong username or recovery code.");
      const code = newCode();
      Object.assign(u, { pass: await pwHash(name, a.p_new_password), rec: await codeHash(name, code), failed: 0, locked_until: 0 });
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === name) delete db.sessions[k];
      const token = await newToken(name); save();
      return { token, recovery_code: code, username: name };
    }
    case "hive_change_password": {
      const n = await needUser(a.p_token);
      checkPw(a.p_new);
      const u = db.users[n];
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_old ?? ""))) return fail(u, "The current password is wrong.");
      Object.assign(u, { pass: await pwHash(n, a.p_new), failed: 0, locked_until: 0 });
      const mine = await sha(a.p_token);
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === n && k !== mine) delete db.sessions[k];
      save(); return { ok: true };
    }
    // ---- setup-accounts-v2.sql
    case "hive_kdf": return db.users[name] ? kdfOf(db.users[name]) : 2;
    case "hive_signup_v2": {
      checkName(name);
      checkAuth(a.p_auth); checkAuth(a.p_rc_auth); checkVault(a.p_vault);
      if (db.users[name]) raise("That username is taken.");
      db.users[name] = { pass: await pwHash(name, a.p_auth), rec: await rcAuthHash(name, a.p_rc_auth), kdf: 2, failed: 0, locked_until: 0, at: Date.now() };
      put(name, "vault", a.p_vault);
      const token = await newToken(name); save();
      return { token, username: name };
    }
    case "hive_upgrade_kdf": {
      const n = await needUser(a.p_token);
      checkAuth(a.p_auth); checkAuth(a.p_rc_auth); checkVault(a.p_vault);
      const u = db.users[n];
      if (kdfOf(u) !== 1) raise("This account already uses the new sign-in.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_old_password ?? ""))) return fail(u, "The current password is wrong.");
      Object.assign(u, { pass: await pwHash(n, a.p_auth), rec: await rcAuthHash(n, a.p_rc_auth), kdf: 2, failed: 0, locked_until: 0 });
      put(n, "vault", a.p_vault);
      save(); return { ok: true };
    }
    case "hive_recover_vault": {
      const u = db.users[name];
      if (!u) return { error: "Wrong username or recovery code." };
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please reload the page and try again.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.rec !== await rcAuthHash(name, a.p_rc_auth)) return fail(u, "Wrong username or recovery code.");
      u.failed = 0; u.locked_until = 0; save();
      return { vault: db.data[name]?.vault ?? null };
    }
    case "hive_recover_v2": {
      checkAuth(a.p_new_auth); checkAuth(a.p_new_rc_auth); checkVault(a.p_vault);
      const u = db.users[name];
      if (!u) return { error: "Wrong username or recovery code." };
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please reload the page and try again.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.rec !== await rcAuthHash(name, a.p_rc_auth)) return fail(u, "Wrong username or recovery code.");
      Object.assign(u, { pass: await pwHash(name, a.p_new_auth), rec: await rcAuthHash(name, a.p_new_rc_auth), failed: 0, locked_until: 0 });
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === name) delete db.sessions[k];
      put(name, "vault", a.p_vault);
      const token = await newToken(name); save();
      return { token, username: name };
    }
    case "hive_change_auth": {
      const n = await needUser(a.p_token);
      checkAuth(a.p_new_auth); checkVault(a.p_vault);
      const u = db.users[n];
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please sign in again first.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_old_auth ?? ""))) return fail(u, "The current password is wrong.");
      Object.assign(u, { pass: await pwHash(n, a.p_new_auth), failed: 0, locked_until: 0 });
      const mine = await sha(a.p_token);
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === n && k !== mine) delete db.sessions[k];
      put(n, "vault", a.p_vault);
      save(); return { ok: true };
    }
    // ----
    case "hive_logout":
      if (typeof a.p_token === "string" && /^[0-9a-f]{64}$/.test(a.p_token)) { delete db.sessions[await sha(a.p_token)]; save(); }
      return null;
    // ---- setup-devices.sql (localStorage "hive-demo-no-devices" plays a database without it)
    case "hive_device_put": {
      await needUser(a.p_token); const s = db.sessions[await sha(a.p_token)];
      s.id ||= crypto.randomUUID(); s.seen = Date.now(); if (a.p_label) s.label = a.p_label;
      save(); return { id: s.id };
    }
    case "hive_devices": {
      const n = await needUser(a.p_token), mine = await sha(a.p_token);
      return Object.entries(db.sessions).filter(([, s]) => s.u === n && s.exp > Date.now() && s.id).sort((x, y) => y[1].at - x[1].at)
        .map(([k, s]) => ({ id: s.id, at: new Date(s.at).toISOString(), seen: s.seen ? new Date(s.seen).toISOString() : null, label: s.label || null, me: k === mine }));
    }
    case "hive_device_out": {
      const n = await needUser(a.p_token), mine = await sha(a.p_token);
      let c = 0;
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === n && k !== mine && (!a.p_id || s.id === a.p_id)) { delete db.sessions[k]; (db.outs ||= {})[k] = { at: new Date().toISOString(), wipe: a.p_wipe || null }; c++; }
      save(); return c;
    }
    case "hive_device_why": return (db.outs || {})[await sha(String(a.p_token))] || null;
    case "hive_delete_account": {
      const n = await needUser(a.p_token), u = db.users[n];
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please sign in again first.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_auth ?? ""))) return fail(u, "The password is wrong.");
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === n) delete db.sessions[k];
      delete db.users[n]; delete db.data[n]; if (db.notes) delete db.notes[n];
      save(); return { ok: true };
    }
    case "hive_whoami": { const n = await sessionUser(a.p_token); return n ? { username: n } : null; }
    // trusted accounts (setup-trusted.sql). Demo only: the first account made in this browser is a Hive manager.
    case "hive_my_flags": {
      const n = await sessionUser(a.p_token), u = n && db.users[n];
      return u ? { manager: !!u.manager || Object.keys(db.users)[0] === n, trusted: !!u.trusted || !!u.manager || Object.keys(db.users)[0] === n } : null;
    }
    case "hive_mgr_users": case "hive_mgr_set_trusted": {
      const n = await needUser(a.p_token), isMgr = (x) => !!db.users[x]?.manager || Object.keys(db.users)[0] === x;
      if (!isMgr(n)) raise("Only Hive managers can do that.", "42501");
      if (fn === "hive_mgr_users") {
        const q = String(a.p_query || "").trim().toLowerCase();
        return Object.keys(db.users).filter((x) => (q ? x.startsWith(q) : db.users[x].trusted || isMgr(x))).sort().slice(0, 200)
          .map((x) => ({ username: x, trusted: !!db.users[x].trusted, manager: isMgr(x), by: db.users[x].trusted_by || null, at: db.users[x].trusted_at || null }));
      }
      const t = String(a.p_username || "").trim().toLowerCase(), u = db.users[t];
      if (!u) raise(`There is no account called ${t}.`);
      if (isMgr(t)) raise(`${t} is a Hive manager, and managers are always trusted.`);
      Object.assign(u, { trusted: !!a.p_on, trusted_by: a.p_on ? n : null, trusted_at: a.p_on ? new Date().toISOString() : null }); save();
      return { username: t, trusted: !!a.p_on };
    }
    case "hive_big_ticket": {
      const n = await needUser(a.p_token), u = db.users[n];
      if (!(u.trusted || u.manager || Object.keys(db.users)[0] === n)) raise("Files over 10 MB are only for trusted accounts.", "42501");
      return { ticket: hex(crypto.getRandomValues(new Uint8Array(16))), max: BIG_FILE };
    }
    // Notes to self (setup-notes.sql)
    case "hive_notes_list": {
      const n = await needUser(a.p_token), all = Object.values((db.notes ||= {})[n] || {});
      const before = a.p_before ? Date.parse(a.p_before) : Infinity, lim = Math.min(Math.max(a.p_limit || 200, 1), 500);
      return all.filter((x) => Date.parse(x.at) < before).sort((x, y) => Date.parse(y.at) - Date.parse(x.at) || (x.id < y.id ? -1 : 1)).slice(0, lim);
    }
    case "hive_note_put": {
      const n = await needUser(a.p_token), b = a.p_body;
      if (!/^[0-9a-f-]{36}$/i.test(a.p_id || "") || !b || typeof b.iv !== "string" || typeof b.ct !== "string" || Object.keys(b).length !== 2) raise("Bad note.");
      if (JSON.stringify(b).length > 65536) raise("That note is too long (64 KB at most).");
      const mine = ((db.notes ||= {})[n] ||= {}), now = new Date().toISOString(), was = mine[a.p_id];
      mine[a.p_id] = { id: a.p_id, b, at: was ? was.at : now, up: now }; save();
      return { at: mine[a.p_id].at, up: now };
    }
    case "hive_note_del": {
      const n = await needUser(a.p_token), mine = (db.notes ||= {})[n] || {};
      let k = 0;
      for (const id of a.p_ids || []) if (mine[id]) { delete mine[id]; k++; }
      save(); return k;
    }
    case "hive_notes_count": { const n = await needUser(a.p_token); return Object.keys((db.notes ||= {})[n] || {}).length; }
    case "hive_get": { const n = await needUser(a.p_token); checkKey(a.p_key); return db.data[n]?.[a.p_key] ?? null; }
    case "hive_set": {
      const n = await needUser(a.p_token); checkKey(a.p_key);
      if (a.p_value == null) raise("No value.");
      if (enc.encode(JSON.stringify(a.p_value)).length > 262144) raise("That is too much data to save (256 KB at most).");
      (db.data[n] ||= {})[a.p_key] = a.p_value; save();
      return null;
    }
  }
  raise("Unknown function " + fn);
}
