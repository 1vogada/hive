import { clean, toast } from "../core/helpers.js";
import { fbText, saveBar } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { iCan, P } from "../server/governance.js";
import { govFx, mayDelete } from "../server/row-gate.js";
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
// Item keys: "0".."n-1" for the message's own items, "<row id of the add>.<j>" for added ones, so nobody can pick a
// key that lands on someone else's item. At most CL_MAX items are on the list at once; adds past that are ignored.
// Older apps ignore "check" rows (an unknown kind), so they keep showing the items as posted, unticked.
// Not scheduled (send later) and not editable as a list: the message's text edit only changes the fallback.
// >>> checklist rules (mcp/test.mjs slices this out and compares it with mcp/lib/features.mjs's copy)
const CL_MAX = 30, CL_ITEM = 100, CL_TITLE = 200, CL_ADD = 10;
const CL_KEY = /^(\d{1,2}|\d{1,18}\.\d{1,2})$/;
export function cleanChecklist(x) {
  if (!x || typeof x !== "object" || !Array.isArray(x.i)) return null;
  const i = x.i.slice(0, CL_MAX).map((y) => clean(y, CL_ITEM));
  if (!i.length || i.some((y) => !y)) return null;
  return { t: clean(x.t, CL_TITLE) || "Checklist", i, open: x.open === true };
}
// the message text that goes with it (2,000 characters at most: what every app shows of a message)
export const clText = (cl) => ("☑️ " + cl.t + "\n" + cl.i.map((x) => "☐ " + x).join("\n")).slice(0, 2000);
// the list as it is now, as text (forwarding, the MCP's text)
export const clNowText = (cl, items) => "☑️ " + cl.t + "\n" + items.map((x) => (x.done ? "✅ " : "☐ ") + x.t).join("\n");
// one "check" row (p: its payload; rid, at: its row id and created_at; f: govFx's {v, sec, mm, lme}) -> what of it
// counts, or null: {ref, rid, at, s, n, v, sec, mm, lme, op: "tick" | "add" | "rm", key + on | add | rm}
export function clEvent(p, rid, at, f) {
  const ref = String(p.ref ?? ""), id = Number(rid);
  if (!/^\d{1,18}$/.test(ref) || !Number.isFinite(id) || Number(ref) >= id) return null; // only about an earlier row
  const e = { ref, rid: id, at: String(at || ""), s: String(p.s || ""), n: clean(p.n, 30) || "someone", v: !!f.v, sec: !!f.sec, mm: !!f.mm, lme: f.lme || null };
  if (!e.s) return null;
  if (typeof p.i === "string" && CL_KEY.test(p.i) && typeof p.on === "boolean") return { ...e, op: "tick", key: p.i, on: p.on };
  if (Array.isArray(p.add)) {
    const add = p.add.slice(0, CL_ADD).filter((y) => typeof y === "string").map((y) => clean(y, CL_ITEM)).filter(Boolean);
    return add.length ? { ...e, op: "add", add } : null;
  }
  if (Array.isArray(p.rm)) {
    const rm = [...new Set(p.rm.slice(0, CL_MAX * 2).filter((y) => typeof y === "string" && CL_KEY.test(y)))];
    return rm.length ? { ...e, op: "rm", rm } : null;
  }
  return null;
}
// msg: the checklist's message (govMsg's v, s, ls), cl: its cleanChecklist, evs: its clEvents in any order ->
// [{key, t, done, by: {s, n, at} (who ticked it) | null, add: {s, n, at} (who added it later) | null}]
export function clState(msg, cl, evs) {
  const items = cl.i.map((t, j) => ({ key: String(j), t, done: false, by: null, add: null }));
  const byKey = new Map(items.map((x) => [x.key, x])), gone = new Set();
  let live = items.length;
  for (const e of [...evs].sort((a, b) => a.rid - b.rid)) {
    if (e.op === "tick") {
      const x = byKey.get(e.key);
      if (x && !gone.has(x.key)) { x.done = e.on; x.by = e.on ? { s: e.s, n: e.n, at: e.at } : null; }
    } else if (e.op === "add") {
      if (!cl.open && !mayDelete(msg, e)) continue; // mayDelete: the author (mayEdit), or Manage messages
      e.add.forEach((t, j) => {
        if (live >= CL_MAX) return;
        const x = { key: e.rid + "." + j, t, done: false, by: null, add: { s: e.s, n: e.n, at: e.at } };
        items.push(x); byKey.set(x.key, x); live++;
      });
    } else if (e.op === "rm" && mayDelete(msg, e)) {
      for (const k of e.rm) if (byKey.has(k) && !gone.has(k)) { gone.add(k); live--; }
    }
  }
  return items.filter((x) => !gone.has(x.key));
}
// <<< checklist rules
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
function clCanPost(s, m) {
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
// the items of a list being written: a textarea or several lines pasted into one item become one item per line
const clLines = (text) => String(text || "").split(/\r?\n/).map((x) => clean(x.replace(/^\s*(?:(?:[-*•]|\[[ xX]?\]|☐|☑️?|✅|\d+[.)])\s+)+/, ""), CL_ITEM)).filter(Boolean);
export function openChecklistDialog(k, title) {
  const thread = k === "thread";
  const s = thread ? T.s : cur();
  const t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  const dlg = mfEl("dialog", { className: "mf-dlg poll-dlg cl-dlg" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const form = mfEl("form", { noValidate: true });
  const tIn = mfEl("input", { placeholder: "What is the list for?", maxLength: CL_TITLE, value: title || "", autocomplete: "off" });
  const items = mfEl("div", { className: "poll-answers" });
  const addBtn = mfEl("button", { type: "button", className: "link-btn", textContent: "+ Add an item" });
  const err = mfEl("p", { className: "acc-err", hidden: true });
  const sync = () => {
    addBtn.hidden = items.children.length >= CL_MAX;
    for (const b of items.querySelectorAll(".icon-btn")) b.disabled = items.children.length <= 1;
  };
  const row = (v = "", after = null) => {
    const inp = mfEl("input", { placeholder: "Item", maxLength: CL_ITEM, value: v, autocomplete: "off" });
    const x = mfEl("button", { type: "button", className: "icon-btn", title: "Remove this item" }, icon("x"));
    x.onclick = () => { if (items.children.length > 1) { x.parentElement.remove(); sync(); } };
    // Enter on the last item adds the next one; pasting several lines makes one item of each
    inp.onkeydown = (e) => { if (e.key === "Enter" && inp.value.trim() && inp.parentElement === items.lastElementChild && items.children.length < CL_MAX) { e.preventDefault(); addBtn.click(); } };
    inp.onpaste = (e) => {
      const lines = clLines(e.clipboardData && e.clipboardData.getData("text"));
      if (lines.length < 2) return;
      e.preventDefault();
      inp.value = lines[0];
      let at = inp.parentElement;
      for (const l of lines.slice(1)) { if (items.children.length >= CL_MAX) break; at = row(l, at).parentElement; }
      sync();
    };
    const r = mfEl("div", { className: "poll-answer" }, inp, x);
    if (after) after.after(r); else items.append(r);
    return inp;
  };
  addBtn.onclick = () => { row().focus(); sync(); };
  row(); row(); sync();
  const open = mfEl("input", { type: "checkbox", checked: true });
  const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = close;
  form.append(
    mfEl("h3", { textContent: "Create a checklist" }),
    mfEl("label", { className: "acc-field" }, mfEl("span", { textContent: "Title" }), tIn),
    mfEl("div", { className: "acc-field" }, mfEl("span", { textContent: `Items (1 to ${CL_MAX})` }), items, addBtn),
    mfEl("label", { className: "check" }, open, mfEl("span", { textContent: "Anyone who can post here can add items" })),
    mfEl("p", { className: "muted cl-hint", textContent: "Everyone who can post here can tick and untick items. You and people with Manage messages can always add and remove items." }),
    err,
    saveBar(mfEl("button", { className: "primary", type: "submit", textContent: "Post checklist" }), { before: cancel, track: false }),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const ttl = clean(tIn.value, CL_TITLE);
    const list = [...items.querySelectorAll("input")].map((i) => clean(i.value, CL_ITEM)).filter(Boolean).slice(0, CL_MAX);
    const say = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!ttl) return say("Give the checklist a title.");
    if (!list.length) return say("Write at least one item.");
    if (!(await ensureName())) return;
    const cl = { t: ttl, i: list, open: open.checked };
    close();
    const t2 = thread ? curThread() : null;
    if (thread ? t2 !== t : (cur() !== s || !s.current)) return toast("The channel changed, checklist not sent");
    sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: clText(cl), cl });
  };
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
  (tIn.value ? items.querySelector("input") : tIn).focus();
}
// "+ Add items": one per line, up to room more (the list's room left), in rows of CL_ADD
function openChecklistAdd(s, m, room) {
  const dlg = mfEl("dialog", { className: "mf-dlg cl-dlg" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const form = mfEl("form", { noValidate: true });
  const ta = mfEl("textarea", { rows: 4, placeholder: "One item per line", className: "cl-add-ta" });
  const err = mfEl("p", { className: "acc-err", hidden: true });
  const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = close;
  ta.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } };
  form.append(mfEl("h3", { textContent: "Add items" }), mfEl("p", { className: "muted", textContent: `To "${m.cl.t}". One item per line, ${room} more at most.` }),
    ta, err, mfEl("div", { className: "row end" }, cancel, mfEl("button", { className: "primary", type: "submit", textContent: "Add" })));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const lines = clLines(ta.value);
    const say = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!lines.length) return say("Write an item.");
    if (lines.length > room) return say(`The list has room for ${room} more item${room === 1 ? "" : "s"}.`);
    close();
    try { for (let i = 0; i < lines.length; i += CL_ADD) await sendFor(s, m, { k: "check", ref: m.id, add: lines.slice(i, i + CL_ADD) }); }
    catch (e2) { if (!e2.quiet) console.error(e2); toast(fbText(e2, "Items not added")); }
  };
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
  ta.focus();
}
