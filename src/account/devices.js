import { clean } from "../shared/basics.js";
import { GUEST, store, toast } from "../core/helpers.js";
import { unseal } from "../core/crypto.js";
import { S } from "../core/state.js";
import { fmBtn, fmField, fmGroup, fmLive, fmNote, fmPoints, fmTick } from "../kit/form.js";
import { lsEmpty, lsList, lsWait } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { account, accountRpc } from "./accounts.js";
import { idVault, pwKeys } from "./vault.js";
import { accountDialog } from "./server-list.js";
import { isOwner } from "../server/governance.js";
import { sendLeave } from "../server/rekey.js";
import { sleep } from "../protected/keys.js";
import { confirmBox } from "../ui/dialogs.js";
import { usRefresh } from "../settings/page.js";
import { wipeDevice } from "../settings/tab-data.js";
import { nowSrv } from "../features/disappearing.js";
import { remNews } from "../chat/saved.js";
import { guestWipe } from "./setup.js";
import { resetRecheck } from "./resets.js";
import { askStrip } from "./strip.js";
import { backupFlow } from "./backup.js";
import { isInstalledApp } from "../ui/install-app.js";

// ---------- your devices: where you're signed in, the new sign-in warning, deleting the account ----------
// The database side is setup-devices.sql. Every sign-in (a session) has an id, when it was last here, and a label sealed
// with the account's vault key: the database keeps it but can't read it. {n: a name such as "Chrome on Windows", r: when a
// reminder was last set, moved or taken away there (chat/saved.js remNews)}
//
// New sign-in warning: each device remembers which sign-ins it knows (DEV_KNOWN) and asks about any other. It's kept on
// the device only, on purpose: whoever signs in with your password can open everything in the account, so a "that was
// me" kept there could be written by them.
//
// Signing out from afar: the session ends in the database, so that device stops syncing the next time it talks to it.
// What it already has (identity, server keys) stays there, unless you also ask it to erase itself. That order is sealed
// with the vault key and names the one device, so neither the database nor someone with only a stolen session can make
// one up; an order older than the device's own sign-in is ignored (nobody can play an old one again).
const DEV_KNOWN = "hive-devices"; // {acct, me: this device's id, at: since when this device is signed in, ids: [known], r: its label's}
const DEV_POLL = 5 * 60000, DEV_PUT = 6 * 3600e3;
const DEV = { list: null, missing: false, tried: 0, put: 0, fresh: [], names: {}, busy: null, r: 0 }; // r: when a reminder was last changed in this tab
const devNo = (e) => e && (e.code === "PGRST202" || e.code === "42883"); // setup-devices.sql hasn't been run
const devKnown = () => { const k = store.json(DEV_KNOWN, null); return k && k.acct === account.user && Array.isArray(k.ids) ? k : null; };
const devSave = (k) => store.set(DEV_KNOWN, JSON.stringify({ ...k, ids: k.ids.slice(-60) }));

