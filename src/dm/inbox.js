import { clean, CT_MAX, enc, fitsRe } from "../shared/basics.js";
import { EK_RE } from "../shared/keys.js";
import { DEMO, MAX_PAGES, PAGE } from "../core/constants.js";
import { b64u, rand, secretFrom, store, toast, unb64u } from "../core/helpers.js";
import { deriveServer, hkdfHex, seal, unseal } from "../core/crypto.js";
import { CLOCK_WRONG, clockMissed, clockWrong, ECDH, ID, noteClock, signEvent, verifyEvent } from "../core/identity.js";
import { demoConn, demoInsert, getSb, supabaseConn } from "../core/transport.js";
import { S } from "../core/state.js";
import { wrapKeyFor } from "../protected/wraps.js";
import { quietError } from "../server/role-picker.js";
import { away } from "../chat/notifications.js";
import { ding } from "../settings/sound-theme.js";
import { openServer } from "../ui/navigation.js";
import { prefs } from "../settings/prefs.js";
import { inDnd } from "../settings/status.js";
import { withExpiry } from "../features/disappearing.js";
import {
  DM, dmOpen, friendsList, groupOn, INBOX_CUR, INBOX_TTL, nowMs, peerOf, socialApply, socialSave,
} from "./friends.js";
import {
  blockedBy, blockTell, dmBlockEpoch, dmBlockRedraw, dmDbBlock, dmOpenWith, dmSecretFor, dmServerOf, isDmSecret, tokOk,
} from "./direct.js";
import { peerName } from "./names.js";
import { groupEnsure } from "./groups.js";
import { openFriends } from "./home.js";

// --- the inbox
async function inboxIds(ek) {
  const raw = unb64u(ek);
  return { id: await hkdfHex(raw, "hive/inbox/server/v1"), room: await hkdfHex(raw, "hive/inbox/room/v1") };
}
// a row straight into public.messages (inboxes are never protected servers), expiring when the database can; gives back when it came
async function inboxInsert(server, room, iv, ct) {
  const exp = nowMs() + INBOX_TTL;
  if (DEMO) return withExpiry(exp, async (x) => demoInsert(server, room, iv, ct, true, x));
  return withExpiry(exp, async (x) => {
    const row = { server, room, iv, ct };
    if (x != null) row.expires_at = new Date(x).toISOString();
    const { data, error } = await getSb().from("messages").insert(row).select("created_at").single();
    if (error) throw error;
    return data;
  });
}
// one signed event to uid's inbox, sealed to their ECDH key ek
export async function inboxSend(uid, ek, body) {
  if (!EK_RE.test(ek || "")) throw new Error("no key");
  const ids = await inboxIds(ek);
  const ev = await signEvent({ id: ids.id, lme: null }, ids.room, { ...body, to: uid });
  const eph = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const epk = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey)));
  const key = await wrapKeyFor(eph.privateKey, ek, uid, "inbox/" + ids.id);
  let sl = await seal(key, ids.room, ev, false, true);
  if (epk.length + 1 + sl.ct.length > CT_MAX) sl = await seal(key, ids.room, ev); // (the last padding step leaves no room for epk)
  const t0 = Date.now(), row = await inboxInsert(ids.id, ids.room, sl.iv, epk + "." + sl.ct);
  noteClock(row, t0); // (their Hive takes nothing from a wrong clock: once more, or say so)
  if (clockMissed(ev, row)) {
    const r = peerOf(uid);
    if (r && Math.abs(r.at - ev.ts) < 1e4) { r.at = nowMs(); socialSave(); } // (what I noted about us just before: their answer would look older than it)
    return inboxSend(uid, ek, body);
  }
  if (clockWrong(ev, row)) throw quietError(CLOCK_WRONG);
}
export async function inboxStart() {
  if (DM.inbox || !ID.ek) return;
  const ids = await inboxIds(ID.ek);
  const ctx = { id: ids.id, nonces: new Map(), verCache: new Map() };
  const h = {
    row: (row) => inboxQueue(row, true),
    presence() {}, typing() {}, ack() {},
    status: (st) => { if (st === "SUBSCRIBED") inboxCatchUp(); },
  };
  DM.inbox = { ...ids, ctx, conn: DEMO ? demoConn(ids.id, rand(9), h) : supabaseConn(ids.id, rand(9), h) };
}
function inboxQueue(row, live) {
  DM.inboxQ = DM.inboxQ.then(() => inboxRow(row, live)).catch((e) => console.error(e));
  return DM.inboxQ;
}
async function inboxCatchUp() {
  const ib = DM.inbox;
  if (!ib || ib.catching) return;
  ib.catching = true;
  try {
    let last = Number(store.get(INBOX_CUR)) || 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await ib.conn.history(ib.room, { afterId: last });
      for (const r of rows) { await inboxQueue(r, false); last = Math.max(last, Number(r.id)); }
      store.set(INBOX_CUR, String(last));
      if (rows.length < PAGE) break;
    }
  } catch (e) { console.error(e); }
  finally { ib.catching = false; }
}
async function inboxOpen(row) {
  const ib = DM.inbox;
  if (typeof row.ct !== "string" || typeof row.iv !== "string" || row.ct.indexOf(".") !== 87) return null;
  const epk = row.ct.slice(0, 87), ct = row.ct.slice(88);
  for (const priv of [ID.epriv, ...(ID.eprev || [])]) {
    if (!priv) continue;
    try { return await unseal(await wrapKeyFor(priv, epk, ID.uid, "inbox/" + ib.id), ib.room, row.iv, ct); } catch {}
  }
  return null;
}
async function inboxRow(row, live) {
  const ib = DM.inbox, id = String(row.id);
  if (!ib || row.room !== ib.room || DM.inboxSeen.has(id)) return;
  DM.inboxSeen.add(id);
  const p = await inboxOpen(row);
  if (!p || typeof p !== "object" || p.to !== ID.uid) return;
  const v = await verifyEvent(ib.ctx, row, p);
  if (!v.ok || v.uid === ID.uid) return;
  await socialEvent(v.uid, p, live);
}

