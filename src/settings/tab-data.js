import { clean } from "../shared/basics.js";
import { DEMO_USER, GUEST, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmFacts, fmGroup, fmNote, fmPoints, fmRow } from "../kit/form.js";
import { account } from "../account/accounts.js";
import { accountDialog, signOut } from "../account/server-list.js";
import { pushOff } from "../chat/push.js";
import { fmtSize } from "../chat/files.js";
import { soundPref, SOUNDS } from "./sound-theme.js";
import { confirmBox } from "../ui/dialogs.js";
import { isKey } from "./prefs.js";
import { sameSettings } from "./merge.js";
import { applySynced, settingsSync } from "./sync.js";
import { usRefresh, usRenderSection } from "./page.js";
import { inAccount } from "./tab-account.js";
import { guestKeep, guestWipe } from "../account/setup.js";
import { backupFlow, backupPart } from "../account/backup.js";
import { installApp, isInstalledApp } from "../ui/install-app.js";


// ---------- User settings → Devices & Data ----------
// What Hive keeps in this browser, and how to take it along (a backup, the settings as a file) or clear it. Where you're
// signed in is on My Account (account/devices.js); the encrypted backup is account/backup.js.

// all of this person's hive-* keys (store keys; the demo's shared "database" excluded)
export function usLocalKeys() { return store.keys("hive-"); }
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

// --- what is here, and how much of it
// [words, which keys]: the first that fits counts it, the last takes the rest
const USES = [
  ["Identity, servers and friends", /^hive-(identity|ecdh|session|vault|servers|me-|keys-|ck-|social|dmk|dir|devices|nicks|roster|joins|exports|sav-|name$)/],
  ["Drafts, saved messages and notes", /^hive-(draft|saved|outbox|pnotes|notes|wb-)/],
  ["Plugins", /^hive-plugin/],
  ["Your own sound", /^hive-sound-custom/],
  ["Settings, and what you've read", /./],
];
const LOCAL_FULL = 5 * 1024 * 1024; // (letters: what most browsers give a site to keep, 5 million of them)
const kb = (n) => (n < 1024 ? "under 1 KB" : fmtSize(n));
function usesOf() {
  const n = USES.map(() => 0);
  for (const k of usLocalKeys()) n[USES.findIndex(([, re]) => re.test(k))] += k.length + (store.get(k) || "").length;
  return { all: n.reduce((a, b) => a + b, 0), parts: USES.map(([label], i) => ({ label, n: n[i], i })).filter((x) => x.n) };
}
function usesBar() {
  const { all, parts } = usesOf(), full = all / LOCAL_FULL;
  return mkEl("div", { class: "data-use" },
    mkEl("div", { class: "data-use-h" }, mkEl("b", {}, `${kb(all * 2)} used`), mkEl("span", {}, full > 0.7 ? `${Math.min(100, Math.round(full * 100))}% of what this browser gives Hive` : "There is plenty of room")),
    mkEl("div", { class: "data-bar", role: "img", "aria-label": parts.map((x) => `${x.label}: ${kb(x.n * 2)}`).join(", ") }, parts.map((x) => mkEl("i", { class: "u" + x.i, style: `flex-grow:${Math.max(x.n, all * 0.012)}` }))),
    mkEl("ul", { class: "data-key", "aria-hidden": "true" }, parts.map((x) => mkEl("li", {}, mkEl("i", { class: "u" + x.i }), mkEl("span", {}, x.label), mkEl("b", {}, kb(x.n * 2))))),
    full > 0.7 && fmNote({ tone: "warn", text: "When it is full, Hive can't keep new drafts or settings here. Your own sound and plugins take the most." }));
}
function herePart() {
  const synced = inAccount(), n = [...S.servers.values()].filter((s) => !s.dm).length;
  const facts = [
    { icon: "key", label: "Identity", value: synced ? "Here and, encrypted, in your account" : GUEST ? "Only in this tab" : "Only in this browser" },
    { icon: "home", label: "Servers", value: `${n}${synced ? ", in your account too" : ""}` },
    { icon: "chat", label: "Messages", value: "Not kept here: read from the database each time" }];
  const box = fmFacts(facts);
  HiveTheme.listImgs().then((l) => { if (l.length) box.replaceWith(fmFacts([...facts, { icon: "image", label: "Background pictures", value: `${l.length}, only in this browser` }])); }).catch(() => {});
  return fmGroup({ title: "This device" }, box, usesBar(),
    !isInstalledApp() && fmRow({ title: "Install Hive as an app", icon: "install", desc: "Its own window and icon, and notifications on more phones.", ctl: fmBtn({ label: "Install…", aria: "Install Hive as an app", run: () => { installApp(); } }) }));
}