// "Chrome on Windows", "Hive app on Android"
export function deviceName(ua = navigator.userAgent, app = isInstalledApp()) {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const br = app ? "Hive app" : /Edg(A|iOS)?\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox|FxiOS/.test(ua) ? "Firefox"
    : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "A browser";
  return br + (os ? " on " + os : "") + (GUEST ? " (guest tab)" : "");
}
// asks the database at most once a minute (now: anyway)
function devicesCheck(now = false) {
  if (DEV.busy) return DEV.busy;
  if (!account.token || (!now && Date.now() - DEV.tried < 60000) || (DEV.missing && !now)) return Promise.resolve();
  DEV.tried = Date.now();
  return (DEV.busy = devicesAsk().catch((e) => { if (devNo(e)) DEV.missing = true; else if (now) throw e; }).finally(() => { DEV.busy = null; }));
}
async function devicePut(token) {
  const r = Math.max(DEV.r, (devKnown() || {}).r || 0);
  DEV.put = Date.now();
  try { await accountRpc("hive_device_put", { p_token: token, p_label: idVault.key ? await idVault.seal("device", { n: deviceName(), ...(r ? { r } : {}) }) : null }); }
  catch (e) { DEV.put = 0; throw e; }
}
// a reminder was changed here: the label says so a few seconds later, once for several in a row, and at once when Hive goes out of sight
let remindWait = 0;
export function devicesRemind() {
  const k = devKnown();
  DEV.r = Math.max(Math.round(nowSrv()), DEV.r + 1, ((k && k.r) || 0) + 1); // (another one than before, also with a clock that was set back)
  if (k) devSave({ ...k, r: DEV.r }); // (for the next label, should this one not get through)
  clearTimeout(remindWait);
  remindWait = setTimeout(remindPut, document.hidden ? 0 : 3000);
}
function remindPut() {
  clearTimeout(remindWait); remindWait = 0;
  if (account.token && idVault.key && !DEV.missing) devicePut(account.token).catch((e) => { if (devNo(e)) DEV.missing = true; });
}
document.addEventListener("visibilitychange", () => { if (document.hidden && remindWait) remindPut(); });
async function devicesAsk() {
  const token = account.token;
  if (Date.now() - DEV.put > DEV_PUT || !devKnown()) await devicePut(token);
  const list = await accountRpc("hive_devices", { p_token: token });
  if (token !== account.token || !Array.isArray(list)) return;
  DEV.missing = false;
  DEV.list = [];
  for (const d of list) {
    let n = "", r = 0;
    try { const l = await idVault.unseal("device", d.label); if (l) { r = Number.isFinite(l.r) ? l.r : 0; n = clean(l.n, 60); } } catch {}
    DEV.list.push({ id: String(d.id), at: Date.parse(d.at) || 0, seen: Date.parse(d.seen) || 0, me: d.me === true, name: n, r, mine: d.me === true && r === DEV.r });
  }
  remNews(DEV.list).catch(console.error);
  let k = devKnown();
  const me = DEV.list.find((d) => d.me);
  if (!k) devSave(k = { acct: account.user, me: me ? me.id : "", at: Date.now(), ids: DEV.list.map((d) => d.id), r: DEV.r }); // the first look: what's there now is taken as known
  else if (me && k.me !== me.id) devSave(k = { ...k, me: me.id, at: Date.now(), ids: [...k.ids, me.id] }); // signed in again here
  const before = new Set(DEV.fresh.map((d) => d.id));
  DEV.fresh = DEV.list.filter((d) => !d.me && !k.ids.includes(d.id));
  if (DEV.fresh.some((d) => !before.has(d.id))) devicesPing();
  devicesBar();
}
const devWhat = (d) => d.name || "A device without a name";
const devIcon = (d) => (/iPhone|iPad|Android/.test(d.name) ? "mobile" : "monitor");
function devicesPing() {
  if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body: `${devWhat(DEV.fresh[0])}. Was this you?`, tag: "hive-signin", icon: "icon-192.png", data: {} };
  try { if (S.swReg) S.swReg.showNotification("New sign-in to your Hive account", opts).catch(() => {}); else new Notification("New sign-in to your Hive account", opts); } catch {}
}
// "It was me": this sign-in is known here from now on
function devKnow(d) {
  const k = devKnown();
  if (k) devSave({ ...k, ids: [...k.ids, d.id] });
  DEV.fresh = DEV.fresh.filter((x) => x.id !== d.id);
  devicesBar();
}
// the strip under the header: stays until it's answered
function devicesBar() {
  const d = account.token ? DEV.fresh[0] : null, more = DEV.fresh.length - 1;
  askStrip("signinBar", d && { icon: devIcon(d), title: "New sign-in to your account", text: `${devWhat(d)}, ${whenText(d.at)}. Was this you?${more > 0 ? ` (${more} more after this)` : ""}`,
    acts: [{ label: "It was me", run: () => { devKnow(d); usRefresh(); } }, { label: "Not me", danger: true, fb: NOT_ME_FB, run: () => notMe(d) }] });
}
const NOT_ME_FB = { busy: "Signing it out…", done: "Signed out", fail: "Not signed out" };
async function notMe(d) {
  await accountRpc("hive_device_out", { p_token: account.token, p_id: d.id });
  await devicesCheck(true).catch(() => {});
  usRefresh();
  confirmBox({ title: "Signed out. Now change your password", ok: "Change password…", icon: "key", tone: "warn", danger: false, cancel: "Not now", size: "md", text: "Whoever signed in knows your password.",
    extra: () => fmPoints([
      { icon: "key", title: "A new password keeps them out", text: "Without one they can sign in again." },
      { icon: "copy", title: "They may have copied your server list and keys", text: "Tell the people in your private servers: an admin can change a protected server's key." }]) })
    .then((yes) => yes && accountDialog("change").then(() => usRefresh({ nav: true })));
}
export function devicesStart() {
  devicesCheck();
  // (out of sight every other time: a minute less than twice, a timer isn't that exact there)
  setInterval(() => { if (!document.hidden || DEV.fresh.length) devicesCheck(); else if (Date.now() - DEV.tried > DEV_POLL * 2 - 60e3) devicesCheck(); }, DEV_POLL);
  addEventListener("focus", () => { if (Date.now() - DEV.tried > 60000) devicesCheck(); });
}

