import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { isTouch, store } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { S } from "../core/state.js";
import { lsEmpty, lsWait } from "../kit/list.js";
import { pnItem, sidePanel } from "../kit/panel.js";
import { account, accountRpc } from "../account/accounts.js";
import { idVault } from "../account/vault.js";
import { iCan } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { nsfwBlocked, warnFirst } from "../channels/age-warning.js";
import { dispName, saidBy } from "../people/profiles.js";
import { boxFor, loadOlder } from "./incoming.js";
import { alertTag, updateTitle } from "./notifications.js";
import { snippet } from "./files.js";
import { cur, curChannel, renderRail, renderSide } from "../render/render.js";
import { fmtWhen, pinWaits } from "../render/message.js";
import { sendEvent } from "./actions.js";
import { lockNo } from "./extras.js";
import { jumpToMessage } from "./message-links.js";
import { scanMore } from "./all-chats.js";
import { openSearchPanel } from "./search.js";
import { dmTitle } from "../dm/names.js";
import { homeSoon } from "../dm/home.js";

// ---------- pins, read markers, jump, search ----------
export async function togglePin(s, m) {
  const chId = m.vch || s.current, on = !boxFor(s, chId).pins.has(m.id);
  await withFeedback(null, async () => {
    if (s.g && s.g.secured && !iCan(s, P.MANAGE_MESSAGES, chId)) throw quietError(lockNo(s, null, chId) || "you need Manage messages here");
    await sendEvent(s, chId, { k: "pin", ref: m.id, on, pn: m.n, pt: snippet(m, 300), pat: m.at });
    if (boxFor(s, chId).pins.has(m.id) !== on) throw quietError("something changed here while it was on its way. Try again");
  }, { done: on ? "Pinned" : "Unpinned", fail: on ? "Not pinned" : "Not unpinned" });
}
// 📌 in the channel header: its pinned messages, newest pin first; who may can unpin one
export function pinsMenu() {
  const s0 = cur(), c0 = curChannel();
  if (!s0 || !c0) return;
  if (nsfwBlocked(s0, c0)) return warnFirst(pinsMenu, "its pins");
  const p = sidePanel("pins", { title: "Pinned messages", sub: pinsOf(s0, c0), icon: "pin", btn: $("pinsBtn"), draw: (p) => { // (of the channel that is open now)
    const s = cur(), c = curChannel();
    if (!s || !c || nsfwBlocked(s, c)) return null; // (its warning comes up just now)
    const box = boxFor(s, c.id), may = !s.g || !s.g.secured || iCan(s, P.MANAGE_MESSAGES, c.id);
    // the pinned message itself when it's loaded. Until then there is only the pin's own copy (pn, pt), the pinner's word for it: so it says
    // whose, and the copy doesn't stand in for a message that was changed or deleted since
    const pins = [...box.pins.values()].map((x) => { const m = box.byId.get(x.id); return m ? { ...x, n: saidBy(s, m), t: snippet(m, 300), when: m.at, m } : (box.pendingFx.get(x.id) || []).some((f) => f.k === "edit" || f.k === "del") ? { ...x, t: "Changed or deleted since it was pinned" } : x; }).sort((a, b) => (a.at < b.at ? 1 : -1));
    if (!pins.length && !box.more) return { icon: "pin", title: "Nothing pinned yet", text: may ? `${isTouch ? "Hold" : "Right-click"} a message and pick Pin message.` : "Moderators can pin messages here." };
    const again = () => { if (p.isConnected) p.draw(); };
    const list = pins.map((x) => pnItem({ pic: memberAvatar(x.n, x.m ? x.m.s : "", "avatar", s), who: x.n, text: x.t, when: fmtWhen(x.when || x.at), note: !x.m && `Pinned by ${dispName(s, x.s, x.by)}`, run: () => jumpToMessage(s.id, c.id, x.id).then(again),
      acts: may ? [{ icon: "x", label: "Unpin", run: () => togglePin(s, x.m || { id: x.id, vch: c.id, n: x.n, at: x.at }).then(again) }] : [] }));
    // (only what was loaded is known: a message that was pinned longer ago comes with the older ones)
    if (p._scan) list.push(lsWait(2));
    else if (box.more) list.push(!list.length && lsEmpty({ icon: "pin", title: "No pins in the newest messages", text: "Older pins may be further back." }), scanMore(() => pinsBack(p, s, c.id)));
    return list;
  } });
  if (p) p._ch = c0.id;
}
async function pinsBack(p, s, chId) {
  const box = boxFor(s, chId);
  p._scan = true; p.draw();
  for (let i = 0; i < 5 && box.more && p.isConnected; i++) { const was = box.firstId; await loadOlder(s, chId); if (box.firstId === was) break; }
  p._scan = false;
  if (p.isConnected) p.draw();
}
export const pinsOf = (s, c) => (s.dm ? dmTitle(s) : "#" + c.name);

