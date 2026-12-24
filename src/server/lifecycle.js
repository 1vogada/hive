import { channelSlug, clean } from "../shared/basics.js";
import { orderIds, setChan } from "../shared/gov-rules.js";
import { KEY_KINDS } from "../shared/keys.js";
import { DEMO } from "../core/constants.js";
import { clearHash, rand, store, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { deriveServer, sha256hex } from "../core/crypto.js";
import { ID, signEvent } from "../core/identity.js";
import { demoConn, supabaseConn } from "../core/transport.js";
import { S } from "../core/state.js";
import { noteLeft } from "../account/server-list.js";
import { saveServers } from "../features/gifs.js";
import { govAfterLoad, govInit, handleRow } from "./governance.js";
import { rosterSync } from "./rekey.js";
import { postRow, PROT, protInit, sendSealed, serverRpc } from "../protected/keys.js";
import { postKeyRows } from "../protected/wraps.js";
import { canSee } from "../channels/private.js";
import { copyLayout, copyMissed, layoutJob } from "./copy-layout.js";
import { catchUp, readMeta } from "./settings-logs.js";
import { onPresence, onTyping, trackMe } from "../chat/live.js";
import { renderAll, renderRail } from "../render/render.js";
import { closedKey } from "../render/sidebar.js";
import { openServer } from "../ui/navigation.js";
import { setChannelMode } from "../channels/notify-types.js";
import { rememberKey, T } from "../threads/rules.js";
import { closeThread } from "../threads/panel.js";
import { applyServerSetting } from "../chat/delivery.js";
import { obFlush, obLeft } from "../chat/outbox.js";
import { connStatus, onAck } from "../chat/acks.js";
import { SEEN, seenKey } from "../chat/seen-heads.js";
import { draftsForget, draftsLeft } from "../composer/drafts.js";
import { dmChannel, dmInit, dmLeft } from "../dm/direct.js";
import { openHome } from "../dm/home.js";
import { onCallMsg } from "../calls/core.js";
import { callServerLeft } from "../calls/room.js";
import { pluginsServerLeft } from "../plugins/server-plugins.js";
import { resetRecheck } from "../account/resets.js";
import { SP, splitHead } from "../features/split.js";

// ---------- server lifecycle ----------
// at: when I joined (for the server list on my account); saved servers keep theirs
// opts.dm: a DM or group DM server (friends and direct messages): not on the rail, not in the server list
export async function addServer(secret, cachedName, at = Date.now(), opts = {}) {
  const d = await deriveServer(secret);
  if (S.servers.has(d.id)) return S.servers.get(d.id);
  let me = store.get("hive-me-" + d.id);
  if (!me) { me = rand(9); store.set("hive-me-" + d.id, me); }
  const s = {
    secret, ...d, me, name: cachedName || "Server",
    // chOrder: channel ids in display order (built by sortChannels from created + orderPref)
    channels: new Map(), chOrder: [], created: [], orderPref: null, rooms: new Map(), msgs: new Map(),
    cats: new Map(), catOrder: [], catCreated: [], catPref: null, chCat: new Map(),
    status: "connecting", members: [], typing: new Map(), unread: new Map(),
    current: store.get("hive-chan-" + d.id), queue: Promise.resolve(), pending: new Map(),
    metaSeen: new Set(), metaLastId: 0, ready: false, // metaLastId: highest settings-log row id read so far
    joinedAt: at,
  };
  govInit(s); // s.me becomes my signing uid; the old random id stays as s.lme
  protInit(s); // my keys for it, if it is (or becomes) a protected server
  if (opts.dm) dmInit(s, opts.dm);
  S.servers.set(s.id, s);
  if (!opts.dm) { S.order.push(s.id); saveServers(); }
  else await dmChannel(s); // a 1-on-1 DM's channel, before its rows arrive

  const handlers = {
    row: (row) => enqueue(s, () => handleRow(s, row, true)),
    presence: (list) => onPresence(s, list),
    typing: (p) => onTyping(s, p),
    ack: (p) => onAck(s, p),
    call: (p) => onCallMsg(s, p).catch((e) => console.error(e)),
    status: (st) => connStatus(s, st),
  };
  s.conn = DEMO ? demoConn(s.id, me, handlers, s.pid) : supabaseConn(s.id, me, handlers, s.pid);
  // every post goes through postRow: straight in for a legacy server, through hive_post once protected
  s.rawSend = s.conn.send.bind(s.conn);
  s.conn.send = (room, iv, ct, exp = null) => postRow(s, room, iv, ct, null, exp);

  // the WHOLE settings log, oldest id first: a window of the newest rows could be pushed out by junk
  try { await readMeta(s, false); }
  catch (e) { console.error(e); toast("Couldn't load server " + s.name); }
  if (!s.metaLastId && Date.now() - at > 60000) resetRecheck(30000); // a server I had for a while, now empty: maybe the Hive was reset
  s.ready = true;
  trackMe(s); // after the settings log: a protected server's presence is sealed with its current key
  await govAfterLoad(s);
  if (s.status === "SUBSCRIBED") catchUp(s); // (the live feed was there before the log was read: what came between the two. Else it does this when it comes, connStatus)
  obFlush(s); // messages that waited for the internet
  renderRail();
  return s;
}

export function enqueue(s, fn) {
  s.queue = s.queue.then(fn).catch((e) => console.error(e));
  return s.queue;
}

// prot: a protected server (setup-servers.sql): registered first, its rows only go through the gate
// from the very first one, and invites instead of the secret link. from: a server whose layout it starts with
// (copy-layout.js); step(done, all, wait): how far that is. Opens it (unless open is false) and gives back {s, part, rest};
// part: what of the layout is missing, in words; rest: when only a part of it came through, copyLayout's job to go on with, and
// it isn't opened yet. gone(): true when someone called it off: it stops between two events, and unmakeServer takes back what
// is there by then. The window for it: new-server.js createFlow
export async function createServer(name, prot = false, from = null, { step, gone = () => false, open = true } = {}) {
  const secret = rand(32);
  let keys = null, id = null;
  if (prot) {
    const d = await deriveServer(secret);
    id = d.id;
    keys = { k: {}, m: { 0: rand(32) }, o: rand(32) };
    await serverRpc("hive_server_register", {
      p_proof: d.proof, p_epoch: 0, p_write_hash: await sha256hex(d.wt0), p_manage_hash: await sha256hex(keys.m[0]),
      p_owner_hash: await sha256hex(keys.o), p_knock_room: d.knockRoom, p_knock_hash: await sha256hex(d.knockToken),
    });
    store.set("hive-keys-" + d.id, JSON.stringify(keys));
    PROT.creating.add(d.id); // addServer marks it: posts go through hive_post before the protect event is in
  }
  let s;
  try {
    try {
      s = await addServer(secret, name);
      await sendGov(s, { k: "genesis", name }); // the very first row: I own it, unsigned changes never count. It has to be taken: nobody could own the server later
      if (prot) await postKeyRows(s, 0, [{ u: s.me, ek: ID.ek, x: { e: 0, m: keys.m[0], o: keys.o } }], { k: "protect", pid: s.pid });
    } finally { if (id) { PROT.creating.delete(id); if (s) s.preProt = false; } }
    if (!gone()) await sendMeta(s, { k: "server", name });
    if (!gone() && !from) await sendMeta(s, { k: "channel", id: rand(12), name: "general" });
  } catch (e) { // half a server is of no use to anyone: it goes, and a second try starts from the beginning
    if (s) leaveServer(s);
    if (id) store.del("hive-keys-" + id);
    throw e;
  }
  let part = "", rest = null;
  if (from && !gone()) {
    const job = layoutJob(from, s);
    try { await copyLayout(s, job, step, gone); part = copyMissed(job); }
    catch (e) { console.error(e); rest = job; part = `Only a part of ${from.name}'s layout is copied: ${fbText(e, "").replace(/^./, (x) => x.toLowerCase())}`; }
  }
  if (!gone()) await rosterSync(s);
  if (open && !rest && !gone()) await openServer(s.id);
  return { s, part, rest };
}
// called off while it was being made: it goes again, a protected one from the database too. Nobody else is in it yet, so nobody has
// to be told. When the database can't be asked this throws, and the server is still in my list
export async function unmakeServer(s) {
  if (s.g.prot) await serverRpc("hive_server_delete", { p_server: s.pid, p_owner: s.ks.o });
  leaveServer(s);
  store.del("hive-keys-" + s.id);
}

export function leaveServer(s, at) { // at: when I left it (another device of mine did); now, if not given
  if (T.s === s) closeThread();
  callServerLeft(s); // out of its call (calls)
  store.del(rememberKey(s));
  store.del(seenKey(s)); SEEN.mem.delete(s.id); SEEN.loose.delete(s.id);
  s.conn.close();
  S.servers.delete(s.id);
  S.order = S.order.filter((id) => id !== s.id);
  if (s.dm) dmLeft(s, at); else noteLeft(s.id, at); // off my account's server list too (DMs: off the DM list)
  saveServers();
  store.del("hive-chan-" + s.id);
  obLeft(s); // what waited to be sent there
  if (s.dm) draftsLeft(); else draftsForget(s); // and what I was writing there (a conversation can be opened again)
  store.del(closedKey(s));
  pluginsServerLeft(s.id); // its server plugins stop, their data on this device goes (plugins)
  if (S.current === s.id) {
    S.current = null;
    clearHash();
    if (s.dm) openHome(); else if (S.order.length) openServer(S.order[0], null, s.gone ? "nowhere" : "here"); else renderAll(); // (gone: thrown out, or deleted by its owner)
  } else { renderRail(); if (SP.sid === s.id) splitHead(); } // (it was in the chat beside)
}

const SENT = new Set(); // the signatures of what was sent into a log from here
// was it done by hand on this page? (Not by another device of mine)
export const sentHere = (m) => !!m && SENT.has(m.sig);
export async function sendMeta(s, obj, who = null) {
  const payload = await signEvent(s, s.metaRoom, { ...obj, by: s.lme, n: S.name }, who);
  SENT.add(payload.sig);
  // key events are sealed with kx (layer "x"), everything else with the current server key
  const row = await sendSealed(s, s.metaRoom, payload, KEY_KINDS.has(obj.k) ? "x" : null);
  await enqueue(s, () => handleRow(s, row, false));
  return row;
}

export async function applyMeta(s, m) {
  if (m.k === "server" || m.k === "rename-server") {
    const n = clean(m.name, 60);
    if (n) { s.name = n; saveServers(); }
  } else if (m.k === "channel") {
    if (typeof m.id !== "string" || s.channels.has(m.id)) return;
    const room = await s.roomFor(m.id);
    s.channels.set(m.id, { id: m.id, name: channelSlug(m.name), room, plain: m.plain === true });
    setChannelMode(s.channels.get(m.id), m.mode);
    s.created.push(m.id);
    if (typeof m.cat === "string") s.chCat.set(m.id, m.cat);
    if (s.g) setChan(s.g, m.id, {}); // every channel has its entry, so the rules tell a known channel from one a proposal makes (bot approvals)
    if (m.ann === true && s.g) setChan(s.g, m.id, { ann: true }); // announcement channel
    if (s.g && (m.plain === true || m.ai === "members")) setChan(s.g, m.id, m.plain === true ? { plain: true } : { ai: "members" }); // AI modes: open, or AI + users from the start
    if ((m.type === "forum" || m.type === "media" || m.type === "voice" || m.type === "stage") && s.g) setChan(s.g, m.id, { type: m.type }); // forum / media channel (channel features), voice channel (calls)
    sortChannels(s);
    s.rooms.set(room, m.id);
    const waiting = s.pending.get(room);
    if (waiting) { s.pending.delete(room); for (const r of waiting) await handleRow(s, r, true); }
  } else if (m.k === "rename-channel") {
    const c = s.channels.get(m.id);
    if (c) c.name = channelSlug(m.name);
  } else if (m.k === "topic") {
    const c = s.channels.get(m.id);
    if (c) c.topic = clean(m.topic, 200);
  } else if (m.k === "delete-channel") {
    const c = s.channels.get(m.id);
    if (!c) return;
    s.channels.delete(m.id);
    s.created = s.created.filter((x) => x !== m.id);
    sortChannels(s);
    s.rooms.delete(c.room);
    s.unread.delete(m.id);
    if (s.current === m.id) s.current = null;
    draftsLeft();
  } else if (m.k === "order") { // {k:"order", ids:[channel ids]}: the latest one wins
    if (!Array.isArray(m.ids)) return;
    s.orderPref = m.ids.filter((x) => typeof x === "string").slice(0, 2000);
    sortChannels(s);
  } else if (m.k === "category") { // {k:"category", id, name}
    if (typeof m.id !== "string" || s.cats.has(m.id)) return;
    s.cats.set(m.id, { id: m.id, name: catName(m.name) });
    s.catCreated.push(m.id);
    sortCats(s);
  } else if (m.k === "rename-category") {
    const c = s.cats.get(m.id);
    if (c) c.name = catName(m.name);
  } else if (m.k === "delete-category") { // its channels fall back to "no category"
    if (!s.cats.delete(m.id)) return;
    s.catCreated = s.catCreated.filter((x) => x !== m.id);
    sortCats(s);
  } else if (m.k === "category-order") { // {k:"category-order", ids:[category ids]}
    if (!Array.isArray(m.ids)) return;
    s.catPref = m.ids.filter((x) => typeof x === "string").slice(0, 500);
    sortCats(s);
  } else if (m.k === "channel-category") { // {k:"channel-category", id, cat: category id | null}
    if (typeof m.id !== "string") return;
    if (typeof m.cat === "string") s.chCat.set(m.id, m.cat); else s.chCat.delete(m.id);
  } else if (m.k === "channel-mode") { // {k:"channel-mode", id, mode: "normal"|"silent"|"important"}: the latest one wins
    setChannelMode(s.channels.get(m.id), m.mode); // who may: authorize()
  } else if (m.k === "server-setting") { // {k:"server-setting", key, value}: latest wins, unknown keys ignored
    applyServerSetting(s, m.key, m.value, m); // who may: authorize()
  }
}

export function sortChannels(s) { s.chOrder = orderIds(s.orderPref, s.created, (id) => s.channels.has(id)); }
export function sortCats(s) { s.catOrder = orderIds(s.catPref, s.catCreated, (id) => s.cats.has(id)); }
export function catName(n) { return clean(n, 40) || "category"; }
export const catOf = (s, chId) => { const c = s.chCat.get(chId); return c && s.cats.has(c) ? c : null; };
// What the sidebar shows: channels without a category first, then each category with its channels.
// all: channels I can't see too (reordering must keep their places)
export function sideGroups(s, all = false) {
  const groups = [{ cat: null, chs: [] }], byCat = new Map();
  for (const id of s.catOrder) { const g = { cat: id, chs: [] }; groups.push(g); byCat.set(id, g); }
  for (const chId of s.chOrder) if (all || canSee(s, chId)) (byCat.get(catOf(s, chId)) || groups[0]).chs.push(chId);
  return groups;
}
