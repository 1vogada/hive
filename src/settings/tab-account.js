import { colorFor, DEMO_USER, GUEST, initials, store, toast } from "../core/helpers.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { account } from "../account/accounts.js";
import { idVault } from "../account/vault.js";
import { accountDialog, signOut } from "../account/server-list.js";
import { safetyNumber } from "../server/settings-dialog.js";
import { avatarRef, profileLocal } from "../people/profiles.js";
import { paintImg } from "../people/pictures.js";
import { profileEditor } from "../people/edit-profile.js";
import { pushOff } from "../chat/push.js";
import { soundPref, SOUNDS } from "./sound-theme.js";
import { cur } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { RECEIPTS, receiptsMode } from "../chat/delivery.js";
import { isKey, prefs } from "./prefs.js";
import { setBlur } from "./look-away.js";
import { setStatus } from "./status.js";
import { railOrder } from "../ui/server-folders.js";
import { applySynced, settingsSync } from "./sync.js";
import {
  closeUserSettings, usBtn, usCopyVal, usGo, usH, usHr, usId, usP, usPill, usRefresh, usRenderSection, usRow, usSwitch,
} from "./page.js";
import { usSocialPrivacy } from "../dm/home.js";
import { guestKeep, guestLeave, guestWipe, setupWizard } from "../account/setup.js";
import { usDeleteAccount, usDevices } from "../account/devices.js";
import { usBackup } from "../account/backup.js";
import { installApp, isInstalledApp } from "../ui/install-app.js";

// --- My Account
// mode/opts: accountDialog's; the page redraws once the dialog is done (signed in or not)
function usAccountDialog(mode, opts) { return accountDialog(mode, opts).then(() => usRefresh({ nav: true })); }
export async function usLogout() {
  // signing out alone leaves the identity and the server keys here: whoever opens Hive next reads everything. The box is
  // only offered when it's all in the account too (and not in a guest tab, which forgets itself).
  const all = account.token && idVault.key && !GUEST ? mkEl("input", { type: "checkbox", id: "logoutAll" }) : null;
  if (!(await confirmBox({ title: "Log out?", ok: "Log out",
    text: "Your identity, servers and settings stay on this device, so anyone who uses it can still open Hive and read your messages.",
    extra: all && (() => mkEl("label", { class: "check", for: "logoutAll" }, all, mkEl("span", { text: "Remove everything from this device too. Do this on a computer other people use. Signing in again brings it back, except unsent drafts, plugins and AI keys." }))) }))) return;
  await signOut();
  if (all && all.checked) return wipeDevice();
  usRefresh({ nav: true });
}
function usMeCard(extra) {
  const av = mkEl("div", { class: "avatar lg", text: initials(S.name || "?") });
  av.style.background = colorFor(S.name || "?");
  const s = cur();
  paintImg(av, s || [...S.servers.values()][0] || null, (s && avatarRef(s, s.me)) || profileLocal().av); // like renderMe
  return mkEl("div", { class: "us-card us-me" }, av,
    mkEl("div", { class: "us-me-text" },
      mkEl("div", { class: "us-me-name", text: S.name || "No name yet" }),
      mkEl("div", { class: "us-desc", text: account.token ? "Hive account: " + account.user + (GUEST ? " (in a guest tab)" : "") : GUEST ? "Guest: everything is gone when you close this tab" : "Not signed in: everything stays in this browser" })),
    extra);
}
export function usAccount(el) {
  el.append(usMeCard(usBtn("Edit profile", () => usGo("profile"), "primary")));
  el.append(usH("Hive account"));
  if (GUEST && !account.token) {
    el.append(usP("You're a guest: your identity, servers and settings live only in this browser tab, and are gone when you close it. Make an account to keep them, or sign in to one you have: it stays in this tab only too."),
      mkEl("div", { class: "us-btns" },
        usBtn("Keep it: make an account", () => guestKeep().then(() => usRefresh({ nav: true })), "primary"),
        usBtn("Sign in", () => usAccountDialog("signin")),
        usBtn("Leave guest mode", guestLeave)));
  } else if (!account.token) {
    el.append(usP("An account keeps your identity, server list, GIF favorites and settings on all your devices. Just a username and a password, no email. Your password never leaves this device."),
      mkEl("div", { class: "us-btns" },
        usBtn("Sign in", () => usAccountDialog("signin"), "primary"),
        usBtn("Create an account", () => usAccountDialog("signup"))),
      mkEl("div", { class: "us-btns" }, usBtn("Forgot your password? Use your recovery code", () => usAccountDialog("recover"), "link-btn")));
  } else {
    el.append(
      usRow({ title: "Username", desc: "For signing in. People in your servers see your display name, not this.", ctl: mkEl("span", { class: "us-value", text: account.user }) }),
      usRow({ title: "Password", desc: "Changing it signs your other devices out.", ctl: usBtn("Change password", () => usAccountDialog("change")) }),
      idVault.key
        ? usRow({ title: "Identity and server sync", desc: "This device uses your account's identity, and your server list follows you to every device you sign in on.", ctl: usPill("On", "ok") })
        : usRow({ title: "Identity and server sync", desc: "Off on this device. Enter your password once here to keep your identity and server list in sync.",
          ctl: usBtn("Sync identity and servers…", () => usAccountDialog("signin", { reason: "Enter your password once on this device to keep your identity and server list in sync." }), "primary") }),
      usRow({ title: "Recovery code", desc: "You saw it once: when you made the account or last reset your password. It's the only way back in if you forget your password, and nobody can reset it for you. Keep it in a password manager. Resetting your password with it gives you a new one." }),
      mkEl("div", { class: "us-btns" }, usBtn("Sign out", usLogout, "us-danger")));
    usDevices(el);
  }
  el.append(usHr(), usH("Your identity"),
    usP("Messages, reactions and changes you make are signed with a key that lives in this browser" + (account.token && idVault.key ? " (and, encrypted, in your account)" : "") + "."),
    usRow({ title: "User ID", desc: "A hash of your public key: the same in every server.", ctl: usCopyVal(ID.uid, "User ID copied") }),
    usRow({ title: "Safety number", desc: "Compare it with what a friend sees on your profile, in person or on a call. When it matches, messages from you really are from you.", ctl: usCopyVal(safetyNumber(ID.uid), "Safety number copied", "us-safety") }));
  // the setup wizard again (its own spot, away from Appearance)
  el.append(usHr(), usH("Setup"),
    usRow({ title: "Setup wizard", desc: "The first-run steps again: account, name, light or dark, and joining a server.", ctl: usBtn("Run setup again", () => { closeUserSettings(); setupWizard({ again: true }); }) }));
  if (account.token) { el.append(usHr(), usH("Danger zone")); usDeleteAccount(el); }
}