// My session stopped working. Another device may have ended it: say so, and erase this one if it was told to.
export async function sessionEnded(say = "") {
  const token = account.token, key = idVault.key, vid = idVault.id, k = devKnown();
  if (!token) return;
  account.clear();
  DEV.list = null; DEV.fresh = []; DEV.put = 0; devicesBar();
  resetRecheck(30000);
  let why = null;
  try { why = await accountRpc("hive_device_why", { p_token: token }); } catch {}
  if (!why) { usRefresh({ nav: true }); if (say) toast(say); return; }
  if (why.wipe && key && k && why.wipe.vid === vid) {
    let o = null;
    try { o = await unseal(key, "hive/wipe/v1", why.wipe.iv, why.wipe.ct); } catch {}
    if (o && o.dev === k.me && o.at > k.at) return GUEST ? guestWipe() : wipeDevice();
  }
  usRefresh({ nav: true });
  if (await confirmBox({ title: "This device was signed out", ok: "Sign in again", icon: "logout", tone: "warn", danger: false, cancel: "Not now",
    text: `Another device signed in to your account signed this one out (${whenText(why.at)}). If that wasn't you, someone knows your password: sign in here and change it, or use your recovery code.` }))
    accountDialog("signin").then(() => usRefresh({ nav: true }));
}

// --- "Where you're signed in", in Settings → My Account
export function devicesPart() {
  let state = DEV.list || DEV.missing ? "" : "wait", draw = () => {};
  const look = () => devicesCheck(true).then(() => { state = ""; }, () => { state = "fail"; }).then(() => draw());
  const again = { label: "Try again", icon: "refresh", run: () => { if (!DEV.list) { state = "wait"; draw(); } look(); } };
  const row = (d) => {
    const isNew = DEV.fresh.some((x) => x.id === d.id), what = devWhat(d);
    return { icon: devIcon(d), title: what, badges: [d.me && { text: "This device", tone: "ok" }, isNew && { text: "New", tone: "warn" }],
      sub: d.me || isNew || !d.seen ? `Signed in ${whenText(d.at)}` + (d.me || !d.seen ? "" : ` · last here ${whenText(d.seen)}`) : `Last here ${whenText(d.seen)} · signed in ${whenText(d.at, false)}`, // (a new one: to the minute)
      acts: d.me ? [] : isNew ? [{ words: true, label: "It was me", aria: `It was me: ${what}`, run: () => { devKnow(d); draw(); } }, { words: true, label: "Not me", aria: `It was not me: sign out ${what}`, danger: true, fb: NOT_ME_FB, run: () => notMe(d) }]
        : [{ words: true, label: "Sign out", aria: `Sign out ${what}`, run: () => { outFlow(d); } }] };
  };
  const body = () => {
    if (DEV.missing) return lsEmpty({ small: true, icon: "monitor", text: "Not set up on this Hive yet: its owner has to run setup-devices.sql." });
    if (!DEV.list) return state === "fail" ? lsEmpty({ small: true, icon: "warn", title: "Couldn't load your devices", text: "Check your connection.", act: again }) : lsWait(2);
    const rank = (d) => (d.me ? 2 : DEV.fresh.some((x) => x.id === d.id) ? 1 : 0);
    return lsList({ label: "Where you're signed in", rows: [...DEV.list].sort((a, b) => rank(b) - rank(a) || (b.seen || b.at) - (a.seen || a.at)).map(row) });
  };
  const el = fmLive((redo) => {
    draw = redo;
    return fmGroup({ title: "Where you're signed in", bare: true, desc: "Hive tells you on your other devices when someone signs in to your account.",
      more: "A device's name is encrypted with your account's key: the database keeps it, but can't read it. Signing a device out stops its sync. What Hive already keeps on it stays there, unless you also erase it.",
      act: DEV.list && DEV.list.length > 2 && fmBtn({ label: "Sign out all others…", small: true, run: () => { outAllFlow(); } }),
      foot: DEV.list && state === "fail" && "Couldn't check just now: this is from earlier." }, body());
  });
  look();
  return el;
}
async function outFlow(d) {
  const wipe = idVault.key ? fmTick({ id: "devWipe", title: "Also erase Hive on it", desc: "Lost it, or it's someone else's? It erases itself the next time Hive opens there with internet." }) : null;
  const twin = (DEV.list || []).some((x) => x.id !== d.id && !x.me && devWhat(x) === devWhat(d)); // (two by the same name: say which one)
  if (!(await confirmBox({ title: `Sign out ${devWhat(d)}?`, ok: "Sign out", extra: () => wipe,
    text: (twin ? `The one that signed in ${whenText(d.at)}. ` : "") + "It stops syncing with your account. What Hive already keeps on it (your identity and the servers you're in) stays there, so whoever has it could still read those servers.",
    run: async () => {
      const order = wipe && wipe.input.checked ? await idVault.seal("wipe", { dev: d.id, at: Date.now() }) : null;
      await accountRpc("hive_device_out", { p_token: account.token, p_id: d.id, p_wipe: order });
    }, fb: { busy: "Signing it out…", done: "Signed out", fail: "Not signed out" } }))) return;
  await devicesCheck(true).catch(() => {});
  usRefresh();
}
async function outAllFlow() {
  const n = DEV.list.filter((d) => !d.me).length;
  if (!(await confirmBox({ title: `Sign out your ${n} other devices?`, ok: "Sign out all", danger: true, size: "md",
    text: "They stop syncing with your account. What Hive already keeps on them stays there.",
    extra: (box) => fmNote({ icon: "key", text: "Does someone know your password? Change it instead: that signs the others out too, and keeps them out.", act: { label: "Change password…", run: () => { box._w.close(); accountDialog("change").then(() => usRefresh({ nav: true })); } } }),
    run: () => accountRpc("hive_device_out", { p_token: account.token }).then(() => true), fb: { busy: "Signing them out…", done: "Signed out", fail: "Not signed out" } }))) return;
  await devicesCheck(true).catch(() => {});
  usRefresh();
}