export function markSeen(s, chId) {
  const box = boxFor(s, chId);
  if (box.last) readSet(chId, box.last);
}

// ---------- read markers on the account ----------
// "hive-read-<channel id>" is the newest message I saw in a channel or DM (its created_at). It used to live only in
// this browser, so a new device (or one signed in again) counted every DM message as unread, and a catch-up after
// sleep notified about messages already read on another device. Now the markers are also kept on the account
// (key "read", sealed with the vault key like "servers"): {v: 1, r: {channel id: created_at}}, the newest READ_MAX.
// Merging keeps the later marker per channel, so a marker only ever moves forward, here and there.
// Pulled at boot right after the sign-in check, while the servers load (readSync.pull: socialBoot waits for it, at most
// READ_FIRST_MS, before the DMs load and a channel opens), after a sign-in, before a catch-up (at most every 15 s) and
// every 5 minutes; pushed 3 s after a marker moves here. A marker that moved on another device takes the
// unread count of that channel down (readApply) and closes its notification. A live message at or before the
// channel's marker counts as seen (readSeen): no unread, no notification.
// Not synced: thread unread counts (they only come from live rows) and "Mark unread from here" (this device only).
export const READ_PRE = "hive-read-", READ_ACC = "read", READ_MAX = 2000, READ_FIRST_MS = 3000;
const READ_CH = /^[A-Za-z0-9_-]{1,100}$/;
export const readMs = (v) => (typeof v === "number" ? v : /^\d+$/.test(v || "") ? Number(v) : Date.parse(v || "")) || 0;
export const readAt = (chId) => store.get(READ_PRE + chId);
export const readSeen = (chId, at) => { const m = readAt(chId); return !!m && readMs(m) >= readMs(at); };
// moves a marker forward (never back); true when it moved
function readSet(chId, at, sync = true) {
  if (!at || !READ_CH.test(chId || "")) return false;
  const was = readAt(chId);
  if (was && readMs(was) >= readMs(at)) return false;
  store.set(READ_PRE + chId, String(at));
  if (sync) readSync.touch();
  return true;
}
// this device's markers, newest first, at most READ_MAX
function readLocal() {
  const out = [];
  for (const k of store.keys(READ_PRE)) {
    const ch = k.slice(READ_PRE.length), at = store.get(k);
    if (READ_CH.test(ch) && at && readMs(at)) out.push([ch, at]);
  }
  return Object.fromEntries(out.sort((a, b) => readMs(b[1]) - readMs(a[1])).slice(0, READ_MAX));
}
function normRead(o) {
  const r = o && typeof o === "object" && o.r && typeof o.r === "object" ? o.r : {}, out = {};
  for (const [ch, at] of Object.entries(r).slice(0, READ_MAX * 2)) {
    if (READ_CH.test(ch) && (typeof at === "string" || typeof at === "number") && String(at).length <= 40 && readMs(at)) out[ch] = String(at);
  }
  return out;
}
// markers that moved on another device: recount those channels' unread from the loaded rows
function readApply(chIds) {
  const moved = new Set(chIds);
  let any = false, here = false;
  for (const s of S.servers.values()) {
    for (const [chId, was] of [...s.unread]) {
      if (!moved.has(chId)) continue;
      const box = s.msgs.get(chId), mark = readMs(readAt(chId));
      const n = box ? box.rows.filter((m) => m.s !== s.me && !m.deleted && !m.local && readMs(m.at) > mark).length : 0;
      if (n >= was) continue;
      if (n) s.unread.set(chId, n);
      else { s.unread.delete(chId); readUnnotify(chId); }
      any = true; if (S.current === s.id) here = true;
    }
  }
  if (!any) return;
  renderRail(); if (here) renderSide();
  updateTitle(); homeSoon();
}
// closes a channel's notification popup (read on another device)
function readUnnotify(chId) {
  try {
    if (S.swReg && S.swReg.getNotifications) S.swReg.getNotifications({ tag: alertTag(chId) }).then((l) => l.forEach((n) => n.close())).catch(() => {});
  } catch {}
}
export const readSync = {
  timer: 0, busy: Promise.resolve(), pulled: 0,
  ok() {
    if (!account.token || !idVault.key) return false;
    const id = store.json("hive-identity", null);
    return !!id && id.acct === account.user; // only once this device uses the account's identity (like socialSync)
  },
  touch() {
    if (!this.ok()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 3000);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; this.pulled = 0; },
  flush() { return this.timer ? this.sync() : this.busy; },
  sync() {
    clearTimeout(this.timer); this.timer = 0;
    this.busy = this.busy.then(() => this.run()).catch((e) => console.error(e));
    return this.busy;
  },
  // a sync whose promise settles once the account's markers are in here, without waiting for this device's to go back up
  // (the boot waits for it: main starts it right after the sign-in check, socialBoot waits)
  pull() {
    let done;
    const p = new Promise((r) => { done = r; });
    clearTimeout(this.timer); this.timer = 0;
    this.busy = this.busy.then(() => this.run(done)).catch((e) => console.error(e)).finally(done);
    return p;
  },
  // before a catch-up: a pull at most every 15 s, and never more than 4 s of waiting
  fresh() {
    if (!this.ok()) return Promise.resolve();
    const job = Date.now() - this.pulled < 15000 ? this.busy : this.sync();
    return Promise.race([job, new Promise((r) => setTimeout(r, 4000))]);
  },
  async run(onPulled = null) {
    const token = account.token;
    if (!this.ok()) return;
    this.pulled = Date.now();
    const blob = await accountRpc("hive_get", { p_token: token, p_key: READ_ACC });
    const acc = blob ? normRead(await idVault.unseal(READ_ACC, blob)) : null; // throws (writes nothing) when it doesn't open
    if (token !== account.token) return;
    const moved = [];
    for (const [ch, at] of Object.entries(acc || {})) if (readSet(ch, at, false)) moved.push(ch);
    if (moved.length) readApply(moved);
    if (onPulled) onPulled();
    const mine = readLocal();
    if (acc && Object.entries(mine).every(([ch, at]) => acc[ch] === at)) return; // the account has it all
    await accountRpc("hive_set", { p_token: token, p_key: READ_ACC, p_value: await idVault.seal(READ_ACC, { v: 1, r: mine }) });
  },
};