// --- Profile: the Edit profile form itself, inline
export function usProfile(el) {
  const s = cur() || railOrder().map((id) => S.servers.get(id)).find((x) => x && x.g) || null;
  el.append(usP("Everyone in your servers sees your profile, encrypted like your messages. Your name, pronouns, about me, picture and banner are the same everywhere; a nickname and picture can also be set for one server."));
  const ed = profileEditor({ srv: s, pickServer: true, cancelText: "Reset", onSaved: () => usRenderSection({ keepScroll: true }), onCancel: () => usRenderSection({ keepScroll: true }) });
  el.append(mkEl("div", { class: "us-profile" }, ed.el));
}

// --- Privacy & Safety
export function usPrivacy(el) {
  usSocialPrivacy(el); // friends and direct messages
  el.append(usH("Who sees what"),
    mkEl("ul", { class: "us-list" },
      mkEl("li", { text: "Your name, profile, status and messages are encrypted in your browser. Only people with a server's invite link can read them; the database only stores ciphertext and hashes." }),
      mkEl("li", { text: "Your Hive account (if you make one) never sees your password or recovery code, only a stretched form of them." })));
  const inv = usId();
  el.append(usRow({ title: "Appear offline (Invisible)", id: inv,
    desc: "You show as offline to everyone, but can still read and send. Same as picking Invisible under Status.",
    ctl: usSwitch(inv, prefs.status === "invisible", (on) => { setStatus(on ? "invisible" : "online"); }) }));
  const blur = usId();
  el.append(usRow({ title: "Hide the chat when I look away", id: blur,
    desc: "Messages, names and what you're typing blur while Hive's window isn't the one in front, and clear up when you click it.",
    ctl: usSwitch(blur, prefs.blur, setBlur) }));
  el.append(usHr(), usH("Read receipts"),
    usP(`Set per server by people who can manage it (Server settings → Privacy → Read receipts). "${RECEIPTS.delivered}": others only see that a message reached someone. "${RECEIPTS.read}": your app also tells the sender when you've read it. In a server with view-once mode on, your app always tells everyone what you've seen (that's how messages know when to disappear).`));
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  if (!servers.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  else el.append(mkEl("ul", { class: "us-kv" }, servers.map((s) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: s.name }), usPill(RECEIPTS[receiptsMode(s)] + (s.vo ? " · view-once" : ""), receiptsMode(s) === "read" ? "warn" : "")))));
  const plain = [];
  for (const s of servers) for (const c of s.channels.values()) if (c.plain) plain.push(`🔓 #${c.name} in ${s.name}`);
  el.append(usHr(), usH("Channels that aren't encrypted"),
    usP("Channels marked with an open lock are stored as plain text so tools like Claude can read and post there with the site's public key. Anyone who has that key can read them, so don't put secrets there."),
    plain.length ? mkEl("ul", { class: "us-list" }, plain.slice(0, 30).map((t) => mkEl("li", { text: t }))) : usP("None in your servers.", "us-desc us-empty"));
  // (settings regroup) Danger zone → Clear local data moved to Devices & Data
}
// all of this person's hive-* keys (store keys; the demo's shared "database" excluded)
export function usLocalKeys() { return store.keys("hive-"); }
async function usClearLocal() {
  const synced = !!(account.token && idVault.key);
  const ok = await confirmBox({
    title: "Clear local data?",
    text: (synced ? "You're signed in with sync on: sign in again afterwards to get your identity, servers and settings back. "
      : "You're not syncing with a Hive account, so your identity is gone for good and you'll need the invite links to get back into your servers. ")
      + (account.token ? "This signs you out and reloads the page." : "The page reloads afterwards."),
    ok: "Clear and reload",
  });
  if (!ok) return;
  if (account.token) { try { await signOut(); } catch (e) { console.error(e); } }
  if (GUEST) return guestWipe(); // a guest's data is all in this tab: same as leaving guest mode
  await wipeDevice();
}
// everything Hive keeps here for this person, then a fresh start
export async function wipeDevice() {
  await pushOff(); // no more notifications here for whoever this was
  await HiveTheme.dropAllImgs(); // background images (IndexedDB)
  try { if (window.indexedDB && !DEMO_USER) indexedDB.deleteDatabase("hive-meta"); } catch {} // the kept settings logs (sealed, but they show which servers this device was in)
  for (const k of usLocalKeys()) store.del(k);
  store.frozen = true; // nothing this tab still has in memory is written back before it's gone
  try { sessionStorage.clear(); } catch {}
  location.reload();
}

