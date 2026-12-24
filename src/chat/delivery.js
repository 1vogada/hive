import { P } from "../shared/governance.js";
import { $, DEMO } from "../core/constants.js";
import { copy, isTouch, rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { icon, setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmGroup, fmMore, fmNote, fmPick, fmPoints, fmPreview, fmRow } from "../kit/form.js";
import { can } from "../server/governance.js";
import { composerExtras } from "../server/legacy-claim.js";
import { NO_CHAN_KEY } from "../protected/keys.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { memberAvatar, openServerSettings, rosterAll, srvGo } from "../server/settings-dialog.js";
import { lastSent } from "../channels/slowmode.js";
import { ckBeforeSend } from "../channels/keys.js";
import { scmdApply } from "../server/commands.js";
import { badgeApply } from "../server/badges.js";
import { panicCheck, panicNo } from "../server/panic.js";
import { dispName } from "../people/profiles.js";
import { boxFor, fxCame, insertSorted } from "./incoming.js";
import { pushPing } from "./push.js";
import { uploadAttachments } from "../composer/attachments.js";
import { cur, curChannel } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { avatarOpens, patchMessage, renderMessage } from "../render/message.js";
import { rowLost, sendEvent } from "./actions.js";
import { curThread, T } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { renderThreadMessage, scheduleThreadRender } from "../threads/panel.js";
import {
  obAway, obBehind, obDone, obKeep, obLocked, obLook, obMine, obNow, obPark, obSlowLeft, obTrash, obTrashed, obWhy,
} from "./outbox.js";
import { seenCovers, seenDraw } from "./seen-heads.js";
import { openUserSettings } from "../settings/page.js";
import { nowSrv, outExp } from "../features/disappearing.js";
import { laterBase, laterCheck, laterFmt } from "../features/send-later.js";
import { voSet } from "../features/view-once.js";
import { ehSet } from "../features/edit-history.js";
import { vofMove } from "../features/view-once-files.js";
import { BOX, inBox } from "../composer/boxes.js";
import { sendNo } from "./extras.js";
import { toChat } from "../composer/submit.js";
import { draftIf, picksInto, picksOff } from "../composer/drafts.js";
import { dmTitle } from "../dm/names.js";
import { plActErr } from "../plugins/activity.js";
import { issueMode } from "../features/issues.js";
import { useBox } from "./type-on.js";
import { chatInSight, inSplit, logFor, splitAdopted, splitChat, splitView } from "../features/split.js";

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
// where: {chId} for a channel or {t: thread}; attach: files from the message box (uploaded here). What was picked for the next message there (⏰ ✨ ⏱) is
// for this one. picks false: it isn't (a call's line), or is in it already; or what was picked when the window that posts it was opened (picksOf). live: what
// it is about opens right now, so it isn't sent later. back: puts all of it in its message box again, false when something else is in there by now. A
// scheduled one (payload.at) goes the same way, and then it is among the scheduled ones (heldLocal)
export function sendOptimistic(s, where, payload, attach = [], { picks = true, live = false, back = null } = {}) {
  const { t = null } = where, chId = t ? t.chId : where.chId, d = picks ? draftIf({ s, chId, th: t }) : null, had = picks === true ? d : picks;
  if (had) picksInto(had, payload, live);
  const base = laterBase(payload), { poll, evt } = payload;
  panicCheck(s, chId, payload);
  if (had && payload.at) laterCheck(s, chId, t, payload);
  const { exp } = outExp(s, chId, t, { ...payload, vo1: false }); // the ⏱ (one message), then the channel's timer
  if (d) picksOff(d, live, had);
  payload.cn = rand(9);
  const m = localMsg(s, where, payload, attach, exp ? exp - base : 0, poll && poll.end && !evt ? poll.end - (base - CLOCK.off) : 0); // (an event's poll ends when that is over)
  m.back = back;
  if (!attach.length) expStart(s, m); // (it shows that already while it is "sending")
  if (!payload.at || attach.length) drawLocal(s, m); else setTimeout(() => { if (m.local) drawLocal(s, m); }, 800); // (words that are scheduled are stored in a moment: they are in the log only when that takes longer)
  return deliverLocal(s, m);
}
// a message of mine that isn't on the server yet, as its chat shows it (drawLocal). left: ms that it stays once it is out, 0: for good. open: ms that its poll
// is open then, 0: for good, or it has none
export function localMsg(s, where, payload, attach, left = 0, open = 0) {
  const t = where.t || null, cn = payload.cn;
  const box = t ? t.box : boxFor(s, where.chId);
  const m = {
    id: "local:" + cn, local: true, cn, state: "sending", error: "", at: new Date().toISOString(),
    s: s.me, n: S.name || "someone", t: payload.t || "", files: [], re: payload.re || null,
    edited: false, deleted: false, reacts: null, es: PACK_KEYS.has(S.emoji) ? S.emoji : "native",
    sl: payload.sl === true, im: payload.im === true, gt: payload.gt === true, th: t ? t.id : undefined,
    exp: 0, rex: payload.rex || 0, send: { where, payload, attach, left, open },
  };
  (box.local ||= new Map()).set(cn, m);
  box.byId.set(m.id, m);
  return m;
}
// how long it stays, and its poll is open, counts from when it goes out, or shows (a scheduled one): not while its files go up, it waits or is red
function expStart(s, m) {
  const { where: { t = null, chId }, payload, left, open } = m.send, base = laterBase(payload);
  if (left) payload.exp = base + left; else delete payload.exp;
  if (open) payload.poll = { ...payload.poll, end: base - CLOCK.off + open };
  outExp(s, t ? t.chId : chId, t, payload);
  m.exp = payload.exp || 0;
}
// its files are still only here
export const filesHere = ({ send: { payload, attach } }) => attach.length > 0 && !payload.f && !payload.vf;
// they went up while channel c was open, and it is encrypted now: every app would leave them out, so they go up once more. When they aren't here any more (it
// waited over a reload), what is left of it can go
function filesOld({ send: { payload, attach } }, c) {
  const l = payload.f || payload.vf || [];
  if (!c || c.plain || l.every((f) => f.iv)) return;
  if (payload.vf) payload.vo1 = true;
  delete payload.f; delete payload.vf;
  if (!attach.length) throw Object.assign(quietError("This channel was encrypted meanwhile, so what was attached has to be added again"), { less: l.length });
}
const LATE = 5 * 60e3; // a scheduled one whose time passes while it is on its way goes out at once; this much later somebody is asked first
export async function deliverLocal(s, m) {
  const { where, payload, attach } = m.send, { t = null } = where, chId = t ? t.chId : where.chId, cn = m.cn, first = obBehind(s, m);
  const run = m.run = {}, off = () => m.run !== run, stop = new Promise((r) => { run.stop = r; }); // (run: it is on its way. off: it was called off, and maybe it is on its way once more)
  const no = () => { const why = sendNo(s, where, payload, attach); return why && quietError(why); }, may = () => { const e = no(); if (e) throw e; }; // (it would reach nobody)
  if (first) return obPark(s, m, first.obFor); // after the ones that are waiting already (outbox.js)
  try {
    may();
    if (DEMO && store.get("hive-demo-fail-once")) { store.del("hive-demo-fail-once"); throw new Error("Simulated failure (hive-demo-fail-once)"); }
    filesOld(m, s.channels.get(chId));
    while (filesHere(m)) {
      const up = ckBeforeSend(s, chId).then(() => uploadAttachments(s, s.channels.get(chId) || {}, attach, () => !off())); // (first: files go under the channel's newest key)
      up.catch(() => {}); // (called off: without a connection it can go on for a long time, and nobody waits for it)
      const f = await Promise.race([up, stop]);
      if (off()) return;
      payload.f = f; vofMove(payload); // (view-once attachments: f → vf)
      may(); // (that took a while)
      if (obSlowLeft(s, m)) return obPark(s, m, "slow"); // (and something that I wrote after it, here or on another device, was out sooner)
      filesOld(m, s.channels.get(chId));
    }
    if (payload.at <= nowSrv()) { if (payload.at < nowSrv() - LATE) throw quietError(LATE_SAY); delete payload.at; }
    if (payload.at) laterCheck(s, chId, t, payload, true);
    if (obTrashed(cn)) return dropLocal(s, m); // (it was red in another tab too, and deleted there)
    expStart(s, m);
    m.tried = nowSrv(); // (whether it got there is asked by that, when the answer doesn't come)
    obAway(); // (nobody sees this page: it can be gone any moment)
    if (t) await sendThreadEvent(s, t, payload); else await sendEvent(s, chId, payload);
    if (m.local) {
      if (m.exp && m.exp <= nowSrv()) return dropLocal(s, m); // (it got there, and has disappeared by now)
      throw quietError("Something changed here while it was on its way. Try again"); // my own app left it out (what I may do, or the channel's key, changed while it was on its way), so every app does
    }
    obDone(cn);
    lastSent.set(t ? t.id : chId, Date.now());
    if (!t && cur() === s && s.current === chId) composerExtras(s, curChannel()); // (slowmode counts from now)
    if (!payload.at) pushPing(s, chId, t, payload);
  } catch (err) {
    if (!m.local || off()) return; // the row got in after all, or it was called off
    const e = no() || err, wait = obWhy(e, m.obGo); // (without the server's key it can't be sealed either, but that I was kicked is why)
    if (wait != null) return obPark(s, m, wait); // goes out by itself later
    if (!e || !e.quiet) { console.error(e); plActErr(); } // (plugins)
    const why = String(e && (e.message || e.error) || e || "error").slice(0, 300);
    // a file that can't be sent stays out of the next try. When nothing else is in it there is none
    const good = attach.filter((a) => !a.why), bad = (e && e.less) || attach.length - good.length, none = bad > 0 && !good.length && !payload.t;
    if (bad) { m.send = { ...m.send, attach: good }; m.less = bad; if (!good.length) delete payload.vo1; }
    loseLocal(s, m, why, !!(e && e.quiet), none, none || /upload|set up|too long/i.test(why));
  }
}
const LATE_SAY = "The time you picked for it has passed";
// is the chat of my message m gone, so that there is no place to show it in?
export const chatGone = (s, { send: { where: { t, chId } } }) => S.servers.get(s.id) !== s || !s.channels.has(t ? t.chId : chId) || !!(t && t.gone);
// it can't go out. As long as its chat is there it stays in it (none: nothing is left of it). Who has that in sight sees it there (loud: it is said all the
// same); everybody else hears of it, with the way there, or with its words when they can't be seen any more
export function loseLocal(s, m, why, own = false, none = false, loud = false) {
  const { where: { t = null, chId }, payload } = m.send, at = { s, chId: t ? t.chId : chId, th: t }, c = s.channels.get(at.chId);
  if (none || chatGone(s, m)) dropLocal(s, m); else failLocal(s, m, why, own);
  if (m.told) return; // (its chat went away, and its words were offered then: goneToast)
  if (chatInSight(at)) return loud ? toast(why) : undefined;
  toChat(at, `Your message ${!c ? "" : s.dm ? `to ${dmTitle(s)} ` : `in #${c.name} `}wasn't ${payload.at ? "scheduled" : "sent"}. ${why}`, m.t, "row");
}
// ---- called off: its files aren't up yet (big ones take a while). All of it is in its message box again; when it can't be there, because something else
// is by now, or it never was (a voice message), it stays where it is, to be sent or deleted
const upLeft = (m) => m.state === "sending" && filesHere(m);
// it can't be held back any more. (A button of its row can still stand there for a moment when this isn't so any more)
const tooLate = (m) => (m.run ? !upLeft(m) : !m.send) && (toast("Too late, it is on its way"), true);
function upStop(s, m) {
  if (tooLate(m) || !m.local || m.state === "failed") return; // (clicked twice. When it began to wait just now, because the connection is gone, it is called off all the same)
  const { t = null, chId } = m.send.where;
  if (m.run) m.run.stop();
  m.run = null;
  if (!m.back || !m.back()) { m.called = true; return failLocal(s, m, "", true); }
  dropLocal(s, m);
  const k = inBox(draftIf({ s, chId: t ? t.chId : chId, th: t }));
  if (k) useBox(BOX[k].ta); // (one goes on with it there)
}
// it stays in the log, red, with Retry, also after a reload. own: why is in the app's own words, so it stands there too (else only in the menu and the tooltip)
function failLocal(s, m, error, own = false) {
  Object.assign(m, { state: "failed", error, own, exp: 0, run: null });
  obKeep(s, m);
  drawLocal(s, m);
}
// handleRow's hook: every app leaves message msg (its payload: p) out: too soon for slowmode, or a link while the panic button is on. Mine says so, in its
// row and to whoever sent it (rowTaken)
export function refuseLocal(s, box, msg, p, chId) {
  if (msg.s !== s.me) return;
  const m = box.local && box.local.get(p.cn), why = (m && sendNo(s, m.send.where, m.send.payload)) || panicNo(s, chId, p) || "It came too soon for slowmode";
  if (m) failLocal(s, m, why, true);
  rowLost(s, msg.id, why);
}
function localBox(s, m) {
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return t ? t.box : null; }
  return m.send ? boxFor(s, m.send.where.chId) : null;
}
// it came, changed or went. The first time it goes to the bottom, whatever the clocks say; it's re-sorted when the real row arrives
export function drawLocal(s, m) {
  const box = localBox(s, m), fresh = !!box && !!box.local && box.local.get(m.cn) === m && !box.rows.includes(m);
  if (fresh) box.rows.push(m);
  redrawLocal(s, m, fresh);
}
function redrawLocal(s, m, fresh = false) {
  const t = m.th && curThread(), chId = m.vch || (m.send && m.send.where.chId);
  if (m.th) { if (t && t.id === m.th && T.s === s) { if (fresh) renderThreadMessage(s, t, m); else scheduleThreadRender(); } return; }
  if (S.current === s.id && s.current === chId) { if (fresh) renderMessage(s, chId, m); else scheduleRender(); }
  splitChat(s, chId, fresh); // (two chats side by side)
}
async function retryLocal(s, m) {
  if (!m.local || m.state !== "failed") return;
  const wait = obSlowLeft(s, m), { payload } = m.send;
  if (wait) return toast(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  if (payload.at <= nowSrv()) delete payload.at; // ("Send now")
  Object.assign(m, { state: "sending", error: "", called: false, less: 0, maybe: false, told: false });
  drawLocal(s, m);
  const on = () => m.local && m.state === "sending"; // (not there already, called off or deleted)
  await obLocked(m.cn, async () => { // (it can be red in another tab too, and on its way from there)
    try { if (m.tried && on()) await obLook(s, m); } // (it can have got there without an answer)
    catch (e) { const wait = obWhy(e); if (wait != null) return on() && obPark(s, m, wait); }
    if (on()) await deliverLocal(s, m);
  });
}
export function dropLocal(s, m) {
  const box = localBox(s, m);
  if (!box || !m.local) return;
  Object.assign(m, { local: false, run: null });
  obDone(m.cn);
  if (box.local) box.local.delete(m.cn);
  const i = box.rows.indexOf(m);
  if (i >= 0) box.rows.splice(i, 1);
  box.byId.delete(m.id);
  drawLocal(s, m);
}
// I don't want it any more: in no tab. When it was tried, it may have got there without an answer: then it goes there too (outbox.js obMine), right now if
// that can be, else as soon as its row comes by
function trashLocal(s, m) {
  if (tooLate(m)) return;
  if (m.obKept || m.tried) obTrash(m.cn);
  dropLocal(s, m);
  if (m.tried) obLook(s, m).catch(() => {});
}
// laterHold's hook: my scheduled message msg is stored, so it isn't here any more. → true when it was
export function heldLocal(s, box, msg, cn) {
  const m = typeof cn === "string" && box.local ? box.local.get(cn) : null;
  obMine(s, box, msg, cn);
  if (!m) return false;
  dropLocal(s, m); m.back = null;
  return true;
}
// handleRow's hook: the row is my message that is already showing locally → swap it in place
export function adoptLocal(s, box, msg, cn) {
  const m = typeof cn === "string" && box.local ? box.local.get(cn) : null;
  if (msg.s === s.me) obMine(s, box, msg, cn);
  if (!m || msg.s !== s.me) return false;
  obDone(cn);
  box.local.delete(cn);
  const oldId = m.id, hadFiles = m.send.attach.length > 0 || msg.files.length > 0;
  box.byId.delete(oldId);
  const i = box.rows.indexOf(m);
  if (i >= 0) box.rows.splice(i, 1);
  Object.assign(m, msg, { local: false, state: "", error: "", send: null, back: null, run: null }); // (its files, as they are here, aren't needed any more)
  insertSorted(box.rows, m);
  box.byId.set(m.id, m);
  const fx = fxCame(box, m);
  const beside = inSplit(s, m), log = logFor(s, m); // beside: in the second pane
  const el = log.querySelector(`.msg[data-id="${CSS.escape(oldId)}"]`);
  if (!el) { if (i < 0) redrawLocal(s, m); return true; } // (it wasn't in the log: a scheduled one whose time came meanwhile)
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
// what a message that isn't out says about itself, in its row and in its menu, and what can be done with it: {text, tip, go: [button, run]}
function localSays(s, m) {
  const { at } = m.send.payload, sends = at ? "it is scheduled" : "it sends itself";
  if (m.state === "queued") return { text: `${OB_FOR[m.obFor]}, then ${sends}` + (filesHere(m) ? ". Keep this tab open, its files aren't saved" : m.obKept ? "" : ". Keep this tab open, this browser has no room left to save it"), tip: m.obFor === "key" ? NO_CHAN_KEY : "", go: m.obFor !== "slow" && ["Try now", () => obNow(s, m)] }; // (slowmode: trying now changes nothing)
  const go = (label) => [at && at <= nowSrv() ? "Send now" : label, () => retryLocal(s, m)], couldnt = at ? "Couldn't schedule it" : "Couldn't send";
  if (m.called) return { text: "Not sent", tip: "You called it off", go: go("Send") };
  if (m.less) return { text: m.error, tip: "", go: go(`Send without ${m.less > 1 ? "them" : "it"}`) };
  if (m.maybe) return { text: m.error, tip: "", go: go("Send again") }; // (outbox.js MAYBE)
  return m.own ? { text: fbText(quietError(m.error), couldnt), tip: "", go: go("Retry") } : { text: couldnt, tip: m.error || "", go: go("Retry") };
}
// appendMessage's hook for a local message
export function localDecorate(s, m, row, body, acts) {
  const { payload, attach } = m.send, names = (attach.length ? attach : payload.f || payload.vf || []).map((a) => a.name), calm = m.state === "queued" || m.called;
  row.classList.add(m.state === "failed" && !m.called ? "failed" : "pending");
  acts.hidden = true;
  const btn = (label, run) => mkEl("button", { type: "button", class: "link-btn", text: label, onclick: (e) => { e.stopPropagation(); run(); } });
  if (names.length) {
    const list = mkEl("span", { title: names.join("\n") }), u = mkEl("div", { class: "local-files" }, list); // (a lot of names are cut off, "Cancel" never is)
    setIconText(list, (upLeft(m) ? "⏫ Uploading… " : "📎 ") + names.join(", "));
    if (upLeft(m)) u.append(" · ", btn("Cancel", () => upStop(s, m)));
    body.append(u);
  }
  if (payload.at) body.append(mkEl("div", { class: "local-status wait" }, icon("alarm"), (m.state === "failed" ? "Meant for " : "Goes out ") + laterFmt(payload.at)));
  if (m.state === "sending") return;
  const { text, tip, go } = localSays(s, m);
  body.append(mkEl("div", { class: "local-status" + (calm ? " wait" : "") }, m.state === "queued" && icon("hourglass"), mkEl("span", { text, title: tip || null }), "\u00a0· ", ...(go ? [btn(...go), "\u00a0· "] : []), btn("Delete", () => trashLocal(s, m))));
}
// what a waiting one waits for (m.obFor, outbox.js)
const OB_FOR = { "": "Waiting for the internet", srv: "Waiting for the server", key: "Waiting for this channel's key", slow: "Waiting its turn (slowmode)" };
// its menu instead of a message's
export function localMenu(s, m, at) {
  const wait = m.state === "queued", bad = m.state === "failed", { text, tip, go } = localSays(s, m);
  return openMenu(at, [
    (wait || bad) && go && { label: go[0], icon: m.called ? "send" : "refresh", run: go[1] },
    m.t && { label: "Copy text", icon: "copy", run: () => copy(m.t, "Message copied") },
    upLeft(m) && { label: "Don't send it", icon: "x", run: () => upStop(s, m) },
    m.state !== "sending" && "-",
    m.state !== "sending" && { label: "Delete", icon: "trash", danger: true, run: () => trashLocal(s, m) },
  ], { kind: "local", label: "Message", head: { title: bad ? (m.called ? "Not sent" : m.send.payload.at ? "Couldn't schedule it" : "Couldn't send") : wait ? OB_FOR[m.obFor] : "Sending…", sub: bad ? tip || m.error || "" : wait ? (m.send.payload.at ? "It is scheduled when " : "It sends itself when ") + (m.obFor === "key" ? "someone who has it opens Hive" : m.obFor === "slow" ? "it may" : m.obFor === "srv" ? "the server answers again" : "you're back") : "", icon: bad && !m.called ? "warn" : "hourglass" } });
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