// --- settings as a file
const IMP = { name: "", before: null, after: null }; // the file that was just read, and the settings from before it and with it
const settingsHere = () => ({ ...settingsSync.snapshot(), soundName: soundPref.name, soundVol: soundPref.vol });
function usSettingsFile() {
  const v = settingsHere();
  return { kind: "hive-settings", at: Date.now(), ...v, soundName: v.soundName === "custom" ? undefined : v.soundName }; // (a sound of my own isn't in the file)
}
function usExport() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(usSettingsFile(), null, 2)], { type: "application/json" }));
  const a = mkEl("a", { href: url, download: `hive-settings-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("Settings exported");
}
function settingsUse(v) {
  applySynced(v); // the same path as settings loaded from the account
  if (isKey(SOUNDS, v.soundName) && (v.soundName !== "custom" || store.get("hive-sound-custom"))) store.set("hive-sound-name", v.soundName);
  if (typeof v.soundVol === "number" && v.soundVol >= 0 && v.soundVol <= 1) store.set("hive-sound-vol", String(v.soundVol));
  settingsSync.touch(); // and on to the account, when signed in
}
async function usImport(f) {
  let v = null;
  try { if (f.size < 300000) v = JSON.parse(await f.text()); } catch {}
  if (!v || typeof v !== "object" || v.v !== 1 || (v.kind && v.kind !== "hive-settings")) return toast("That isn't a Hive settings file");
  const before = settingsHere();
  settingsUse(v); // (that draws this page already)
  Object.assign(IMP, { name: clean(f.name, 60), before, after: settingsHere() });
  usRenderSection({ keepScroll: true });
}
function filePart() {
  const file = mkEl("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usImport(f); } });
  if (IMP.before && !sameSettings(IMP.after, settingsHere())) IMP.before = null; // (something else was changed since: that would be lost with it)
  const undo = () => { settingsUse(IMP.before); IMP.before = null; usRenderSection({ keepScroll: true }); toast("Your settings from before are back"); };
  return fmGroup({ title: "Export and import settings", desc: "Your theme, sounds, status, notification levels, keywords, appearance and folders. No keys and no invite links." },
    IMP.before && fmNote({ tone: "ok", title: "Settings imported", text: `From ${IMP.name}.`, act: { label: "Undo", icon: "undo", run: undo } }),
    fmRow({ title: "Export settings", icon: "download", desc: "A small file for another account or browser.", ctl: fmBtn({ label: "Export", aria: "Export settings", run: usExport }) }),
    fmRow({ title: "Import settings", icon: "upload", desc: "Puts a file's settings in place of the ones you have now.", ctl: [fmBtn({ label: "Choose a file…", aria: "Import settings: choose a file", run: () => file.click() }), file] }));
}

// --- clear this browser
async function clearLocalFlow() {
  const synced = inAccount();
  const ok = await confirmBox({ title: "Clear local data?", ok: "Clear and reload", icon: "trash", size: "md",
    text: "Everything Hive keeps in this browser for you goes" + (account.token ? ", and you're signed out." : "."),
    extra: (box) => [
      !synced && fmNote({ tone: "bad", title: GUEST ? "This guest is gone for good" : "Your identity is only here", text: GUEST ? "Its identity isn't in an account." : "It is gone for good, and you need the invite links to get back into your servers.",
        act: { label: "Back up first…", run: () => { box._w.close(); backupFlow(); } } }),
      fmPoints([
        { icon: "trash", tone: "bad", title: "Goes", text: "Your identity key, server list, settings, drafts, saved messages, your own sound and background pictures." },
        synced && { icon: "refresh", tone: "ok", title: "Comes back when you sign in again", text: "Your identity, servers, friends and settings. Unsent drafts, your own sound and pictures, plugins and AI keys don't." },
        { icon: "users", title: "Stays", text: "What you wrote, for everyone who can read it. Your other devices don't change." }])] });
  if (!ok) return;
  if (account.token) { try { await signOut(); } catch (e) { console.error(e); } }
  if (GUEST) return guestWipe(); // a guest's data is all in this tab: same as leaving guest mode
  await wipeDevice();
}

export function usData(el) {
  if (!account.token) el.append(fmNote({ tone: "warn", title: GUEST ? "Everything is only in this tab" : "Everything is only in this browser", text: GUEST ? "Closing it ends this guest. An account keeps it." : "If its data is cleared or this device is lost, your identity and servers are gone. An account or a backup keeps them.",
    act: { label: GUEST ? "Keep it: make an account" : "Create an account", run: () => { (GUEST ? guestKeep() : accountDialog("signup")).then(() => usRefresh({ nav: true })); } } }));
  el.append(herePart(), ...backupPart(), filePart(),
    fmGroup({ title: "Clear this browser" }, fmRow({ title: "Clear local data", icon: "trash", tone: "danger", desc: "Your identity key, servers, settings, drafts and pictures, in this browser only.", ctl: fmBtn({ label: "Clear…", aria: "Clear local data", danger: true, run: () => { clearLocalFlow(); } }) })));
}