// --- Devices & Data
export function usData(el) {
  const bytes = usLocalKeys().reduce((n, k) => n + k.length + (store.get(k) || "").length, 0);
  el.append(usH("This device"),
    usRow({ title: "Identity", desc: account.token && idVault.key ? "Kept in this browser and, encrypted, in your Hive account." : GUEST ? "Kept only in this tab: closing it ends this guest. A Hive account keeps it." : "Kept only in this browser. A Hive account keeps it safe on your other devices too.", ctl: usPill(account.token && idVault.key ? "Synced" : GUEST ? "This tab" : "This browser", account.token && idVault.key ? "ok" : "") }),
    usRow({ title: "Servers", desc: account.token && idVault.key ? "Your server list syncs with your account." : "Your server list is kept in this browser.", ctl: mkEl("span", { class: "us-value", text: String(S.servers.size) }) }),
    usRow({ title: "Storage used", desc: "What Hive keeps in this browser for you (messages are not stored here, they're read from the database).", ctl: mkEl("span", { class: "us-value", text: (bytes * 2 / 1024).toFixed(bytes > 5000 ? 0 : 1) + " KB" }) }));
  if (!isInstalledApp()) el.append(usRow({ title: "Install Hive as an app", desc: "Its own window and icon, and notifications on more phones. Also the button at the bottom of the server list.", ctl: usBtn("Install…", installApp, "primary") }));
  const file = mkEl("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usImport(f); } });
  el.append(usHr());
  usBackup(el);
  el.append(usHr(), usH("Export and import settings"),
    usP("A JSON file with your settings: theme, emoji, sounds, status, notification levels, keywords, appearance and folders. No keys, no invite links."),
    mkEl("div", { class: "us-btns" }, usBtn("Export settings", usExport), usBtn("Import settings…", () => file.click()), file));
  // (settings regroup) was at the bottom of Privacy & Safety
  el.append(usHr(), usH("Danger zone"),
    usRow({ title: "Clear local data", cls: "us-danger-row",
      desc: "Removes everything Hive keeps in this browser for you: identity key, server list, settings, drafts, saved messages, your own sound and background pictures. Other people and your other devices are not affected.",
      ctl: usBtn("Clear local data…", usClearLocal, "us-danger") }));
}
function usSettingsFile() {
  return { kind: "hive-settings", ...settingsSync.snapshot(), sound: S.sound, soundName: soundPref.name === "custom" ? undefined : soundPref.name, soundVol: soundPref.vol };
}
function usExport() {
  const blob = new Blob([JSON.stringify(usSettingsFile(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = mkEl("a", { href: url, download: `hive-settings-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("Settings exported");
}
async function usImport(f) {
  let v = null;
  try { if (f.size < 300000) v = JSON.parse(await f.text()); } catch {}
  if (!v || typeof v !== "object" || v.v !== 1 || (v.kind && v.kind !== "hive-settings")) return toast("That isn't a Hive settings file");
  applySynced(v); // the same path as settings loaded from the account
  if (isKey(SOUNDS, v.soundName) && v.soundName !== "custom") store.set("hive-sound-name", v.soundName);
  if (typeof v.soundVol === "number" && v.soundVol >= 0 && v.soundVol <= 1) store.set("hive-sound-vol", String(v.soundVol));
  settingsSync.touch(); // and on to the account, when signed in
  toast("Settings imported");
  usRenderSection({ keepScroll: true });
}
