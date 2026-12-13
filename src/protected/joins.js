import { clean } from "../shared/basics.js";
import { B64K, HEX64 } from "../shared/keys.js";
import { $, DEMO } from "../core/constants.js";
import { clearHash, DEMO_USER, rand, secretFrom, store, toast, unb64u } from "../core/helpers.js";
import { deriveServer, seal, unseal } from "../core/crypto.js";
import { ID, signEvent } from "../core/identity.js";
import { demoConn, supabaseConn } from "../core/transport.js";
import { S } from "../core/state.js";
import { locked, serverRpc } from "./keys.js";
import { unwrapFrom } from "./wraps.js";
import { inviteFrom, inviteKeys, lobbyKeys } from "./invites.js";
import { mkEl } from "../server/settings-dialog.js";
import { renderRail } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { ensureName, joinSecret } from "../chat/flows.js";
import { MSG_HASH } from "../chat/message-links.js";

// --- the newcomer's side: pending joins ("hive-joins": [{pid, g, inv, n, at}]) and their lobbies
export const JOINS = new Map(); // pid -> {j, lob, conn, timer}
export const pendingJoins = () => store.json("hive-joins", []).filter((j) => j && HEX64.test(j.pid) && B64K.test(j.g));
function savePendingJoins(list) { store.set("hive-joins", JSON.stringify(list.slice(-20))); renderRail(); }
export async function joinInvite(I) {
  clearHash();
  if (!(await ensureName())) return;
  const ik = await inviteKeys(unb64u(I));
  let res, b;
  try { res = await serverRpc("hive_invite_open", { p_token: ik.open }); }
  catch (e) { return confirmBox({ title: "Can't join", text: e.code === "setup" ? "This Hive isn't set up for invites yet (setup-servers.sql)." : e.message, ok: "OK" }); }
  try { b = await unseal(ik.key, "hive/invite/" + ik.id, res.iv, res.ct); } catch { return toast("This invite is damaged"); }
  if (!b || b.pid !== res.server || !B64K.test(b.g || "")) return toast("This invite is damaged");
  const known = [...S.servers.values()].find((x) => x.pid === b.pid);
  if (known && !locked(known)) { toast(`You're already in ${known.name}`); return openServer(known.id); }
  const j = { pid: b.pid, g: b.g, inv: ik.id, n: clean(b.n, 60) || "Server", at: Date.now(), ...(typeof b.ch === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(b.ch) ? { ch: b.ch } : {}) };
  savePendingJoins([...pendingJoins().filter((x) => x.pid !== j.pid), j]);
  await startJoin(j, true);
}
export async function startJoin(j, show = false) {
  if (JOINS.has(j.pid)) { if (show) joinDialog(j); return; }
  const lob = await lobbyKeys(unb64u(j.g));
  const st = { j, lob, sent: false, done: false };
  JOINS.set(j.pid, st);
  const h = { row: (row) => joinRow(st, row), presence() {}, typing() {}, ack() {}, status(x) { if (x === "SUBSCRIBED") joinPoll(st); } };
  st.conn = DEMO ? demoConn(j.pid, rand(9), h) : supabaseConn(j.pid, rand(9), h);
  st.timer = setInterval(() => joinPoll(st, true), 15000);
  renderRail();
  if (show) joinDialog(j);
  await joinPoll(st);
  if (!st.sent && !st.done) {
    try {
      const body = await signEvent({ id: j.pid, lme: null }, lob.room, { k: "join", inv: j.inv, ek: ID.ek, name: S.name });
      const { iv, ct } = await seal(lob.key, lob.room, body);
      await serverRpc("hive_post", { p_server: j.pid, p_room: lob.room, p_iv: iv, p_ct: ct, p_token: lob.token });
      st.sent = true;
    } catch (e) { console.error(e); toast("Couldn't ask to join: " + e.message); }
  }
}
// The lobby's rows: the newest HISTORY the first time, then only rows above the highest id seen (st.lastId).
// The realtime channel brings the grant as it comes; this is the fallback. tick (the 15 s timer): skipped while the
// tab is hidden, and further apart while nothing new comes (15 s, 30 s, 1 min, then every 2 min).
async function joinPoll(st, tick = false) {
  if (st.done || st.polling) return;
  if (tick && (document.hidden || Date.now() - (st.polledAt || 0) < Math.min(120e3, 15e3 * 2 ** (st.quiet || 0)) - 1000)) return;
  st.polling = true;
  st.polledAt = Date.now();
  try {
    const rows = await st.conn.history(st.lob.room, st.lastId != null ? { afterId: st.lastId } : {});
    st.quiet = rows.length ? 0 : (st.quiet || 0) + 1;
    for (const row of rows) { st.lastId = Math.max(st.lastId || 0, Number(row.id) || 0); await joinRow(st, row); }
    if (st.lastId == null) st.lastId = 0;
  }
  catch (e) { console.error(e); } finally { st.polling = false; }
}
async function joinRow(st, row) {
  if (st.done || row.room !== st.lob.room) return;
  let p;
  try { p = await unseal(st.lob.key, row.room, row.iv, row.ct); } catch { return; }
  if (!p || typeof p !== "object") return;
  if (p.k === "join" && p.s === ID.uid) { st.sent = true; return; }
  if (p.k !== "grant" || p.u !== ID.uid || !Array.isArray(p.w)) return;
  for (const w of p.w) {
    if (!w || w.u !== ID.uid) continue;
    const x = await unwrapFrom(st.j.pid, p.epk, w);
    const secret = x && typeof x.s === "string" ? secretFrom(x.s) : null;
    if (!secret || (await deriveServer(secret)).pid !== st.j.pid) continue; // only the real server's secret
    return finishJoin(st, secret);
  }
}
async function finishJoin(st, secret) {
  if (st.done) return;
  st.done = true;
  stopJoin(st.j.pid);
  const dlg = $("dlgJoinWait");
  if (dlg && dlg.open) dlg.close();
  await joinSecret(secret, true);
  let where = "";
  if (st.j.ch) { // a channel invite: opens that channel, and says which
    const sv = [...S.servers.values()].find((x) => x.secret === secret);
    if (sv && sv.channels.has(st.j.ch)) { openServer(sv.id, st.j.ch); where = ", in #" + sv.channels.get(st.j.ch).name; }
  }
  toast(`You're in ${st.j.n}${where}!`);
}
function stopJoin(pid) {
  const st = JOINS.get(pid);
  if (st) { st.done = true; clearInterval(st.timer); try { st.conn.close(); } catch {} JOINS.delete(pid); }
  savePendingJoins(pendingJoins().filter((x) => x.pid !== pid));
}
export function joinDialog(j) {
  let dlg = $("dlgJoinWait");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgJoinWait", class: "join-wait" }); document.body.append(dlg); }
  dlg.textContent = "";
  dlg.append(mkEl("h3", { text: `Joining ${j.n}` }),
    mkEl("p", { class: "join-spin", itext: "⏳ Waiting for someone in the server to let you in." }),
    mkEl("p", { class: "muted", text: "Any member's Hive does it automatically while it's open (unless the server approves joins by hand). You can close this: Hive keeps asking in the background, and the server shows up as soon as you're in." }),
    mkEl("div", { class: "row end" },
      mkEl("button", { type: "button", class: "ghost", text: "Cancel request", onclick: () => { stopJoin(j.pid); dlg.close(); toast("Join request cancelled"); } }),
      mkEl("button", { type: "button", class: "primary", text: "OK", onclick: () => dlg.close() })));
  if (!dlg.open) dlg.showModal();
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
const INV_ASK = { asking: "", close: null };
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
  return new Promise((resolve) => {
    if (INV_ASK.close) INV_ASK.close(false);
    let dlg = $("dlgInviteAsk");
    if (!dlg) { dlg = mkEl("dialog", { id: "dlgInviteAsk", class: "join-wait inv-ask", "aria-labelledby": "invAskTitle", "aria-describedby": "invAskWarn" }); document.body.append(dlg); }
    let done = false;
    const close = (v) => { if (done) return; done = true; if (INV_ASK.close === close) INV_ASK.close = null; if (dlg.open) dlg.close(); resolve(v); };
    INV_ASK.close = close;
    dlg.oncancel = (e) => { e.preventDefault(); close(false); };
    const no = mkEl("button", { type: "button", class: "ghost", text: "Not now", onclick: () => close(false) });
    dlg.textContent = "";
    dlg.append(mkEl("h3", { id: "invAskTitle", text: "Join a server?" }),
      mkEl("span", { class: "inv-row inv-ask-srv" }, mkEl("div", { class: "inv-icon", ...(prot ? { ico: "shield" } : { text: "🐝" }) }),
        mkEl("span", { class: "inv-text" },
          mkEl("b", { text: prot ? "A protected server you're not in" : "A server you're not in" }),
          mkEl("small", { class: "muted", text: prot ? "Its name shows once you ask to join. Someone in it then lets you in." : "Its name, channels and members show only after you join." }))),
      mkEl("p", { id: "invAskWarn", text: `You opened an invite link. Joining shares your name${S.name ? ` (${S.name})` : ""}, your profile and your public keys with everyone in that server.` }),
      mkEl("p", { class: "muted", text: "Only join if you know who sent you the link. Not now forgets it: open the link again to join later." }),
      mkEl("div", { class: "row end" }, no, mkEl("button", { type: "button", class: "primary", text: "Join", onclick: () => close(true) })));
    dlg.showModal();
    no.focus(); // Enter on a link someone slipped me doesn't join
  });
}
