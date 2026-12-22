import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { CL_ADD, CL_ITEM, CL_MAX, CL_TITLE, clEvent, clState, clText, govFx, mayDelete } from "../shared/messages.js";
import { isTouch, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmGroup, fmQuote, fmSwitch } from "../kit/form.js";
import { lsLines } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan } from "../server/governance.js";
import { composerBlock } from "../server/legacy-claim.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { dispName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { cur } from "../render/render.js";
import { fillInline } from "../render/markdown.js";
import { ensureName } from "../chat/flows.js";
import { canPostInThread, curThread, T } from "../threads/rules.js";
import { sendFor } from "../threads/sending.js";
import { sendOptimistic } from "../chat/delivery.js";
import { seenFmt } from "../chat/seen-heads.js";
import { mfEl } from "../chat/extras.js";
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
//   {k:"check", ref, rm: [item keys]}              items removed: the author or Manage messages (mayDelete's rule)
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
  if (!box.checks) box.checks = new Map();
  let l = box.checks.get(e.ref);
  if (!l) { if (box.checks.size > 5000) return false; l = []; box.checks.set(e.ref, l); }
  if (l.length >= 3000 || l.some((x) => x.rid === e.rid)) return false;
  l.push(e);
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
  const { t, chId } = clWhere(s, m), c = s.channels.get(chId);
  if (!c || composerBlock(s, c)) return false;
  return m.th ? !!t && canPostInThread(s, t, s.me) : true;
}
export function renderChecklist(s, box, m, cl, body, text) {
  const items = clState(m, cl, (box.checks && box.checks.get(m.id)) || []);
  const me = clMe(s, clWhere(s, m).chId), post = clCanPost(s, m);
  const mayAdd = post && (cl.open || mayDelete(m, me)), mayRm = post && mayDelete(m, me);
  const done = items.filter((x) => x.done).length;
  const card = mfEl("div", { className: "checklist" + (items.length && done === items.length ? " all-done" : "") });
  const title = mfEl("div", { className: "cl-title" });
  fillInline(title, cl.t);
  card.append(mfEl("div", { className: "poll-tag" }, icon("checklist"), " Checklist"), title);
  const list = mfEl("div", { className: "cl-items" });
  list.setAttribute("role", "list");
  for (const x of items) {
    const row = mfEl("div", { className: "cl-item" + (x.done ? " done" : "") });
    row.setAttribute("role", "listitem");
    const cb = mfEl("button", { type: "button", className: "cl-check", disabled: !post && !m.local }, icon("check"));
    cb.setAttribute("role", "checkbox");
    cb.setAttribute("aria-checked", String(x.done));
    cb.setAttribute("aria-label", x.t);
    cb.title = m.local ? "Still being sent" : !post ? "You can't post here, so you can't tick items" : x.done ? "Untick" : "Tick";
    cb.onclick = (e) => {
      e.stopPropagation();
      if (m.local) return toast("The checklist is still being sent"); // the local copy turns into the real one in place
      clSend(s, m, { i: x.key, on: !x.done }, cb);
    };
    const lab = mfEl("span", { className: "cl-label" });
    fillInline(lab, x.t);
    if (x.add) lab.title = "Added by " + dispName(s, x.add.s, x.add.n) + " · " + seenFmt(x.add.at);
    row.append(cb, lab);
    if (x.by) {
      const nm = dispName(s, x.by.s, x.by.n);
      row.append(mfEl("span", { className: "cl-by", title: "Ticked by " + nm + " · " + seenFmt(x.by.at) },
        memberAvatar(nm, x.by.s, "avatar cl-av", s), mfEl("span", { className: "cl-by-name", textContent: nm })));
    }
    if (x.task) row.append(taskChip(s, x.task, x.done, post && !m.local ? () => taskDialog(s, { m, key: x.key, text: x.t, task: x.task }) : null));
    else if (post && !m.local && !x.done) {
      const give = mfEl("button", { type: "button", className: "icon-btn cl-rm cl-give", title: "Give it to someone, or set a day" }, icon("user-plus"));
      give.setAttribute("aria-label", "Give to someone: " + x.t);
      give.onclick = (e) => { e.stopPropagation(); taskDialog(s, { m, key: x.key, text: x.t, task: null }); };
      row.append(give);
    }
    if (mayRm) {
      const rm = mfEl("button", { type: "button", className: "icon-btn cl-rm", title: "Remove this item" }, icon("x"));
      rm.setAttribute("aria-label", "Remove " + x.t);
      rm.onclick = (e) => { e.stopPropagation(); clSend(s, m, { rm: [x.key] }, rm); };
      row.append(rm);
    }
    list.append(row);
  }
  if (!items.length) list.append(mfEl("div", { className: "cl-empty", textContent: "No items left" }));
  card.append(list);
  const foot = mfEl("div", { className: "poll-foot", textContent: `${done} of ${items.length} done` });
  if (mayAdd && items.length < CL_MAX) {
    const add = mfEl("button", { type: "button", className: "link-btn cl-add", textContent: "+ Add items" });
    add.onclick = (e) => { e.stopPropagation(); openChecklistAdd(s, m, CL_MAX - items.length); };
    foot.append(" · ", add);
  }
  card.append(foot);
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) foot.append(tag); text.replaceWith(card); }
  else body.append(card);
}
async function clSend(s, m, ev, btn) {
  if (btn) btn.disabled = true; // until the row comes back and the card is drawn again
  try { await sendFor(s, m, { k: "check", ref: m.id, ...ev }); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not saved")); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
}
// ---- writing one. A pasted list becomes one item per line, without its bullets, numbers and boxes
const clLine = (x) => clean(x.replace(/^\s*(?:(?:[-*•]|\[[ xX]?\]|☐|☑️?|✅|\d+[.)])\s+)+/, ""), CL_ITEM);
const clBox = () => mkEl("span", { class: "cl-check" });
export function openChecklistDialog(k, title) {
  const thread = k === "thread", s = thread ? T.s : cur(), t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  let open = true;
  const two = !!(s.dm && s.dm.kind === "dm");
  const name = fmField({ label: "Title", placeholder: "What is the list for?", value: clean(title || "", CL_TITLE), max: CL_TITLE });
  const items = lsLines({ label: "Items", values: ["", "", ""], max: CL_MAX, letters: CL_ITEM, placeholder: "Item", add: "Add an item", fix: clLine, each: clBox, hint: (n) => (n ? `${n} of ${CL_MAX}` : `Up to ${CL_MAX}`) });
  dialogBox({ id: "dlgChecklist", title: "New checklist", icon: "checklist", size: "md", guard: true, focus: () => (name.value && !isTouch ? items.querySelector("input") : null),
    body: [name, items, fmGroup({}, fmSwitch({ title: two ? "Both of you can add items" : "Everyone here can add items", desc: `${two ? "Both of you" : "Everyone who can post here"} can tick and untick them either way.`, on: open, set: (on) => { open = on; },
      more: s.g && s.g.secured ? "You and people with Manage messages can always add and remove items." : "You can always add and remove items." }))],
    acts: [{ label: "Cancel", close: true }, { label: "Post checklist", primary: true, run: async () => {
      const cl = { t: clean(name.value, CL_TITLE), i: items.values().map((x) => clean(x, CL_ITEM)).filter(Boolean).slice(0, CL_MAX), open };
      if (!cl.t) { name.err("Give the checklist a title"); name.input.focus(); return false; }
      if (!cl.i.length) { items.err("Write at least one item"); items.focus(); return false; }
      if (!(await ensureName())) return false;
      if (thread ? curThread() !== t : (cur() !== s || !s.current)) { toast("The channel changed, checklist not sent"); return true; }
      sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: clText(cl), cl });
      return true;
    } }] });
}
// "+ Add items": up to room more (the list's room left), sent in rows of CL_ADD
function openChecklistAdd(s, m, room) {
  const make = (values) => lsLines({ label: "New items", values, max: room, letters: CL_ITEM, placeholder: "Item", add: "Add another", fix: clLine, each: clBox, hint: (n) => (room > n ? `Room for ${room - n} more` : "Then the list is full") });
  let list = make(room > 1 ? ["", ""] : []);
  dialogBox({ id: "dlgChecklistAdd", title: "Add items", icon: "checklist", size: "md", guard: true, focus: () => list.querySelector("input"),
    body: [fmQuote({ icon: "checklist", text: m.cl.t }), list],
    acts: [{ label: "Cancel", close: true }, { label: "Add items", primary: true, fb: { busy: "Adding…", done: "Added", fail: "Items not added" }, run: (w) => {
      const l = list.values().map((x) => clean(x, CL_ITEM)).filter(Boolean), free = CL_MAX - clItemsOf(s, m).length; // (someone else may have added some meanwhile)
      if (!l.length) { list.err("Write an item"); list.focus(); return false; }
      if (l.length > free) { list.err(free > 0 ? `Only ${free} more fit now` : "The list is full now"); return false; }
      return (async () => {
        for (let i = 0; i < l.length; i += CL_ADD) {
          try { await sendFor(s, m, { k: "check", ref: m.id, add: l.slice(i, i + CL_ADD) }); }
          catch (e) { if (i) { list = make(l.slice(i)); w.set({ body: [fmQuote({ icon: "checklist", text: m.cl.t }), list] }); } throw e; } // what is on the list already isn't offered again
        }
      })();
    } }] });
}
