import { permsIn } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { account, accountRpc } from "../account/accounts.js";
import { identitySync, idVault, prevIdentities, pwKeys, rcKeys } from "../account/vault.js";
import { accountDialog, serverSync } from "../account/server-list.js";
import { createServer, leaveServer, sendMeta } from "../server/lifecycle.js";
import { openServerSettings, renderServerSettings, SD, SRV_TABS } from "../server/settings-dialog.js";
import { CH_TABS, CS, openChannelSettings, renderChannelSettings } from "../channels/settings.js";
import { updateTitle } from "../chat/notifications.js";
import { applyTheme } from "./sound-theme.js";
import { cur, curChannel, renderRail, renderSide } from "../render/render.js";
import { renderLog } from "../render/log.js";
import { joinSecret } from "../chat/flows.js";
import { newsBar } from "../features/whats-new.js";
import { applyIcons, normPrefs, prefs, PREFS_KEY, savePrefs } from "./prefs.js";
import { lookAway, wireLookAway } from "./look-away.js";
import { activity, bumpActivity, myStatus, refreshStatus, renderMyStatus, setCustom, setStatus } from "./status.js";
import { keywordHit, mentionsOf, muteTick, notifLevel, setLevel } from "./notify-levels.js";
import { dropServer, railLayout, wireRailDrag } from "../ui/server-folders.js";
import { quickResults } from "../ui/quick-switcher.js";
import { wireDialogEsc, wireShortcuts } from "./shortcuts.js";
import { applyLook } from "./appearance.js";
import { closeUserSettings, openUserSettings, US, US_ALIAS, US_TABS, usGo, usJump, usRefresh } from "./page.js";
import {
  CH_FIND, chFindEntries, setFind, setFlash, setNorm, SRV_FIND, srvFindEntries, US_FIND, usFindEntries,
} from "./search.js";
import { applyChat } from "./chatbox.js";

