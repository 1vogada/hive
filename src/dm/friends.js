import { clean, UID_RE } from "../shared/basics.js";
import { EK_RE, HEX64 } from "../shared/keys.js";
import { secretFrom, store } from "../core/helpers.js";
import { canon, CLOCK, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { account, accountRpc, worked } from "../account/accounts.js";
import { idVault } from "../account/vault.js";
import { cur } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { inboxSoon } from "../chat/inbox.js";
import { dmEnsure, dmUnload, isDmSecret, tokOk } from "./direct.js";
import { groupEnsure } from "./groups.js";
import { homeSoon } from "./home.js";
import { RESET } from "../account/resets.js";

// ---------- friends and direct messages ----------
// Friends, 1-on-1 DMs and group DMs, built from what servers already have: a DM is a server object
// (s.dm) that never shows in the rail. It has the server's log, composer, reactions, edits, files,
// receipts, typing, presence, disappearing messages and view-once mode, all sealed with its own key.
//
// 1-on-1 DM with peer P: secret = HKDF(ECDH(my ECDH key, P's ECDH key), "hive/dm/v1|<lower uid>|<higher uid>"),
//   the same on both sides and on all my devices (the ECDH key syncs with the identity), so nothing
//   needs to be agreed first. deriveServer(secret) gives the ids and keys like for any server. Its one
//   channel has a fixed id from the secret (dmChanId), added by the app (dmInit / rebuildMeta), never
//   by a settings row. Nobody owns it (old rules: both of us may change its settings). With
//   setup-servers.sql it is registered as a protected server at key version 0 (dmRegister), with
//   tokens both of us derive from the secret: every row goes through hive_post with the write token,
//   so the database refuses rows from anyone who doesn't have the secret. The messages' own keys keep
//   changing (turns.js); this secret, its ids and tokens don't (a block is
//   client-side: blocked people's rows are ignored).
// Group DM (at most DM_GROUP_MAX people): a protected server made like createServer (genesis, protect at
//   version 0, one channel), owned by its creator, hidden from the rail. Adding someone: their key
//   (current version wrapped to them, grantMember) and the secret through their inbox. Removing
//   someone: a kick and a new server key (rotateKey), so they can't read or post anything new. When
//   someone leaves, the owner's app changes the key too (dmGovChanged).
// Inbox: every identity listens on a room derived from its ECDH public key (inboxIds): server
//   HKDF(ek, "hive/inbox/server/v1"), room HKDF(ek, "hive/inbox/room/v1"), in public.messages like
//   everything else. A row there is one signed event (signEvent, `to` = the recipient's uid) sealed
//   to the recipient's ECDH key with a fresh ephemeral key: iv, ct = "<ephemeral public key>.<ct>".
//   Events: {k:"freq", n, ek, note, via, mf}   friend request (mf: friends-of-friends hashes)
//           {k:"facc", n, ek}                  accepted
//           {k:"fdrop"}                        declined / cancelled / removed
//           {k:"dm", n, ek, rek}               I opened a DM with you (rek: your ECDH key I used)
//           {k:"gdm", n, ek, sec, gn}          you were added to group DM gn (sec: its secret)
//   Inbox rows expire after 30 days (setup-disappearing.sql); the state lives in hive-social.
// hive-social (this person, synced as the account key "social", sealed with the vault like the
//   server list): {v:1, p: {uid: peer}, g: {group server id: {sec, n, at, gone}}}, merged per field by
//   time (last writer wins). peer: {uid, n, ek, pk, seen, st: none|out|in|friend, at, note, via,
//   blk, bat, sec, dmo, dmc, hello}.
// Username directory (setup-friends.sql): an account publishes a card {v, u, uid, pk, ek, ts, sig}
//   signed with its identity key; a signed-in user may look one up by username (rate-limited). The
//   card is only handed out while the account takes friend requests from everyone or friends of
//   friends. Without the SQL file adding by username says "Server setup needed"; adding from a
//   server and DMs keep working.
export const SOCIAL_KEY = "hive-social", INBOX_CUR = "hive-inbox-cur", DIR_PUB = "hive-dir-pub", DMREG = "hive-dmreg-";
export const DM_GROUP_MAX = 10;
export const INBOX_TTL = 30 * 86400e3 - 10 * 60e3;
export const DM_FROM = { servers: "Friends and people in your servers", friends: "Friends only", none: "Nobody" };
export const FR_FROM = { everyone: "Everyone", fof: "Friends of friends", servers: "People in your servers", none: "Nobody" };
export const DM = {
  social: null, byUid: new Map(), loading: new Map(), applyQ: Promise.resolve(), ready: false,
  inbox: null, inboxQ: Promise.resolve(), inboxSeen: new Set(), tab: "online", dirSql: null, timer: 0,
  view: "friends", // Home with no DM open: "friends" (the friends page) | "notes" (Notes to self)
  blockSql: null, told: new Map(), // setup-block.sql there? (null: not known yet); whom I told I block them, when
};
export const nowMs = () => Math.round(Date.now() + CLOCK.off);
const numOk = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const SOC_ST = new Set(["none", "out", "in", "friend"]);

// --- the state
function normPeer(uid, x) {
  if (!UID_RE.test(uid) || !x || typeof x !== "object") return null;
  return {
    uid, n: clean(x.n, 30), ek: EK_RE.test(x.ek || "") ? x.ek : "", pk: typeof x.pk === "string" && x.pk.length === 87 ? x.pk : "", seen: numOk(x.seen),
    st: SOC_ST.has(x.st) ? x.st : "none", at: numOk(x.at), note: clean(x.note, 200), via: x.via === "name" || x.via === "server" ? x.via : "",
    blk: x.blk === true, bat: numOk(x.bat), sec: secretFrom(x.sec) ? x.sec : "", dmo: numOk(x.dmo), dmc: numOk(x.dmc), hello: x.hello === true, lis: x.lis === true,
    bt: tokOk(x.bt) ? { o: x.bt.o, w: x.bt.w, m: x.bt.m, k: x.bt.k } : null, // my block's DM tokens (blocking in the database)
    bb: numOk(x.bb), ub: numOk(x.ub), bbE: Number.isInteger(x.bbE) ? x.bbE : null, // they blocked / unblocked me
  };
}
export function normSocial(o) {
  o = o && typeof o === "object" ? o : {};
  const p = {}, g = {};
  for (const [uid, x] of Object.entries(o.p && typeof o.p === "object" ? o.p : {}).slice(0, 3000)) { const r = normPeer(uid, x); if (r) p[uid] = r; }
  for (const [id, x] of Object.entries(o.g && typeof o.g === "object" ? o.g : {}).slice(0, 500)) {
    if (HEX64.test(id) && x && secretFrom(x.sec)) g[id] = { sec: x.sec, n: clean(x.n, 60), at: numOk(x.at), gone: numOk(x.gone) };
  }
  return { v: 1, p, g };
}
function mergeSocial(a, b) {
  const out = { v: 1, p: {}, g: {} };
  for (const uid of new Set([...Object.keys(a.p), ...Object.keys(b.p)])) {
    const x = a.p[uid], y = b.p[uid];
    if (!x || !y) { out.p[uid] = { ...(x || y) }; continue; }
    const info = y.seen > x.seen ? y : x, st = y.at > x.at ? y : x, bl = y.bat > x.bat ? y : x;
    out.p[uid] = { ...info, n: info.n || x.n || y.n, ek: info.ek || x.ek || y.ek, pk: info.pk || x.pk || y.pk,
      st: st.st, at: st.at, note: st.note, via: st.via, blk: bl.blk, bat: bl.bat,
      sec: x.sec || y.sec, dmo: Math.max(x.dmo, y.dmo), dmc: Math.max(x.dmc, y.dmc), hello: x.hello || y.hello, lis: x.lis || y.lis,
      bt: bl.blk ? bl.bt || x.bt || y.bt : bl.bt, bb: Math.max(x.bb, y.bb), ub: Math.max(x.ub, y.ub), bbE: (x.bb >= y.bb ? x : y).bbE };
  }
  for (const id of new Set([...Object.keys(a.g), ...Object.keys(b.g)])) {
    const x = a.g[id], y = b.g[id];
    out.g[id] = !x || !y ? { ...(x || y) } : { sec: x.sec || y.sec, n: (y.at > x.at ? y : x).n, at: Math.max(x.at, y.at), gone: Math.max(x.gone, y.gone) };
  }
  return out;
}
export function peerOf(uid, make = false) {
  if (!DM.social || !UID_RE.test(uid || "") || uid === ID.uid) return null;
  let r = DM.social.p[uid];
  if (!r && make) r = DM.social.p[uid] = normPeer(uid, {});
  return r || null;
}
// Another tab of this browser may have saved the list since this one did: what was made there comes in here first, or this save
// takes it out again (without an account a group's key is nowhere else). In place: whoever has hold of a person goes on with the
// one that counts
let socialText = null; // the list as this tab saved it last
function socialOther() {
  const text = store.get(SOCIAL_KEY);
  if (!text || text === socialText) return;
  const all = mergeSocial(DM.social, normSocial(store.json(SOCIAL_KEY, null)));
  if (canon(all) === canon(DM.social)) return;
  for (const part of ["p", "g"]) for (const [id, x] of Object.entries(all[part])) DM.social[part][id] = Object.assign(DM.social[part][id] || {}, x);
  socialApply();
}
export function socialSave() {
  if (!DM.social) return;
  socialOther();
  store.set(SOCIAL_KEY, JSON.stringify(DM.social));
  socialText = store.get(SOCIAL_KEY);
  socialSync.touch();
  homeSoon();
}
export const isBlocked = (uid) => !!(DM.social && DM.social.p[uid] && DM.social.p[uid].blk);
// a message of someone I blocked (a 1-on-1 conversation is hidden as a whole): folded in the chat, and it never rings, counts as
// a mention or comes up in my inbox
export const blockedMsg = (s, m) => !!m.v && m.s !== s.me && !(s.dm && s.dm.kind === "dm") && isBlocked(m.s);
export const dmOpen = (r) => !!r && r.dmo > r.dmc;
// opened or closed now: later than it was the other, also when that was noted before Hive knew that this clock is ahead
export function dmNoted(r, open) { if (open) r.dmo = Math.max(nowMs(), r.dmc + 1); else r.dmc = Math.max(nowMs(), r.dmo); socialSave(); }
export const friendsList = () => (DM.social ? Object.values(DM.social.p).filter((r) => r.st === "friend" && !r.blk) : []);
export const pendingIn = () => (DM.social ? Object.values(DM.social.p).filter((r) => r.st === "in" && !r.blk) : []);
export const groupOn = (g) => !!g && g.at > g.gone;

// the account key "social": like the server list (serverSync), merged both ways
export const socialSync = {
  timer: 0, busy: Promise.resolve(),
  touch() {
    if (!account.token || !idVault.key || !DM.ready) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2000);
  },
  flush() { return this.timer ? this.sync() : this.busy; },
  sync() {
    clearTimeout(this.timer); this.timer = 0;
    this.busy = worked(this.busy.then(() => this.run()));
    return this.busy;
  },
  async run() {
    const token = account.token;
    if (!token || !idVault.key || !DM.social) return;
    const id = store.json("hive-identity", null);
    if (!id || id.acct !== account.user) return; // only once this device uses the account's identity
    const blob = await accountRpc("hive_get", { p_token: token, p_key: "social" });
    const acc = blob ? normSocial(await idVault.unseal("social", blob)) : null; // throws (writes nothing) when it doesn't open
    if (token !== account.token) return;
    const merged = acc ? mergeSocial(DM.social, acc) : DM.social;
    if (canon(merged) !== canon(DM.social)) { DM.social = merged; store.set(SOCIAL_KEY, JSON.stringify(merged)); socialApply(); }
    if (acc && canon(acc) === canon(merged)) return;
    await accountRpc("hive_set", { p_token: token, p_key: "social", p_value: await idVault.seal("social", merged) });
  },
};

