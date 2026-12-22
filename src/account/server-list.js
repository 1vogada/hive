import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { copy, GUEST, secretFrom, store, toast } from "../core/helpers.js";
import { canon, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { account, accountRpc } from "./accounts.js";
import { ACCF, accFlagsLoad, trustDialog } from "./trusted.js";
import {
  accOwnsDevice, afterSignIn, idVault, newRecoveryCode, normCode, pwKeys, rcKeys, unwrapVault, wrapVault,
} from "./vault.js";
import { gifFavs } from "../features/gifs.js";
import { addServer } from "../server/lifecycle.js";
import { uidTag } from "../server/settings-dialog.js";
import { pnoteSync } from "../people/private-notes.js";
import { myNickSync } from "../people/nicknames.js";
import { readSync } from "../chat/read-markers.js";
import { renderRail } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { nameFromAccount } from "../chat/flows.js";
import { settingsSync } from "../settings/sync.js";
import { openUserSettings } from "../settings/page.js";
import { usLogout } from "../settings/tab-account.js";
import { guestKeep, guestLeave } from "./setup.js";
import { sessionEnded } from "./devices.js";

// ---- server list on the account (key "servers", sealed with VK)
// One entry per server {id, secret, name, at: when I joined}, and gone {id: when I left}. Merging is
// last-writer-wins per server: an entry counts while it is newer than its "gone" time. So joining
// (anywhere) adds a server, leaving (anywhere) removes it, and two devices never undo each other.
// A server I left elsewhere stays on a device that still has it, it just isn't re-added to the account.
// Each sync reads the account's list, joins what this device is missing, and writes the union back
// when it changed. saveServers() calls touch(): writes are 2 s apart at most once.
const SERVERS_GONE = "hive-servers-gone"; // this device's leaves {server id: ms}
export function noteLeft(id) {
  const gone = store.json(SERVERS_GONE, {});
  gone[id] = Date.now();
  store.set(SERVERS_GONE, JSON.stringify(Object.fromEntries(Object.entries(gone).sort((a, b) => b[1] - a[1]).slice(0, 500))));
}
export const serverSync = {
  timer: 0, gen: 0, busy: Promise.resolve(),
  touch() {
    if (!account.token || !idVault.key || !S.serversLoaded || !accOwnsDevice()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2000);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; this.gen++; },
  flush() { return this.timer ? this.sync() : this.busy; },
  sync(opts) {
    clearTimeout(this.timer); this.timer = 0;
    const g = this.gen;
    this.busy = this.busy.then(() => (g === this.gen ? this.run(opts) : null)).catch((e) => console.error(e));
    return this.busy;
  },
  // device: false: this device's servers and leaves aren't merged in (identitySync: they were another account's)
  async run({ join = true, device = true } = {}) {
    const token = account.token, g = this.gen;
    if (!token || !idVault.key || !accOwnsDevice()) return;
    const blob = await accountRpc("hive_get", { p_token: token, p_key: "servers" });
    const acc = (await idVault.unseal("servers", blob)) || { list: [], gone: {} }; // throws (and writes nothing) when it doesn't open
    if (g !== this.gen) return;
    const entry = (e) => ({ id: e.id, secret: e.secret, name: clean(e.name, 60) || "Server", at: Number(e.at) || 1 });
    const accList = (Array.isArray(acc.list) ? acc.list : []).filter((e) => e && typeof e.id === "string" && secretFrom(e.secret)).map(entry);
    const accGone = acc.gone && typeof acc.gone === "object" ? acc.gone : {};
    const gone = { ...accGone };
    if (device) for (const [id, t] of Object.entries(store.json(SERVERS_GONE, {}))) if (!(gone[id] >= t)) gone[id] = t;
    const byId = new Map(accList.map((e) => [e.id, e]));
    if (device) for (const id of S.order) {
      const s = S.servers.get(id), old = byId.get(id);
      byId.set(id, entry({ id, secret: s.secret, name: s.name, at: Math.max(s.joinedAt || 1, old ? old.at : 0) }));
    }
    const live = [...byId.values()].filter((e) => !(gone[e.id] >= e.at));
    const missing = live.filter((e) => !device || !S.servers.has(e.id));
    if (missing.length && !join) { // before a reload: into the saved list, the next start joins them
      const saved = store.json("hive-servers", []);
      store.set("hive-servers", JSON.stringify([...saved, ...missing.map((e) => ({ secret: e.secret, name: e.name, at: e.at }))]));
    } else if (missing.length) {
      let n = 0;
      for (const e of missing) {
        if (g !== this.gen) return;
        try { await addServer(e.secret, e.name, e.at); n++; } catch (err) { console.error(err); }
      }
      if (n) {
        toast(n === 1 ? "Joined 1 server from your account" : `Joined ${n} servers from your account`);
        if (!S.current && S.order.length) openServer(S.order[0]); else renderRail();
      }
    }
    if (g !== this.gen || token !== account.token) return;
    const goneOut = Object.fromEntries(Object.entries(gone).filter(([, t]) => Number.isFinite(t)).sort((a, b) => b[1] - a[1]).slice(0, 500));
    const value = { v: 1, list: live, gone: goneOut };
    if (blob && canon(value) === canon({ v: 1, list: accList, gone: accGone })) return; // nothing new
    await accountRpc("hive_set", { p_token: token, p_key: "servers", p_value: await idVault.seal("servers", value) });
  },
};

export async function accountBoot() {
  await idVault.restore();
  if (!account.token) return;
  try {
    // the vault key may have been replaced on another device (recovery without a readable vault): asked at the same
    // time as whoami (one round trip less before the boot's read markers), looked at once whoami says the session holds
    const vault = idVault.key ? accountRpc("hive_get", { p_token: account.token, p_key: "vault" }) : null;
    if (vault) vault.catch(() => {}); // (a session that ended or no connection: whoami's answer says so)
    const me = await accountRpc("hive_whoami", { p_token: account.token });
    if (!me) return sessionEnded("You were signed out of your Hive account");
    if (me.username !== account.user) { account.user = me.username; store.set("hive-session-user", me.username); }
    nameFromAccount();
    accFlagsLoad();
    gifFavs.load();
    settingsSync.load();
    if (vault) {
      const v = await vault;
      if (!v || v.id !== idVault.id) { idVault.close(); toast("Sign in again on this device to keep your identity and servers in sync"); }
    }
  } catch (e) { console.error(e); } // offline: keep the session, try again later
}
// boot hook, once the saved servers are loaded
export async function accountAfterServers() {
  await account.booted;
  S.serversLoaded = true;
  let switched = false;
  try { switched = sessionStorage.getItem("hive-switched") === "1"; sessionStorage.removeItem("hive-switched"); } catch {}
  if (switched) toast(GUEST ? "This tab now uses the identity of your Hive account" : "This device now uses the identity of your Hive account");
  await afterSignIn();
}
export async function signOut() {
  const t = account.token;
  await gifFavs.flush();
  await settingsSync.flush();
  await serverSync.flush();
  await readSync.flush();
  await myNickSync.flush();
  await pnoteSync.flush();
  account.clear(); // keeps this device's identity and servers
  toast("Signed out");
  try { await accountRpc("hive_logout", { p_token: t }); } catch (e) { console.error(e); }
}
// in my own menu (menus/me.js): Account ▸
const myIdItem = () => !!ID.uid && { label: "Copy my user id", icon: "key", value: uidTag(ID.uid), run: () => copy(ID.uid, "User id copied") };
export function accountMenuItems() {
  if (GUEST && !account.token) return [{ note: "You're a guest: this only lives in this tab.", icon: "info" }, { label: "Keep it: make an account", icon: "user-plus", run: guestKeep }, { label: "Sign in", hint: "In this tab only", icon: "key", run: () => accountDialog("signin") }, myIdItem(), "-", { label: "Leave guest mode", icon: "logout", danger: true, run: guestLeave }];
  if (!account.token) return [{ label: "Sign in", icon: "key", hint: "Your servers and settings on every device", run: () => accountDialog("signin") }, { label: "Create an account", icon: "user-plus", run: () => accountDialog("signup") }, "-", myIdItem()];
  return [
    !idVault.key && { label: "Sync identity and servers", icon: "lock", hint: "Enter your password once on this device", run: () => accountDialog("signin", { reason: "Enter your password once on this device to keep your identity and server list in sync." }) },
    { label: "Your account", icon: "user", run: () => openUserSettings("account") },
    { label: "Change password", icon: "key", run: () => accountDialog("change") },
    ACCF.manager ? { label: "Trusted accounts", icon: "shield", run: trustDialog } : ACCF.trusted && { note: "Trusted account: bigger limits.", icon: "shield" },
    myIdItem(),
    "-", { label: "Sign out", icon: "logout", danger: true, run: usLogout },
  ];
}
// v1 account -> v2, right after a v1 sign-in or recovery with the real password: a new recovery
// code (made here), auth for both, and a new vault. Returns {code, raw} or null when it didn't work.
async function upgradeAccount(token, user, password) {
  try {
    const code = newRecoveryCode();
    const [pk, rk] = await Promise.all([pwKeys(user, password), rcKeys(user, code)]);
    const raw = crypto.getRandomValues(new Uint8Array(32));
    await accountRpc("hive_upgrade_kdf", { p_token: token, p_old_password: password, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
    return { code, raw };
  } catch (e) { console.error(e); return null; }
}
// A new password that is too easy to guess: why, else "". It never leaves this device, but whoever got hold of the
// database could try passwords against an account on their own computers, as many as they like, and the right one opens
// the vault (identity, server keys, notes): only a password nobody would think of holds then.
const PW_MIN = 10;
const PW_COMMON = new Set(("password passwort parola qwerty qwertyuiop qwertz azerty asdfghjkl zxcvbnm letmein iloveyou welcome admin administrator "
  + "football baseball basketball monkey dragon sunshine princess superman batman pokemon minecraft trustno changeme whatever computer internet "
  + "login master secret hello hive hivechat discord abc abcdef abcdefg abcdefgh abcdefghij").split(" "));
export function pwWeak(user, pw) {
  const p = String(pw).toLowerCase(), u = String(user || "").toLowerCase();
  if ([...p].length < PW_MIN) return `The password needs at least ${PW_MIN} characters. A few random words work well.`;
  if (new Set(p).size < 5) return "That password repeats the same few characters. A few random words work well.";
  const word = (x) => x.replace(/^[^a-z]+|[^a-z]+$/g, "");
  const plain = (x) => x.replace(/0/g, "o").replace(/[1!]/g, "i").replace(/3/g, "e").replace(/[4@]/g, "a").replace(/[5$]/g, "s"); // p@ssw0rd
  if (/^\d+$/.test(p)) return "That password is only numbers. A few random words work well.";
  if ([word(p), word(plain(p)), plain(p.replace(/[^a-z]+$/, ""))].some((w) => PW_COMMON.has(w) || (u && w === word(u))) || (u && p.replace(u, "").length < 4)) return "That password is easy to guess. A few random words work well.";
  return "";
}
// Sign in / create account / recovery code / change password, all in one dialog.
// Resolves true once signed in (after the recovery code has been saved, for new codes).
export function accountDialog(mode = "signin", { reason = "" } = {}) {
  let dlg = $("dlgAccount");
  if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "dlgAccount"; dlg.className = "acc-dlg"; document.body.append(dlg); }
  if (dlg.open) dlg.close();
  return new Promise((resolve) => {
    let done = false, lockClose = false, sync = false; // sync: signed in with a vault key, sync the identity when done
    const finish = (v) => {
      if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v);
      if (v && sync) afterSignIn();
    };
    dlg.oncancel = (e) => { if (lockClose) e.preventDefault(); else finish(false); };
    const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
    const field = (label, props) => {
      const input = el("input", { spellcheck: false, ...props });
      input.setAttribute("autocapitalize", "none");
      if (props.type !== "password") return { row: el("label", { className: "acc-field" }, el("span", { textContent: label }), input), input };
      // password fields get an eye button that shows or hides what was typed
      const eye = el("button", { type: "button", className: "acc-eye" });
      const eyeSet = (shown) => {
        input.type = shown ? "text" : "password";
        eye.title = shown ? "Hide password" : "Show password";
        eye.setAttribute("aria-label", eye.title);
        eye.setAttribute("aria-pressed", String(shown));
        eye.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' + (shown ? '<path d="M4 4l16 16"/>' : "") + "</svg>";
      };
      eyeSet(false);
      eye.onclick = () => {
        const at = [input.selectionStart, input.selectionEnd];
        eyeSet(input.type === "password");
        input.focus();
        try { input.setSelectionRange(at[0], at[1]); } catch {}
      };
      return { row: el("label", { className: "acc-field" }, el("span", { textContent: label }), el("div", { className: "acc-pw" }, input, eye)), input };
    };
    const link = (text, to) => { const b = el("button", { type: "button", className: "link-btn", textContent: text }); b.onclick = () => show(to); return b; };
    // Downgrade guard: hive_kdf = 1 makes this dialog send the plain password (and, in recovery, the code) to the
    // database, the old accounts' way. The database's answer isn't proof, so a database that lies could collect it.
    // Once this device has used an account the v2 way it refuses the old way for that name (kdfPin), and for any
    // other name it asks first.
    const kdfPinned = () => { const l = store.json("hive-kdf2", []); return Array.isArray(l) ? l : []; };
    const kdfPin = (user) => {
      const k = String(user || "").toLowerCase();
      if (!k) return;
      const l = kdfPinned();
      if (!l.includes(k)) store.set("hive-kdf2", JSON.stringify([...l, k].slice(-50)));
    };
    const kdfV1Check = async (user) => {
      if (kdfPinned().includes(String(user || "").toLowerCase()))
        throw new Error("The database asked for this account's password the old, unsafe way, but this device knows the account already uses the safe way. Not sending it. Try again later, and tell the server's admin if it keeps happening.");
      if (!(await confirmBox({ title: "Old account", text: "This account was made before passwords stayed in the browser. Signing in sends your password (and recovery code, if you use one) to the database one last time, then the account moves to the safe way. Only go on if you made this account before November 2026.", ok: "Go on" })))
        throw new Error("Not signed in.");
    };
    // signed in: the session, and the vault key when there is one
    const signedIn = async (token, user, raw, v2 = true) => { // v2: the account uses the safe way now (an old one whose upgrade failed doesn't)
      const old = account.token;
      account.set(token, user);
      nameFromAccount();
      if (old && old !== token) accountRpc("hive_logout", { p_token: old }).catch(() => {});
      if (raw) { await idVault.open(raw); sync = true; } else idVault.close();
      if (v2) kdfPin(user); // from now on this device never sends this account's password (kdfV1Check)
    };
    // A guest tab may sign in: the account's identity replaces the throwaway guest one inside this
    // tab (sessionStorage), and this browser's own Hive is never touched. Sending the guest back to
    // the device's Hive to sign in would merge whoever's Hive that is into the account (identitySync
    // makes it a previous identity, rekeySync hands its roles over), on a shared computer someone else's.
    const show = (m) => {
      mode = m;
      dlg.textContent = "";
      const form = el("form", { noValidate: true });
      const err = el("p", { className: "acc-err" }); err.setAttribute("role", "alert"); err.hidden = true;
      const wait = el("p", { className: "acc-wait", textContent: "Securing your password on this device…" }); wait.hidden = true;
      const user = field("Username", { autocomplete: "username", maxLength: 24, value: account.user || "" });
      const pw = field(m === "change" ? "Current password" : "Password", { type: "password", autocomplete: m === "signin" || m === "change" ? "current-password" : "new-password", maxLength: 200 });
      const pwNew = field(m === "signup" ? "Password" : "New password", { type: "password", autocomplete: "new-password", maxLength: 200 });
      const pw2 = field(m === "signup" ? "Password again" : "New password again", { type: "password", autocomplete: "new-password", maxLength: 200 });
      const code = field("Recovery code", { autocomplete: "off", maxLength: 40, placeholder: "XXXX-XXXX-XXXX-XXXX" });
      const ok = el("button", { className: "primary", type: "submit" });
      const cancel = el("button", { type: "button", className: "ghost", textContent: "Cancel" }); cancel.onclick = () => finish(false);
      const T = {
        signin: ["Sign in", reason || "Your Hive account keeps your identity, servers, GIF favorites and settings on all your devices.", [user, pw], "Sign in"],
        signup: ["Create an account", (GUEST ? "Your guest identity, servers and settings move into it, so they outlive this tab. " : "") + "Just a username and a password, no email. You'll get a recovery code to keep. Your password never leaves this device.", [user, pwNew, pw2], "Create account"],
        recover: ["Reset your password", "Use the recovery code you saved when you made the account. You'll get a new code afterwards.", [user, code, pwNew, pw2], "Reset password"],
        change: ["Change password", "Signed in as " + account.user + ". Your other devices will be signed out.", [pw, pwNew, pw2], "Change password"],
      }[m];
      ok.textContent = T[3];
      form.append(el("h3", { textContent: T[0] }), el("p", { className: "muted", textContent: T[1] }), ...T[2].map((f) => f.row), err, wait);
      const links = el("div", { className: "acc-links" });
      if (m === "signin") links.append(link("Create an account", "signup"), link("Forgot password? Use your recovery code", "recover"));
      if (m === "signup" || m === "recover") links.append(link("I have an account, sign in", "signin"));
      if (links.childElementCount) form.append(links);
      form.append(el("div", { className: "row end" }, cancel, ok));
      const say = (msg) => { err.textContent = msg; err.hidden = !msg; };
      const upgraded = "Hive accounts got safer: your password and recovery code now never leave your devices. So your account has a NEW recovery code, and the old one no longer works.";
      form.onsubmit = async (e) => {
        e.preventDefault();
        say("");
        const u = m === "change" ? account.user : user.input.value.trim().toLowerCase();
        if (m !== "change" && !/^[a-z0-9_.-]{3,24}$/.test(u)) return say(m === "signup" ? "Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore." : "Enter your username.");
        if (m === "signin" && !pw.input.value) return say("Enter your password.");
        if (m === "change" && !pw.input.value) return say("Enter your current password.");
        if (m === "recover" && normCode(code.input.value).length !== 16) return say("The recovery code has 16 letters and numbers, like ABCD-EFGH-JKLM-NPQR.");
        if (m !== "signin") {
          const weak = pwWeak(u, pwNew.input.value);
          if (weak) return say(weak);
          if (pwNew.input.value !== pw2.input.value) return say("The two passwords don't match.");
        }
        ok.disabled = true; ok.classList.add("busy"); wait.hidden = false;
        try {
          if (m === "signin") {
            const password = pw.input.value;
            const kdf = await accountRpc("hive_kdf", { p_username: u });
            if (kdf === 1) { // an old account: this sign-in sends the password one last time, then it moves to v2
              await kdfV1Check(u);
              const r = await accountRpc("hive_login", { p_username: u, p_password: password });
              const up = await upgradeAccount(r.token, r.username, password);
              await signedIn(r.token, r.username, up && up.raw, !!up);
              if (up) showCode(up.code, "Signed in", upgraded); else { toast("Signed in as " + r.username); finish(true); }
            } else {
              const pk = await pwKeys(u, password);
              const r = await accountRpc("hive_login", { p_username: u, p_password: pk.auth });
              const v = await accountRpc("hive_get", { p_token: r.token, p_key: "vault" });
              const raw = await unwrapVault(v, pk.vault, "pw");
              await signedIn(r.token, r.username, raw);
              if (!raw) toast("Signed in, but your identity vault couldn't be opened"); else toast("Signed in as " + r.username);
              finish(true);
            }
          } else if (m === "signup") {
            const rc = newRecoveryCode();
            const [pk, rk] = await Promise.all([pwKeys(u, pwNew.input.value), rcKeys(u, rc)]);
            const raw = crypto.getRandomValues(new Uint8Array(32));
            const r = await accountRpc("hive_signup_v2", { p_username: u, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
            await signedIn(r.token, r.username, raw);
            showCode(rc, "Account created");
          } else if (m === "recover") {
            const kdf = await accountRpc("hive_kdf", { p_username: u });
            if (kdf === 1) { // an old account: recover the old way (code and password go to the database one last time), then v2
              await kdfV1Check(u);
              const r = await accountRpc("hive_recover", { p_username: u, p_code: code.input.value, p_new_password: pwNew.input.value });
              const up = await upgradeAccount(r.token, r.username, pwNew.input.value);
              await signedIn(r.token, r.username, up && up.raw, !!up);
              showCode(up ? up.code : r.recovery_code, "Password changed", up ? upgraded : "");
            } else {
              const old = await rcKeys(u, code.input.value);
              const { vault: v } = await accountRpc("hive_recover_vault", { p_username: u, p_rc_auth: old.auth });
              // no readable vault: a new, empty one (this device's identity and servers fill it)
              const raw = (await unwrapVault(v, old.vault, "rc")) || crypto.getRandomValues(new Uint8Array(32));
              const rc = newRecoveryCode();
              const [pk, rk] = await Promise.all([pwKeys(u, pwNew.input.value), rcKeys(u, rc)]);
              const r = await accountRpc("hive_recover_v2", { p_username: u, p_rc_auth: old.auth, p_new_auth: pk.auth, p_new_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
              await signedIn(r.token, r.username, raw);
              showCode(rc, "Password changed", "Your old recovery code no longer works.");
            }
          } else {
            const token = account.token;
            const kdf = await accountRpc("hive_kdf", { p_username: u });
            if (kdf === 1) { // an old account: the new password moves it to v2 at the same time
              await kdfV1Check(u);
              const rc = newRecoveryCode();
              const [pk, rk] = await Promise.all([pwKeys(u, pwNew.input.value), rcKeys(u, rc)]);
              const raw = crypto.getRandomValues(new Uint8Array(32));
              await accountRpc("hive_upgrade_kdf", { p_token: token, p_old_password: pw.input.value, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
              kdfPin(u);
              await idVault.open(raw); sync = true;
              showCode(rc, "Password changed", upgraded);
            } else {
              const [ok0, nk] = await Promise.all([pwKeys(u, pw.input.value), pwKeys(u, pwNew.input.value)]);
              const v = await accountRpc("hive_get", { p_token: token, p_key: "vault" });
              let raw = await unwrapVault(v, ok0.vault, "pw");
              if (!raw && v && idVault.raw && v.id === idVault.id) raw = idVault.raw;
              const nv = raw && v && v.rc ? await wrapVault(raw, nk.vault, null, v.rc) : null; // the code's wrap stays
              await accountRpc("hive_change_auth", { p_token: token, p_old_auth: ok0.auth, p_new_auth: nk.auth, p_vault: nv });
              kdfPin(u);
              if (raw && !idVault.key) { await idVault.open(raw); sync = true; }
              toast("Password changed"); finish(true);
            }
          }
        } catch (e2) {
          say(e2.message);
          if (!account.token && m === "change") { finish(false); toast(e2.message); }
        } finally { ok.disabled = false; ok.classList.remove("busy"); wait.hidden = true; }
      };
      dlg.append(form);
      if (!dlg.open) dlg.showModal();
      (m === "change" ? pw.input : m === "signin" && user.input.value ? pw.input : user.input).focus();
    };
    // the new recovery code; can't be closed until "I saved it" is ticked
    const showCode = (codeText, title, note = "") => {
      lockClose = true;
      dlg.textContent = "";
      const box = el("div", { className: "acc-code", textContent: codeText });
      const copyBtn = el("button", { type: "button", textContent: "Copy" }); copyBtn.onclick = () => copy(codeText, "Recovery code copied");
      const cb = el("input", { type: "checkbox", id: "accSaved" });
      const doneBtn = el("button", { type: "button", className: "primary", textContent: "Done", disabled: true });
      cb.onchange = () => { doneBtn.disabled = !cb.checked; };
      doneBtn.onclick = () => { if (!cb.checked) return; lockClose = false; toast("Signed in as " + account.user); finish(true); };
      dlg.append(
        el("h3", { textContent: title + ": save your recovery code" }),
        ...(note ? [el("p", { className: "acc-note", textContent: note })] : []),
        el("p", { textContent: "This code is the ONLY way back into your account if you forget your password. Nobody can reset it for you, and without it your identity and synced server list are gone. Keep it somewhere safe, like a password manager. You won't see it again." }),
        el("div", { className: "acc-code-row" }, box, copyBtn),
        el("label", { className: "check" }, cb, el("span", { textContent: "I saved my recovery code" })),
        el("div", { className: "row end" }, doneBtn),
      );
      if (!dlg.open) dlg.showModal();
      copyBtn.focus();
    };
    show(mode === "change" && !account.token ? "signin" : mode);
  });
}