export function jumpState() {
  const log = $("log"), btn = $("jump");
  const dist = log.scrollHeight - log.scrollTop - log.clientHeight, far = dist > 400;
  // (effect themes) far from the newest rows / from the intro at the top: their effects stop moving (style.css
  // .log.fx-away, .fx-deep). toggle() with the same value changes nothing, so this costs nothing per scroll
  log.classList.toggle("fx-away", dist > 1500);
  log.classList.toggle("fx-deep", log.scrollTop > log.clientHeight + 300);
  if (!far) S.jumpNew = 0;
  btn.hidden = !far || log.hidden || !!log.querySelector(":scope > .iss-board-wrap"); // (issue board: newest cards are at the top)
  btn.textContent = S.jumpNew ? `${S.jumpNew} new message${S.jumpNew > 1 ? "s" : ""} ↓` : "Jump to present ↓";
}
export function bumpJump() {
  const log = $("log");
  if (pinWaits(log)) return; // going to the bottom this frame (pinLog)
  if (log.scrollHeight - log.scrollTop - log.clientHeight > 400) { S.jumpNew = (S.jumpNew || 0) + 1; jumpState(); }
}

// the 🔎 button: server-wide search with filters (openSearchPanel, messaging extras)
export async function searchFlow() {
  openSearchPanel();
}