// --- which DM and group servers are open: friends, conversations I had (unless blocked), my groups
export function socialApply() {
  DM.applyQ = DM.applyQ.then(socialApply1).catch((e) => console.error(e));
  return DM.applyQ;
}
async function socialApply1() {
  if (!DM.social || RESET.stopped || !ID.ek) return;
  const jobs = [];
  for (const r of Object.values(DM.social.p)) {
    const want = !r.blk && !!r.ek && (r.st === "friend" || r.dmo > 0 || r.lis);
    const sid = DM.byUid.get(r.uid), s = sid && S.servers.get(sid);
    if (want && !s) jobs.push(dmEnsure(r));
    else if (!want && s) dmUnload(s);
  }
  for (const [id, g] of Object.entries(DM.social.g)) {
    const s = S.servers.get(id);
    if (groupOn(g) && !s) {
      if (await isDmSecret(g.sec)) { g.gone = Math.max(nowMs(), g.at); socialSave(); } // not a group: our 1-on-1 DM's key
      else jobs.push(groupEnsure(id, g));
    } else if (!groupOn(g) && s && s.dm && s.dm.kind === "group") dmUnload(s);
  }
  const res = await Promise.allSettled(jobs);
  for (const x of res) if (x.status === "rejected") console.error(x.reason);
  homeSoon();
  // who I block changed (here or on another device): the open channel folds or unfolds their messages
  const sig = Object.values(DM.social.p).filter((r) => r.blk).map((r) => r.uid).sort().join(",");
  if (DM.blkSig !== undefined && DM.blkSig !== sig) { inboxSoon(); if (cur()) scheduleRender(); }
  DM.blkSig = sig;
}