// --- privacy (prefs.dmFrom, prefs.frFrom): checked here, on my side
function sharesServer(uid) {
  for (const s of S.servers.values()) {
    if (s.dm && s.dm.kind === "dm") continue;
    const r = s.g && s.g.roster.get(uid);
    if (r && !r.left && !s.g.bans.has(uid)) return true;
  }
  return false;
}
// friends of friends: the sender lists hashes of its friends' uids, salted with my uid (mfHashes); I
// compare with my own friends. I learn which of MY friends we share, nothing about the others.
const mfHash = async (to, uid) => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("hive/mf|" + to + "|" + uid)))).slice(0, 16);
export async function mfHashes(to) { return Promise.all(friendsList().slice(0, 200).map((r) => mfHash(to, r.uid))); }
async function mutualFriend(list) {
  if (!Array.isArray(list) || !list.length) return false;
  const have = new Set(list.slice(0, 200).map(String));
  for (const r of friendsList()) if (have.has(await mfHash(ID.uid, r.uid))) return true;
  return false;
}
function dmAllowed(uid) {
  const r = peerOf(uid);
  if (r && (r.st === "friend" || dmOpen(r))) return true;
  return prefs.dmFrom === "servers" && sharesServer(uid);
}
async function frAllowed(uid, p) {
  const f = prefs.frFrom;
  if (f === "everyone") return true;
  if (f === "servers") return sharesServer(uid);
  if (f === "fof") return await mutualFriend(p.mf);
  return false;
}

