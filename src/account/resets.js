import { clean } from "../shared/basics.js";
import { $, DEMO } from "../core/constants.js";
import { DEMO_USER, GUEST, store, userKey } from "../core/helpers.js";
import { getSb } from "../core/transport.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { account } from "./accounts.js";
import { sleep } from "../protected/keys.js";
import { PROFILE_KEY } from "../people/profiles.js";
import { applyTheme } from "../settings/sound-theme.js";
import { prefs, PREFS_KEY } from "../settings/prefs.js";
import { SETUP_DONE, SETUP_STEP } from "./setup.js";
import { wbWipe } from "../features/whiteboard.js";

// ---------- Hive resets ----------
// Whoever runs the database can start the whole Hive over (reset-everything.sql): every account,
// server and message is deleted, and the reset count ("epoch") in hive_meta goes up by one.
// hive_reset_info() (setup-reset.sql) gives {epoch, at, note, scope}; every start asks for it.
// This person (the device, a ?demo=<name> person or a guest tab: all through store) remembers the
// last epoch it dealt with (RESET_SEEN). When the database's is higher:
// - this person has Hive data (an identity, saved servers, a sign-in or a remembered account name):
//   the account and server parts of it are wiped (resetWipe), the look and feel stays, and a notice
//   says so (RESET_NOTICE: kept until it's answered, so a reload can't skip it), then the setup wizard;
// - nothing here yet (a true first visit): the epoch is just noted.
// No hive_reset_info (setup-reset.sql not run), offline or slow: nothing happens, the boot goes on.
// A tab that stays open through a reset finds out on coming back to it, every 15 minutes, or when
// something looks gone (signed out, a protected server unknown, a saved server with no rows):
// resetRecheck. It then stops (no more writes, no connections), shows the notice and starts again.
// Every later reset works the same: epoch 2, 3, ... (only reset-everything.sql again).
const RESET_SEEN = "hive-reset-seen";     // the last reset epoch dealt with here
const RESET_NOTICE = "hive-reset-notice"; // {epoch, at, note, scope, user, servers}: still to show
const RESET_THEN = "hive-reset-then" + (DEMO_USER ? "-as-" + DEMO_USER : ""); // sessionStorage: the notice's answer, over a reload
// known: the epoch this tab runs under (null: unknown, the check failed); tried: when it last asked
export const RESET = { info: null, known: null, tried: 0, checking: null, stopped: false };
// What a reset takes away, by group. Everything else stays: theme, custom themes and backgrounds
// (also the pictures in IndexedDB "hive-walls"), emoji style, recent emoji and skin tone, sounds,
// appearance, the default notification level, keywords, status, clock, GIF panel and pane sizes,
// the display name and the profile's text. A NEW key that belongs to an account or a server goes here.
const RESET_WIPE = {
  account: { keys: ["hive-session", "hive-session-user", "hive-vault-key", "hive-saved", "hive-settings-of", "hive-devices", "hive-exports", "hive-push"] },
  identity: { keys: ["hive-identity", "hive-identity-prev", "hive-ecdh-prev"] },
  servers: {
    keys: ["hive-servers", "hive-servers-gone", "hive-last", "hive-joins", "hive-inbox-read", "hive-saved", "hive-vo-note", "hive-outbox", "hive-split", "hive-events",
      "hive-social", "hive-dmk", "hive-inbox-cur", "hive-dir-pub"], // friends and direct messages: friends, DMs, groups, blocks; the inbox cursor; the directory card
    // per server, channel or thread: <prefix><id>... (hive-draft- also covers hive-draft-t-, and
    // hive-mute- the server and channel mute flags)
    prefixes: ["hive-me-", "hive-chan-", "hive-keys-", "hive-knock-", "hive-roster-name-", "hive-roster-prof-", "hive-claim-later-",
      "hive-rules-ok-", "hive-sav-", "hive-cats-closed-", "hive-threads-", "hive-read-", "hive-draft-", "hive-mute-",
      "hive-nsfw-ok-", "hive-guide-closed-", // (channel features: age-restriction click-through, folded guidelines; private channels' keys are in hive-keys-)
      "hive-seen-", // how far people have read (seen heads)
      "hive-ai-ok-", // "AI can read this channel" notices dismissed (AI modes)
      "hive-board-", // which issue-mode channels show as a board (issue board)
      "hive-dmreg-", "hive-rolepick-seen-",
      "hive-warn-seen-"], // the warnings I was already told about (warnings) // a DM's write gate registered (friends and direct messages; DMs' own keys are in hive-keys-, hive-me-, hive-read-...)
    // and inside hive-prefs / hive-profile: see resetWipe
  },
  setup: { keys: [SETUP_DONE, SETUP_STEP] }, // the setup wizard runs again
  plugins: { keys: ["hive-plugins", "hive-plugin-srv", "hive-plugin-registry", "hive-plugin-source", "hive-plugin-use"], prefixes: ["hive-plugin-data-", "hive-plugin-sdata-", "hive-plugin-code-"] }, // installed plugins (code from outside Hive too) and their data; my choices about server plugins, and their data per server (plugins)
};
// the groups a reset of this scope wipes. Only "all" exists so far (reset-everything.sql); a scope this
// version doesn't know counts as "all". Partial resets would branch here, for example
//   case "accounts": return ["account", "identity", "setup"];   (servers stay, the vault and sign-in go)
//   case "servers":  return ["servers"];                        (the account stays, its server list empties)
function resetGroups(scope) {
  switch (scope) {
    default: return ["account", "identity", "servers", "setup", "plugins"];
  }
}
export const resetSeen = () => Number(store.get(RESET_SEEN)) || 0;
// {epoch, at: ms, note, scope} from the database (the demo: localStorage "hive-demo-reset"), or null
async function resetFetch() {
  RESET.tried = Date.now();
  try {
    let d;
    if (DEMO) {
      await sleep(30);
      const raw = store.get("hive-demo-reset");
      if (raw === "missing") return null; // plays a database without setup-reset.sql
      d = raw ? JSON.parse(raw) : { epoch: 0 };
    } else {
      const r = await Promise.race([getSb().rpc("hive_reset_info"), sleep(5000).then(() => ({ error: { message: "timeout" } }))]);
      if (!r || r.error) return null; // not set up (PGRST202), offline or slow: carry on
      d = r.data;
    }
    const epoch = Number(d && d.epoch);
    if (!Number.isInteger(epoch) || epoch < 0) return null;
    const at = d.at ? Date.parse(d.at) : 0;
    RESET.info = { epoch, at: Number.isFinite(at) ? at : 0, note: clean(d.note, 500), scope: typeof d.scope === "string" ? d.scope : "all" };
    return RESET.info;
  } catch { return null; }
}
// anything of a Hive person here (in a guest tab: the guest's)
function resetHasData() {
  const list = store.json("hive-servers", []);
  return !!(store.get("hive-identity") || store.get("hive-session") || store.get("hive-session-user") || (Array.isArray(list) && list.length));
}
// an identity made after the reset (this device missed the epoch, say the check failed back then):
// everything here is newer than the reset and stays
function resetMadeAfter(info) {
  const id = store.json("hive-identity", null);
  return !!(info.at && id && Number(id.at) > info.at);
}
function resetNoticeFor(info) {
  const id = store.json("hive-identity", null) || {}, list = store.json("hive-servers", []);
  return { epoch: info.epoch, at: info.at, note: info.note, scope: info.scope,
    user: store.get("hive-session-user") || account.user || (typeof id.acct === "string" ? id.acct : ""),
    servers: Array.isArray(list) ? list.length : 0 };
}
function resetWipe(scope) {
  const groups = resetGroups(scope);
  const keys = new Set(groups.flatMap((g) => RESET_WIPE[g].keys || []));
  const pre = groups.flatMap((g) => RESET_WIPE[g].prefixes || []);
  if (groups.includes("account")) { account.token = ""; account.user = ""; } // read at load; nothing is synced any more
  for (const k of store.keys("hive-")) if (keys.has(k) || pre.some((p) => k.startsWith(p))) store.del(k);
  if (groups.includes("servers")) {
    try { if (window.indexedDB) indexedDB.deleteDatabase("hive-meta"); } catch {} // the kept settings logs (mcacheGet)
  wbWipe();
    // server and channel ids in the settings (notification levels, folders), and the profile's
    // pictures (files in a server's folder of the bucket, which the reset empties)
    // (the stored ones, edited as they are: another tab may have changed them since this one loaded prefs)
    prefs.notif.s = {}; prefs.notif.c = {}; prefs.notif.u = {}; prefs.folders = []; prefs.chat.pv = {}; // pv: preview before sending, per server (chat box settings)
    const sp = store.json(PREFS_KEY, null);
    if (sp && typeof sp === "object") {
      if (sp.notif && typeof sp.notif === "object") { sp.notif.s = {}; sp.notif.c = {}; sp.notif.u = {}; }
      sp.folders = [];
      if (sp.chat && typeof sp.chat === "object") sp.chat.pv = {};
      store.set(PREFS_KEY, JSON.stringify(sp));
    }
    const p = store.json(PROFILE_KEY, null);
    if (p && typeof p === "object" && ("av" in p || "bn" in p)) { delete p.av; delete p.bn; store.set(PROFILE_KEY, JSON.stringify(p)); }
  }
  try { sessionStorage.removeItem("hive-switched"); } catch {}
}
// Another account takes this device over (identitySync, just before it reloads): what belongs to the person before
// goes. Their servers with the keys, drafts and read places, their friends, DMs and groups (these used to be merged
// into the new account), keys this device used before theirs, their plugins, AI key, name and profile. It is all in
// their own account, apart from unsent drafts, plugins and the AI key. (Their settings: settingsSync.load.)
const TAKEOVER = ["hive-identity-prev", "hive-ecdh-prev", "hive-ai", "hive-ai-moved", "hive-devices", "hive-exports", "hive-name", PROFILE_KEY, "hive-nicks", "hive-pnotes",
  "hive-emoji-recent", "hive-react-counts", "hive-klipy-id", "hive-sound-custom", "hive-sound-name", "hive-sound-vol", "hive-notes-flash"]; // (not hive-kdf2: the new account is in it by now, the guard against sending its password the old way)
