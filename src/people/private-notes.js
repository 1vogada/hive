import { UID_RE } from "../shared/basics.js";
import { store } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { fmField } from "../kit/form.js";
import { account, accountRpc, worked } from "../account/accounts.js";
import { accOwnsDevice, idVault } from "../account/vault.js";
import { nowMs } from "../dm/friends.js";

// ---------- private notes about people (only I see them) ----------
// A few lines on someone's profile card, for myself: "met at the workshop, likes tea". Never sent to them, the server or
// plugins. Kept in "hive-pnotes" here and on the account (key "pnotes", sealed with the vault key), like private nicknames
// (nicknames.js): {v: 1, n: {uid: {n: text, "" once removed, at: ms}}}; merging keeps the later entry per person.
const PNOTE_KEY = "hive-pnotes", PNOTE_ACC = "pnotes", PNOTE_CAP = 150000; // bytes in all: an account value holds 256 KB, sealed
const PNOTE_MAX = 400;
const pnoteClean = (t) => (typeof t === "string" ? t.replace(/\r/g, "").trim().slice(0, PNOTE_MAX) : "");
let pnotes = null; // {uid: {n, at}}, read from the store on first use
function pnotesNorm(o) {
  const src = o && typeof o === "object" && o.n && typeof o.n === "object" ? o.n : {}, out = {};
  for (const [uid, e] of Object.entries(src)) if (UID_RE.test(uid) && e && typeof e === "object" && Number.isFinite(e.at) && e.at > 0) out[uid] = { n: pnoteClean(e.n), at: e.at };
  return out;
}
const pnotesAll = () => pnotes || (pnotes = pnotesNorm(store.json(PNOTE_KEY, null)));
const pnote = (uid) => { const all = pnotesAll(); return uid && Object.prototype.hasOwnProperty.call(all, uid) ? all[uid].n : ""; };
function pnoteSet(uid, text, at = nowMs(), sync = true) {
  if (!UID_RE.test(uid || "")) return false;
  const all = pnotesAll(), was = Object.prototype.hasOwnProperty.call(all, uid) ? all[uid] : null, n = pnoteClean(text);
  if (was ? was.at >= at || (was.n === n && sync) : !n) return false;
  for (const [u, e] of Object.entries(pnotesNorm(store.json(PNOTE_KEY, null)))) if (!all[u] || all[u].at < e.at) all[u] = e; // (written in another tab of this browser)
  if (!(all[uid] && all[uid].at > at)) all[uid] = { n, at };
  let left = PNOTE_CAP; // the newest that fit
  pnotes = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).filter(([, e]) => (left -= 60 + utf8Len(e.n)) > 0));
  store.set(PNOTE_KEY, JSON.stringify({ v: 1, n: pnotes }));
  if (sync) pnoteSync.touch();
  return true;
}
const utf8Len = (t) => new TextEncoder().encode(t).length;
export function pnotesForget() { pnotes = null; } // (another account took this browser over)
export const pnoteSync = {
  timer: 0, busy: Promise.resolve(),
  ok() { return !!account.token && !!idVault.key && accOwnsDevice(); }, // (like myNickSync: never into another account)
  touch() {
    if (!this.ok()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2000);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; },
  flush() { return this.timer ? this.sync() : this.busy; },
  sync() {
    this.reset();
    this.busy = worked(this.busy.then(() => this.run()));
    return this.busy;
  },
  async run() {
    const token = account.token;
    if (!this.ok()) return;
    const blob = await accountRpc("hive_get", { p_token: token, p_key: PNOTE_ACC });
    const acc = blob ? pnotesNorm(await idVault.unseal(PNOTE_ACC, blob)) : null; // throws (writes nothing) when it doesn't open
    if (token !== account.token) return;
    for (const [uid, e] of Object.entries(acc || {})) pnoteSet(uid, e.n, e.at, false);
    const mine = pnotesAll();
    if (acc ? Object.entries(mine).every(([uid, e]) => acc[uid] && acc[uid].at === e.at) : !Object.keys(mine).length) return; // nothing new here
    await accountRpc("hive_set", { p_token: token, p_key: PNOTE_ACC, p_value: await idVault.seal(PNOTE_ACC, { v: 1, n: mine }) });
  },
};
// the profile card's box: saved while typing, and when it closes
export function pnoteBox(uid) {
  let t = 0;
  const say = mkEl("span", { text: "Only you see it. Saved as you type." });
  const save = () => { clearTimeout(t); if (pnoteSet(uid, el.value)) say.textContent = "Saved. Only you see it."; };
  const el = fmField({ label: "Your note", rows: 1, max: PNOTE_MAX, value: pnote(uid), placeholder: "Something to remember about them", hint: say, input: () => { say.textContent = "Only you see it."; clearTimeout(t); t = setTimeout(save, 500); } });
  el.input.onblur = save;
  return el;
}
