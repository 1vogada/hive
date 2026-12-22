import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { seal, unseal } from "../core/crypto.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { lsWait } from "../kit/list.js";
import { panelOf, pnItem, sidePanel } from "../kit/panel.js";
import { account, accountRpc } from "../account/accounts.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { snippet } from "./files.js";
import { ding } from "../settings/sound-theme.js";
import { fmtWhen } from "../render/message.js";
import { expTrack, savedExpire } from "../features/disappearing.js";
import { ID_RE, jumpToMessage, whereOf } from "./message-links.js";
import { dmTitle } from "../dm/names.js";

// ---- 8. saved messages: per account (hive_set 'saved'), or this browser while signed out.
// An entry is {sv: server id, ch, id, th?, at, ts, iv, ct}: ids in the clear (they mean nothing without
// the secret), and who/what/where sealed with that server's key, so the account database never sees
// the text. Signing in moves the browser's list into the account.
const SAVED_KEY = "saved", SAVED_LOCAL = "hive-saved", SAVED_MAX = 300;
export const savedMsgs = {
  items: [], src: "", gen: 0, timer: 0, saving: Promise.resolve(), loading: null,
  clean(l) {
    if (!Array.isArray(l)) return [];
    const seen = new Set();
    return l.filter((x) => x && /^[0-9a-f]{64}$/.test(x.sv) && ID_RE.test(x.ch) && /^\d{1,18}$/.test(x.id) && (!x.th || ID_RE.test(x.th))
      && typeof x.iv === "string" && typeof x.ct === "string" && x.ct.length < 4000 && !seen.has(x.sv + x.id) && seen.add(x.sv + x.id)).slice(0, SAVED_MAX);
  },
  has(sv, id) { return this.items.some((x) => x.sv === sv && x.id === id); },
  load() {
    if (this.loading) return this.loading;
    const g = ++this.gen;
    const p = this.loading = (async () => {
      const local = this.clean(store.json(SAVED_LOCAL, []));
      if (!account.token) { this.items = local; this.src = "local"; return; }
      try {
        const v = await accountRpc("hive_get", { p_token: account.token, p_key: SAVED_KEY });
        if (g !== this.gen) return;
        const remote = this.clean(v);
        this.items = this.clean([...local, ...remote].sort((a, b) => b.ts - a.ts));
        this.src = "account";
        if (local.length) { store.del(SAVED_LOCAL); this.save(); }
      } catch (e) { console.error(e); if (g === this.gen) { this.items = local; this.src = "local"; } }
    })().finally(() => { if (this.loading === p) this.loading = null; savedExpire([]); savedChanged(); });
    return p;
  },
  reload() { clearTimeout(this.timer); this.loading = null; this.items = []; this.src = ""; this.load(); },
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const l = this.items.slice(0, SAVED_MAX);
      if (this.src !== "account" || !account.token) { store.set(SAVED_LOCAL, JSON.stringify(l)); return; }
      const token = account.token;
      this.saving = this.saving.then(() => accountRpc("hive_set", { p_token: token, p_key: SAVED_KEY, p_value: l })).catch((e) => {
        console.error(e);
        toast("Couldn't save to your account, kept in this browser: " + e.message);
        store.set(SAVED_LOCAL, JSON.stringify(l));
      });
    }, 300);
  },
};
export function savedChanged() { const p = panelOf("saved"); if (p) drawSaved(p); }
async function toggleSaved(s, m, say = true) { // say: false: nothing on screen (an event's own reminder)
  if (!savedMsgs.src) await savedMsgs.load();
  const i = savedMsgs.items.findIndex((x) => x.sv === s.id && x.id === m.id);
  if (i >= 0) { savedMsgs.items.splice(i, 1); toast("Removed from saved"); }
  else {
    const w = whereOf(s, m), c = s.channels.get(w.ch);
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
  const p = sidePanel("saved", { title: "Saved messages", icon: "bookmark", btn: $("savedBtn"), sub: account.token ? "Yours, on all your devices" : "In this browser only: sign in to keep them on all your devices", draw: (q) => q._rows || lsWait(3) });
  if (!p) return;
  drawSaved(p);
  savedMsgs.load();
}
async function drawSaved(p) {
  const gen = (p._gen = (p._gen || 0) + 1);
  // reminders still to come first (soonest on top), then the rest as saved
  const items = savedMsgs.items.slice().sort((a, b) => (remOn(a) ? a.rem : Infinity) - (remOn(b) ? b.rem : Infinity));
  const out = [];
  for (const x of items) {
    const s = S.servers.get(x.sv);
    let d = null;
    if (s) { try { d = await unseal(s.key, "hive/saved/" + x.sv, x.iv, x.ct); } catch {} }
    const remove = { icon: "x", label: "Take it out of saved", run: () => { const i = savedMsgs.items.indexOf(x); if (i >= 0) savedMsgs.items.splice(i, 1); savedMsgs.save(); savedChanged(); } };
    if (!s || !d) { out.push(pnItem({ icon: "bookmark", text: s ? "It can't be opened" : "From a server you're not in (any more)", where: s ? s.name : "", when: fmtWhen(x.at), off: true, acts: [remove] })); continue; }
    const c = s.channels.get(x.ch), who = clean(d.n, 30), m = s.msgs.has(x.ch) && s.msgs.get(x.ch).byId.get(x.id); // (their picture only while the message itself is here)
    out.push(pnItem({ pic: memberAvatar(who, m ? m.s : "", "avatar", s), who, where: `${s.dm ? dmTitle(s) : `${s.name} › #${c ? c.name : clean(d.cn, 40) || "?"}`}${d.tn ? " › " + clean(d.tn, 100) : ""}`, text: clean(d.t, 200), when: fmtWhen(x.at),
      badges: remOk(x.rem) ? [mkEl("span", { class: "fm-pill" + (x.remFired ? "" : " accent") }, icon("alarm"), x.remFired ? " Reminded" : " " + fmtRem(x.rem))] : [],
      run: () => jumpToMessage(x.sv, x.ch, x.id, x.th), acts: [remove] }));
  }
  if (gen !== p._gen || !p.isConnected) return;
  p._rows = !savedMsgs.src ? null : out.length ? out : { icon: "bookmark", title: "Nothing saved yet", text: "Right-click a message and pick Save message, or Remind me to get it back at a time you choose." };
  p.draw();
}

// ---- reminders: "Remind me…" saves the message (see saved messages) with rem: when (ms). Every open
// Hive checks them; a due one pops up (notification + toast) once, remFired syncs with the saved list.
// Only while Hive is open somewhere: there's no server to wake you up.
const REM_MAX_AHEAD = 366 * 864e5;
const remOk = (v) => Number.isFinite(v) && v > 0 && v < Date.now() + REM_MAX_AHEAD * 2;
const remOn = (x) => remOk(x.rem) && !x.remFired;
export const remOf = (sv, id) => { const x = savedMsgs.items.find((y) => y.sv === sv && y.id === id); return x && remOn(x) ? x : null; };
function fmtRem(ms) {
  const d = new Date(ms), now = new Date(), tm = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return tm;
  const tmr = new Date(now); tmr.setDate(now.getDate() + 1);
  if (d.toDateString() === tmr.toDateString()) return "tomorrow " + tm;
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + " " + tm;
}
function remChoices() {
  const at9 = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.getTime(); };
  const mon = (() => { const d = new Date(); const add = ((8 - d.getDay()) % 7) || 7; return at9(add); })();
  return [["In 20 minutes", Date.now() + 20 * 6e4], ["In 1 hour", Date.now() + 36e5], ["In 3 hours", Date.now() + 3 * 36e5],
    ["Tomorrow at 9:00", at9(1)], ["Next Monday at 9:00", mon]];
}
// ---- in a message's menu (a view-once message isn't saved: a copy would outlive it; taking it out still works)
menuAdd("message", "org", { id: "save", name: "Save message", short: "Save", icon: "bookmark", at: 30, make: ({ s, m }) => { const has = savedMsgs.has(s.id, m.id); return (!m.vo || has) && { label: has ? "Remove from saved" : "Save message", run: () => toggleSaved(s, m) }; } });
menuAdd("message", "notify", { id: "remind", name: "Remind me", icon: "alarm", at: 20, make: ({ s, m }) => {
  const x = remOf(s.id, m.id);
  return !m.vo && { label: x ? "Reminder" : "Remind me", value: x ? fmtRem(x.rem) : "", sub: () => [
    ...remChoices().map(([label, ms]) => ({ label, icon: "alarm", run: () => remindAt(s, m, ms) })),
    { label: "Pick a time", icon: "calendar", run: () => remindDialog(s, m) },
    x && "-", x && { label: "Remove reminder", icon: "x", run: () => remClear(x) },
  ] };
} });
function remindDialog(s, m) {
  const old = remOf(s.id, m.id);
  const dlg = mkEl("dialog", { class: "rem-dlg", "aria-label": "Remind me" });
  const close = () => { dlg.close(); dlg.remove(); };
  const pad = (n) => String(n).padStart(2, "0");
  const toLocal = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const when = mkEl("input", { type: "datetime-local", value: toLocal(old ? old.rem : Date.now() + 36e5), min: toLocal(Date.now()), "aria-label": "Date and time" });
  const err = mkEl("p", { class: "warn-note", hidden: true });
  const set = async (ms) => {
    if (!Number.isFinite(ms) || ms < Date.now() + 30e3) { err.hidden = false; err.textContent = "Pick a time in the future."; return; }
    if (ms > Date.now() + REM_MAX_AHEAD) { err.hidden = false; err.textContent = "A year ahead at most."; return; }
    close();
    await remindAt(s, m, ms);
  };
  const quick = mkEl("div", { class: "rem-quick" }, remChoices().map(([label, ms]) => mkEl("button", { type: "button", text: label, onclick: () => set(ms) })));
  dlg.append(mkEl("h3", { text: old ? "Change the reminder" : "Remind me about this message" }),
    mkEl("p", { class: "muted", text: `${m.n}: ${snippet(m, 90)}` }), quick,
    mkEl("label", { class: "rem-custom" }, mkEl("span", { text: "Or at" }), when, mkEl("button", { type: "button", class: "primary", text: "Set", onclick: () => set(new Date(when.value).getTime()) })), err,
    mkEl("p", { class: "muted small", text: "It pops up in Hive when the time comes, on whichever device has Hive open. The message is kept in Saved messages." }),
    mkEl("div", { class: "row end" }, old && mkEl("button", { type: "button", class: "ghost danger", text: "Remove reminder", onclick: () => { close(); remClear(old); } }),
      mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: close })));
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  document.body.append(dlg);
  dlg.showModal();
}
export async function remindAt(s, m, ms, say = true) {
  if (!savedMsgs.src) await savedMsgs.load();
  if (!savedMsgs.has(s.id, m.id)) await toggleSaved(s, m, say);
  const x = savedMsgs.items.find((y) => y.sv === s.id && y.id === m.id);
  if (!x) return toast("Couldn't set the reminder");
  x.rem = Math.round(ms); delete x.remFired;
  savedMsgs.save(); savedChanged(); remSoon();
  if (say) toast("I'll remind you " + (new Date(ms).toDateString() === new Date().toDateString() ? "at " : "") + fmtRem(ms));
}
// an event's reminder goes with "coming" (events.js): the saved entry too, when it was made for it (rem still set)
export function remDrop(sv, id) {
  const i = savedMsgs.items.findIndex((x) => x.sv === sv && x.id === id && remOn(x));
  if (i >= 0) { savedMsgs.items.splice(i, 1); savedMsgs.save(); savedChanged(); }
}
function remClear(x) { delete x.rem; delete x.remFired; savedMsgs.save(); savedChanged(); toast("Reminder removed"); }
let remTimer = 0;
function remSoon() {
  clearTimeout(remTimer);
  const next = Math.min(...savedMsgs.items.filter(remOn).map((x) => x.rem), Date.now() + 6e4);
  remTimer = setTimeout(remTick, Math.max(1000, Math.min(next - Date.now(), 6e4)));
}
async function remTick() {
  try {
    const due = savedMsgs.items.filter((x) => remOn(x) && x.rem <= Date.now());
    for (const x of due) {
      x.remFired = true;
      const s = S.servers.get(x.sv), was = s && s.msgs.get(x.ch) && s.msgs.get(x.ch).byId.get(x.id);
      if (was && was.deleted) continue; // (an event that was called off, say)
      let d = null;
      if (s) { try { d = await unseal(s.key, "hive/saved/" + x.sv, x.iv, x.ct); } catch {} }
      const who = d ? clean(d.n, 30) : "", text = d ? clean(d.t, 160) : "a saved message";
      const where = s ? (s.dm ? dmTitle(s) : s.name) : "";
      const jump = () => { window.focus(); jumpToMessage(x.sv, x.ch, x.id, x.th); };
      toast(`⏰ Reminder${where ? " · " + where : ""}: ${who ? who + ": " : ""}${text}`, { action: "Jump", run: jump, ms: 15000 });
      if ("Notification" in window && Notification.permission === "granted") {
        try { const n = new Notification("⏰ Reminder" + (where ? " · " + where : ""), { body: (who ? who + ": " : "") + text, tag: "hive-rem-" + x.id, silent: true, icon: "icon-192.png" }); n.onclick = () => { jump(); n.close(); }; } catch {}
      }
      ding();
    }
    if (due.length) { savedMsgs.save(); savedChanged(); }
  } catch (e) { console.error(e); }
  remSoon();
}
remSoon();
