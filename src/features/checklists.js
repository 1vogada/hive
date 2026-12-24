import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import {
  CL_ADD, CL_ITEM, CL_MAX, CL_TITLE, clEvent, clKeep, clState, clText, govFx, mayDelete,
} from "../shared/messages.js";
import { isTouch, quoted, toast, toastOn } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmGroup, fmQuote, fmSwitch } from "../kit/form.js";
import { lsLines } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { fillSaid } from "../channels/names.js";
import { dispName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { ensureName } from "../chat/flows.js";
import { sendFor } from "../threads/sending.js";
import { seenFmt } from "../chat/seen-heads.js";
import { lockNo, postTarget } from "../chat/extras.js";
import { msgGone } from "../chat/message-links.js";
import { taskChip, taskDialog } from "./tasks.js";

// ---- 5b. checklists (Telegram-style): {k:"msg", t: clText(cl), cl:{t: title, i: [1-30 item texts], open: true|false}}
// t is the plain-text fallback ("☑️ title" and a "☐ item" line per item) that older apps and the MCP's older versions
// show; this version draws a card from cl instead. Changes are events in the same room as the message (its channel's,
// or its thread's), signed and gated like every other row (gateEvent: Send messages at that row), and every app
// replays them in row-id order, so a reload or someone who joins later gets the same list:
//   {k:"check", ref, i: item key, on: true|false}  tick / untick an item. Anyone who may post there; the latest row
//                                                  per item wins, and it names who ticked it (shown on the item)
//   {k:"check", ref, add: [1-10 texts]}            new items at the end. The checklist's author, anyone with Manage
//                                                  messages, or (cl.open, "Anyone here can add items") anyone who
//                                                  may post there
//   {k:"check", ref, rm: [item keys], un: true?}   items removed: the author or Manage messages (mayDelete's rule). un: back
//                                                  again, where they were: by who took them off, or with Manage messages
//                                                  (an older app sees them as removed)
//   {k:"check", ref, i: item key, as: {u, d}}      who the item is for and its day (src/features/tasks.js). Anyone who may
//                                                  post there; the latest row per item wins
// Item keys: "0".."n-1" for the message's own items, "<row id of the add>.<j>" for added ones, so nobody can pick a
// key that lands on someone else's item. At most CL_MAX items are on the list at once; adds past that are ignored.
// Older apps ignore "check" rows (an unknown kind), so they keep showing the items as posted, unticked.
// Not scheduled (send later) and not editable as a list: the message's text edit only changes the fallback.
// handleRow / handleThreadRow hook for {k:"check"}: kept per message (box.checks: ref -> clEvents), judged when drawn,
// so it doesn't matter whether the message or the event loads first. true when it changed something
export function onCheck(box, row, p, gate) {
  const f = {};
  govFx(f, gate, p);
  const e = clEvent(p, row.id, row.created_at, f);
  if (!e) return false;
  const l = (box.checks ||= new Map()).get(e.ref) || [];
  if (!clKeep(l, e)) return false;
  box.checks.set(e.ref, l);
  return true;
}
// where message m lives: its thread (or null) and channel
function clWhere(s, m) {
  const t = m.th ? (s.thr && s.thr.byId.get(m.th)) || null : null;
  return { t, chId: t ? t.chId : m.vch || s.current };
}
export const clItemsOf = (s, m) => { const { t, chId } = clWhere(s, m), box = t ? t.box : boxFor(s, chId); return clState(m, m.cl, (box && box.checks && box.checks.get(m.id)) || []); };
// my next "check" row as the others will judge it (govFx's fields): signed; Manage messages only counts in an owned server
function clMe(s, chId) {
  const sec = !!(s.g && s.g.secured);
  return { s: s.me, v: true, sec, mm: sec && iCan(s, P.MANAGE_MESSAGES, chId), lme: s.lme || null };
}
// may I post there now (the composer's rules: timeouts, rules to accept, a closed thread, a DM block…)
export function clCanPost(s, m) {
  if (m.local) return false;
  const { t, chId } = clWhere(s, m);
  return (!m.th || !!t) && !lockNo(s, t, chId);
}
export function renderChecklist(s, box, m, cl, body, text) {
  const items = clState(m, cl, (box.checks && box.checks.get(m.id)) || []);
  const me = clMe(s, clWhere(s, m).chId), post = clCanPost(s, m);
  const mayAdd = post && (cl.open || mayDelete(m, me)), mayRm = post && mayDelete(m, me);
  const done = items.filter((x) => x.done).length;
  const card = mkEl("div", { class: "checklist" + (items.length && done === items.length ? " all-done" : "") });
  const title = mkEl("div", { class: "cl-title" });
  fillSaid(title, cl.t, s);
  card.append(mkEl("div", { class: "poll-tag" }, icon("checklist"), " Checklist"), title);
  const list = mkEl("div", { class: "cl-items" });
  list.setAttribute("role", "list");
  for (const x of items) {
    const row = mkEl("div", { class: "cl-item" + (x.done ? " done" : "") });
    row.setAttribute("role", "listitem");
    const cb = mkEl("button", { type: "button", class: "cl-check", disabled: !post && !m.local }, icon("check"));
    cb.setAttribute("role", "checkbox");
    cb.setAttribute("aria-checked", String(x.done));
    cb.setAttribute("aria-label", x.t);
    cb.title = m.local ? "Still being sent" : !post ? "You can't post here, so you can't tick items" : x.done ? "Untick" : "Tick";
    cb.onclick = (e) => {
      e.stopPropagation();
      if (m.local) return toast("The checklist is still being sent"); // the local copy turns into the real one in place
      clSend(s, m, { i: x.key, on: !x.done }, cb);
    };
    const lab = mkEl("span", { class: "cl-label" });
    fillSaid(lab, x.t, s);
    if (x.add) lab.title = "Added by " + dispName(s, x.add.s, x.add.n) + " · " + seenFmt(x.add.at);
    row.append(cb, lab);
    if (x.by) {
      const nm = dispName(s, x.by.s, x.by.n);
      row.append(mkEl("span", { class: "cl-by", title: "Ticked by " + nm + " · " + seenFmt(x.by.at) },
        memberAvatar(nm, x.by.s, "avatar cl-av", s), mkEl("span", { class: "cl-by-name", text: nm })));
    }
    if (x.task) row.append(taskChip(s, x.task, x.done, post && !m.local ? () => taskDialog(s, { m, key: x.key, text: x.t, task: x.task }) : null));
    else if (post && !m.local && !x.done) {
      const give = mkEl("button", { type: "button", class: "icon-btn cl-rm cl-give", title: "Give it to someone, or set a day" }, icon("user-plus"));
      give.setAttribute("aria-label", "Give to someone: " + x.t);
      give.onclick = (e) => { e.stopPropagation(); taskDialog(s, { m, key: x.key, text: x.t, task: null }); };
      row.append(give);
    }
    if (mayRm) {
      const rm = mkEl("button", { type: "button", class: "icon-btn cl-rm", title: "Remove this item" }, icon("x"));
      rm.setAttribute("aria-label", "Remove " + x.t);
      rm.onclick = (e) => { e.stopPropagation(); clRemove(s, m, x, rm); };
      row.append(rm);
    }
    list.append(row);
  }
  if (!items.length) list.append(mkEl("div", { class: "cl-empty", text: "No items left" }));
  card.append(list);
  const foot = mkEl("div", { class: "poll-foot", text: `${done} of ${items.length} done` });
  if (mayAdd && items.length < CL_MAX) {
    const add = mkEl("button", { type: "button", class: "link-btn cl-add", text: "+ Add items" });
    add.onclick = (e) => { e.stopPropagation(); openChecklistAdd(s, m, CL_MAX - items.length); };
    foot.append(" · ", add);
  }
  card.append(foot);
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) foot.append(tag); text.replaceWith(card); }
  else body.append(card);
}
async function clSend(s, m, ev, btn) {
  if (btn && btn.getAttribute("aria-busy")) return;
  if (btn) btn.setAttribute("aria-busy", "true"); // until the row comes back and the card is drawn again (switched off it would lose the keyboard's focus)
  try { await sendFor(s, m, { k: "check", ref: m.id, ...ev }); return true; }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not saved")); }
  finally { if (btn) btn.removeAttribute("aria-busy"); }
}
// gone for everyone at once, so it doesn't ask first: Undo puts it back where it was. The next one off the same list joins
// the line while that is still there
let clGone = null; // that line: {s, id: the list's, keys, opt}
async function clRemove(s, m, x, btn) {
  if (!(await clSend(s, m, { rm: [x.key] }, btn))) return;
  const more = clGone && clGone.s === s && clGone.id === m.id && toastOn(clGone.opt), keys = [...(more ? clGone.keys : []), x.key].slice(-CL_MAX);
  clGone = { s, id: m.id, keys, opt: { action: "Undo", undo: true, ms: 8000, run: () => clBack(s, m, keys) } };
  toast(more ? `Removed ${keys.length} items` : `Removed ${quoted(x.t)}`, clGone.opt);
}
async function clBack(s, m, keys) {
  const room = CL_MAX - clItemsOf(s, m).length;
  if (room < 1) return toast("The list is full now");
  if (await clSend(s, m, { rm: keys, un: true }) && room < keys.length) toast(`Only ${room} of ${keys.length} are back: the list is full now`);
}
// ---- writing one. A pasted list becomes one item per line, without its bullets, numbers and boxes
const clLine = (x) => clean(x.replace(/^\s*(?:(?:[-*•]|\[[ xX]?\]|☐|☑️?|✅|\d+[.)])\s+)+/, ""), CL_ITEM);
const clBox = () => mkEl("span", { class: "cl-check" });
export function openChecklistDialog(k, title) {
  const chat = postTarget(k);
  if (!chat) return;
  let open = true;
  const { s } = chat, two = !!(s.dm && s.dm.kind === "dm");
  const name = fmField({ label: "Title", placeholder: "What is the list for?", value: clean(title || "", CL_TITLE), max: CL_TITLE });
  const items = lsLines({ label: "Items", values: ["", "", ""], max: CL_MAX, letters: CL_ITEM, placeholder: "Item", add: "Add an item", fix: clLine, each: clBox, hint: (n) => (n ? `${n} of ${CL_MAX}` : `Up to ${CL_MAX}`), from: name.input });
  dialogBox({ id: "dlgChecklist", title: "New checklist", icon: "checklist", size: "md", guard: true, focus: () => (name.value && !isTouch ? items.querySelector("input") : null),
    body: [name, items, fmGroup({}, fmSwitch({ title: two ? "Both of you can add items" : "Everyone here can add items", desc: `${two ? "Both of you" : "Everyone who can post here"} can tick and untick them either way.`, on: open, set: (on) => { open = on; },
      more: s.g && s.g.secured ? "You and people with Manage messages can always add and remove items." : "You can always add and remove items." })), chat.note],
    acts: [{ label: "Cancel", close: true }, { label: chat.word + " checklist", primary: true, fb: { fail: "Not posted" }, run: async () => {
      const cl = { t: clean(name.value, CL_TITLE), i: items.values().map((x) => clean(x, CL_ITEM)).filter(Boolean).slice(0, CL_MAX), open };
      if (!cl.t) { name.err("Give the checklist a title"); name.input.focus(); return false; }
      if (!cl.i.length) { items.err("Write at least one item"); items.focus(); return false; }
      if (!(await ensureName())) return false;
      chat.post({ k: "msg", t: clText(cl), cl });
      return true;
    } }] });
}
// "+ Add items": up to room more (the list's room left), sent in rows of CL_ADD
function openChecklistAdd(s, m, room) {
  const make = (values) => lsLines({ label: "New items", values, max: room, letters: CL_ITEM, placeholder: "Item", add: "Add another", fix: clLine, each: clBox, hint: (n) => (room > n ? `Room for ${room - n} more` : "Then the list is full") });
  const items = () => list.values().map((x) => clean(x, CL_ITEM)).filter(Boolean), many = (n) => (n === 1 ? "1 item" : n + " items"), fb = { busy: "Adding…", done: "Added", fail: "Items not added" };
  let list = make(room > 1 ? ["", ""] : []), some = false; // some: a part of them is on the list already
  dialogBox({ id: "dlgChecklistAdd", title: "Add items", icon: "checklist", size: "md", guard: true, focus: () => list.querySelector("input"),
    body: [fmQuote({ icon: "checklist", text: m.cl.t }), list],
    acts: [{ label: "Cancel", close: true }, { label: "Add items", primary: true, fb, run: (w) => {
      const l = items(), free = CL_MAX - clItemsOf(s, m).length; // (someone else may have added some meanwhile)
      if (!l.length) { list.err("Write an item"); list.focus(); return false; }
      if (l.length > free) { list.err(free > 0 ? `Only ${free} more fit now` : "The list is full now"); return false; }
      return (async () => {
        for (let i = 0; i < l.length; i += CL_ADD) {
          try {
            const gone = msgGone(s, m);
            if (gone) throw quietError(gone);
            await sendFor(s, m, { k: "check", ref: m.id, add: l.slice(i, i + CL_ADD) });
          } catch (e) {
            if (i) { // what is on the list already isn't offered again, and the rest doesn't go without a question
              some = true; room = CL_MAX - clItemsOf(s, m).length; list = make(l.slice(i));
              w.set({ body: [fmQuote({ icon: "checklist", text: m.cl.t }), list], guard: () => { const n = items().length; return n && `${many(n)} ${n === 1 ? "isn't" : "aren't"} on the list yet.`; } });
            }
            if (some) fb.fail = many(l.length - i) + " not added";
            throw e;
          }
        }
      })();
    } }] });
}