// --- Delete my account: what goes and what stays, then the password
export function deleteAccountFlow() {
  const servers = [...S.servers.values()].filter((s) => !s.dm), own = servers.filter((s) => isOwner(s)), them = own.length > 1 ? "them" : "it";
  const names = own.slice(0, 5).map((s) => s.name).join(", ") + (own.length > 5 ? ` and ${own.length - 5} more` : "");
  const leave = servers.length > own.length ? fmTick({ id: "delLeave", title: "Leave my servers too", desc: "So you're off their member lists. Your other devices leave them too.", on: true }) : null;
  const pw = fmField({ id: "delPw", label: "Your password", type: "password", max: 200, autocomplete: "current-password" });
  const what = [
    own.length > 0 && fmNote({ tone: "bad", title: `You own ${names}`, text: `Nobody else can become the owner once you're gone. Hand ${them} over or delete ${them} first.` }),
    fmPoints([
      { icon: "trash", tone: "bad", title: "Gone for good", text: `Your username ${account.user}, your identity, server list, friends, settings and Notes to self. The recovery code stops working, and this device is erased too.` },
      { icon: "chat", title: "What you wrote stays", text: "Your messages stay in their servers and chats, where the people in them can read them. First delete the ones you don't want to leave there." },
      { icon: "monitor", title: "Your other devices are signed out", text: "What Hive keeps on them stays until you clear it there." },
      { icon: "user", title: "Your username becomes free", text: "Someone else can take it later." }]),
    leave,
    fmNote({ icon: "download", text: "Want to keep your messages, or come back one day? Make an encrypted backup first.", act: { label: "Back up…", run: () => { w.close(); backupFlow(); } } })];
  const first = (dir = 0) => ({ title: "Delete your account?", sub: "This can't be undone.", body: what, back: null, step: [1, 2], dir, acts: [{ label: "Cancel", close: true }, { label: "Go on", primary: true, danger: true, keep: true, run: () => { w.set(last()); } }] });
  const last = () => ({ title: "Enter your password", sub: "This is the last step: after it, your account is gone.", body: pw, back: () => w.set(first(-1)), step: [2, 2], dir: 1,
    acts: [{ label: "Cancel", close: true }, { label: "Delete my account", primary: true, danger: true, fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" }, run: gone }] });
  const gone = async () => {
    if (!pw.value) throw new Error("Enter your password.");
    try { await accountRpc("hive_delete_account", { p_token: account.token, p_auth: (await pwKeys(account.user, pw.value)).auth }); }
    catch (e) { throw devNo(e) ? new Error("Not set up on this Hive yet: its owner has to run setup-devices.sql.") : e; }
    account.clear();
    if (leave && leave.input.checked) {
      w.say("Leaving your servers…", "ok");
      await Promise.race([sleep(8000), Promise.allSettled(servers.filter((s) => !isOwner(s)).map(sendLeave))]);
    }
    return true;
  };
  const w = dialogBox({ id: "dlgDelAcc", icon: "trash", tone: "danger", size: "md", ...first() });
  return w.done.then((ok) => (ok ? (GUEST ? guestWipe() : wipeDevice()) : undefined));
}
