import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { GUEST, store, toast } from "../core/helpers.js";
import { unseal } from "../core/crypto.js";
import { S } from "../core/state.js";
import { account, accountRpc } from "./accounts.js";
import { idVault, pwKeys } from "./vault.js";
import { accountDialog } from "./server-list.js";
import { sendMeta } from "../server/lifecycle.js";
import { isOwner } from "../server/governance.js";
import { sleep } from "../protected/keys.js";
import { mkEl } from "../server/settings-dialog.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { usBtn, usH, usP, usPill, usRefresh, usRow } from "../settings/page.js";
import { wipeDevice } from "../settings/tab-account.js";
import { fmtWhen } from "../chat/side-panels.js";
import { guestWipe } from "./setup.js";
import { resetRecheck } from "./resets.js";
import { isInstalledApp } from "../ui/install-app.js";

// ---------- your devices: where you're signed in, the new sign-in warning, deleting the account ----------
// The database side is setup-devices.sql. Every sign-in (a session) has an id, when it was last here, and a name such as
// "Chrome on Windows", sealed with the account's vault key: the database keeps it but can't read it.
//
// New sign-in warning: each device remembers which sign-ins it knows (DEV_KNOWN) and asks about any other. It's kept on
// the device only, on purpose: whoever signs in with your password can open everything in the account, so a "that was
// me" kept there could be written by them.
//
// Signing out from afar: the session ends in the database, so that device stops syncing the next time it talks to it.
// What it already has (identity, server keys) stays there, unless you also ask it to erase itself. That order is sealed
// with the vault key and names the one device, so neither the database nor someone with only a stolen session can make
// one up; an order older than the device's own sign-in is ignored (nobody can play an old one again).
const DEV_KNOWN = "hive-devices"; // {acct, me: this device's id, at: since when this device is signed in, ids: [known]}
const DEV_POLL = 5 * 60000, DEV_PUT = 6 * 3600e3;
const DEV = { list: null, missing: false, tried: 0, put: 0, fresh: [], names: {}, busy: null };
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
async function devicesAsk() {
  const token = account.token;
  if (Date.now() - DEV.put > DEV_PUT || !devKnown()) {
    await accountRpc("hive_device_put", { p_token: token, p_label: idVault.key ? await idVault.seal("device", { n: deviceName() }) : null });
    DEV.put = Date.now();
  }
  const list = await accountRpc("hive_devices", { p_token: token });
  if (token !== account.token || !Array.isArray(list)) return;
  DEV.missing = false;
  DEV.list = [];
  for (const d of list) {
    let n = "";
    try { const l = await idVault.unseal("device", d.label); n = l ? clean(l.n, 60) : ""; } catch {}
    DEV.list.push({ id: String(d.id), at: Date.parse(d.at) || 0, seen: Date.parse(d.seen) || 0, me: d.me === true, name: n });
  }
  let k = devKnown();
  const me = DEV.list.find((d) => d.me);
  if (!k) devSave(k = { acct: account.user, me: me ? me.id : "", at: Date.now(), ids: DEV.list.map((d) => d.id) }); // the first look: what's there now is taken as known
  else if (me && k.me !== me.id) devSave(k = { ...k, me: me.id, at: Date.now(), ids: [...k.ids, me.id] }); // signed in again here
  const before = new Set(DEV.fresh.map((d) => d.id));
  DEV.fresh = DEV.list.filter((d) => !d.me && !k.ids.includes(d.id));
  if (DEV.fresh.some((d) => !before.has(d.id))) devicesPing();
  devicesBar();
}
const devWhat = (d) => d.name || "A device without a name";
function devicesPing() {
  if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body: `${devWhat(DEV.fresh[0])}. Was this you?`, tag: "hive-signin", icon: "icon-192.png", data: {} };
  try { if (S.swReg) S.swReg.showNotification("New sign-in to your Hive account", opts).catch(() => {}); else new Notification("New sign-in to your Hive account", opts); } catch {}
}
// the strip under the header: stays until it's answered
function devicesBar() {
  let bar = $("signinBar");
  const d = account.token ? DEV.fresh[0] : null;
  if (!d) { if (bar) bar.remove(); return; }
  if (!bar) { bar = mkEl("div", { id: "signinBar", class: "banner claim", role: "alert" }); $("demo").after(bar); }
  const more = DEV.fresh.length - 1;
  bar.textContent = "";
  bar.append(mkEl("span", { text: `New sign-in to your account: ${devWhat(d)}, ${fmtWhen(d.at)}. Was this you?${more ? ` (${more} more after this)` : ""}` }),
    usBtn("It was me", () => { const k = devKnown(); if (k) devSave({ ...k, ids: [...k.ids, d.id] }); DEV.fresh = DEV.fresh.filter((x) => x.id !== d.id); devicesBar(); }),
    usBtn("Not me", () => notMe(d), "danger-fill"));
}
async function notMe(d) {
  try { await accountRpc("hive_device_out", { p_token: account.token, p_id: d.id }); } catch (e) { return toast(e.message); }
  await devicesCheck(true).catch(() => {});
  usRefresh();
  if (await confirmBox({ title: "Signed out. Now change your password", ok: "Change password", danger: false,
    text: "Whoever signed in knows your password, and may have copied your server list and keys while they were in. A new password keeps them from signing in again. Tell people in your private servers too: an admin can change a protected server's key." }))
    accountDialog("change");
}
export function devicesStart() {
  devicesCheck();
  setInterval(() => { if (!document.hidden || DEV.fresh.length) devicesCheck(); else if (Date.now() - DEV.tried > DEV_POLL * 2) devicesCheck(); }, DEV_POLL);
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
  if (!why) { if (say) toast(say); return; }
  if (why.wipe && key && k && why.wipe.vid === vid) {
    let o = null;
    try { o = await unseal(key, "hive/wipe/v1", why.wipe.iv, why.wipe.ct); } catch {}
    if (o && o.dev === k.me && o.at > k.at) return GUEST ? guestWipe() : wipeDevice();
  }
  usRefresh({ nav: true });
  if (await confirmBox({ title: "This device was signed out", ok: "Sign in again", danger: false,
    text: `Another device signed in to your account signed this one out (${fmtWhen(why.at)}). If that wasn't you, someone knows your password: sign in here and change it, or use your recovery code.` }))
    accountDialog("signin").then(() => usRefresh({ nav: true }));
}