export function takeoverWipe() {
  const parts = [RESET_WIPE.servers, RESET_WIPE.plugins], keys = new Set([...TAKEOVER, ...parts.flatMap((g) => g.keys)]), pre = parts.flatMap((g) => g.prefixes);
  for (const k of store.keys("hive-")) if (!KEEP_MUTES.test(k) && (keys.has(k) || pre.some((p) => k.startsWith(p)))) store.del(k);
  try { if (window.indexedDB) indexedDB.deleteDatabase("hive-meta"); } catch {} // the kept settings logs (mcacheGet)
  wbWipe();
  try { window.HiveTheme.dropAllImgs().catch(() => {}); } catch {} // their own background pictures (IndexedDB "hive-walls")
}
const KEEP_MUTES = /^hive-mute-/; // the mute flags are the new account's by now: they follow its settings
// main(), before anything looks at the saved servers or decides on a first visit. Resolves with the
// notice's answer: "signup" (make an account) | "device" (go on without one) | "" (nothing to tell)
export async function resetBoot() {
  const info = await resetFetch();
  if (info && info.epoch > resetSeen()) {
    if (resetHasData() && !resetMadeAfter(info)) store.set(RESET_NOTICE, JSON.stringify(resetNoticeFor(info)));
    store.set(RESET_SEEN, String(info.epoch));
  }
  RESET.known = info ? info.epoch : null;
  const notice = store.json(RESET_NOTICE, null);
  let then = "";
  try { then = sessionStorage.getItem(RESET_THEN) || ""; sessionStorage.removeItem(RESET_THEN); } catch {}
  if (!notice || typeof notice !== "object") return "";
  // again on every start until it's answered: whatever an old tab wrote back meanwhile goes too
  resetWipe(notice.scope);
  if (!then) { applyTheme(); then = await resetNotice(notice); } // answered before a reload: not again
  store.del(RESET_NOTICE);
  return then === "signup" ? "signup" : "device";
}
// the full-screen notice; resolves "signup" | "device"
function resetNotice(n) {
  return new Promise((done) => {
    let dlg = $("dlgReset");
    if (!dlg) { dlg = mkEl("dialog", { id: "dlgReset", class: "setup-dlg reset-dlg", "aria-labelledby": "resetTitle", "aria-describedby": "resetLead" }); document.body.append(dlg); }
    const pick = (v) => { if (dlg.open) dlg.close(); done(v); };
    dlg.oncancel = (e) => { e.preventDefault(); pick("device"); };
    const d = n.at ? new Date(n.at) : null;
    const when = d && !isNaN(d) ? d.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : "";
    const user = clean(n.user, 40);
    const go = mkEl("button", { type: "button", class: "primary", text: GUEST ? "Make an account" : user ? "Create a new account" : "Create an account", onclick: () => pick("signup") });
    dlg.textContent = "";
    dlg.append(mkEl("div", { class: "setup-card" },
      mkEl("div", { class: "setup-body" },
        mkEl("h2", { id: "resetTitle", text: "Hive was reset" }),
        mkEl("p", { class: "reset-when", text: when ? `This Hive started over on ${when}.` : "This Hive started over." }),
        n.note ? mkEl("blockquote", { class: "reset-note", text: clean(n.note, 500) }) : null,
        mkEl("p", { id: "resetLead", class: "setup-lead", text: user
          ? `Your account ${user} no longer exists, and your servers and messages were removed.`
          : "Your servers and messages were removed." }),
        user ? mkEl("p", { class: "setup-lead", text: "Make a new account to keep your servers and settings on all your devices. The same name is fine." }) : null,
        mkEl("p", { class: "setup-note", text: "Your look and feel (theme, background, emoji and sounds) is kept." })),
      mkEl("div", { class: "setup-foot" },
        mkEl("button", { type: "button", class: "ghost", text: GUEST ? "Stay a guest" : "Continue without an account", onclick: () => pick("device") }), go)));
    if (!dlg.open) dlg.showModal();
    go.focus();
  });
}
// a reset while this tab was open: stop everything, wipe (unless another tab did), tell, start again
async function resetStop(info) {
  if (RESET.stopped) return;
  let notice = null;
  if (info.epoch > resetSeen()) { // the first tab here to notice
    if (resetHasData() && !resetMadeAfter(info)) notice = resetNoticeFor(info);
    if (notice) store.set(RESET_NOTICE, JSON.stringify(notice));
    store.set(RESET_SEEN, String(info.epoch));
    if (!notice) { RESET.known = info.epoch; return; } // nothing of ours was in it
  } else notice = store.json(RESET_NOTICE, null); // another tab got there first (and wiped)
  RESET.stopped = true;
  if (notice) resetWipe(notice.scope);
  store.frozen = true; // nothing this tab still has in memory is written back
  for (const s of S.servers.values()) { try { s.conn.close(); } catch {} } // and nothing more goes out to the old servers
  if (!notice) { location.reload(); return; } // already answered in another tab
  const then = await resetNotice(notice);
  try { sessionStorage.setItem(RESET_THEN, then); } catch {}
  location.reload();
}
// ask again: something looks gone, or the tab came back. At most once per minGap ms.
export function resetRecheck(minGap = 60000) {
  if (RESET.stopped || RESET.checking || Date.now() - RESET.tried < minGap) return RESET.checking;
  RESET.checking = (async () => {
    try {
      const info = await resetFetch();
      if (!info) return;
      if (RESET.known == null) { // the boot's check failed: this one counts as it
        if (info.epoch <= resetSeen()) { RESET.known = info.epoch; return; }
      } else if (info.epoch <= RESET.known) return;
      await resetStop(info);
    } catch (e) { console.error(e); }
    finally { RESET.checking = null; }
  })();
  return RESET.checking;
}
// another tab of this person noticed a reset (and wiped): this one stops too
addEventListener("storage", (e) => {
  if (GUEST || e.storageArea !== localStorage || e.key !== userKey(RESET_SEEN) || RESET.known == null) return;
  const ep = Number(e.newValue) || 0;
  if (ep > RESET.known && store.json(RESET_NOTICE, null)) resetStop({ ...(RESET.info || {}), epoch: ep });
});
// demo: what reset-everything.sql does, for the demo "database" every demo tab shares
function demoReset(note = "Hive was reset to start fresh.") {
  let cur = {};
  try { cur = JSON.parse(localStorage.getItem("hive-demo-reset")) || {}; } catch {}
  const info = { epoch: (Number(cur.epoch) || 0) + 1, at: new Date().toISOString(), note, scope: "all" };
  const drop = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && /^hive-demo-(rows-|file-|srv$|accounts$|dir$)/.test(k)) drop.push(k); } // (dir: setup-friends.sql's directory goes with the accounts)
  for (const k of drop) localStorage.removeItem(k); // the id counters (hive-demo-seq-*) keep counting, like the database's
  localStorage.setItem("hive-demo-reset", JSON.stringify(info));
  return info;
}
if (DEMO) window.hiveReset = { RESET, RESET_WIPE, fetch: resetFetch, recheck: resetRecheck, demoReset,
  demoMissing: () => localStorage.setItem("hive-demo-reset", "missing"), demoUnset: () => localStorage.removeItem("hive-demo-reset") };
