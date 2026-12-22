import { UID_RE } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { inviteUrl, rand, store } from "../core/helpers.js";
import { seal } from "../core/crypto.js";
import { canon, CLOCK, ID, signEvent } from "../core/identity.js";
import { demoInsert } from "../core/transport.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { addServer, createServer, enqueue, sendMeta } from "../server/lifecycle.js";
import { authAt, can, handleRow, iCan } from "../server/governance.js";
import {
  curEpoch, epochKey, hasKey, locked, postRow, PROT, sealRow, serverRpc, skidOf, writeToken,
} from "../protected/keys.js";
import { keyMembers, makeWraps, protectServer, rotateKey, unwrapFrom } from "../protected/wraps.js";
import {
  banRevokeInvites, copyInvite, createInvite, inviteFrom, invTerms, revokeInvite,
} from "../protected/invites.js";
import { grantJoin, joinWhy, openInviteDialog, openJoins } from "../protected/invite-dialog.js";
import { inviteAsk, inviteMine, joinInvite, JOINS, pendingJoins } from "../protected/joins.js";
import { demoDb, realDelete } from "../protected/deletes.js";
import { memberAvatar, openServerSettings, SD } from "../server/settings-dialog.js";
import { CS, openChannelSettings } from "../channels/settings.js";
import { openProfile } from "../people/profile-card.js";
import { dispName, profileLocal } from "../people/profiles.js";
import { uploadImage } from "../people/pictures.js";
import { cropImage } from "../people/crop.js";
import { editProfileDialog, saveProfile } from "../people/edit-profile.js";
import { catchUp, readMeta } from "../server/settings-logs.js";
import { fmtTime } from "../render/message.js";
import { openServer } from "../ui/navigation.js";
import { sendEvent } from "./actions.js";
import { joinSecret, setName } from "./flows.js";
import { canManageChannel, channelMode, shouldNotify } from "../channels/notify-types.js";
import { canCloseThread, canRenameThread, T, thr } from "../threads/rules.js";
import { deliveryOf, receipts, receiptsMode, refreshDelivery } from "./delivery.js";
import { ackLoaded, askAcks, connStatus, queueAck, readSoon, RX, scanReads } from "./acks.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- seen heads: how far each person has read, as little pictures (Messenger / Instagram style) ----------
// Servers (and DMs, groups) whose receipts are "read" (or view-once mode): every member's picture sits once per
// channel or thread, under the last message they've read, and slides down as they read on. Never my own;
// nobody who left or was banned; nothing at all while receipts are "Received only". Hover a head: "Seen by
// <name> · <time>". Click/tap a row of heads: everyone who has seen that message. More than SEEN_MAX
// people on one message: the latest ones and "+N". My last message keeps "✓ Sent" / "✓✓ Delivered" until
// someone has read it (markDelivery → seenCovers).
// Where positions come from, per channel or thread ("key": the channel id, or "t:" + thread id):
//   read acks (live only, see "acks") → seenAck; an ack for a message this tab hasn't loaded waits in
//   SEEN.loose until that channel is drawn;  view-once seen rows (box.seenBy);  someone's own later message
//   (they've seen everything up to it; only for people known to read here, so a reload doesn't scatter heads).
// Acks aren't stored in the database, so the positions are kept per server in localStorage ("hive-seen-<server
// id>": {key: {uid: [message id, seen at (ms, my clock), name]}}, my own too) and survive a reload. When someone
// comes online my app sends my latest read message per channel/thread again (seenReack), so people who were
// offline catch up. Nobody online when I read and I'm gone before they come back: they don't learn it.
export const SEEN = { mem: new Map(), loose: new Map(), saveT: new Map(), reack: new Map(), timer: 0 };
const SEEN_MAX = 5;
export const seenKey = (s) => "hive-seen-" + s.id;
function seenStore(s) {
  let st = SEEN.mem.get(s.id);
  if (!st) {
    st = store.json(seenKey(s), {});
    if (!st || typeof st !== "object" || Array.isArray(st)) st = {};
    SEEN.mem.set(s.id, st);
  }
  return st;
}
function seenSave(s) {
  if (SEEN.saveT.has(s.id)) return;
  SEEN.saveT.set(s.id, setTimeout(() => {
    SEEN.saveT.delete(s.id);
    if (S.servers.get(s.id) !== s) return; // left meanwhile
    const st = seenStore(s), newest = (b) => Math.max(0, ...Object.values(b).map((e) => e[1] || 0));
    const keys = Object.keys(st); // at most 80 channels/threads, 60 people each: the most recent
    if (keys.length > 80) for (const k of keys.sort((a, b) => newest(st[a]) - newest(st[b])).slice(0, keys.length - 80)) delete st[k];
    for (const b of Object.values(st)) {
      const us = Object.keys(b);
      if (us.length > 60) for (const u of us.sort((x, y) => b[x][1] - b[y][1]).slice(0, us.length - 60)) delete b[u];
    }
    store.set(seenKey(s), JSON.stringify(st));
  }, 1500));
}
// uid has read up to message id: true when that's further than known
export function seenNote(s, key, uid, id, at, n) {
  if (!key || !UID_RE.test(uid || "") || !/^\d{1,18}$/.test(id)) return false;
  const st = seenStore(s), b = Object.prototype.hasOwnProperty.call(st, key) ? st[key] : (st[key] = {}), e = b[uid];
  if (Array.isArray(e) && Number(e[0]) >= Number(id)) return false;
  b[uid] = [id, at, n || (Array.isArray(e) ? e[2] : "")];
  seenSave(s);
  return true;
}
// a read ack's time for ids[i]: the sender's, if it's plausible
export function seenTime(ts, i) {
  const t = Array.isArray(ts) ? Number(ts[i]) : 0, now = Date.now();
  return t > now - 90 * 86400000 && t < now + 60000 ? t : now;
}
// which channel or thread of this server a message is in (of what this tab has loaded)
function seenWhere(s, id) {
  for (const [chId, b] of s.msgs) if (b.byId.has(id)) return chId;
  if (s.thr) for (const t of s.thr.byId.values()) if (t.box && t.box.byId.has(id)) return "t:" + t.id;
  return null;
}
export function seenAck(s, uid, id, at, n) {
  const key = seenWhere(s, id);
  if (key) return seenNote(s, key, uid, id, at, n);
  let l = SEEN.loose.get(s.id);
  if (!l) SEEN.loose.set(s.id, (l = new Map()));
  let by = l.get(id);
  if (!by) { l.set(id, (by = new Map())); if (l.size > 3000) l.delete(l.keys().next().value); }
  by.set(uid, { at, n });
}
function seenBoxKey(s, box) {
  if (box._sk) return box._sk;
  for (const [chId, b] of s.msgs) if (b === box) return (box._sk = chId);
  if (s.thr) for (const t of s.thr.byId.values()) if (t.box === box) return (box._sk = "t:" + t.id);
  return null;
}
// uid -> {num, at, n}: the furthest message each person is known to have read in this box
function seenKnown(s, box, key) {
  const out = new Map();
  const put = (uid, id, at, n) => {
    const num = Number(id), o = out.get(uid);
    if (num > 0 && (!o || num > o.num)) out.set(uid, { num, at: Number(at) || 0, n: typeof n === "string" ? n : "" });
  };
  const l = SEEN.loose.get(s.id);
  if (l && l.size) for (const [id, by] of l) {
    if (!box.byId.has(id)) continue;
    for (const [uid, e] of by) seenNote(s, key, uid, id, e.at, e.n);
    l.delete(id);
  }
  const st = seenStore(s), b = Object.prototype.hasOwnProperty.call(st, key) ? st[key] : null;
  if (b) for (const [uid, e] of Object.entries(b)) if (Array.isArray(e)) put(uid, e[0], e[1], e[2]);
  if (box.seenBy) for (const [id, by] of box.seenBy) for (const [uid, at] of by) put(uid, id, at - CLOCK.off, "");
  return out;
}
// where the heads go: rows: message id -> [{uid, n, at}] (oldest read first); deep: index in box.rows of the
// lowest message someone has read (also counting heads not drawn), -1 if none. One pass from the bottom.
// Besides the acks (seenKnown), the rows themselves say who has read what: a signed reaction means they saw that
// message, a signed reply that they read up to it; such people then count as readers here, so their own later
// messages place them too. That holds after a reload, from older apps, and when I was offline as they read.
function seenPlaces(s, box) {
  const res = { rows: new Map(), deep: -1 }, key = seenBoxKey(s, box);
  if (!key || receiptsMode(s) !== "read") return res;
  const known = seenKnown(s, box, key), g = s.g;
  const gone = (uid) => { const r = g && g.roster && g.roster.get(uid); return uid === s.me || !!(r && r.left) || !!(g && g.bans && g.bans.has(uid)); };
  const readers = new Set(known.keys());
  for (const r of box.rows) {
    if (r.local) continue;
    if (r.v && r.re) readers.add(r.s);
    if (r.rxBy) for (const uid of r.rxBy.keys()) readers.add(uid);
  }
  for (const uid of [...readers]) if (gone(uid)) { readers.delete(uid); known.delete(uid); }
  if (!readers.size) return res;
  const list = [...known].map(([uid, o]) => ({ uid, ...o })).sort((a, b) => b.num - a.num);
  const one = !!(s.dm && s.dm.kind === "dm"), now = nowSrv(), done = new Set();
  let p = 0, last = true;
  for (let i = box.rows.length - 1; i >= 0 && done.size < readers.size; i--) {
    const r = box.rows[i];
    if (r.deleted || (r.exp && r.exp <= now && !r.local)) continue; // not drawn: whoever read it goes on the one above
    const bottom = last;
    last = false;
    if (r.local || !/^\d{1,18}$/.test(r.id)) continue;
    if (r.lat) continue; // send later: placed by its time, not by its row id, so ids don't say who read it (no heads on it)
    const num = Number(r.id), here = [];
    let any = false;
    // their own message: they've seen everything up to it. No head on it when it's the last message, or in a 1-on-1 DM
    if (readers.has(r.s) && !done.has(r.s)) { done.add(r.s); any = true; if (!bottom && !one) here.push({ uid: r.s, n: r.n, at: Date.parse(r.at) || 0 }); }
    while (p < list.length && list[p].num >= num) { const e = list[p++]; if (!done.has(e.uid)) { done.add(e.uid); any = true; here.push(e); } }
    // they reacted to it: seen (the same rule for a reaction on their own message)
    if (r.rxBy) for (const [uid, x] of r.rxBy) if (readers.has(uid) && !done.has(uid)) { done.add(uid); any = true; if (!(uid === r.s && (bottom || one))) here.push({ uid, n: x.n, at: x.at }); }
    if (any && res.deep < 0) res.deep = i;
    if (here.length) res.rows.set(r.id, here.sort((a, b) => a.at - b.at));
  }
  return res;
}
// my message m has been read by someone (their head is on it or further down)
export function seenCovers(s, box, m) {
  if (receiptsMode(s) !== "read") return false;
  const d = seenPlaces(s, box).deep;
  return d >= 0 && d >= box.rows.lastIndexOf(m);
}
const seenSig = (l) => l.map((e) => e.uid + ":" + e.at).join();
export function seenFmt(at) {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString() ? fmtTime(d) : d.toLocaleDateString([], { day: "numeric", month: "short" }) + " " + fmtTime(d);
}
function seenHeads(s, box, id, list) {
  const nm = (e) => dispName(s, e.uid, e.n);
  const shown = list.length > SEEN_MAX ? list.slice(-(SEEN_MAX - 1)) : list; // the latest readers
  const more = list.length - shown.length;
  const el = mkEl("div", { class: "seen-heads", role: "button", tabindex: "0",
    "aria-label": "Seen by " + list.map(nm).join(", ") });
  el.dataset.sig = seenSig(list);
  for (const e of shown) {
    const h = memberAvatar(nm(e), e.uid, "avatar seen-head", s);
    h.dataset.uid = e.uid;
    h.title = "Seen by " + nm(e) + (e.at ? " · " + seenFmt(e.at) : "");
    el.append(h);
  }
  if (more) el.append(mkEl("span", { class: "seen-more", text: "+" + more, title: "Seen by " + list.slice(0, more).map(nm).join(", ") }));
  const open = (ev) => { ev.stopPropagation(); seenMenu(s, box, id, el); };
  el.onclick = open;
  el.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(ev); } };
  return el;
}
// everyone who has seen message id (their head is on it or further down), latest first
function seenMenu(s, box, id, at) {
  const p = seenPlaces(s, box), i = box.rows.findIndex((r) => r.id === id), all = [];
  if (i >= 0) for (let j = box.rows.length - 1; j >= i; j--) all.push(...(p.rows.get(box.rows[j].id) || []));
  all.sort((a, b) => b.at - a.at);
  openMenu(at, all.map((e) => ({ label: dispName(s, e.uid, e.n), value: e.at ? seenFmt(e.at) : "", pic: () => memberAvatar(dispName(s, e.uid, e.n), e.uid, "avatar", s), run: () => openProfile(s, e.uid, e.n, at) })),
    { kind: "seen", align: "end", search: all.length > 12 && "Search people", head: { title: "Seen by", sub: all.length === 1 ? "1 person" : `${all.length} people`, icon: "eye" } });
}
// draw the heads in a log (the channel's or the thread panel's), changing only what moved.
// anim: heads slide from where they were (not with reduced motion); a full redraw passes false
export function seenDraw(s, box, log, anim) {
  const want = seenPlaces(s, box).rows;
  const move = anim && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pin = anim && log.scrollHeight - log.scrollTop - log.clientHeight < 30;
  const LIVE = ":scope > .msg > .body > .seen-heads:not(.gone)";
  const was = new Map();
  if (move) for (const h of log.querySelectorAll(LIVE + " > .seen-head")) was.set(h.dataset.uid, h.getBoundingClientRect());
  let gone = false;
  for (const c of log.querySelectorAll(LIVE)) {
    const id = c.closest(".msg").dataset.id, l = want.get(id);
    if (l && c.dataset.sig === seenSig(l)) { want.delete(id); continue; } // as it was
    if (l) continue; // redrawn below, in its place
    if (move) { c.classList.add("gone"); gone = true; setTimeout(() => c.remove(), 260); } // folds away
    else c.remove();
  }
  const fresh = [];
  for (const [id, l] of want) {
    const body = log.querySelector(`:scope > .msg[data-id="${CSS.escape(id)}"] > .body`);
    if (!body) continue;
    const el = seenHeads(s, box, id, l), old = body.querySelector(":scope > .seen-heads:not(.gone)"), ds = body.querySelector(":scope > .dstat");
    if (old) old.replaceWith(el);
    else if (ds) ds.replaceWith(el); // "✓✓ Delivered" turns into the heads, same height
    else {
      body.append(el);
      // moved from another message: this one opens while that one folds, so nothing jumps
      if (gone) { el.classList.add("grow"); void el.offsetHeight; requestAnimationFrame(() => el.classList.remove("grow")); }
    }
    fresh.push(el);
  }
  if (move && fresh.length) {
    const lr = log.getBoundingClientRect();
    for (const el of fresh) for (const h of el.querySelectorAll(".seen-head")) {
      const o = was.get(h.dataset.uid), n = h.getBoundingClientRect();
      if (o && o.bottom > lr.top && o.top < lr.bottom) {
        if (o.left !== n.left || o.top !== n.top) h.animate([{ transform: `translate(${o.left - n.left}px, ${o.top - n.top}px)` }, { transform: "none" }], { duration: 360, easing: "cubic-bezier(.2,.8,.2,1)" });
      } else if (!o) h.animate([{ opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
    }
  }
  if (pin) log.scrollTop = log.scrollHeight;
}
// after one message was added to a log: the heads may move (someone's own message, the last-message rule)
export function seenSoon() {
  readSoon();
  if (SEEN.timer) return;
  SEEN.timer = setTimeout(() => { SEEN.timer = 0; refreshDelivery(); }, 50);
}
// someone came online (or asked, see askAcks): send again what I've received (delivered acks for the newest
// message per person in each channel/thread I have) and, in "read" servers, my latest read message per
// channel/thread with when I read it, so their app knows how far I've got. At most every `gap` ms per server
// (10 s; 3 s when asked), after a short random wait (`wait` ms: my own reconnect isn't a crowd, so it goes sooner).
export function seenReack(s, gap = 10000, wait = 500 + Math.random() * 2500) {
  if (Date.now() - (SEEN.reack.get(s.id) || 0) < gap) return;
  SEEN.reack.set(s.id, Date.now());
  setTimeout(() => {
    if (S.servers.get(s.id) !== s) return;
    for (const [chId, b] of s.msgs) if (b.rows.length) ackLoaded(s, b, chId);
    if (s.thr) for (const t of s.thr.byId.values()) if (t.box && t.box.rows.length) ackLoaded(s, t.box, t.chId);
    if (receiptsMode(s) !== "read") return;
    for (const b of Object.values(seenStore(s))) { const e = b[s.me]; if (Array.isArray(e)) queueAck(s, e[0], "read", Number(e[1]) || Date.now()); }
  }, wait);
}

// demo mode only: a handle for poking at the state from the console / tests
if (DEMO) window.hiveGov = { S, ID, P, can, iCan, permsIn, authAt, signEvent, sendMeta, canon, openServerSettings, enqueue, handleRow, seal, rawMeta, legacyServer };
if (DEMO) Object.assign(window.hiveGov, { createServer, joinSecret, setName, openServer, openProfile, editProfileDialog, saveProfile, uploadImage, cropImage, profileLocal, SD, CS, openChannelSettings, dispName, sendEvent, inviteUrl });
if (DEMO) window.hiveTest = { S, T, thr, shouldNotify, channelMode, canCloseThread, canRenameThread, canManageChannel, receipts, receiptsMode, scanReads, connStatus, RX, SEEN, seenPlaces, seenStore, seenReack, deliveryOf, askAcks, ackLoaded };
// demo only: protected servers, for tests (demoInsert: a direct insert with the public key, past the gate)
if (DEMO) window.hiveProt = { PROT, protectServer, rotateKey, createInvite, revokeInvite, banRevokeInvites, joinInvite, serverRpc, demoInsert, demoDb, locked, curEpoch, sealRow, postRow, writeToken, grantJoin, openJoins, joinWhy, pendingJoins, JOINS, realDelete, keyMembers, inviteFrom, inviteAsk, inviteMine, copyInvite, openInviteDialog, invTerms, catchUp, readMeta, makeWraps, unwrapFrom, skidOf, epochKey, hasKey };

// demo only: what an old client sends (unsigned), to test legacy servers and claims
async function rawMeta(s, obj) {
  const { iv, ct } = await seal(s.key, s.metaRoom, { ...obj, by: s.lme, n: S.name });
  const row = await s.rawSend(s.metaRoom, iv, ct); // old clients post straight in, under the old id
  await enqueue(s, () => handleRow(s, row, false));
  return row;
}
async function legacyServer(name) {
  const s = await addServer(rand(32), name);
  await rawMeta(s, { k: "server", name });
  await rawMeta(s, { k: "channel", id: rand(12), name: "general" });
  await openServer(s.id);
  return inviteUrl(s.secret);
}