// --- the section in Settings → My Account
export function usDevices(el) {
  el.append(usH("Where you're signed in"));
  const box = mkEl("div", { class: "us-wall" }, usP("Looking…"));
  el.append(box);
  const draw = () => {
    box.textContent = "";
    if (DEV.missing) return box.append(usP("Not set up on this Hive yet: its owner has to run setup-devices.sql."));
    if (!DEV.list) return box.append(usP("Couldn't load your devices. Check your connection."));
    const known = devKnown();
    for (const d of DEV.list) {
      const isNew = known && !d.me && !known.ids.includes(d.id);
      box.append(usRow({ title: devWhat(d), desc: `Signed in ${fmtWhen(d.at)}` + (d.me ? "" : d.seen ? `, last here ${fmtWhen(d.seen)}` : ""),
        ctl: d.me ? usPill("This device", "ok") : mkEl("div", { class: "us-btns" }, isNew ? usPill("New", "warn") : null, usBtn("Sign out", () => outFlow(d))) }));
    }
    if (DEV.list.length > 2) box.append(mkEl("div", { class: "us-btns" }, usBtn("Sign out all other devices", outAllFlow, "us-danger")));
    box.append(usP("Hive tells you on your other devices when someone signs in to your account."));
  };
  if (DEV.list) draw();
  devicesCheck(true).then(draw, draw);
}
async function outFlow(d) {
  const wipe = idVault.key ? mkEl("input", { type: "checkbox", id: "devWipe" }) : null;
  if (!(await confirmBox({ title: `Sign out ${devWhat(d)}?`, ok: "Sign out",
    text: "It stops syncing with your account. What Hive already keeps on it (your identity and the servers you're in) stays there, so whoever has it could still read those servers.",
    extra: wipe && (() => mkEl("label", { class: "check", for: "devWipe" }, wipe, mkEl("span", { text: "Lost it, or it's someone else's? Also erase Hive on it, the next time Hive opens there with internet." }))),
    run: async () => {
      const order = wipe && wipe.checked ? await idVault.seal("wipe", { dev: d.id, at: Date.now() }) : null;
      await accountRpc("hive_device_out", { p_token: account.token, p_id: d.id, p_wipe: order });
    }, fb: { done: "Signed out", fail: "Not signed out" } }))) return;
  await devicesCheck(true).catch(() => {});
  usRefresh();
}
async function outAllFlow() {
  if (!(await confirmBox({ title: "Sign out all other devices?", ok: "Sign out all", danger: true,
    text: "Every device but this one stops syncing with your account. What Hive already keeps on them stays there. If someone knows your password, change it too: that also signs the others out.",
    run: () => accountRpc("hive_device_out", { p_token: account.token }), fb: { done: "Signed out", fail: "Not signed out" } }))) return;
  await devicesCheck(true).catch(() => {});
  usRefresh();
}