// ---------- settings synced to your account ----------
// Account key "settings" (hive_set / hive_get, like gif_favs):
//   {v: 1, at, theme, emoji, emojiMine, sound, prefs}   prefs = hive-prefs above (status choice,
//   custom status, DND option, notification levels incl. mutes, keywords, appearance, folders).
// Never any server secret: levels and folders only hold the public server id (a hash) and channel ids.
// Signed out, localStorage is all there is. Signing in loads the account's settings over the local
// ones (or uploads the local ones when the account has none yet). Changes save 1.5 s later.
const SETTINGS_KEY = "settings";
const SETTINGS_OF = "hive-settings-of"; // the account whose settings this browser holds (kept after a sign-out)
const SETTINGS_WAIT = "hive-settings-wait"; // {u, at}: a change made here that this account doesn't have yet. A reload right after it, or while offline, doesn't lose it
const freshSettings = () => ({ v: 1, theme: "system", emoji: "native", emojiMine: false, sound: true, prefs: normPrefs({}) });
// the settings here are another account's (until load() has put this account's in their place): nothing is saved meanwhile
function othersSettings() {
  const whose = store.get(SETTINGS_OF) || (store.json("hive-identity", null) || {}).acct;
  return typeof whose === "string" && !!whose && whose.toLowerCase() !== String(account.user).toLowerCase();
}
// everything applySynced can change, to see whether it did
const settingsNow = () => JSON.stringify([S.theme, S.emoji, S.emojiMine, S.sound, prefs]);
export const settingsSync = {
  timer: 0, dirty: false, gen: 0, quiet: 0, loading: null, saving: Promise.resolve(),
  touch() {
    if (this.quiet || !account.token || othersSettings()) return;
    this.dirty = true;
    store.set(SETTINGS_WAIT, JSON.stringify({ u: account.user, at: Date.now() }));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 1500);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; this.dirty = false; this.loading = null; this.gen++; },
  // did this browser change something after the account's settings (saved at `at`) were?
  ahead(at) { const w = store.json(SETTINGS_WAIT, null); return !!w && w.u === account.user && !othersSettings() && Number(w.at) > (Number(at) || 0); },
  snapshot() {
    this.quiet++;
    try { collectMutes(); } finally { this.quiet--; }
    return { v: 1, at: Date.now(), theme: S.theme, emoji: S.emoji, emojiMine: S.emojiMine, sound: S.sound, prefs: JSON.parse(JSON.stringify(prefs)) };
  },
  flush() {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.dirty || !account.token) return this.saving;
    this.dirty = false;
    const g = this.gen, token = account.token, value = this.snapshot();
    this.saving = this.saving.then(async () => {
      try { await accountRpc("hive_set", { p_token: token, p_key: SETTINGS_KEY, p_value: value }); this.failed = false; if (!this.dirty && g === this.gen) store.del(SETTINGS_WAIT); }
      catch (e) {
        console.error(e);
        if (g === this.gen && account.token) this.dirty = true;
        // once per run of failures (it tries again with the next change): kept here, not on the account
        if (!this.failed) toast(fbText(e, "Settings not saved to your account") + (account.token ? " They're kept on this device." : ""));
        this.failed = true;
      }
    });
    return this.saving;
  },
  load() {
    if (!account.token) return Promise.resolve();
    if (this.dirty) return this.flush(); // local changes made meanwhile win
    if (this.loading) return this.loading;
    const g = this.gen, token = account.token;
    const p = this.loading = (async () => {
      try {
        await this.saving;
        const v = await accountRpc("hive_get", { p_token: token, p_key: SETTINGS_KEY });
        if (g !== this.gen || this.dirty) return;
        // another account's settings are still on this device (they signed out, someone else signed in): they stay theirs.
        // This account's come in over a clean slate, never mixed with the ones here and never saved into it
        if (othersSettings()) { store.del(SETTINGS_WAIT); applySynced(freshSettings()); }
        store.set(SETTINGS_OF, account.user);
        if (v && typeof v === "object" && v.v === 1 && !this.ahead(v.at)) { store.del(SETTINGS_WAIT); applySynced(v); }
        else { this.dirty = true; await this.flush(); } // nothing saved yet, or older than here: this device's settings become the account's
      } catch (e) { console.error(e); }
      finally { if (this.loading === p) this.loading = null; }
    })();
    return p;
  },
};
// any write to a synced key schedules a save (also the older code paths: theme, emoji, sound, mute flags)
// never "hive-identity" (the private signing key) or anything else per server: only these
const SYNCED_KEYS = new Set(["hive-theme", "hive-emoji", "hive-emoji-mode", "hive-sound", PREFS_KEY]);
for (const fn of ["set", "del"]) {
  const orig = store[fn];
  store[fn] = function (k, ...rest) {
    const r = orig.call(this, k, ...rest);
    if (SYNCED_KEYS.has(k) || String(k).startsWith("hive-mute-")) settingsSync.touch();
    return r;
  };
}
// "s-<id>" / "c-<id>" for every mute flag of this user
function muteKeys() { return store.keys("hive-mute-").map((k) => k.slice(10)); }
// mute flags written by anything else (older code) → level Nothing, and the other way round
function collectMutes() {
  const flags = new Map(muteKeys().filter((k) => /^[sc]-/.test(k)).map((k) => [k, store.get("hive-mute-" + k)])); // (one that ran out too: muteTick puts back what was before)
  for (const kind of ["s", "c"]) {
    const map = prefs.notif[kind];
    for (const [id, l] of Object.entries(map)) if (l === "none" && !flags.has(kind + "-" + id)) delete map[id];
  }
  for (const [k, v] of flags) {
    prefs.notif[k[0]][k.slice(2)] = "none";
    if (v !== "1" && Number(v) && !prefs.notif.u[k]) prefs.notif.u[k] = [Number(v), ""]; // (another tab saved its own settings meanwhile)
  }
}
export function applySynced(v) {
  const was = settingsNow();
  settingsSync.quiet++;
  try {
    // settings saved by an older Hive (an open tab, another device) have no themes/bg at all: keep
    // this device's, or one old tab would wipe everyone's custom themes and background
    const old = v.prefs && typeof v.prefs === "object" && !("themes" in v.prefs) && !("bg" in v.prefs);
    if (old) v = { ...v, prefs: { ...v.prefs, themes: prefs.themes, bg: prefs.bg } };
    // the same for prefs added later (an older Hive's normPrefs leaves them out): keep this device's
    const miss = v.prefs && typeof v.prefs === "object" ? NEWER_PREFS.filter((k) => !(k in v.prefs)) : [];
    if (miss.length) v = { ...v, prefs: { ...v.prefs, ...Object.fromEntries(miss.map((k) => [k, prefs[k]])) } };
    // chat saved by a Hive from before the composer drawer has no cbLay (this one always writes it, "" for the default):
    // keep this device's layout instead of falling back to the default
    if (v.prefs && v.prefs.chat && typeof v.prefs.chat === "object" && !("cbLay" in v.prefs.chat)) v = { ...v, prefs: { ...v.prefs, chat: { ...v.prefs.chat, cbLay: prefs.chat.cbLay } } };
    // the same for when a mute ends and for what is in the menus
    const o = v.prefs && typeof v.prefs === "object" ? v.prefs : {};
    if (o.notif && typeof o.notif === "object" && !("u" in o.notif)) v = { ...v, prefs: { ...v.prefs, notif: { ...o.notif, u: prefs.notif.u } } };
    if (o.menus && typeof o.menus === "object" && !("kinds" in o.menus)) v = { ...v, prefs: { ...v.prefs, menus: { ...o.menus, kinds: prefs.menus.kinds, small: prefs.menus.small } } };
    // and inside custom themes: an older Hive's normThemes keeps only the colours it knows, no scroll
    // (scrollbars), no fx (effect themes) and no fx2, so a theme saved there without them keeps this device's ones
    if (v.prefs && typeof v.prefs === "object" && Array.isArray(v.prefs.themes)) {
      const mine = new Map(prefs.themes.map((x) => [x.id, x]));
      v = { ...v, prefs: { ...v.prefs, themes: v.prefs.themes.map((x) => {
        const m = x && typeof x === "object" && mine.get(x.id);
        if (!m || !x.c || typeof x.c !== "object") return x;
        let y = x;
        if (!("scroll" in x)) y = { ...y, c: { ...y.c, sb: m.c.sb }, scroll: m.scroll };
        if (!("fx" in x)) y = { ...y, fx: m.fx };
        // fx2 (more gradient colours, newer patterns, kept values...) is newer still: a theme saved without it keeps
        // this device's; theme.js joinFx drops the parts the older Hive changed (other colours, another pattern)
        if (!("fx2" in x)) y = { ...y, fx2: m.fx2 };
        // ms (message style: bubbles, message text) is newer again (17 Nov, msgstyle): the same
        if (!("ms" in x)) y = { ...y, ms: m.ms };
        // fx3 (the channel list's cards, see-through, glass card: 18 Nov, cardfx) is newer again: the same; theme.js
        // joinFx leaves it out when the effects were turned off there
        if (!("fx3" in x)) y = { ...y, fx3: m.fx3 };
        // fx4 (the channel list's fine-tuning: tilt, blur, slide, chips...; 18 Nov, cardplus) is newer again: the same
        if (!("fx4" in x)) y = { ...y, fx4: m.fx4 };
        // fx5 (the member list's cards, see-through, glass card and their fine-tuning; 18 Nov, memberfx): the same
        if (!("fx5" in x)) y = { ...y, fx5: m.fx5 };
        // mc (the message cards, 20 Nov, msgcards; theme.js keeps them apart from ms): the same
        if (!("mc" in x)) y = { ...y, mc: m.mc };
        return y;
      }) } };
    }
    if (HiveTheme.known(v.theme, HiveTheme.normThemes(v.prefs && v.prefs.themes))) { S.theme = v.theme; store.set("hive-theme", v.theme); }
    if (PACK_KEYS.has(v.emoji)) { S.emoji = v.emoji; store.set("hive-emoji", v.emoji); }
    if (typeof v.emojiMine === "boolean") { S.emojiMine = v.emojiMine; store.set("hive-emoji-mode", v.emojiMine ? "mine" : "sender"); }
    if (typeof v.sound === "boolean") { S.sound = v.sound; store.set("hive-sound", v.sound ? "1" : "0"); }
    if (v.prefs && typeof v.prefs === "object") {
      Object.assign(prefs, normPrefs(v.prefs));
      savePrefs();
      for (const k of muteKeys()) store.del("hive-mute-" + k); // the mute flags follow the synced levels
      for (const kind of ["s", "c"]) for (const [id, l] of Object.entries(prefs.notif[kind])) if (l === "none") store.set(`hive-mute-${kind}-${id}`, String((prefs.notif.u[kind + "-" + id] || [])[0] || 1));
    }
  } finally { settingsSync.quiet--; }
  if (settingsNow() === was) return; // every start while signed in: the account says what this device already shows
  applyTheme();
  applyLook();
  applyChat(false); // (chat box settings)
  applyIcons(); // (UI icons)
  lookAway();
  newsBar();
  updateTitle(); // (the app icon's number)
  refreshStatus(true);
  renderRail();
  if (cur()) { renderSide(); renderLog({ keep: true }); }
  usRefresh();
}
// prefs keys newer than the first synced settings: missing from what an older Hive saves → this device's stay
const NEWER_PREFS = ["dmFrom", "frFrom", "chat", "icons", "menus", "fx", "qr", "badge", "blur", "quiet", "fon", "news", "keys"];

