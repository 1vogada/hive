import { clean } from "../shared/basics.js";
import { ID_RE } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { isTouch, store, toast } from "../core/helpers.js";
import { seal, unseal } from "../core/crypto.js";
import { TS_SKEW } from "../core/identity.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmQuote } from "../kit/form.js";
import { lsWait } from "../kit/list.js";
import { fmWhen, whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { panelOf, pnItem, sidePanel } from "../kit/panel.js";
import { account, accountRpc } from "../account/accounts.js";
import { sleep } from "../protected/keys.js";
import { quietError } from "../server/role-picker.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { threadName, wordsFrom } from "../channels/age-warning.js";
import { saidBy } from "../people/profiles.js";
import { snippet } from "./files.js";
import { ding } from "../settings/sound-theme.js";
import { fmtTime, fmtWhen } from "../render/message.js";
import { mergeEntries, sameSettings } from "../settings/merge.js";
import { expTrack, nowSrv, savedExpire } from "../features/disappearing.js";
import { jumpToMessage, msgGone, whereOf } from "./message-links.js";
import { dmTitle } from "../dm/names.js";
import { devicesRemind } from "../account/devices.js";

// ---- 8. saved messages: per account (hive_set 'saved'), or this browser while signed out.
// An entry is {sv: server id, ch, id, th?, at, ts, iv, ct}: ids in the clear (they mean nothing without
// the secret), and who/what/where sealed with that server's key, so the account database never sees
// the text. Signing in moves the browser's list into the account.
const SAVED_KEY = "saved", SAVED_LOCAL = "hive-saved", SAVED_MAX = 300;
const savedCopy = (l) => JSON.parse(JSON.stringify(l));
export const savedMsgs = {
  items: [], src: "", gen: 0, edits: 0, timer: 0, saving: null, loading: null, asked: 0, // asked: when the account was asked for this one
  base: [], // a copy of the list as it was when it was last loaded or saved
  clean(l) {
    if (!Array.isArray(l)) return [];
    const seen = new Set();
    return l.filter((x) => x && /^[0-9a-f]{64}$/.test(x.sv) && ID_RE.test(x.ch) && /^\d{1,18}$/.test(x.id) && (!x.th || ID_RE.test(x.th))
      && typeof x.iv === "string" && typeof x.ct === "string" && x.ct.length < 4000 && !seen.has(x.sv + x.id) && seen.add(x.sv + x.id)).slice(0, SAVED_MAX);
  },
  at(x) { return this.items.findIndex((y) => y.sv === x.sv && y.id === x.id); }, // (by its message: after a load the entries are new objects)
  has(sv, id) { return this.at({ sv, id }) >= 0; },
  load() {
    if (this.loading) return this.loading;
    const g = ++this.gen;
    const p = this.loading = (async () => {
      for (;;) {
        while (this.timer || this.saving) await this.flush(); // (what was changed here a moment ago first: the answer would not have it)
        if (g !== this.gen) return;
        const local = this.clean(store.json(SAVED_LOCAL, [])), n = this.edits, asked = nowSrv();
        const here = () => { this.items = local; this.base = savedCopy(local); this.src = "local"; };
        if (!account.token) return here();
        try {
          const v = await accountRpc("hive_get", { p_token: account.token, p_key: SAVED_KEY });
          if (g !== this.gen) return;
          if (n !== this.edits) continue; // (changed here while it was on its way)
          const remote = this.clean(v);
          this.items = this.clean([...local, ...remote].sort((a, b) => b.ts - a.ts));
          this.src = "account"; this.base = savedCopy(remote); this.asked = asked;
          if (local.length) { store.del(SAVED_LOCAL); this.save(); }
        } catch (e) { console.error(e); if (g === this.gen && !this.src) here(); } // (what is on the screen stays there)
        return;
      }
    })().finally(() => { if (this.loading === p) this.loading = null; savedExpire([]); savedChanged(); remSoon(); }); // (one may have come due while Hive was closed)
    return p;
  },
  reload() { clearTimeout(this.timer); this.timer = 0; this.loading = null; this.items = []; this.base = []; this.src = ""; remSaid = null; this.load(); },
  save() { this.edits++; clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 300); }, // (a moment later, for several changes in a row)
  // what still waits goes out now; done when it is kept
  flush() {
    clearTimeout(this.timer);
    if (!this.timer) return this.saving;
    this.timer = 0;
    const l = savedCopy(this.items.slice(0, SAVED_MAX)), base = this.base, token = account.token;
    // what was changed here goes into the list as it is kept now: another device (or tab) may have saved something since this one loaded it
    const into = (...a) => this.clean(mergeEntries(...a, (x) => x.sv + x.id).sort((a, b) => b.ts - a.ts));
    const kept = (next) => {
      const now = into(l, this.items, next);
      this.base = savedCopy(next);
      if (!sameSettings(now, this.items)) { this.items = now; savedExpire([]); savedChanged(); remSoon(); }
    };
    if (this.src !== "account" || !token) { const next = into(base, l, this.clean(store.json(SAVED_LOCAL, []))); store.set(SAVED_LOCAL, JSON.stringify(next)); kept(next); return this.saving; }
    const p = this.saving = Promise.resolve(this.saving).then(async () => {
      const theirs = this.clean(await accountRpc("hive_get", { p_token: token, p_key: SAVED_KEY })), next = into(base, l, theirs);
      if (!sameSettings(next, theirs)) await accountRpc("hive_set", { p_token: token, p_key: SAVED_KEY, p_value: next });
      if (remComing(next) !== remComing(theirs)) devicesRemind();
      if (token === account.token && this.src === "account") kept(next);
    }).catch((e) => {
      console.error(e);
      toast("Couldn't save to your account, kept in this browser: " + e.message);
      store.set(SAVED_LOCAL, JSON.stringify(l));
    }).finally(() => { if (this.saving === p) this.saving = null; });
    return p;
  },
};
export function savedChanged() { const p = panelOf("saved"); if (p) drawSaved(p); }
async function toggleSaved(s, m, say = true) { // say: false: nothing on screen (an event's own reminder)
  if (!savedMsgs.src) await savedMsgs.load();
  const i = savedMsgs.items.findIndex((x) => x.sv === s.id && x.id === m.id);
  if (i >= 0) { savedMsgs.items.splice(i, 1); toast("Removed from saved"); }
  else {
    const gone = msgGone(s, m), w = whereOf(s, m), c = s.channels.get(w.ch);
    if (gone) { toast(gone); return false; } // (deleted while its menu or the reminder's window was open: its words aren't kept)
    const sealed = await seal(s.key, "hive/saved/" + s.id, { n: m.n, t: snippet(m, 200), cn: c ? c.name : "", tn: w.tn || "" });
    // x: a disappearing message's expiry, so the entry goes when the message does (even unloaded)
    savedMsgs.items.unshift({ sv: s.id, ch: w.ch, id: m.id, th: w.th || undefined, at: m.at, ts: Date.now(), ...(m.exp ? { x: m.exp } : {}), ...sealed });
    if (m.exp) expTrack(m.exp);
    if (savedMsgs.items.length > SAVED_MAX) savedMsgs.items.length = SAVED_MAX;
    if (say) toast(account.token ? "Saved. Find it under Saved messages" : "Saved in this browser. Sign in to keep saved messages on all your devices");
  }
  savedMsgs.save();
  savedChanged();
}
export function openSaved() {
  const p = sidePanel("saved", { title: "Saved messages", icon: "bookmark", btn: $("savedBtn"), sub: account.token ? "Yours, on all your devices" : "In this browser only", draw: (q) => q._rows || lsWait(3) });
  if (!p) return;
  drawSaved(p);
  savedMsgs.load();
}
// when it was written; on a phone the two buttons of a row leave room for the day alone
const savedWhen = (at) => { const d = new Date(at), today = d.toDateString() === new Date().toDateString(); return today || isNaN(d) ? fmtWhen(at) : [d.toLocaleDateString(), mkEl("span", { class: "pn-hm" }, " " + fmtTime(d))]; };
async function drawSaved(p) {
  const gen = (p._gen = (p._gen || 0) + 1);
  // reminders still to come first (soonest on top), then the rest as saved
  const items = savedMsgs.items.slice().sort((a, b) => (remOn(a) ? a.rem : Infinity) - (remOn(b) ? b.rem : Infinity));
  const out = [];
  for (const x of items) {
    const s = S.servers.get(x.sv);
    let d = null;
    if (s) { try { d = await unseal(s.key, "hive/saved/" + x.sv, x.iv, x.ct); } catch {} }
    const remove = { icon: "x", label: "Take it out of saved", run: () => { const i = savedMsgs.at(x); if (i >= 0) savedMsgs.items.splice(i, 1); savedMsgs.save(); savedChanged(); } };
    if (!s || !d) { out.push(pnItem({ icon: "bookmark", text: s ? "It can't be opened" : "From a server you're not in (any more)", where: s ? s.name : "", when: savedWhen(x.at), off: true, acts: [remove] })); continue; }
    const c = s.channels.get(x.ch), who = clean(d.n, 30), m = s.msgs.has(x.ch) && s.msgs.get(x.ch).byId.get(x.id); // (their picture only while the message itself is here)
    out.push(pnItem({ pic: memberAvatar(who, m ? m.s : "", "avatar", s), who, where: `${s.dm ? dmTitle(s) : `${s.name} › #${c ? c.name : clean(d.cn, 40) || "?"}`}${d.tn ? " › " + threadName(s, { chId: x.ch }, clean(d.tn, 100)) : ""}`, text: wordsFrom(s, x.ch, clean(d.t, 200)), when: savedWhen(x.at),
      badges: remOk(x.rem) ? [mkEl("span", { class: "fm-pill" + (x.remFired ? "" : " accent") }, icon("alarm"), x.remFired ? " Reminded" : " " + whenText(x.rem))] : [],
      run: () => jumpToMessage(x.sv, x.ch, x.id, x.th), acts: [{ icon: "alarm", label: remOn(x) ? "Change the reminder" : "Remind me", run: () => remindDialog(s, m && !m.deleted ? m : { id: x.id, n: who, t: clean(d.t, 200), at: x.at, vch: x.ch, th: x.th }) }, remove] }));
  }
  if (gen !== p._gen || !p.isConnected) return;
  const here = account.token ? "" : "Sign in to your Hive account to have them on all your devices.";
  p._rows = !savedMsgs.src ? null : out.length ? [...out, here && mkEl("p", { class: "pn-say" }, here)] : { icon: "bookmark", title: "Nothing saved yet", text: `${isTouch ? "Hold" : "Right-click"} a message and pick Save message, or Remind me to get it back at a time you choose. ${here}`.trim() };
  p.draw();
}