// --- Delete my account
export function usDeleteAccount(el) {
  el.append(usRow({ title: "Delete my account", cls: "us-danger-row",
    desc: "Removes your account and everything saved in it for good, and erases Hive on this device.", ctl: usBtn("Delete my account…", deleteAccountFlow, "us-danger") }));
}
async function deleteAccountFlow() {
  const servers = [...S.servers.values()].filter((s) => !s.dm), own = servers.filter((s) => isOwner(s));
  const names = own.slice(0, 5).map((s) => s.name).join(", ") + (own.length > 5 ? ` and ${own.length - 5} more` : "");
  const leave = servers.length > own.length ? mkEl("input", { type: "checkbox", id: "delLeave", checked: true }) : null;
  const li = (text) => mkEl("li", { text });
  const extra = () => mkEl("div", { class: "del-acc" }, mkEl("ul", { class: "us-list" },
      li(`Gone for good: your username ${account.user}, your identity, server list, friends, settings and Notes to self. The recovery code stops working too.`),
      li("Messages you sent stay in their servers and chats, where the people in them can read them. Delete the ones you don't want there first."),
      li("Your other devices are signed out, but what Hive keeps on them stays until you clear it there."),
      li("Someone else can take your username later."),
      own.length ? mkEl("li", { class: "warn-text", text: `You own ${names}. Nobody else can become the owner once you're gone: hand ${own.length > 1 ? "them" : "it"} over or delete ${own.length > 1 ? "them" : "it"} first.` }) : null),
    leave ? mkEl("label", { class: "check", for: "delLeave" }, leave, mkEl("span", { text: "Leave my servers too, so I'm off their member lists" })) : null);
  if (!(await confirmBox({ title: "Delete your account?", text: "This can't be undone.", ok: "Go on", danger: true, extra }))) return;
  const done = await ask({ title: "Enter your password to delete your account", hint: "This is the last step: your account is gone when you press Delete.", ok: "Delete my account", max: 200, password: true,
    run: async (pw) => {
      if (!pw) throw new Error("Enter your password.");
      try { await accountRpc("hive_delete_account", { p_token: account.token, p_auth: (await pwKeys(account.user, pw)).auth }); }
      catch (e) { throw devNo(e) ? new Error("Not set up on this Hive yet: its owner has to run setup-devices.sql.") : e; }
    }, fb: { done: "Deleted", fail: "Not deleted" } });
  if (done === null) return;
  account.clear();
  if (leave && leave.checked) {
    toast("Leaving your servers…");
    await Promise.race([sleep(8000), Promise.allSettled(servers.filter((s) => !isOwner(s)).map((s) => sendMeta(s, { k: "leave" })))]);
  }
  return GUEST ? guestWipe() : wipeDevice();
}
