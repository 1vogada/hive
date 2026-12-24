import { P } from "../shared/governance.js";
import { $, DEMO } from "../core/constants.js";
import { copy, isTouch, rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { icon, setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmGroup, fmMore, fmNote, fmPick, fmPoints, fmPreview, fmRow } from "../kit/form.js";
import { can } from "../server/governance.js";
import { NO_CHAN_KEY } from "../protected/keys.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { memberAvatar, openServerSettings, rosterAll, srvGo } from "../server/settings-dialog.js";
import { ckBeforeSend } from "../channels/keys.js";
import { scmdApply } from "../server/commands.js";
import { badgeApply } from "../server/badges.js";
import { panicCheck, panicNo } from "../server/panic.js";
import { dispName } from "../people/profiles.js";
import { boxFor, fxCame, insertSorted } from "./incoming.js";
import { pushPing } from "./push.js";
import { uploadAttachments } from "../composer/attachments.js";
import { cur } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { avatarOpens, patchMessage, renderMessage } from "../render/message.js";
import { rowLost, sendEvent } from "./actions.js";
import { curThread, T } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { renderThreadMessage, scheduleThreadRender } from "../threads/panel.js";
import { obBehind, obBrake, obDone, obNetErr, obNow, obPark, obSeen, obSlowLeft } from "./outbox.js";
import { seenCovers, seenDraw } from "./seen-heads.js";
import { openUserSettings } from "../settings/page.js";
import { expTrack, outExp } from "../features/disappearing.js";
import { laterBase, laterSend } from "../features/send-later.js";
import { voSet } from "../features/view-once.js";
import { ehSet } from "../features/edit-history.js";
import { vofMove } from "../features/view-once-files.js";
import { BOX, boxShows, copyBack, draftDraw, inBox } from "../composer/boxes.js";
import { sendNo } from "./extras.js";
import { toChat } from "../composer/submit.js";
import { draftIf, draftKeep } from "../composer/drafts.js";
import { plActErr } from "../plugins/activity.js";
import { issueMode } from "../features/issues.js";
import { useBox } from "./type-on.js";
import { inSplit, logFor, splitAdopted, splitChat, splitView } from "../features/split.js";

// ---------- delivery status: sending → sent → delivered (→ read) ----------
// A message I send shows up at once, greyed out ("sending"). Its payload carries a random client nonce
// `cn` (inside the encrypted payload); when the row comes back (insert response or realtime echo,
// whichever comes first) that local copy turns into the real message in place. If the insert fails it
// turns red with Retry (same payload, same nonce) and Delete (drops it locally). Without a connection it waits instead and goes out by
// itself (outbox.js).
// Acks go over the realtime channel like typing, sealed with the server key (aad "ack:" + server id):
//   {k:"delivered", s, n, ids: [message ids]}   sent by every client for new messages from others
//   {k:"read", s, n, ids, ts}                    only when the server's receipts setting is "read":
//                                                messages that were on screen in a focused tab; ts: when
//                                                (ms, sender's clock, same order as ids; older apps leave it out)
// batched per server (one broadcast per kind every 1.5 s at most). Only my own last message shows it.
// Demo test hook: localStorage "hive-demo-fail-once" = "1" makes the next send fail (then it's removed).
export const receipts = new Map(); // message id -> Map(sender id -> {n, read}) from acks
export const readSent = new Set();  // message ids I already sent a read ack for
export const ackQ = new Map();      // server id -> {delivered: Set, read: Set, timer}

// ---- server setting: message receipts. Meta event {k:"server-setting", key:"receipts", value:
// "delivered"|"read"} (latest wins). "delivered" (default): received ✓✓ only, and clients never send
// read acks. "read": also "read by …".
export const RECEIPTS = { delivered: "Received only", read: "Received + read" };
// Who may change server settings: Manage server.
export function canManageServer(s, senderId) { return can(s, senderId, P.MANAGE_SERVER); }
export function applyServerSetting(s, key, value, m = null) {
  // protected servers: join requests through invites are let in automatically, or by a moderator
  if (key === "approval" && (value === "auto" || value === "manual")) s.g.approval = value;
  if (key === "receipts" && Object.prototype.hasOwnProperty.call(RECEIPTS, value)) {
    s.receipts = value;
    if (s.ready) refreshDelivery();
  }
  // view-once mode (see that section): {value: "on"|"off", grace, max}; it also forces receipts to "read"
  if (key === "viewonce" && (value === "on" || value === "off")) voSet(s, value, m || {});
  if (key === "edithist" && (value === "on" || value === "off")) ehSet(s, value); // (edit history)
  if (key === "cmd") scmdApply(s, value); // (custom commands)
  if (key === "badge" || key === "badge-give") badgeApply(s, key, value); // (badges)
}
// view-once mode forces "read" for the whole server, whatever the receipts setting says
export const receiptsMode = (s) => (s.vo || s.receipts === "read" ? "read" : "delivered");
// in the menu of a server and a direct message
const RC_HINT = { delivered: "✓✓ when it reached someone", read: "Also who has seen it" };
menuAdd(["server", "dm"], "edit", { id: "receipts", name: "Read receipts", short: "Receipts", icon: "checks", at: 60, make: ({ s }) => canManageServer(s, s.me) && { value: RECEIPTS[receiptsMode(s)], sub: () => [
  ...Object.keys(RECEIPTS).map((k) => ({ label: RECEIPTS[k], hint: RC_HINT[k], picked: receiptsMode(s) === k, off: s.vo && k !== "read" ? "Locked while view-once mode is on: everyone's reads are shown" : "",
    run: () => (k === receiptsMode(s) ? null : withFeedback(null, () => sendGov(s, { k: "server-setting", key: "receipts", value: k }), { done: "Read receipts: " + RECEIPTS[k], fail: "Setting not changed" })) })),
  s.vo && (s.dm ? { note: "View-once mode is on, so every member's Hive says what it has seen.", icon: "eye" } : { label: "View-once mode is on", hint: "So every member's Hive says what it has seen", icon: "eye", run: () => openServerSettings(s, "viewonce") }),
] } });

// a message as the chat shows it, for the pages that explain what others see: who (a member of s), its words, and what
// stands behind (tag) and under it
export const msgSample = (s, r, text, { tag = null, under = null } = {}) => mkEl("span", { class: "msg-sample" }, memberAvatar(r.name, r.uid, "avatar sm", s),
  mkEl("span", { class: "msg-sample-t" }, mkEl("b", {}, dispName(s, r.uid, r.name)), mkEl("span", {}, text, tag), under));

// ---- the page Read receipts (Server settings → Privacy): the same setting as in the menu above, with a
// picture of what each choice looks like under a message. Same event, same rules
const RC_SAY = { delivered: "The sender sees when it reached someone. Nobody's Hive says what they have read.", read: "Everyone also sees how far each person has read: their pictures stand under the messages." };
export function srvReceipts(s, el) {
  const now = receiptsMode(s), may = canManageServer(s, s.me) && !s.vo, others = rosterAll(s).filter((r) => r.uid !== s.me).slice(0, 3);
  const pic = (read) => msgSample(s, { uid: s.me, name: S.name || "You" }, "The boat leaves at nine", { under: read && others.length
    ? mkEl("span", { class: "msg-sample-heads" }, others.map((r) => memberAvatar(r.name, r.uid, "avatar seen-head", s))) : mkEl("span", { class: "dstat", text: "✓✓ Delivered" }) });
  if (s.vo) el.append(fmNote({ icon: "hourglass", title: "View-once mode is on", text: "So everyone's Hive says what it has seen: that is how messages know when to go.", act: { label: "View-once mode", run: () => srvGo("viewonce") } }));
  // who can't change it sees what it is set to
  const all = Object.keys(RECEIPTS).filter((k) => may || k === now).map((k) => ({ value: k, label: RECEIPTS[k], desc: RC_SAY[k], pic: pic(k === "read") }));
  el.append(may ? fmPick({ look: "pics", size: [280, 84, 1], label: "Read receipts", value: now, options: all, set: (k) => sendGov(s, { k: "server-setting", key: "receipts", value: k }) })
    : fmGroup({ foot: s.vo ? "" : "Only people who can manage the server can change this." }, fmRow({ icon: "checks", title: RECEIPTS[now], desc: RC_SAY[now] }), fmPreview(pic(now === "read"))));
  el.append(fmMore({ label: "What is told to whom", icon: "eye" }, fmPoints([
    { icon: "checks", title: "Delivered", text: "Someone's Hive has your message. It stands under the last message you sent." },
    { icon: "eye", title: "Read", text: "The message was on someone's screen, in a Hive window they were looking at. " + (isTouch ? "Tap a picture to see who read it, and when." : "Point at a picture for the time, click it for everyone.") },
    !s.vo && { icon: "lock", title: "Nothing is stored", text: "These reports go, encrypted, to whoever is online. They are not kept in the database." }])),
  fmGroup({}, fmRow({ icon: "list", title: "All your servers", desc: "Your settings list what each of them tells about you.", go: () => openUserSettings("privacy", "Read receipts") })));
}

// ---- optimistic sending
// where: {chId} for a channel or {t: thread}; attach: files from the message box (uploaded here). ttl false: what was picked with ⏱ for the next
// message there isn't for this one (a call's line), or is in it already. back: puts all of it in its message box again (see laterSend), false when
// something else is there by now
export function sendOptimistic(s, where, payload, attach = [], { ttl = true, back = null } = {}) {
  const t = where.t || null, chId = t ? t.chId : where.chId, d = ttl && draftIf({ s, chId, th: t });
  panicCheck(s, chId, payload);
  // the ⏱ (one message), then the channel's timer: shown on the "sending" copy too
  if (d && d.ttl) { payload.exp ??= laterBase(payload) + d.ttl * 1000; d.ttl = 0; draftDraw(d); draftKeep(d); }
  outExp(s, chId, t, payload);
  if (payload.at) return laterSend(s, where, payload, attach, back); // send later: no "sending" copy in the log, it goes to Scheduled
  payload.cn = rand(9);
  const m = localMsg(s, where, payload, attach);
  m.back = back;
  expTrack(m.exp);
  drawLocal(s, m, true);
  return deliverLocal(s, m);
}
// the copy of a message in the log while it isn't on the server yet
export function localMsg(s, where, payload, attach) {
  const t = where.t || null, cn = payload.cn;
  const box = t ? t.box : boxFor(s, where.chId);
  const m = {
    id: "local:" + cn, local: true, cn, state: "sending", error: "", at: new Date().toISOString(),
    s: s.me, n: S.name || "someone", t: payload.t || "", files: [], re: payload.re || null,
    edited: false, deleted: false, reacts: null, es: PACK_KEYS.has(S.emoji) ? S.emoji : "native",
    sl: payload.sl === true, im: payload.im === true, gt: payload.gt === true, th: t ? t.id : undefined,
    exp: payload.exp || 0, rex: payload.rex || 0,
    upNames: attach.map((a) => a.name), send: { where, payload, attach },
  };
  if (!box.local) box.local = new Map();
  box.local.set(cn, m);
  box.rows.push(m); // at the bottom, whatever the clocks say; it's re-sorted when the real row arrives
  box.byId.set(m.id, m);
  return m;
}
export async function deliverLocal(s, m) {
  const { where, payload, attach } = m.send, cn = m.cn, first = obBehind(s, m);
  const no = () => { const why = sendNo(s, where, payload, attach); return why && quietError(why); }, may = () => { const e = no(); if (e) throw e; }; // (it would reach nobody)
  if (first) return obPark(s, m, first.obFor); // after the ones that are waiting already (outbox.js)
  try {
    may();
    if (DEMO && store.get("hive-demo-fail-once")) { store.del("hive-demo-fail-once"); throw new Error("Simulated failure (hive-demo-fail-once)"); }
    if (attach.length && !payload.f && !payload.vf) {
      await ckBeforeSend(s, where.t ? where.t.chId : where.chId); // files go under the channel's newest key
      try {
        const f = await uploadAttachments(s, s.channels.get(where.t ? where.t.chId : where.chId) || {}, attach, () => !m.off);
        if (m.off) return;
        payload.f = f; vofMove(payload); // (view-once attachments: f → vf)
      }
      catch (e) {
        if (e && (e.noKey || e.quiet)) throw e; // (.quiet: one of them can't be sent, and it says why)
        const msg = String(e && (e.message || e.error) || e);
        throw new Error(/bucket/i.test(msg) ? "Image uploads aren't set up yet: run setup-storage.sql in Supabase" : "Upload failed: " + msg);
      }
      may(); // (that took a while)
    }
    if (where.t) await sendThreadEvent(s, where.t, payload); else await sendEvent(s, where.chId, payload);
    // my own app left it out (what I may do, or the channel's key, changed while it was on its way), so every app does
    if (m.local) return m.state === "sending" ? failLocal(s, m, "Something changed here while it was on its way. Try again", true) : undefined;
    obDone(cn);
    pushPing(s, where.t ? where.t.chId : where.chId, where.t || null, payload);
  } catch (err) {
    if (!m.local || m.off) return; // the row got in after all, or it was taken back
    const e = no() || err; // (without the server's key it can't be sealed either, but that I was kicked is why)
    if (obNetErr(e) || (m.obGo && obBrake(e)) || (e && e.noKey)) return obPark(s, m, e && e.noKey ? "key" : ""); // goes out by itself later
    if (!e || !e.quiet) { console.error(e); plActErr(); } // (plugins)
    const why = String(e && (e.message || e.error) || e || "error").slice(0, 300), at = { s, chId: where.t ? where.t.chId : where.chId, th: where.t || null }, d = draftIf(at);
    // a file that can't be sent stays out of the next try
    const good = attach.filter((a) => !a.why), none = attach.length > 0 && !good.length && !payload.t;
    if (good.length < attach.length) Object.assign(m, { upNames: good.map((a) => a.name), send: { where, payload, attach: good }, less: true });
    if (none) dropLocal(s, m); else failLocal(s, m, why, !!(e && e.quiet));
    // (said where they are by now, when that is another chat, or this one is gone)
    if (!d || !boxShows(d)) toChat(at, `Your message wasn't sent. ${why}`, payload.t || ""); else if (none || /upload|set up|too long/i.test(why)) toast(why);
  }
}
// its files aren't up yet (big ones take a while): until they are it can be taken back, and is in the message box again
const upLeft = (m) => m.state === "sending" && !!m.send && m.send.attach.length > 0 && !m.send.payload.f && !m.send.payload.vf;
function upStop(s, m) {
  if (m.off) return; // (clicked twice)
  if (!upLeft(m)) return toast("Too late, it is on its way");
  const { where, payload, attach } = m.send, { t = null, chId } = where;
  m.off = true; dropLocal(s, m);
  // (its box has something else by now, or it has none: a voice message)
  if (!(m.back && m.back())) return toast("Not sent", m.t ? copyBack(m.t) : { action: "Undo", ms: 7000, run: () => { try { sendOptimistic(s, where, { ...payload }, attach); } catch (e) { toast(e.message); } } });
  const k = inBox(draftIf({ s, chId: t ? t.chId : chId, th: t }));
  if (k) useBox(BOX[k].ta); // (one goes on with it there)
}
// it stays in the log, red, with Retry. own: why is in the app's own words, so it stands there too (else only in the menu and the tooltip)
export function failLocal(s, m, error, own = false) {
  obDone(m.cn);
  Object.assign(m, { state: "failed", error, own });
  drawLocal(s, m, false);
}
// handleRow's hook: every app leaves message msg (its payload: p) out: too soon for slowmode, or a link while the panic button is on. Mine says so, in its
// row or, when it has none (a scheduled or forwarded one), to whoever sent it (rowTaken)
export function refuseLocal(s, box, msg, p, chId) {
  if (msg.s !== s.me) return;
  const m = box.local && box.local.get(p.cn), why = panicNo(s, chId, p) || "It came too soon for slowmode";
  if (m) failLocal(s, m, sendNo(s, m.send.where, m.send.payload) || why, true); else rowLost(s, msg.id, why);
}
function localBox(s, m) {
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return t ? t.box : null; }
  return m.send ? boxFor(s, m.send.where.chId) : null;
}
export function drawLocal(s, m, fresh) {
  if (m.th) {
    const t = curThread();
    if (t && t.id === m.th && T.s === s) { if (fresh) renderThreadMessage(s, t, m); else scheduleThreadRender(); }
  } else if (S.current === s.id && m.send && s.current === m.send.where.chId) {
    if (fresh) renderMessage(s, s.current, m); else scheduleRender();
  }
  if (!m.th && m.send) splitChat(s, m.send.where.chId, fresh); // (two chats side by side)
}
function retryLocal(s, m) {
  if (!m.local || m.state !== "failed") return;
  const wait = obSlowLeft(s, m);
  if (wait) return toast(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  m.state = "sending"; m.error = "";
  drawLocal(s, m, false);
  deliverLocal(s, m);
}
export function dropLocal(s, m) {
  const box = localBox(s, m);
  if (!box || !m.local) return;
  obDone(m.cn);
  if (box.local) box.local.delete(m.cn);
  const i = box.rows.indexOf(m);
  if (i >= 0) box.rows.splice(i, 1);
  box.byId.delete(m.id);
  drawLocal(s, m, false);
}
// handleRow's hook: the row is my message that is already showing locally → swap it in place
export function adoptLocal(s, box, msg, cn) {
  const m = typeof cn === "string" && box.local ? box.local.get(cn) : null;
  if (msg.s === s.me) obSeen(box, cn);
  if (!m || msg.s !== s.me) return false;
  obDone(cn);
  box.local.delete(cn);
  const oldId = m.id, hadFiles = m.upNames.length > 0 || msg.files.length > 0;
  box.byId.delete(oldId);
  const i = box.rows.indexOf(m);
  if (i >= 0) box.rows.splice(i, 1);
  Object.assign(m, msg, { local: false, state: "", error: "", upNames: null, send: null });
  insertSorted(box.rows, m);
  box.byId.set(m.id, m);
  const fx = fxCame(box, m);
  const beside = inSplit(s, m), log = logFor(s, m); // beside: in the second pane
  const el = log.querySelector(`.msg[data-id="${CSS.escape(oldId)}"]`);
  if (!el) return true;
  if (hadFiles || fx || m.cl || box.rows[box.rows.length - 1] !== m || (!m.th && issueMode(s, m.vch))) { // (issue mode: the pill, the counts; a checklist: its buttons)
    if (m.th) scheduleThreadRender();
    else if (beside) splitAdopted(m, true);
    else if (box.rows[box.rows.length - 1] !== m || !patchMessage(s, m.vch, m, "adopt", oldId)) scheduleRender(); // still the last one: only its row
    return true;
  }
  // text only and still the last one: same element, no redraw
  if (beside) splitAdopted(m);
  el.dataset.id = m.id;
  el.classList.remove("pending", "failed");
  for (const x of el.querySelectorAll(".local-status, .local-files")) x.remove();
  const av = m.v && el.querySelector(":scope > .gutter > .avatar:not(.clickable)");
  if (av) avatarOpens(s, m, av); // signed now: the picture opens my profile, as a full redraw draws it
  const acts = el.querySelector(".actions");
  if (acts) acts.hidden = false;
  markDelivery(s, box, log);
  return true;
}
// appendMessage's hook for a local message
export function localDecorate(s, m, row, body, acts) {
  row.classList.add(m.state === "failed" ? "failed" : "pending");
  acts.hidden = true;
  if (m.upNames && m.upNames.length) {
    const names = mkEl("span"), u = mkEl("div", { class: "local-files" }, names); // (a lot of names are cut off, "Cancel" never is)
    setIconText(names, (m.state === "sending" ? "⏫ Uploading… " : "📎 ") + m.upNames.join(", ")); names.title = m.upNames.join("\n");
    if (upLeft(m)) u.append(" · ", mkEl("button", { type: "button", class: "link-btn", text: "Cancel", title: "Don't send it: it goes back into the message box", onclick: (e) => { e.stopPropagation(); upStop(s, m); } }));
    body.append(u);
  }
  if (m.state === "sending") return;
  const wait = m.state === "queued";
  const st = document.createElement("div"); st.className = "local-status" + (wait ? " wait" : "");
  const why = document.createElement("span"); why.textContent = wait ? `${OB_FOR[m.obFor]}, then it sends itself` + (m.obFiles ? ". Keep this tab open, its files aren't saved" : "") : m.less ? m.error : m.own ? fbText(quietError(m.error), "Couldn't send") : "Couldn't send"; why.title = wait && m.obFor === "key" ? NO_CHAN_KEY : m.own ? "" : m.error || "";
  if (wait) st.append(icon("hourglass"));
  const btn = (label, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "link-btn"; b.textContent = label; b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
  st.append(why, "\u00a0· ", ...(wait && m.obFor === "slow" ? [] : [btn(wait ? "Try now" : m.less ? "Send without it" : "Retry", () => (wait ? obNow(s, m) : retryLocal(s, m))), "\u00a0· "]), btn("Delete", () => dropLocal(s, m))); // (slowmode: trying now changes nothing)
  body.append(st);
}
// what a waiting one waits for (m.obFor, outbox.js)
const OB_FOR = { "": "Waiting for the internet", key: "Waiting for this channel's key", slow: "Waiting its turn (slowmode)" };
// its menu instead of a message's
export function localMenu(s, m, at) {
  const wait = m.state === "queued", bad = m.state === "failed";
  return openMenu(at, [
    wait && m.obFor !== "slow" && { label: "Try now", icon: "refresh", run: () => obNow(s, m) },
    bad && { label: "Send again", icon: "refresh", run: () => retryLocal(s, m) },
    m.t && { label: "Copy text", icon: "copy", run: () => copy(m.t, "Message copied") },
    upLeft(m) && { label: "Don't send it", hint: "It goes back into the message box", icon: "x", run: () => upStop(s, m) },
    m.state !== "sending" && "-",
    m.state !== "sending" && { label: "Delete", icon: "trash", danger: true, run: () => dropLocal(s, m) },
  ], { kind: "local", label: "Message", head: { title: bad ? "Couldn't send" : wait ? OB_FOR[m.obFor] : "Sending…", sub: bad ? m.error || "" : wait ? "It sends itself when " + (m.obFor === "key" ? "someone who has it opens Hive" : m.obFor === "slow" ? "it may" : "you're back") : "", icon: bad ? "warn" : "hourglass" } });
}

// ---- the status line on my own last message
export function lastMine(s, box) {
  for (let i = box.rows.length - 1; i >= 0; i--) { const r = box.rows[i]; if (r.s === s.me && !r.local && !r.deleted) return r; }
  return null;
}
// (who read it: their pictures under it or further down, see "seen heads"; markDelivery leaves it to them)
// It reached someone when: their app acked it or a later message here (acks are live only, and an app acks
// the newest message per person when it loads a channel); or, from the rows themselves (so also after a
// reload, from older apps, and when I was offline as the acks went out): they posted after it, reacted to
// it or a later message, or sent any other signed row here after it (edit, delete, vote).
export function deliveryOf(s, box, m) {
  const by = new Map(), i = box.rows.indexOf(m), num = Number(m.id);
  const add = (uid, n) => { if (uid && uid !== s.me && !by.has(uid)) by.set(uid, n || ""); };
  for (let j = i; j >= 0 && j < box.rows.length; j++) {
    const r = box.rows[j];
    if (r.local) continue;
    const got = receipts.get(r.id);
    if (got) for (const [uid, x] of got) add(uid, x.n);
    if (j > i) add(r.s, r.n);
    if (r.rxBy) for (const [uid, x] of r.rxBy) add(uid, x.n);
  }
  if (box.fxBy) for (const [uid, x] of box.fxBy) if (x.id > num) add(uid, x.n);
  if (by.size) return { kind: "delivered", text: "✓✓ Delivered", title: "Received by " + [...by].map(([uid, n]) => dispName(s, uid, n)).join(", ") };
  return { kind: "sent", text: "✓ Sent", title: "Saved on the server. Nobody else's app has picked it up yet" };
}
// only: called from appendMessage for message `only`; does nothing unless that's my last one
export function markDelivery(s, box, log, only) {
  const m = lastMine(s, box);
  if (only && only !== m) return;
  for (const el of log.querySelectorAll(".dstat")) el.remove();
  if (!m || m.vo) return; // a view-once message has its own "seen by" line (voLine)
  if (seenCovers(s, box, m)) return; // seen: the heads say it
  const body = log.querySelector(`.msg[data-id="${CSS.escape(m.id)}"] > .body`);
  if (!body) return;
  const st = deliveryOf(s, box, m);
  const d = document.createElement("div");
  d.className = "dstat " + st.kind; d.textContent = st.text; d.title = st.title;
  body.append(d);
}
export function refreshDelivery() {
  const sv = splitView(), s = cur(); // (sv: the chat beside)
  if (sv) { seenDraw(sv.s, sv.box, sv.log, true); markDelivery(sv.s, sv.box, sv.log); }
  if (!s) return;
  if (s.current) { const box = boxFor(s, s.current); seenDraw(s, box, $("log"), true); markDelivery(s, box, $("log")); }
  const t = curThread();
  if (t && T.s === s) { seenDraw(s, t.box, $("threadLog"), true); markDelivery(s, t.box, $("threadLog")); }
}
