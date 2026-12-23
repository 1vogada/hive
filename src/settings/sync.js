import { permsIn } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { GUEST, store, toast, userKey } from "../core/helpers.js";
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
import { newsBar, normNews } from "../features/whats-new.js";
import { applyIcons, normPrefs, prefs, PREFS_KEY, savePrefs } from "./prefs.js";
import { lookAway, wireLookAway } from "./look-away.js";
import { activity, bumpActivity, myStatus, refreshStatus, renderMyStatus, setCustom, setStatus } from "./status.js";
import { keywordHit, mentionsOf, muteTick, notifLevel, setLevel } from "./notify-levels.js";
import { dropServer, railLayout, wireRailDrag } from "../ui/server-folders.js";
import { quickResults } from "../ui/quick-switcher.js";
import { wireDialogEsc, wireShortcuts } from "./shortcuts.js";
import { applyLook } from "./appearance.js";
import { mergeSettings, sameSettings } from "./merge.js";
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
// Several devices share them, so loading and saving are one step (run): the account's settings first, what was changed here
// since this tab last loaded or saved goes into them (merge.js), and only that is saved. An old tab, a device that was
// offline or one whose clock is wrong never puts its old settings over newer ones. at is written for older Hives only.
const SETTINGS_KEY = "settings";
const SETTINGS_OF = "hive-settings-of"; // the account whose settings this browser holds (kept after a sign-out)
const SETTINGS_WAIT = "hive-settings-wait"; // {u, base}: something was changed here that this account doesn't have yet, and what it was changed from. A reload right after it, or while offline, doesn't lose it
const freshSettings = () => ({ v: 1, theme: "system", emoji: "native", emojiMine: false, sound: true, prefs: normPrefs({}) });
// the settings here are another account's (until load() has put this account's in their place): nothing is saved meanwhile
function othersSettings() {
  const whose = store.get(SETTINGS_OF) || (store.json("hive-identity", null) || {}).acct;
  return typeof whose === "string" && !!whose && whose.toLowerCase() !== String(account.user).toLowerCase();
}
// everything applySynced can change, to see whether it did
const settingsNow = () => JSON.stringify([S.theme, S.emoji, S.emojiMine, S.sound, prefs]);
// v as this Hive keeps it. What it can't show (a theme or an emoji style that only a newer one has) stays as it was
function asHere(v, was) {
  const p = v.prefs && typeof v.prefs === "object" ? normPrefs(v.prefs) : was.prefs, bool = (k) => (typeof v[k] === "boolean" ? v[k] : was[k]);
  return { v: 1, theme: HiveTheme.known(v.theme, p ? p.themes : []) ? v.theme : was.theme, emoji: PACK_KEYS.has(v.emoji) ? v.emoji : was.emoji, emojiMine: bool("emojiMine"), sound: bool("sound"), prefs: p };
}
export const settingsSync = {
  timer: 0, gen: 0, quiet: 0, loading: null, busy: Promise.resolve(), failed: false,
  base: null, // the settings as this tab last loaded or saved them
  edits: 0, saved: 0, // the changes made here, and how many of them the account has
  marked: null, // the mark as this tab knows it (another tab of this browser may have put up its own)
  dirty() { return this.edits !== this.saved; },
  touch() {
    if (this.quiet || !account.token || othersSettings()) return;
    if (!this.dirty()) this.mark();
    this.edits++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 1500);
  },
  mark() { this.marked = JSON.stringify({ u: account.user, base: this.base }); store.set(SETTINGS_WAIT, this.marked); },
  // the account has everything up to this change
  done(edits) {
    this.saved = edits; this.failed = false;
    if (this.dirty()) this.mark(); // (something was changed meanwhile)
    else if (store.get(SETTINGS_WAIT) === this.marked) store.del(SETTINGS_WAIT);
  },
  // from the top: when Hive starts, after signing in and after signing out
  reset() {
    clearTimeout(this.timer); this.timer = 0; this.loading = null; this.busy = Promise.resolve(); this.failed = false; this.gen++;
    collectMutes(); // (not a change made here)
    this.marked = store.get(SETTINGS_WAIT);
    const w = store.json(SETTINGS_WAIT, null), left = !!w && !!w.base && !!account.token && w.u === account.user && !othersSettings();
    this.edits = left ? 1 : 0; this.saved = 0;
    this.base = left ? asHere(w.base, this.snapshot()) : this.snapshot();
  },
  snapshot: () => ({ v: 1, theme: S.theme, emoji: S.emoji, emojiMine: S.emojiMine, sound: S.sound, prefs: JSON.parse(JSON.stringify(prefs)) }),
  // true: it worked. saving: someone waits for a change to be kept, so a failure is worth a word
  async run(saving) {
    const g = this.gen, token = account.token;
    try {
      const v = await accountRpc("hive_get", { p_token: token, p_key: SETTINGS_KEY });
      if (g !== this.gen) return false;
      // another account's settings are still on this device (they signed out, someone else signed in): they stay theirs.
      // This account's come in over a clean slate, never mixed with the ones here and never saved into it
      if (othersSettings()) { applySynced(freshSettings()); this.base = this.snapshot(); this.saved = this.edits; }
      store.set(SETTINGS_OF, account.user);
      const edits = this.edits, mine = this.snapshot();
      let value = mine; // (nothing saved yet: this device's settings become the account's)
      if (v && typeof v === "object" && v.v === 1) {
        const theirs = seenHere(filledIn(v));
        value = mergeSettings(this.base, mine, theirs);
        this.base = asHere(theirs, this.base);
        if (!sameSettings(asHere(value, mine), mine)) applySynced(value);
        if (sameSettings(value, theirs)) { this.done(edits); return true; }
        this.mark();
      }
      saving = true;
      const now = this.snapshot();
      await accountRpc("hive_set", { p_token: token, p_key: SETTINGS_KEY, p_value: { ...value, at: Date.now() } });
      if (g !== this.gen) return false;
      this.base = now; this.done(edits);
      return true;
    } catch (e) {
      console.error(e);
      // once per run of failures (it tries again with the next change): kept here, not on the account
      if (saving && g === this.gen && !this.failed) { this.failed = true; toast(fbText(e, "Settings not saved to your account") + " They're kept on this device."); }
      return false;
    }
  },
  // one after the other, in the order they were asked for
  go(need, saving) { const g = this.gen; return (this.busy = this.busy.then(() => (g === this.gen && account.token && need() ? this.run(saving) : false))); },
  flush() { clearTimeout(this.timer); this.timer = 0; return this.dirty() && account.token ? this.go(() => this.dirty(), true) : this.busy; },
  // true once this device has the settings the account has
  load() {
    if (!account.token) return Promise.resolve(false);
    if (this.loading) return this.loading;
    const p = this.loading = this.go(() => true, false).then((ok) => { if (this.loading === p) this.loading = null; return ok; });
    return p;
  },
  // for what may only be done to the newest settings: the end of a mute or of a custom status. Signed out these are the ones here
  newest() { return account.token ? this.load() : Promise.resolve(true); },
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
// v with what an older Hive (an open tab, another device) left out when it saved: that stays as this device has it
function filledIn(v) {
  // no themes/bg at all: or one old tab would wipe everyone's custom themes and background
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
  return v;
}
// What's new that was seen here stays seen: an older Hive on another device saves its own list, without what only this one brought
const seenHere = (v) => (v.prefs && typeof v.prefs === "object" ? { ...v, prefs: { ...v.prefs, news: normNews([...normNews(v.prefs.news), ...prefs.news]) } } : v);
// kept: another tab of this browser has saved them already
export function applySynced(v, kept = false) {
  const was = settingsNow(), n = asHere(filledIn(v), { theme: S.theme, emoji: S.emoji, emojiMine: S.emojiMine, sound: S.sound, prefs: null }), keep = (k, x) => { if (!kept) store.set(k, x); };
  settingsSync.quiet++;
  try {
    S.theme = n.theme; keep("hive-theme", n.theme);
    S.emoji = n.emoji; keep("hive-emoji", n.emoji);
    S.emojiMine = n.emojiMine; keep("hive-emoji-mode", n.emojiMine ? "mine" : "sender");
    S.sound = n.sound; keep("hive-sound", n.sound ? "1" : "0");
    // in place: a page or a window that has hold of a part (prefs.quiet, prefs.fon) goes on with the one that counts
    for (const [k, x] of Object.entries(n.prefs || {})) {
      const to = prefs[k], group = k !== "custom" && !!x && !!to && typeof x === "object" && !Array.isArray(x);
      if (group) { for (const y of Object.keys(to)) delete to[y]; Object.assign(to, x); } else prefs[k] = x;
    }
    if (n.prefs && !kept) {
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
// Without an account nothing else brings two tabs of one browser together, and each of them saves all of its own settings: what
// another tab changed comes in here at once, or the next change made here would put the old ones back. Nothing is written here
function fromOtherTab(e) {
  if (GUEST || account.token || e.storageArea !== localStorage || e.newValue === null || ![...SYNCED_KEYS].some((k) => userKey(k) === e.key)) return;
  applySynced({ theme: store.get("hive-theme"), emoji: store.get("hive-emoji"), emojiMine: store.get("hive-emoji-mode") === "mine", sound: store.get("hive-sound") !== "0", prefs: store.json(PREFS_KEY, null) }, true);
}
// prefs keys newer than the first synced settings: missing from what an older Hive saves → this device's stay
const NEWER_PREFS = ["dmFrom", "frFrom", "chat", "icons", "menus", "fx", "qr", "badge", "blur", "quiet", "fon", "news", "keys"];
settingsSync.reset(); // (before anything can change a setting)

// a mute that ran out: the newest settings from the account first, so ending it never saves old ones over them (no
// connection: again in 30 seconds)
const endMutes = () => { if (Object.values(prefs.notif.u).some(([until]) => until && until <= Date.now())) settingsSync.newest().then((ok) => { if (ok) muteTick(); }); };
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
  addEventListener("online", () => settingsSync.flush()); // (what couldn't be saved)
  addEventListener("storage", fromOtherTab);
  // older mute flags become levels, quietly (not a change to upload over the account's settings)
  settingsSync.quiet++;
  try { collectMutes(); savePrefs(); } finally { settingsSync.quiet--; }
  endMutes();
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { prefs, activity, myStatus, setStatus, setCustom, refreshStatus, notifLevel, setLevel, keywordHit, mentionsOf, quickResults, dropServer, railLayout, settingsSync, account, accountRpc, idVault, serverSync, identitySync, prevIdentities, pwKeys, rcKeys, ID, accountDialog, createServer, joinSecret, leaveServer, sendMeta, permsIn, openUserSettings, closeUserSettings, US });
  // (settings regroup) test handle: the pages, the search index and the jumps
  if (DEMO) window.hiveSettings = { US, US_TABS, US_ALIAS, US_FIND, SRV_TABS, SRV_FIND, CH_TABS, CH_FIND, SD, CS, prefs, usGo, usJump, setFlash, setFind, setNorm,
    usFindEntries, srvFindEntries, chFindEntries, openUserSettings, closeUserSettings, openServerSettings, openChannelSettings, renderServerSettings, renderChannelSettings, cur, curChannel };
}
