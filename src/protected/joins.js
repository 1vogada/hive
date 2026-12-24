import { clean } from "../shared/basics.js";
import { INV_GRACE } from "../shared/gov-rules.js";
import { B64K, HEX64, keyOk } from "../shared/keys.js";
import { $, DEMO } from "../core/constants.js";
import { clearHash, DEMO_USER, rand, secretFrom, store, toast, unb64u } from "../core/helpers.js";
import { deriveServer, seal, unseal } from "../core/crypto.js";
import { clockMissed, clockWrong, ID, noteClock, signEvent, TS_SKEW } from "../core/identity.js";
import { demoConn, supabaseConn } from "../core/transport.js";
import { S } from "../core/state.js";
import { fmNote, fmPoints, fmProgress } from "../kit/form.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { locked, serverRpc } from "./keys.js";
import { inRoster, unwrapFrom } from "./wraps.js";
import { inviteFrom, inviteKeys, lobbyKeys } from "./invites.js";
import { renderRail, serverPic } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { ensureName, joinNow, joinSecret } from "../chat/flows.js";
import { MSG_HASH } from "../chat/message-links.js";

// --- the newcomer's side: pending joins ("hive-joins": [{pid, g, inv, n, at}]) and their lobbies
export const JOINS = new Map(); // pid -> {j, lob, lobs, conn, timer}: the last link and its lobby; lobs: room -> the lobby of every link I asked with
export const pendingJoins = () => store.json("hive-joins", []).filter((j) => j && HEX64.test(j.pid) && B64K.test(j.g));
function savePendingJoins(list) { store.set("hive-joins", JSON.stringify(list.slice(-20))); renderRail(); }
export async function joinInvite(I) {
  clearHash();
  if (!(await ensureName())) return;
  const ik = await inviteKeys(unb64u(I));
  let res, b;
  try { res = await serverRpc("hive_invite_open", { p_token: ik.open }); }
  catch (e) { return cantJoin(e, () => joinInvite(I)); }
  try { b = await unseal(ik.key, "hive/invite/" + ik.id, res.iv, res.ct); } catch { return toast("This invite is damaged"); }
  if (!b || b.pid !== res.server || !keyOk(b.g)) return toast("This invite is damaged");
  const known = [...S.servers.values()].find((x) => x.pid === b.pid);
  if (known && !locked(known)) { toast(`You're already in ${known.name}`); return openServer(known.id); }
  const j = { pid: b.pid, g: b.g, inv: ik.id, n: clean(b.n, 60) || "Server", at: Date.now(), ...(typeof b.ch === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(b.ch) ? { ch: b.ch } : {}) };
  savePendingJoins([...pendingJoins().filter((x) => x.pid !== j.pid), j]);
  await startJoin(j, true);
}
// Another link to a server that hasn't answered yet asks again, with that link: the first may have run out, or I was turned
// down (nobody tells me). An answer to any of them counts
export async function startJoin(j, show = false) {
  const x = await lobbyKeys(unb64u(j.g)), had = JOINS.get(j.pid);
  if (had && had.lob.room === x.room) { if (show) joinDialog(j); return; }
  const st = had || { lobs: new Map(), done: false }, lob = st.lobs.get(x.room) || x;
  st.lobs.set(lob.room, lob);
  Object.assign(st, { j, lob, why: "" });
  if (!had) {
    JOINS.set(j.pid, st);
    const h = { row: (row) => joinRow(st, row), presence() {}, typing() {}, ack() {}, status(x) { if (x === "SUBSCRIBED") joinPoll(st); } };
    st.conn = DEMO ? demoConn(j.pid, rand(9), h) : supabaseConn(j.pid, rand(9), h);
    st.timer = setInterval(() => joinPoll(st, true), 15000);
    renderRail();
  }
  if (show) joinDialog(j);
  await joinPoll(st);
  if (!lob.sent && !st.done) await joinSend(st);
}
// ask in the invite's lobby. It didn't go out: the window says why and can try again, without the window a short note does
async function joinSend(st) {
  const { j, lob } = st, open = () => { const el = $("dlgJoinWait"); return !!el && el.dataset.pid === j.pid; };
  try {
    const t0 = Date.now(), body = await signEvent({ id: j.pid, lme: null }, lob.room, { k: "join", inv: j.inv, ek: ID.ek, name: S.name });
    const { iv, ct } = await seal(lob.key, lob.room, body);
    const row = await serverRpc("hive_post", { p_server: j.pid, p_room: lob.room, p_iv: iv, p_ct: ct, p_token: lob.token });
    noteClock(row, t0);
    if (clockMissed(body, row)) return joinSend(st); // (nobody there sees that one)
    if (clockWrong(body, row)) throw new Error("The clock of this device is wrong, so nobody there sees that you asked. Set it right, then try again.");
    lob.sent = lob.asked = true; st.why = "";
  } catch (e) { console.error(e); st.why = e.message || "Something went wrong."; if (!open()) toast("Couldn't ask to join: " + st.why); }
  if (open() && !st.done) joinDialog(st.j);
}
// The lobbies' rows: the newest HISTORY the first time, then only rows above the highest id seen (lob.lastId).
// The realtime channel brings the grant as it comes; this is the fallback. tick (the 15 s timer): skipped while the
// tab is hidden, and further apart while nothing new comes (15 s, 30 s, 1 min, then every 2 min).
async function joinPoll(st, tick = false) {
  if (st.done || st.polling) return;
  if (tick && (document.hidden || Date.now() - (st.polledAt || 0) < Math.min(120e3, 15e3 * 2 ** (st.quiet || 0)) - 1000)) return;
  st.polling = true;
  st.polledAt = Date.now();
  try {
    let n = 0;
    for (const lob of st.lobs.values()) {
      const rows = await st.conn.history(lob.room, lob.lastId != null ? { afterId: lob.lastId } : {});
      n += rows.length;
      for (const row of rows) { lob.lastId = Math.max(lob.lastId || 0, Number(row.id) || 0); await joinRow(st, row); }
      if (lob.lastId == null) lob.lastId = 0;
    }
    st.quiet = n ? 0 : (st.quiet || 0) + 1;
  }
  catch (e) { console.error(e); } finally { st.polling = false; }
}
async function joinRow(st, row) {
  const lob = st.lobs.get(row.room);
  if (st.done || !lob) return;
  let p;
  try { p = await unseal(lob.key, row.room, row.iv, row.ct); } catch { return; }
  if (!p || typeof p !== "object") return;
  if (p.k === "join" && p.s === ID.uid) { if (Math.abs(p.ts - Date.parse(row.created_at)) <= TS_SKEW) lob.sent = true; return; } // (one from a wrong clock counts for nobody)
  if (p.k !== "grant" || p.u !== ID.uid || !Array.isArray(p.w)) return;
  for (const w of p.w) {
    if (!w || w.u !== ID.uid) continue;
    const x = await unwrapFrom(st.j.pid, p.epk, w);
    const secret = x && typeof x.s === "string" ? secretFrom(x.s) : null;
    if (!secret || (await deriveServer(secret)).pid !== st.j.pid) continue; // only the real server's secret
    return finishJoin(st, secret, lob);
  }
}
const hasSecret = (secret) => [...S.servers.values()].find((x) => x.secret === secret);
// An answer from before I asked now: I was in once, with the same link. It opens the server as long as I still have its key; after
// a kick, or a key change while I was away, it doesn't, and I ask again like everybody else (the server closes again: joinNow)
async function stillOpens(secret) {
  const had = hasSecret(secret);
  if (had) return !locked(had) || inRoster(had);
  try { await joinNow(secret); } catch (e) { return !e.old; }
  return true;
}
async function finishJoin(st, secret, lob) {
  if (st.done) return;
  st.done = true;
  if (!lob.asked && !(await stillOpens(secret))) { st.done = JOINS.get(st.j.pid) !== st; lob.sent = false; return; } // (cancelled meanwhile: that was it)
  stopJoin(st.j.pid);
  const dlg = $("dlgJoinWait");
  if (dlg && dlg.open) dlg.close();
  await joinSecret(secret, true);
  const sv = hasSecret(secret);
  if (!sv) return; // (banned, say: it said so)
  let where = "";
  if (sv.channels.has(st.j.ch)) { openServer(sv.id, st.j.ch); where = ", in #" + sv.channels.get(st.j.ch).name; } // a channel invite: opens that channel, and says which
  toast(`You're in ${st.j.n}${where}`);
}
function stopJoin(pid) {
  const st = JOINS.get(pid);
  if (st) { st.done = true; clearInterval(st.timer); try { st.conn.close(); } catch {} JOINS.delete(pid); }
  savePendingJoins(pendingJoins().filter((x) => x.pid !== pid));
}
// the window while I wait. Closing it changes nothing: Hive keeps asking, and the server's place in the rail opens it again
export function joinDialog(j) {
  const st = JOINS.get(j.pid), why = st && st.why, old = $("dlgJoinWait"), long = Date.now() - j.at > INV_GRACE; // (after its link has ended nobody's Hive looks for a request that long)
  const o = {
    title: `Joining ${j.n}`, sub: why ? "Your request didn't go out" : `You asked ${whenText(j.at)}`, pic: serverPic({ name: j.n }, "avatar sm"), focus: "ok",
    body: why ? fmNote({ tone: "warn", text: why + " Hive also tries again by itself the next time you open it." })
      : [long ? fmNote({ tone: "warn", title: "Nobody has answered for over a week", text: "The link may have ended by now. Ask whoever sent it to you for a new one and open that: you don't have to cancel this first." })
        : fmProgress({ label: "Waiting to be let in", text: "Waiting for someone in the server to let you in" }), fmPoints([
        { icon: "users", title: "Any member's Hive can do it", text: "By itself, as soon as one of them is online. Some servers have a moderator look at every request, that can take longer." },
        { icon: "check", title: "You can close this", text: "Hive keeps asking in the background. The server shows up on the left as soon as you're in." }])],
    acts: [{ label: "Cancel request", left: true, keep: true, run: (w) => { stopJoin(j.pid); w.close(); toast("Join request cancelled"); } },
      why ? { label: "Try again", primary: true, keep: true, fb: { busy: "Asking…" }, run: () => { st.why = ""; return joinSend(st).then(() => false); } } : { label: "Keep waiting", primary: true, value: null }],
  };
  if (old && old._w && old.dataset.pid === j.pid) return old._w.set(o); // (it is open: what changed)
  const w = dialogBox({ id: "dlgJoinWait", ...o });
  w.el.dataset.pid = j.pid;
  return w;
}
// the invite didn't open: why, and what to do about it
function cantJoin(e, again) {
  const net = /^Couldn't reach/.test(e.message), old = /revoked|expired|used up|doesn't work/.test(e.message);
  dialogBox({ id: "dlgJoinWait", title: "Can't join", icon: "link", tone: "warn", focus: "ok",
    body: fmNote({ tone: "warn", text: e.code === "setup" ? "This Hive isn't set up for invites yet (setup-servers.sql)." : e.message + (old ? " Ask whoever sent it to you for a new one." : "") }),
    acts: net ? [{ label: "Cancel", close: true }, { label: "Try again", primary: true, run: () => { again(); } }] : [] });
}