// a mute that ran out: the newest settings from the account first, so ending it never saves old ones over them
const endMutes = () => { if (Object.values(prefs.notif.u).some(([until]) => until && until <= Date.now())) settingsSync.load().then(muteTick); };
// called once from main(): activity, shortcuts, Escape in dialogs, the look, dragging in the
// server rail, and saving these settings
export function wireComfort() {
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) document.addEventListener(ev, bumpActivity, { capture: true, passive: true });
  let lastMove = 0;
  document.addEventListener("pointermove", () => { const n = Date.now(); if (n - lastMove > 5000) { lastMove = n; bumpActivity(); } }, { passive: true });
  window.addEventListener("focus", bumpActivity);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) bumpActivity(); });
  setInterval(() => { refreshStatus(); endMutes(); }, 30000);
  renderMyStatus();
  wireShortcuts();
  wireDialogEsc(); // Escape closes only the top dialog
  applyLook();
  wireLookAway();
  wireRailDrag();
  addEventListener("pagehide", () => settingsSync.flush());
  document.addEventListener("visibilitychange", () => { if (document.hidden) settingsSync.flush(); });
  // older mute flags become levels, quietly (not a change to upload over the account's settings)
  settingsSync.quiet++;
  try { collectMutes(); savePrefs(); } finally { settingsSync.quiet--; }
  endMutes();
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { prefs, activity, myStatus, setStatus, setCustom, refreshStatus, notifLevel, setLevel, keywordHit, mentionsOf, quickResults, dropServer, railLayout, settingsSync, account, accountRpc, idVault, serverSync, identitySync, prevIdentities, pwKeys, rcKeys, ID, accountDialog, createServer, joinSecret, leaveServer, sendMeta, permsIn, openUserSettings, closeUserSettings, US });
  // (settings regroup) test handle: the pages, the search index and the jumps
  if (DEMO) window.hiveSettings = { US, US_TABS, US_ALIAS, US_FIND, SRV_TABS, SRV_FIND, CH_TABS, CH_FIND, SD, CS, prefs, usGo, usJump, setFlash, setFind, setNorm,
    usFindEntries, srvFindEntries, chFindEntries, openUserSettings, closeUserSettings, openServerSettings, openChannelSettings, renderServerSettings, renderChannelSettings, cur, curChannel };
}
