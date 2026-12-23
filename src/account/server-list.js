import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { copy, GUEST, secretFrom, store, toast } from "../core/helpers.js";
import { canon, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmBtns, fmCopyBtn, fmField, fmNote, fmPoints, fmProgress, fmTick } from "../kit/form.js";
import { lsTabs } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { account, accountRpc, worked } from "./accounts.js";
import { ACCF, accFlagsLoad, trustDialog } from "./trusted.js";
import {
  accOwnsDevice, afterSignIn, idVault, newRecoveryCode, normCode, pwKeys, rcKeys, unwrapVault, wrapVault,
} from "./vault.js";
import { gifFavs } from "../features/gifs.js";
import { addServer } from "../server/lifecycle.js";
import { rosterStart } from "../server/rekey.js";
import { sleep } from "../protected/keys.js";
import { quietError } from "../server/role-picker.js";
import { uidTag } from "../server/settings-dialog.js";
import { welcomeDraw } from "../server/new-server.js";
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
import { savedMsgs } from "../chat/saved.js";
import { socialSync } from "../dm/friends.js";
import { dmkFlush, dmkSync } from "../dm/turns.js";
import { guestKeep, guestLeave } from "./setup.js";
import { sessionEnded } from "./devices.js";

// ---- server list on the account (key "servers", sealed with VK)
// One entry per server {id, secret, name, at: when I joined}, and gone {id: when I left}. Merging is
// last-writer-wins per server: an entry counts while it is newer than its "gone" time. So joining
// (anywhere) adds a server, leaving (anywhere) removes it, and two devices never undo each other.
// A device that still has a server I left elsewhere leaves it too once it reads that I did (rosterLeft); until then it
// isn't re-added to the account.
// Each sync reads the account's list, joins what this device is missing, and writes the union back
// when it changed. saveServers() calls touch(): writes are 2 s apart at most once.
const SERVERS_GONE = "hive-servers-gone"; // this device's leaves {server id: ms}
export function noteLeft(id, at = Date.now()) {
  const gone = store.json(SERVERS_GONE, {});
  gone[id] = at;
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
    this.busy = worked(this.busy.then(() => (g === this.gen ? this.run(opts) : null)));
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
  rosterStart(); // every server had its chance to say who I am: my name and profile go where they are missing
}
// What is still on its way to my account gets there first, in at most 6 s (a line that hangs). Gives back what didn't, in words
async function accountSave() {
  const last = async (x) => (await x.flush()) === true || x.sync(); // (one that failed, or that never ran since Hive started: once more)
  const all = [["friends", last(socialSync)], ["servers", last(serverSync)], ["settings", settingsSync.flush().then(() => !settingsSync.dirty())], ["direct messages", last({ flush: dmkFlush, sync: dmkSync })],
    ["private nicknames", last(myNickSync)], ["notes about people", last(pnoteSync)], ["GIF favourites", gifFavs.flush().then(() => !gifFavs.dirty)], ["", readSync.flush()], ["", savedMsgs.flush()]]; // (what I've read is no loss; saved messages that don't get there stay here, and say so)
  const ok = await Promise.all(all.map(([, job]) => Promise.race([job, sleep(6000).then(() => false)])));
  return all.map(([what], i) => (ok[i] ? "" : what)).filter(Boolean);
}
// What the button of a window runs that signs out. wipe(): everything here goes too, so what didn't get to the account would be
// lost. The window says so once; pressed again, it goes on
export function signOutRun(wipe = () => false) {
  let told = false;
  return async () => {
    const left = await accountSave(), lost = left.filter((x) => wipe() || x === "GIF favourites"), t = account.token; // (GIF favourites are only on the account)
    const changes = (l) => "Your latest changes to " + l.join(", ").replace(/, ([^,]*)$/, " and $1");
    if (lost.length && !told) {
      told = true;
      if (toast.el) toast.el.classList.remove("show"); // (one of them said it for itself, on a phone right over these words)
      throw Object.assign(quietError(changes(lost) + " aren't in your account yet, and would be lost here. Check your connection, or press the button again to go on anyway."), { plain: true });
    }
    account.clear(); // keeps this device's identity and servers
    const kept = left.filter((x) => !lost.includes(x));
    toast(kept.length ? `Signed out. ${changes(kept)} aren't in your account yet: they stay on this device until you sign in here again` : "Signed out", kept.length ? { ms: 12000 } : {});
    if (t) await Promise.race([worked(accountRpc("hive_logout", { p_token: t })), sleep(left.length ? 1000 : 4000)]);
  };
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
// how good a new password is, under its box: a bar and a few words. What isn't allowed: pwWeak
function pwMeter() {
  const el = fmProgress({ label: "How good the password is" });
  el.tell = (user, pw, bare = false) => {
    const n = [...pw].length, weak = pwWeak(user, pw), real = pw.toLowerCase().replace(/(.{2,})\1+/g, "$1"), mix = new Set(real).size; // (the same piece again adds nothing)
    const [part, say, tone] = !n ? [0, `At least ${PW_MIN} characters. A few random words work well.`, ""] : n < PW_MIN ? [n / PW_MIN * .3, `${PW_MIN - n} more to go. A few random words work well.`, "bad"] : weak ? [.3, weak, "bad"]
      : real.length >= 16 && mix > 8 ? [1, "Strong", "ok"] : real.length >= 13 && mix > 7 ? [.75, "Good", "ok"] : [.5, "Fine. Longer is better", "warn"];
    el.set(part, bare ? "" : say, tone);
  };
  return el;
}
export const hiveMark = () => mkEl("img", { class: "hive-mark", src: "icon.svg", alt: "", width: "40", height: "40", draggable: "false" });

// The account window: sign in, create an account, forgot the password (the recovery code), change it. One window, its
// steps drawn in place. Resolves true once signed in (after the recovery code has been saved, for new codes).
// What is typed here goes nowhere but accountKeys: never into a toast, a message or a log.
const ACC_WORDS = {
  signin: { title: "Sign in to Hive", ok: "Sign in", busy: "Signing in…", done: "Signed in" },
  signup: { title: "Create an account", sub: "Just a username and a password, no email. Your password never leaves this device.", ok: "Create account", busy: "Creating it…" },
  recover: { title: "Forgot the password?", sub: "The recovery code you saved sets a new one. You'll get a new code afterwards.", ok: "Reset password", busy: "Resetting it…" },
  change: { title: "Change password", ok: "Change password", busy: "Changing it…", done: "Changed", toast: "Password changed" },
};
const ACC_UPGRADED = "Hive accounts got safer: your password and recovery code now never leave your devices. So your account has a NEW recovery code, and the old one no longer works.";
export function accountDialog(mode = "signin", { reason = "" } = {}) {
  let m = mode === "change" && !account.token ? "signin" : mode, from = "", name = account.user || "", f = {}; // from: the step "Forgot the password?" was clicked in; f: the boxes on screen
  let inside = false, sync = false, code = null; // signed in; with a vault key: sync the identity when done; a new recovery code nobody has saved yet
  const again = () => !!account.token && !!reason; // (signed in, only the password is missing on this device: no new account now)

  // ---- a step: its boxes and buttons
  const box = (o) => { const el = fmField({ spellcheck: false, ...o }); el.input.setAttribute("autocapitalize", "none"); return el; };
  const secret = (o) => box({ type: "password", icon: "lock", max: 200, name: "password", autocomplete: "current-password", enter: "go", ...o });
  const boxes = () => {
    f = {};
    if (m !== "change") f.user = box({ label: "Username", name: "username", icon: "user", autocomplete: "username", max: 24, value: name, enter: "next", hint: m === "signup" ? "Friends find you by it. Letters, numbers, . - and _" : "", input: (v) => { name = v; if (f.meter) f.meter.tell(name, f.next.value); } });
    if (m === "signin" || m === "change") f.pw = secret({ label: m === "change" ? "Current password" : "Password", enter: m === "change" ? "next" : "go" });
    if (m === "recover") f.code = box({ label: "Recovery code", icon: "key", mono: true, max: 40, placeholder: "XXXX-XXXX-XXXX-XXXX", enter: "next", set: (v) => { const c = normCode(v); if (c.length === 16) f.code.value = c.match(/.{4}/g).join("-"); } });
    if (m !== "signin") {
      const words = m === "signup" ? "Password" : "New password", fresh = { name: "new-password", autocomplete: "new-password" };
      f.meter = pwMeter();
      f.next = secret({ ...fresh, label: words, enter: "next", input: (v) => f.meter.tell(m === "change" ? account.user : name, v) });
      f.twice = secret({ ...fresh, label: words + " again", set: (v) => { if (v && f.next.value && v !== f.next.value) f.twice.err("The two passwords don't match."); } });
      f.meter.tell("", "");
    }
    const forgot = fmBtn({ label: "Forgot the password?", ghost: true, small: true, cls: "acc-forgot", run: () => { from = m; show("recover", 1); } });
    const tabs = (m === "signin" || m === "signup") && !again() && lsTabs({ look: "seg", cls: "acc-tabs", label: "Sign in or create an account", on: m, tabs: [{ id: "signin", label: "Sign in" }, { id: "signup", label: "Create an account" }], set: (id) => {
      const keys = !!w.body.querySelector(".ls-tab:focus-visible");
      if (id !== m) show(id);
      if (keys) w.body.querySelector(".ls-tab.on").focus(); // (← → along the tabs: the focus stays there)
    } });
    return [
      tabs,
      GUEST && m === "signup" && fmNote({ icon: "user", text: "Your guest identity, servers and settings move into it, so they outlive this tab." }),
      GUEST && m === "signin" && fmNote({ text: "Only in this tab: whatever Hive this browser has stays as it is." }),
      m === "change" && mkEl("input", { type: "text", class: "acc-who", name: "username", autocomplete: "username", value: account.user, readOnly: true, tabindex: "-1", "aria-hidden": "true" }), // (so a password manager knows whose password changes)
      f.user, f.code, f.pw && mkEl("div", { class: "acc-pw" }, f.pw, forgot), f.next && mkEl("div", { class: "acc-new" }, f.next, f.meter), f.twice,
    ];
  };
  const look = () => {
    const t = ACC_WORDS[m];
    return {
      title: again() && m === "signin" ? "Enter your password" : t.title, pic: hiveMark(),
      sub: m === "signin" ? reason || "Your identity, servers, GIF favourites and settings on all your devices." : m === "change" ? `Signed in as ${account.user}. Your other devices will be signed out.` : t.sub,
      back: m === "recover" && (from || !account.token) ? () => show(from || "signin", -1) : null, body: boxes(),
      acts: [{ label: "Cancel", close: true }, { label: t.ok, primary: true, fb: { busy: t.busy, done: t.done, doneToast: t.toast, fail: "" }, run: go }],
    };
  };
  const first = () => (f.copy ? { input: f.copy } : m === "change" || (m === "signin" && name) ? f.pw : m === "recover" && name ? f.code : f.user).input;
  const show = (to, dir = 0) => { m = to; const l = look(); w.set({ ...l, dir }); first().focus(); };

  // ---- its button. What isn't right shows at its box, and the first of them gets the cursor
  const go = () => {
    const u = m === "change" ? account.user : name.trim().toLowerCase(), wrong = [], no = (b, text) => { b.err(text); wrong.push(b); };
    if (f.user && !/^[a-z0-9_.-]{3,24}$/.test(u)) no(f.user, m === "signup" ? "Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore." : "Enter your username.");
    if (f.code && normCode(f.code.value).length !== 16) no(f.code, "The recovery code has 16 letters and numbers, like ABCD-EFGH-JKLM-NPQR.");
    if (f.pw && !f.pw.value) no(f.pw, m === "change" ? "Enter your current password." : "Enter your password.");
    if (f.next) {
      const weak = pwWeak(u, f.next.value);
      if (weak) { no(f.next, weak); f.meter.tell(u, f.next.value, true); } else if (f.next.value !== f.twice.value) no(f.twice, "The two passwords don't match.");
    }
    if (wrong.length) { wrong[0].input.focus(); return false; }
    return WORK[m](u).finally(() => w.say("")).catch((e) => {
      if (!account.token && m === "change") { w.close(); return false; } // (the session ended meanwhile: accountRpc says so)
      const b = /username is taken|^usernames are/i.test(e.message) ? f.user : /recovery code/i.test(e.message) ? f.code : /password is wrong|username or password|wrong tries/i.test(e.message) ? f.pw || f.code : /password (needs|is too long)/i.test(e.message) ? f.next : null;
      if (!b) throw e;
      b.err(e.message); setTimeout(() => b.input.focus(), 0); // (once the button is back)
      return false;
    });
  };

  // (said once it is sure: an account from before November 2026 sends its password one last time)
  const securing = () => w.say("Securing your password on this device…", "note");
  // Downgrade guard: hive_kdf = 1 makes this window send the plain password (and, in recovery, the code) to the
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
    if (!(await confirmBox({ title: "Old account", text: "This account was made before passwords stayed in the browser. Signing in sends your password (and recovery code, if you use one) to the database one last time, then the account moves to the safe way. Only go on if you made this account before November 2026.", ok: "Go on", icon: "history" })))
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
    inside = true;
  };
  // A guest tab may sign in: the account's identity replaces the throwaway guest one inside this
  // tab (sessionStorage), and this browser's own Hive is never touched. Sending the guest back to
  // the device's Hive to sign in would merge whoever's Hive that is into the account (identitySync
  // makes it a previous identity, rekeySync hands its roles over), on a shared computer someone else's.
  const WORK = {
    signin: async (u) => {
      const password = f.pw.value, kdf = await accountRpc("hive_kdf", { p_username: u });
      if (kdf === 1) { // an old account: this sign-in sends the password one last time, then it moves to v2
        await kdfV1Check(u);
        const r = await accountRpc("hive_login", { p_username: u, p_password: password });
        const up = await upgradeAccount(r.token, r.username, password);
        await signedIn(r.token, r.username, up && up.raw, !!up);
        return up ? newCode(up.code, "Signed in. One thing first.", ACC_UPGRADED) : true;
      }
      securing();
      const pk = await pwKeys(u, password);
      const r = await accountRpc("hive_login", { p_username: u, p_password: pk.auth });
      const v = await accountRpc("hive_get", { p_token: r.token, p_key: "vault" });
      const raw = await unwrapVault(v, pk.vault, "pw");
      await signedIn(r.token, r.username, raw);
      if (!raw) toast("Signed in, but your identity vault couldn't be opened");
      return true;
    },
    signup: async (u) => {
      securing();
      const rc = newRecoveryCode();
      const [pk, rk] = await Promise.all([pwKeys(u, f.next.value), rcKeys(u, rc)]);
      const raw = crypto.getRandomValues(new Uint8Array(32));
      const r = await accountRpc("hive_signup_v2", { p_username: u, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
      await signedIn(r.token, r.username, raw);
      return newCode(rc, "Your account is ready. One thing is left.");
    },
    recover: async (u) => {
      const next = f.next.value, typed = f.code.value, kdf = await accountRpc("hive_kdf", { p_username: u });
      if (kdf === 1) { // an old account: recover the old way (code and password go to the database one last time), then v2
        await kdfV1Check(u);
        const r = await accountRpc("hive_recover", { p_username: u, p_code: typed, p_new_password: next });
        const up = await upgradeAccount(r.token, r.username, next);
        await signedIn(r.token, r.username, up && up.raw, !!up);
        return newCode(up ? up.code : r.recovery_code, "Your password is changed.", up ? ACC_UPGRADED : "");
      }
      securing();
      const old = await rcKeys(u, typed);
      const { vault: v } = await accountRpc("hive_recover_vault", { p_username: u, p_rc_auth: old.auth });
      // no readable vault: a new, empty one (this device's identity and servers fill it)
      const raw = (await unwrapVault(v, old.vault, "rc")) || crypto.getRandomValues(new Uint8Array(32));
      const rc = newRecoveryCode();
      const [pk, rk] = await Promise.all([pwKeys(u, next), rcKeys(u, rc)]);
      const r = await accountRpc("hive_recover_v2", { p_username: u, p_rc_auth: old.auth, p_new_auth: pk.auth, p_new_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
      await signedIn(r.token, r.username, raw);
      return newCode(rc, "Your password is changed. Your old recovery code no longer works.");
    },
    change: async (u) => {
      const token = account.token, now = f.pw.value, next = f.next.value, kdf = await accountRpc("hive_kdf", { p_username: u });
      if (kdf === 1) { // an old account: the new password moves it to v2 at the same time
        await kdfV1Check(u);
        const rc = newRecoveryCode();
        const [pk, rk] = await Promise.all([pwKeys(u, next), rcKeys(u, rc)]);
        const raw = crypto.getRandomValues(new Uint8Array(32));
        await accountRpc("hive_upgrade_kdf", { p_token: token, p_old_password: now, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
        kdfPin(u);
        await idVault.open(raw); sync = inside = true;
        return newCode(rc, "Your password is changed.", ACC_UPGRADED);
      }
      securing();
      const [ok0, nk] = await Promise.all([pwKeys(u, now), pwKeys(u, next)]);
      const v = await accountRpc("hive_get", { p_token: token, p_key: "vault" });
      let raw = await unwrapVault(v, ok0.vault, "pw");
      if (!raw && v && idVault.raw && v.id === idVault.id) raw = idVault.raw;
      const nv = raw && v && v.rc ? await wrapVault(raw, nk.vault, null, v.rc) : null; // the code's wrap stays
      await accountRpc("hive_change_auth", { p_token: token, p_old_auth: ok0.auth, p_new_auth: nk.auth, p_vault: nv });
      kdfPin(u);
      if (raw && !idVault.key) { await idVault.open(raw); sync = true; }
      return (inside = true);
    },
  };

  // ---- the new recovery code: no way around it until "I saved it" is ticked
  const codeLook = () => {
    const { text, sub, note } = code, user = account.user;
    f = { copy: fmCopyBtn({ value: text, say: "Recovery code copied" }) };
    const file = () => {
      const a = mkEl("a", { href: URL.createObjectURL(new Blob([`Hive recovery code\n\nAccount: ${user}\nCode: ${text}\nWhere: ${location.origin}${location.pathname}\nMade: ${new Date().toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}\n\nForgot your password? Open Hive, "Sign in", "Forgot the password?", and type this code.\nWhoever has it can get into the account, so keep this file where only you can open it.\n`], { type: "text/plain" })), download: `hive-recovery-code-${user}.txt` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast("Recovery code saved as a file");
    };
    const tick = fmTick({ id: "accSaved", title: "I saved my recovery code", set: (on) => { for (const x of [w, late]) if (x) x.ready(on, "Save the code, then tick the box"); } });
    return {
      id: "dlgAccount", cls: "acc-dlg", title: "Save your recovery code", sub, pic: hiveMark(), back: null, shut: false, focus: f.copy,
      body: [
        note && fmNote({ text: note, tone: "warn" }),
        mkEl("div", { class: "acc-code" }, mkEl("code", { text, "aria-label": "Your recovery code: " + text.split("").join(" ") }), fmBtns(f.copy, fmBtn({ label: "Save as a file", icon: "download", run: file }))),
        fmPoints([
          { icon: "key", title: "The only way back in", text: "Forget the password and this code sets a new one. Nobody can reset it for you: without it your identity and synced server list are gone." },
          { icon: "lock", title: "Keep it somewhere safe", text: "A password manager, or on paper. You won't see it again." },
        ]), tick,
      ],
      acts: [{ label: "Done", primary: true, off: "Save the code, then tick the box", run: () => { code = null; toast("Signed in as " + account.user); return true; } }],
    };
  };
  const newCode = (text, sub, note = "") => { code = { text, sub, note }; if (w.el.isConnected) { w.set({ ...codeLook(), dir: 1 }); f.copy.focus(); } return false; };

  let late = null;
  const w = dialogBox({ id: "dlgAccount", cls: "acc-dlg", focus: () => first(), ...look() });
  w.form.setAttribute("autocomplete", "on"); // (for password managers)
  return w.done.then(async () => {
    if (code) { late = dialogBox(codeLook()); await late.done; } // closed while the account was being made: its code still has to be seen
    if (inside && sync) queueMicrotask(afterSignIn);
    if (!$("welcome").hidden) welcomeDraw(); // (it offers to sign in)
    return inside;
  });
}