// --- an invite link from outside asks first ("Join a server?")
// A link opened in the address bar (#<secret> or #i.<invite>), one clicked in a message or on some web page
// (hashchange), the setup wizard's invite and the Join button of an invite card never join on their own:
// joining posts my name, profile and public keys into that server, so a link someone slipped me must not
// do that silently. The link leaves the address bar at once (history, back button, copying the address);
// until the person answers it is kept in this tab only: in memory, plus sessionStorage so a reload before
// the answer (into a guest tab, after the reset notice) still asks. "Not now" forgets it. Already in that
// server: it just opens, no question. A link pasted into "Join a server" (joinFlow, the wizard's box) is the
// answer already and joins straight away. What shows before joining: nothing from the server (a secret link
// can't be read without joining, and opening a protected invite uses it up once), so "a server you're not in".
const INV_ASK_KEY = "hive-invite-ask" + (DEMO_USER ? "-as-" + DEMO_USER : "");
const INV_ASK = { asking: "" };
// "#i.<invite>" | "#<secret>" | "" (also takes a whole link)
export function inviteNorm(text) {
  const I = inviteFrom(text);
  if (I) return "#i." + I;
  const sec = secretFrom(text);
  return sec ? "#" + sec : "";
}
export function inviteHold(t) { try { sessionStorage.setItem(INV_ASK_KEY, JSON.stringify({ t, at: Date.now() })); } catch {} }
export function inviteDrop(t = null) {
  try {
    const x = JSON.parse(sessionStorage.getItem(INV_ASK_KEY) || "null");
    if (!t || !x || x.t === t) sessionStorage.removeItem(INV_ASK_KEY); // not a newer link that came meanwhile
  } catch { try { sessionStorage.removeItem(INV_ASK_KEY); } catch {} }
}
// boot: an invite in the address bar (out of it now), or one held over a reload (up to an hour); "" if none
export function inviteTake() {
  const h = location.hash;
  if (h.length > 1 && !MSG_HASH.test(h) && inviteNorm(h)) { clearHash(); const t = inviteNorm(h); inviteHold(t); return t; }
  let x = null;
  try { x = JSON.parse(sessionStorage.getItem(INV_ASK_KEY) || "null"); } catch {}
  if (x && typeof x.t === "string" && Date.now() - (Number(x.at) || 0) < 3600000 && inviteNorm(x.t) === x.t) return x.t;
  inviteDrop();
  return "";
}
// the server this link is for, when I'm in it already (a protected invite: its id in a server's settings log)
export function inviteMine(I, sec) {
  const all = [...S.servers.values()];
  if (sec) return all.find((x) => x.secret === sec) || null;
  return all.find((x) => x.g && x.g.invites && [...x.g.invites.values()].some((v) => v && v.i === I) && !locked(x)) || null;
}
export async function inviteAsk(text) {
  const t = inviteNorm(text);
  if (!t) return;
  const I = inviteFrom(t), sec = I ? null : secretFrom(t);
  if (INV_ASK.asking === t) return; // the same link twice (boot and hashchange, two clicks): one question
  const mine = inviteMine(I, sec);
  if (mine) { inviteDrop(t); return openServer(mine.id); }
  if (I) { // asked to join with it already: the waiting dialog
    const id = (await inviteKeys(unb64u(I))).id, j = pendingJoins().find((x) => x.inv === id);
    if (j) { inviteDrop(t); return startJoin(j, true); }
  }
  INV_ASK.asking = t;
  let yes = false;
  try { yes = await inviteConfirm(!!I); } finally { if (INV_ASK.asking === t) INV_ASK.asking = ""; }
  inviteDrop(t);
  if (!yes) return;
  return I ? joinInvite(I) : joinSecret(sec);
}
// resolves true for Join; a newer link's question replaces an open one (that one resolves false)
function inviteConfirm(prot) {
  return dialogBox({ id: "dlgInviteAsk", title: "Join this server?", sub: prot ? "A protected server you're not in" : "A server you're not in", icon: prot ? "shield" : "user-plus",
    focus: (w) => w.el.querySelector("#dlgInviteAskCancel"), // Enter on a link someone slipped me doesn't join
    body: fmPoints([
      { icon: "eye", title: "They see who you are", text: `Your name${S.name ? ` (${S.name})` : ""}, your profile and your public keys go to everyone in that server.` },
      prot ? { icon: "users", title: "Someone lets you in", text: "You ask to join, and a member's Hive or a moderator answers. The server's name shows once you ask." }
        : { icon: "info", title: "You can't look first", text: "Its name, channels and members show only after you join." },
      { icon: "warn", tone: "warn", title: "Only join if you know who sent the link", text: "Not now forgets it. To join later, open the link again." }]),
    acts: [{ label: "Not now", close: true }, { label: "Join", primary: true }] }).done.then((v) => v === true);
}
