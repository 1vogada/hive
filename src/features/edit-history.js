import { EH_WARN } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { emojify, msgPack } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmGroup, fmLive, fmMore, fmNote, fmPick, fmPoints, fmPreview, fmRow, fmSwitch, fmTick } from "../kit/form.js";
import { lsLong } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { nameOf } from "../server/rekey.js";
import { openServerSettings, srvGo } from "../server/settings-dialog.js";
import { dispName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { cur } from "../render/render.js";
import { fillText } from "../render/highlight.js";
import { curThread } from "../threads/rules.js";
import { scheduleThreadRender } from "../threads/panel.js";
import { canManageServer, msgSample } from "../chat/delivery.js";
import { gtOf, msgFmt } from "../settings/chatbox.js";

// ---------- edit history (a server setting, off by default) ----------
// Ivo doesn't like this one: people edit to fix mistakes or to take back what they regret sharing. So:
//   {k:"server-setting", key:"edithist", value:"on"|"off"}  Manage server, signed, audit-logged; owned servers
//   only (in a server nobody owns anyone may change anything), never in DMs and groups. Older apps ignore it.
// Latest wins (s.eh); s.ehLog keeps every change with its settings row id. What is shown, and only while it is
// on NOW (turning it off hides everything again at once): for each edit whose row came after a change to "on"
// (ehAt: on as of the edit's row, whatever the editor's app knew), the text it replaced.
// Edits made while it was off (before it was turned on, or between an off and an on) never show what they
// replaced. Deleted messages show nothing. This changes what Hive SHOWS, not what is stored: every edit already
// is an encrypted row any member's app can decrypt (applyFx keeps them in m.eds, m.t0: the text before them).
// Entry points: "(edited)" becomes a button (ehTag), the message menu, the header chip (ehHead), Server settings
// → Edit history (srvEditHist). The MCP server shows no earlier versions at all (only edited: true).
const EH_MAX = 200; // edits kept per message (more are applied, but not kept for the history)
export function ehSet(s, value) {
  if (s.dm || !s.g || !s.g.secured) return; // see above
  s.eh = value === "on";
  (s.ehLog ||= []).push({ id: s.metaApplied || 0, on: s.eh });
  if (!s.ready) return;
  if (!s.eh) { const d = $("dlgEditHist"); if (d && d.open && d._s === s) d.close(); } // off: gone right away
  if (S.current === s.id && curThread()) scheduleThreadRender(); // the channel log redraws through govChanged
}
function ehAt(s, rowId) {
  let on = false;
  for (const e of s.ehLog || []) { if (e.id < rowId) on = e.on; else break; }
  return on;
}
// applyFx's hook: a valid edit (before it's applied); t0: the text before the first edit
export function ehKeep(msg, f) {
  if (!msg.eds) { msg.eds = []; msg.t0 = msg.t; msg.gt0 = msg.gt; }
  const rid = Number(f.rid) || 0;
  if (!rid || msg.eds.length >= EH_MAX || msg.eds.some((e) => e.rid === rid)) return;
  msg.eds.push({ rid, at: f.at, t: f.t, gt: f.gt === true });
}
// the earlier versions that may be shown now, oldest first: [{t, gt, until: when it was replaced, at: when it was written
// (null: by an edit made while it was off, which isn't told), sent: as it was sent}]. now: and what it says now, at the end
export function ehVersions(s, m, now = false) {
  if (!s.eh || !m || m.deleted || m.local || !m.eds || !m.eds.length) return [];
  const list = [...m.eds].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.rid - b.rid)); // applyFx: the latest time wins
  const out = [];
  let prev = { t: m.t0, gt: m.gt0, at: m.at, sent: true };
  for (const e of list) {
    const on = ehAt(s, e.rid);
    if (on && typeof prev.t === "string" && prev.t !== e.t) out.push({ t: prev.t, gt: !!prev.gt, until: e.at, at: prev.at, sent: !!prev.sent });
    prev = { t: e.t, gt: e.gt, at: on ? e.at : null };
  }
  if (now && out.length) out.push({ t: m.t, gt: m.gt, at: prev.t === m.t ? prev.at : null });
  return out;
}
// appendMessage's hook: "(edited)", a button while there's something to show
export function ehTag(s, box, m) {
  const e = mkEl("span", { class: "edited", text: "(edited)" });
  if (!s.eh) return e;
  if (!ehVersions(s, m).length) { e.title = "Edit history is on, but this edit was made while it was off: what it said before isn't shown."; return e; }
  e.classList.add("eh-link");
  Object.assign(e, { role: "button", tabIndex: 0, title: "Edit history is on in this server: click to see what it said before" });
  e.onclick = (ev) => { ev.stopPropagation(); ehOpen(s, m, box); };
  e.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); ehOpen(s, m, box); } };
  return e;
}
// ---- the window: every version that may be shown, the newest first, each with what was taken out and put in since the one
// before it. "As written" shows them as the chat does. The rows are made as someone scrolls, EH_FEW at a time, and finding what
// changed may only take so much work for each few: anyone can edit a long message hundreds of times. Every row has a little of
// its own (EH_ROW), so a small change is always marked, however much changed in the versions around it
const EH_FEW = 20, EH_ROW = 1e5;
export function ehOpen(s, m, box = null) {
  const all = ehVersions(s, m, true); // oldest first
  if (!all.length) return toast(s.eh ? "No earlier versions to show" : "Edit history is off in this server");
  box = box || boxFor(s, m.vch || s.current);
  let marks = true, may = { left: 0 };
  const written = (v) => {
    const txt = mkEl("div", { class: "text" });
    fillText(txt, v.t, { ...msgFmt(s, box, m), gt: gtOf({ gt: v.gt }) });
    txt.dataset.es = msgPack(m); emojify(txt, txt.dataset.es, true);
    return txt;
  };
  const when = (v) => (v.at ? `${v.sent ? "Sent" : "Edited"} ${whenText(Date.parse(v.at))}` : v.until ? `Until ${whenText(Date.parse(v.until))}` : "");
  const row = (v) => {
    const i = all.indexOf(v), back = all.length - 1 - i;
    if (back % EH_FEW === 0) may = { left: EH_WORK };
    may.left += EH_ROW;
    const what = marks && i > 0 && ehMarks(all[i - 1].t, v.t, may);
    return { title: when(v) || "Now", badges: !v.until && v.at ? ["Now"] : [], cls: "eh-ver", sub: marks && i > 0 && !what && "Too much changed to mark it",
      body: what ? mkEl("div", { class: "text eh-marks" }, what) : written(v), acts: [{ icon: "copy", label: "Copy this version", run: () => copy(v.t, "Copied") }] };
  };
  const w = dialogBox({ id: "dlgEditHist", title: "Edit history", sub: `${dispName(s, m.s, m.n)}, ${whenText(Date.parse(m.at))}`, icon: "history", size: "lg", focus: "none", body: fmLive((again) => mkEl("div", { class: "eh-body" },
    fmPick({ look: "seg", label: "How to show them", value: marks ? "marks" : "text", options: [{ value: "marks", label: "What changed" }, { value: "text", label: "As written" }], set: (v) => { marks = v === "marks"; again(); } }),
    lsLong({ label: "Versions, the newest first", step: EH_FEW, items: [...all].reverse(), row }),
    mkEl("p", { class: "fm-foot" }, "Only edits made while edit history was on are here."))) });
  w.el._s = s; // (ehSet closes it when the setting goes off)
}
// the same as elements, null when it would be too much
const ehMarks = (was, now, may) => { const d = ehDiff(was, now, may); return d && d.flatMap(([k, x]) => {
  if (!k) return [x];
  const [, a, mid, z] = /^(\n*)([^]*?)(\n*)$/.exec(x), mark = (t) => mkEl(k > 0 ? "ins" : "del", {}, t);
  return mid ? [a, mark(mid), z] : [mark("↵"), k > 0 ? x : ""]; // (a new line has no width of its own to mark)
}); };
// what changed between two texts, word by word: [[-1 taken out | 1 put in | 0 as before, text], ...]. may.left: how much work
// it may still be (words of one times words of the other, and what it takes to show each piece); null when that isn't enough
const EH_WORK = 4e6, EH_PIECE = 1000;
function ehDiff(a, b, may = { left: EH_WORK }) {
  const cut = (t) => t.match(/\s+|[\p{L}\p{N}\p{M}_]+|[^\s\p{L}\p{N}\p{M}_]/gu) || [], x = cut(a), y = cut(b), out = [];
  let from = 0, end = 0;
  while (from < x.length && from < y.length && x[from] === y[from]) from++;
  while (end < x.length - from && end < y.length - from && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const p = x.slice(from, x.length - end), q = y.slice(from, y.length - end), add = (k, t) => { const l = out[out.length - 1]; if (t) { if (l && l[0] === k) l[1] += t; else out.push([k, t]); } };
  if (p.length * q.length > may.left) return null;
  may.left -= p.length * q.length;
  add(0, x.slice(0, from).join(""));
  // the longest row of words both have; what is not in it was taken out or put in
  const n = q.length + 1, L = new Uint16Array((p.length + 1) * n);
  for (let i = p.length - 1; i >= 0; i--) for (let j = q.length - 1; j >= 0; j--) L[i * n + j] = p[i] === q[j] ? L[(i + 1) * n + j + 1] + 1 : Math.max(L[(i + 1) * n + j], L[i * n + j + 1]);
  let i = 0, j = 0, del = "", ins = "", gap = "";
  const flush = () => {
    let head = "", tail = ""; // (a space both pieces begin or end with didn't change)
    while (del && ins && del[0] === ins[0] && /\s/.test(del[0])) { head += del[0]; del = del.slice(1); ins = ins.slice(1); }
    while (del && ins && del.at(-1) === ins.at(-1) && /\s/.test(del.at(-1))) { tail = del.at(-1) + tail; del = del.slice(0, -1); ins = ins.slice(0, -1); }
    add(0, head); add(-1, del); add(1, ins); add(0, tail + gap); del = ins = gap = "";
  };
  while (i < p.length || j < q.length) {
    if (i < p.length && j < q.length && p[i] === q[j]) {
      // (a space between two changed words belongs to them: "old words" is one piece, not two)
      if (/^\s+$/.test(p[i]) && (del || ins)) gap += p[i]; else { flush(); add(0, p[i]); }
      i++; j++;
    } else {
      if (gap) { del += gap; ins += gap; gap = ""; }
      if (j >= q.length || (i < p.length && L[(i + 1) * n + j] >= L[i * n + j + 1])) del += p[i++]; else ins += q[j++];
    }
  }
  flush();
  add(0, x.slice(x.length - end).join(""));
  if (out.length * EH_PIECE > may.left) return null;
  may.left -= out.length * EH_PIECE;
  return out;
}
// renderHeadExtras' hook: a chip next to the channel name while it's on (opens the setting)
export function ehHead(s, c) {
  let el = $("chanEh");
  if (!el) {
    el = mkEl("span", { id: "chanEh", class: "chan-mode chan-eh", hidden: true, role: "button", tabindex: "0", ico: "edit" }, mkEl("span", { class: "eh-txt", text: "Edit history visible" }));
    el.onclick = () => { const sv = cur(); if (sv) openServerSettings(sv, "edithist"); };
    el.onkeydown = (e) => { if (e.key === "Enter") el.onclick(); };
    ($("chanVo") || $("chanTtl") || $("chanMode")).after(el);
  }
  el.hidden = !(s && c && s.eh);
  el.title = el.hidden ? "" : "Edit history is visible in this server: members can see what edited messages said before (edits made since it was turned on). Click for the setting.";
}
menuAdd("server", "edit", { id: "edithist", name: "Edit history", short: "History", icon: "history", at: 65, make: ({ s }) => s.eh && { hint: "Everyone can see earlier versions", value: "Visible", run: () => openServerSettings(s, "edithist") } });
// the composers' edit bars say so too (and the preview before saving an edit, sendCheckDialog)
export const EH_EDIT_NOTE = "the old text stays visible (edit history is on)";

// ---- the page Edit history (Server settings → Privacy): the switch, what it means, and what it does in a fold. Everyone may
// read it; Manage server changes it, in a server with an owner
export function srvEditHist(s, el) {
  const owned = !!s.g.secured, may = owned && canManageServer(s, s.me), on = !!s.eh;
  const last = on && [...s.g.audit].reverse().find((a) => a.k === "server-setting" && / edit history/.test(a.desc || ""));
  const now = on ? "Everyone can click (edited) to see what a message said before" : "What a message said before stays hidden", by = last ? `Turned on by ${last.actor ? nameOf(s, last.actor) : last.n}, ${whenText(Date.parse(last.at) || last.at)}.` : "";
  const sample = fmPreview(msgSample(s, { uid: s.me, name: S.name || "You" }, "", { under: mkEl("span", {}, on ? ehMarks("Dinner is at seven", "Dinner is at eight") : "Dinner is at eight", mkEl("span", { class: "edited" }, "(edited)")) }));
  el.append(may ? fmGroup({ foot: by }, fmSwitch({ icon: "history", title: "Show edit history", desc: now, on, set: (v) => (v ? ehConfirm(s) : sendGov(s, { k: "server-setting", key: "edithist", value: "off" })) }), sample)
    : fmGroup({ foot: [by, owned && "Only people who can manage the server can change this."].filter(Boolean).join(" ") }, fmRow({ icon: "history", title: "Edit history", desc: now, value: on ? "Shown" : "Hidden" }), sample));
  if (!owned) el.append(fmNote({ icon: "crown", text: "Only a server with an owner can show it, so that not just anyone can turn it on. Claim this one first.", act: { label: "Overview", run: () => srvGo("overview") } }));
  if (may) el.append(fmNote({ tone: "warn", title: "Only where it's really needed", text: EH_WARN.replace(/ Only turn it on.*$/, "") }));
  el.append(fmMore({ label: "What it does", icon: "info", open: !may }, fmPoints([
      { icon: "history", title: "Only edits from then on", text: "Edits from before it was turned on stay hidden, and so do edits made while it was off." },
      { icon: "eye-off", title: "Off hides everything again", text: "At once and for everyone. A deleted message never shows anything." },
      { icon: "megaphone", title: "Everyone is told", text: "The audit log says who turned it on or off, and while it is on every channel says Edit history visible at the top." },
      { icon: "database", title: "It changes what Hive shows, not what is kept", text: "Every edit is stored anyway, encrypted, and members' apps can read it. Off deletes nothing, and a changed app could show old versions regardless." }])));
}
// turning it on: think twice, then a tick. Gives back whether it is on now
function ehConfirm(s) {
  const tick = fmTick({ title: "This server really needs it", desc: "For example to keep evidence for moderation.", set: (v) => w.ready(v, "Tick the box first") });
  const w = dialogBox({ id: "dlgEditHistOn", title: "Show edit history?", sub: "What people wrote before an edit becomes visible", icon: "history", tone: "warn", size: "md", focus: "none", body: [fmPoints([
    { icon: "edit", title: "People edit for a reason", text: "To fix a mistake, or to take back something they regret. Everyone in the server will see what they wrote before." },
    { icon: "history", title: "Only edits from now on", text: "Older ones are never shown." },
    { icon: "megaphone", title: "Everyone is told", text: "The audit log says that you turned it on, and every channel says so at the top." }]), tick],
  acts: [{ label: "Cancel", close: true }, { label: "Show edit history", primary: true, off: "Tick the box first", fb: { busy: "Turning on…", done: "On", fail: "Not turned on" }, run: () => sendGov(s, { k: "server-setting", key: "edithist", value: "on" }).then(() => true) }] });
  return w.done.then((v) => v === true);
}
if (DEMO) window.hiveEh = { ehAt, ehVersions, ehOpen, ehDiff };