// --- what arrives in my inbox (live: just now, else history). at: the event's signed time
async function socialEvent(from, p, live) {
  if (!DM.social) return;
  const r = peerOf(from, true), at = Number(p.ts) || 0, name = clean(p.n, 30);
  if (fitsRe(EK_RE, p.ek) && at >= r.seen) { r.ek = p.ek; r.pk = String(p.pk || ""); r.seen = at; if (name) r.n = name; }
  else if (name && !r.n) r.n = name;
  const was = r.st;
  switch (p.k) {
    case "freq": {
      if (r.blk) { blockTell(from, r, live); break; }
      if (at <= r.at || !(await frAllowed(from, p))) break;
      r.at = at;
      if (was === "out" || was === "friend") { r.st = "friend"; inboxSend(from, r.ek, { k: "facc", n: S.name, ek: ID.ek }).catch((e) => console.error(e)); }
      else { r.st = "in"; r.note = clean(p.note, 200); r.via = p.via === "name" ? "name" : "server"; }
      if (live && r.st === "in") socialNotify(`${peerName(from)} sent you a friend request`, r.note || "Home → Friends → Requests", () => openFriends("pending"));
      if (live && r.st === "friend" && was !== "friend") toast(`You and ${peerName(from)} are friends now`);
      break;
    }
    case "facc": {
      if (r.blk || at <= r.at) break;
      if (was === "out") { r.st = "friend"; r.at = at; if (live) socialNotify(`${peerName(from)} accepted your friend request`, "", () => dmOpenWith(from)); }
      else if (was === "none" && r.at) { r.at = nowMs(); inboxSend(from, r.ek, { k: "fdrop" }).catch((e) => console.error(e)); } // crossed my cancel: tell them again
      break;
    }
    case "fdrop":
      if (at > r.at && was !== "none") { r.st = "none"; r.at = at; r.note = ""; }
      break;
    case "dm": {
      if (r.blk) { blockTell(from, r, live); break; }
      if (!fitsRe(EK_RE, p.ek) || !dmAllowed(from)) break;
      if (!r.sec) r.sec = await dmSecretFor(r, typeof p.rek === "string" ? p.rek : null);
      r.lis = true; // listening; it shows in the list with its first message (dmRowOk)
      break;
    }
    case "gdm": {
      if (r.blk) { blockTell(from, r, live); break; }
      // only from a friend or someone I already talk to: a group invite joins at once and posts my name, picture and keys
      // there, and "shares a server" from a group a stranger pulled me into would open my DM and friend-request settings
      if (!secretFrom(p.sec) || !(r.st === "friend" || dmOpen(r))) break;
      const id = (await deriveServer(p.sec)).id, g = DM.social.g[id], open = S.servers.get(id);
      // a "group" with the key of a 1-on-1 DM, or of a server I'm in, is no group: opened as one, they would own our DM
      if ((open && !(open.dm && open.dm.kind === "group")) || await isDmSecret(p.sec)) { console.warn("a group invite with the key of a conversation or server I already have: ignored"); break; }
      if (g && g.at >= at) break;
      DM.social.g[id] = { sec: p.sec, n: clean(p.gn, 60), at, gone: g ? g.gone : 0 };
      if (groupOn(DM.social.g[id]) && !S.servers.has(id)) groupEnsure(id, DM.social.g[id], true).catch((e) => console.error(e));
      if (live) socialNotify(`${peerName(from)} added you to ${clean(p.gn, 60) || "a group"}`, "", () => openServer(id));
      break;
    }
    case "blk": { // they block me (blocking in the database): once per block, however often it arrives
      if (at <= r.bb) return;
      const was = blockedBy(r), asked = r.st === "out";
      r.bb = at; r.bbE = null;
      if (r.st !== "none") { r.st = "none"; r.at = Math.max(r.at, at); r.note = ""; }
      if (live && !was && blockedBy(r)) socialNotify(asked ? `${peerName(from)} blocked you: your friend request couldn't be sent` : `${peerName(from)} blocked you`, asked ? "" : "You can't send them messages or friend requests.");
      const s = dmServerOf(from);
      if (s) dmBlockEpoch(s, r).catch((e) => console.error(e));
      dmBlockRedraw(from);
      break;
    }
    case "unblk": {
      if (at <= r.ub) return;
      r.ub = at; r.bbE = null;
      if (r.blk && !tokOk(r.bt)) { r.bt = { o: rand(32), w: rand(32), m: rand(32), k: rand(32) }; dmDbBlock(r, true).catch((e) => console.error(e)); } // I block them too: my own lock now
      else if (r.blk) dmDbBlock(r, true).catch((e) => console.error(e));
      dmBlockRedraw(from);
      break;
    }
    default: return;
  }
  socialSave();
  socialApply();
}
export function socialNotify(title, body, onclick, tag = "hive-social") {
  toast(title);
  if (inDnd()) return;
  ding();
  if (!("Notification" in window) || Notification.permission !== "granted" || !away()) return;
  try {
    const n = new Notification(title, { body, tag, silent: true, icon: "icon-192.png" });
    n.onclick = () => { window.focus(); n.close(); if (onclick) onclick(); };
  } catch {}
}
