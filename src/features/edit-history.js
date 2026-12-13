import { $, DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { emojify, msgPack } from "../ui/emoji-packs.js";
import { nameOf } from "../server/rekey.js";
import { quietError } from "../server/role-picker.js";
import { mkEl, openServerSettings, renderServerSettings, SD, srvCard } from "../server/settings-dialog.js";
import { boxFor } from "../chat/incoming.js";
import { cur } from "../render/render.js";
import { fillText } from "../render/highlight.js";
import { confirmBox } from "../ui/dialogs.js";
import { curThread } from "../threads/rules.js";
import { scheduleThreadRender } from "../threads/panel.js";
import { canManageServer } from "../chat/delivery.js";
import { cfDialog } from "../settings/prefs.js";
import { gtOf, msgFmt } from "../settings/chatbox.js";
import { fmtWhen } from "../chat/side-panels.js";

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
// the earlier versions that may be shown now, oldest first: [{t, gt, until: when it was replaced}]
export function ehVersions(s, m) {
  if (!s.eh || !m || m.deleted || m.local || !m.eds || !m.eds.length) return [];
  const list = [...m.eds].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.rid - b.rid)); // applyFx: the latest time wins
  const out = [];
  let prev = { t: m.t0, gt: m.gt0 };
  for (const e of list) {
    if (ehAt(s, e.rid) && typeof prev.t === "string" && prev.t !== e.t) out.push({ t: prev.t, gt: !!prev.gt, until: e.at });
    prev = e;
  }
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
export function ehOpen(s, m, box = null) {
  const vers = ehVersions(s, m);
  if (!vers.length) return toast(s.eh ? "No earlier versions to show" : "Edit history is off in this server");
  box = box || boxFor(s, s.current);
  const dlg = cfDialog("dlgEditHist");
  dlg.classList.add("eh-dlg");
  dlg._s = s;
  const ver = (t, gt, label) => {
    const txt = mkEl("div", { class: "text" });
    fillText(txt, t, { ...msgFmt(s, box, m), gt: gtOf({ gt }) });
    txt.dataset.es = msgPack(m); emojify(txt, txt.dataset.es, true);
    return mkEl("li", { class: "eh-ver" }, mkEl("div", { class: "eh-when muted small", text: label }), txt);
  };
  dlg.append(mkEl("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); dlg.close(); } },
    mkEl("h3", { ico: "edit", text: `Edit history · ${m.n}` }),
    mkEl("p", { class: "muted small", text: "Edit history is on in this server. Only edits made while it was on are shown; earlier ones stay hidden." }),
    mkEl("ol", { class: "eh-list" }, vers.map((v) => ver(v.t, v.gt, "Until " + fmtWhen(v.until))), ver(m.t, m.gt, "Now")),
    mkEl("div", { class: "row end" }, mkEl("button", { type: "submit", class: "primary", text: "Close" }))));
  dlg.showModal();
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
export const ehMenuItem = (s) => s.eh && { label: "Edit history is visible", icon: "edit", run: () => openServerSettings(s, "edithist") };
// the composers' edit bars say so too (and the preview before saving an edit, sendCheckDialog)
export const EH_EDIT_NOTE = "the old text stays visible (edit history is on)";

// --- Server settings → Edit history
export const EH_WARN = "People edit messages to fix mistakes or to take back something they regret sharing. Turning this on shows everyone what they wrote before. Only turn it on where it's really needed, for example to keep evidence for moderation.";
export function srvEditHist(s, el) {
  const owned = !!s.g.secured, manage = owned && canManageServer(s, s.me), on = !!s.eh;
  const tog = mkEl("input", { type: "checkbox", class: "us-switch", role: "switch", checked: on, disabled: !manage, "aria-label": "Show edit history" }); // (settings regroup) a switch: it applies at once
  tog.onchange = async () => {
    const ok = tog.checked ? await ehConfirm(s)
      : await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "edithist", value: "off" }), { done: "Edit history is off: earlier versions are hidden again", fail: "Not changed" });
    if (!ok && SD.s === s) renderServerSettings(); // cancelled or refused: back to what it is
  };
  const last = [...s.g.audit].reverse().find((a) => a.k === "server-setting" && / edit history/.test(a.desc || ""));
  const p = (text, cls = "muted") => mkEl("p", { class: cls, text });
  el.append(srvCard("Edit history",
    p(EH_WARN, "warn-text"),
    mkEl("label", { class: "check vo-toggle" }, tog, mkEl("span", { text: on ? "On: members can click (edited) to see what a message said before" : "Off: earlier versions stay hidden (the default)" })),
    on && last && p(`Turned on by ${last.actor ? nameOf(s, last.actor) : last.n}, ${fmtWhen(last.at)}.`),
    !owned && p("Only in a server with an owner (claim ownership first), so that only people who can manage the server can turn it on."),
    owned && !manage && p("Only people who can manage the server can change this.")));
  el.append(srvCard("What it does",
    p("Only edits made while this is on are shown. Edits from before it was turned on stay hidden, and so do edits made while it was off."),
    p("Turning it off hides all earlier versions again right away. Deleted messages stay deleted, with no history."),
    p("Turning it on or off is in the audit log, and while it's on every channel header says \"Edit history visible\", so nobody is surprised."),
    p("It changes what Hive shows, not what is stored: every edit is already kept as an encrypted row that members' apps can read. Turning it off doesn't delete anything, and a modified app could show old versions anyway.")));
}
// turning it on: think twice (a tick box, then the change itself while the dialog stays open)
function ehConfirm(s) {
  let chk = null;
  return confirmBox({ title: "Turn on edit history?", ok: "Turn on edit history",
    text: "People edit messages to fix mistakes or to remove things they regret sharing. With this on, everyone in the server can see what they wrote before.",
    extra: () => {
      chk = mkEl("input", { type: "checkbox" });
      return mkEl("div", {},
        mkEl("ul", { class: "eh-confirm" },
          mkEl("li", { text: "Only edits made from now on are shown, never older ones." }),
          mkEl("li", { text: "The audit log shows that you turned it on, and every channel header says so." }),
          mkEl("li", { text: "Use it only where it's really needed, for example for moderation evidence." })),
        mkEl("label", { class: "check" }, chk, mkEl("span", { text: "This server really needs it" })));
    },
    run: async () => {
      if (!chk.checked) throw quietError("tick \"This server really needs it\" first");
      await sendGov(s, { k: "server-setting", key: "edithist", value: "on" });
    },
    fb: { busy: "Turning on…", done: "On", fail: "Not turned on" } });
}
if (DEMO) window.hiveEh = { ehAt, ehVersions, ehOpen };