// a message as a quote, on top of the windows that are about one (remind me, forward, a new time for a message)
export const msgQuote = (s, m) => { const who = saidBy(s, m) || "Someone"; return fmQuote({ pic: memberAvatar(who, m.s || "", "avatar", s), who, when: fmtWhen(m.at), text: wordsFrom(s, whereOf(s, m).ch, snippet(m, 240)) }); };

// ---- reminders: "Remind me…" saves the message (see saved messages) with rem: when (ms). Every open
// Hive checks them; a due one pops up (notification + toast) once, remFired syncs with the saved list.
// Only while Hive is open somewhere: there's no server to wake you up.
const REM_MAX_AHEAD = 366 * 864e5;
const remOk = (v) => Number.isFinite(v) && v > 0 && v < Date.now() + REM_MAX_AHEAD * 2;
const remOn = (x) => remOk(x.rem) && !x.remFired;
const remComing = (l) => l.filter((x) => remOn(x) && x.rem > Date.now()).map((x) => `${x.sv} ${x.id} ${x.rem}`).sort().join();
export const remOf = (sv, id) => { const x = savedMsgs.items.find((y) => y.sv === sv && y.id === id); return x && remOn(x) ? x : null; };
// the quick ones: [label, () => ms]
function remChoices() {
  const at9 = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.getTime(); }, monday = (8 - new Date().getDay()) % 7 || 7;
  return [["In 20 minutes", () => Date.now() + 20 * 6e4], ["In 1 hour", () => Date.now() + 36e5], ["In 3 hours", () => Date.now() + 3 * 36e5], ["Tomorrow morning", () => at9(1)], monday > 1 && ["Monday morning", () => at9(monday)]].filter(Boolean);
}
// ---- in a message's menu (a view-once message isn't saved: a copy would outlive it; taking it out still works)
menuAdd("message", "org", { id: "save", name: "Save message", short: "Save", icon: "bookmark", at: 30, make: ({ s, m }) => { const has = savedMsgs.has(s.id, m.id); return (!m.vo || has) && { label: has ? "Remove from saved" : "Save message", run: () => toggleSaved(s, m) }; } });
menuAdd("message", "notify", { id: "remind", name: "Remind me", icon: "alarm", at: 20, make: ({ s, m }) => {
  const x = remOf(s.id, m.id);
  return !m.vo && { label: x ? "Reminder" : "Remind me", value: x ? whenText(x.rem) : "", sub: () => [
    ...remChoices().map(([label, at]) => ({ label, value: fmtTime(new Date(at())), icon: "alarm", run: () => remindAt(s, m, at()) })), // (the name says the day)
    { label: "Pick a time…", icon: "calendar", run: () => remindDialog(s, m) },
    x && "-", x && { label: "Remove reminder", icon: "x", run: () => remClear(x) },
  ] };
} });
// m: the message, or what its saved entry knows about it ({id, n, t, at, vch, th})
function remindDialog(s, m) {
  const old = remOf(s.id, m.id), hour = new Date(Date.now() + 2 * 36e5);
  hour.setMinutes(0, 0, 0);
  // (the quick ones are in the message's menu too: it starts on a time of your own)
  const when = fmWhen({ title: "When", look: "rows", options: remChoices().map(([label, at]) => ({ label, at })), value: old ? old.rem : hour.getTime(), min: 30e3, max: REM_MAX_AHEAD, late: "A year ahead at most" });
  dialogBox({ id: "dlgRemind", title: old ? "Change the reminder" : "Remind me", sub: "It pops up on whichever device has Hive open then.", icon: "alarm", size: "md",
    body: [msgQuote(s, m), when, mkEl("span", { class: "fm-hint" }, "The message is kept in Saved messages, with its reminder.")],
    acts: [old && { label: "Remove reminder", danger: true, left: true, run: () => remClear(old) }, { label: "Cancel", close: true },
      { label: old ? "Save" : "Remind me", primary: true, fb: { fail: "No reminder set" }, run: async () => {
        if (!when.ok()) return false;
        const gone = !savedMsgs.has(s.id, m.id) && msgGone(s, m); // (one that is saved already keeps its words)
        if (gone) throw quietError(gone);
        await remindAt(s, m, when.value);
        return true;
      } }] });
}
export async function remindAt(s, m, ms, say = true) {
  if (!savedMsgs.src) await savedMsgs.load();
  if (!savedMsgs.has(s.id, m.id) && (await toggleSaved(s, m, say)) === false) return;
  const x = savedMsgs.items.find((y) => y.sv === s.id && y.id === m.id);
  if (!x) return toast("Couldn't set the reminder");
  x.rem = Math.round(ms); delete x.remFired;
  savedMsgs.save(); savedChanged(); remSoon();
  if (say) toast("I'll remind you " + whenText(ms));
}
// an event's reminder goes with "coming" (events.js): the saved entry too, when it was made for it (rem still set)
export function remDrop(sv, id) {
  const i = savedMsgs.items.findIndex((x) => x.sv === sv && x.id === id && remOn(x));
  if (i >= 0) { savedMsgs.items.splice(i, 1); savedMsgs.save(); savedChanged(); }
}
function remClear(x) { const y = savedMsgs.items[savedMsgs.at(x)]; if (y) { delete y.rem; delete y.remFired; } savedMsgs.save(); savedChanged(); toast("Reminder removed"); }
// Set, moved or taken away on another device (or in another tab): each of them says in its label when that was the last time there
// (devicesRemind). The list, which can be long, is looked up once when one of them says something new, and not in between
let remSaid = null; // device: what its label said when the list here was looked up
export async function remNews(devices) {
  await savedMsgs.loading;
  const at = savedMsgs.asked, now = nowSrv();
  // (the first time since the start the list here is from that start: only what was said since can be missing in it. The clocks of
  // two devices may differ by some minutes)
  const news = savedMsgs.src !== "account" || devices.some((d) => d.r && !d.mine && (remSaid ? remSaid.get(d.id) !== d.r : d.r > at - TS_SKEW && d.r < now + TS_SKEW));
  if (news) { await savedMsgs.load(); if (savedMsgs.asked === at) return; } // (it didn't get through: the next time)
  remSaid = new Map(devices.map((d) => [d.id, d.r]));
}
let remTimer = 0;
function remSoon() {
  clearTimeout(remTimer);
  const next = Math.min(...savedMsgs.items.filter(remOn).map((x) => x.rem), Date.now() + 6e4);
  remTimer = setTimeout(remTick, Math.max(1000, Math.min(next - Date.now(), 6e4)));
}
async function remTick() {
  try {
    const now = () => (S.serversLoaded ? savedMsgs.items.filter((x) => remOk(x.rem) && x.rem <= Date.now()) : []); // (just started: without the servers it couldn't say what about)
    const mine = now().filter(remOn);
    // another device or tab may have moved one to later, taken it out or told it already since this one loaded the list: it is looked up first
    if (mine.length) await Promise.race([savedMsgs.load(), sleep(4000)]);
    // told there a moment ago, it is told here as well: whoever it is for sits at one of them
    const due = now().filter((x) => remOn(x) || (Date.now() - x.rem < 6e4 && mine.some((y) => y.sv === x.sv && y.id === x.id && y.rem === x.rem))), news = due.filter(remOn);
    for (const x of news) x.remFired = true;
    if (news.length) { savedMsgs.save(); savedChanged(); } // (first: the list may be loaded anew while the messages are opened)
    for (const x of due) {
      const s = S.servers.get(x.sv), was = s && s.msgs.get(x.ch) && s.msgs.get(x.ch).byId.get(x.id);
      if (was && was.deleted) continue; // (an event that was called off, say)
      let d = null;
      if (s) { try { d = await unseal(s.key, "hive/saved/" + x.sv, x.iv, x.ct); } catch {} }
      const who = d ? clean(d.n, 30) : "", text = d ? wordsFrom(s, x.ch, clean(d.t, 160)) : "a saved message";
      const where = s ? (s.dm ? dmTitle(s) : s.name) : "";
      const jump = () => { window.focus(); jumpToMessage(x.sv, x.ch, x.id, x.th); };
      toast(`⏰ Reminder${where ? " · " + where : ""}: ${who ? who + ": " : ""}${text}`, { action: "Jump", run: jump, ms: 15000 });
      if ("Notification" in window && Notification.permission === "granted") {
        try { const n = new Notification("⏰ Reminder" + (where ? " · " + where : ""), { body: (who ? who + ": " : "") + text, tag: "hive-rem-" + x.id, silent: true, icon: "icon-192.png" }); n.onclick = () => { jump(); n.close(); }; } catch {}
      }
      ding();
    }
  } catch (e) { console.error(e); }
  remSoon();
}
remSoon();
