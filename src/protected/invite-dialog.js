import { clean, fitsRe, UID_RE } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { INV_GRACE, INV_LABEL, invEnded, invRoleable } from "../shared/gov-rules.js";
import { B64K, EK_RE, layerOf } from "../shared/keys.js";
import { inviteUrl, sideBySide, store, unb64u } from "../core/helpers.js";
import { seal, unseal } from "../core/crypto.js";
import { ID, signEvent, verifyEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmFacts, fmField, fmGroup, fmLive, fmMore, fmNote, fmRow } from "../kit/form.js";
import { lsFind, lsList, nameOrder } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { fmAmount } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { sendMeta } from "../server/lifecycle.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf, serverGone } from "../server/rekey.js";
import { curEpoch, gated, locked, postRow, protAvailable, serverRpc } from "./keys.js";
import { inRoster, isModIn, keyMembers, makeWraps } from "./wraps.js";
import {
  createInvite, INV_DEF, INV_EXP, INV_MAX, INV_OPEN_QR, invFor, inviteLink, invQrNote, invUntil, lobbyKeys, qrDialog,
} from "./invites.js";
import { ownerTakeover } from "./deletes.js";
import { quietError } from "../server/role-picker.js";
import { openServerSettings, refreshServerSettings, SD } from "../server/settings-dialog.js";
import { chanPrivate } from "../channels/private.js";
import { myProfile } from "../people/profiles.js";
import { readForward } from "../chat/incoming.js";
import { trackMe } from "../chat/live.js";
import { sendEvent } from "../chat/actions.js";
import { chanItems, roleItems } from "../ui/choosers.js";
import { setOpenSrv } from "../settings/search.js";
import { nowSrv } from "../features/disappearing.js";
import { dmNoted, dmOpen, friendsList, peerOf } from "../dm/friends.js";
import { dmBlockNote, dmChan, dmServerOf } from "../dm/direct.js";
import { dmList, dmTitle, groupAvatarEl, peerAvatarEl, peerName, peerStatus, ST_LABEL } from "../dm/names.js";

// ---- the window "Invite people": the header's Invite, the server menu, a channel's "Invite to this channel…" and Server
// settings → Invites open it. First how long the link works, for how many people, and in a fold which channel it opens, the
// role it gives and its name (docs/invites.md); then the link itself, copied right away. Friends can be sent it from here.
// A server without protection only has its one secret link: that is shown. opt.ch: the channel to start on (a channel
// invite); opt.inv, joined: show this link, which was made before (a row of the page Invites)
const INV_LAST = new Map(); // server id -> {link, inv}: what I made last in this tab, shown again for as long as it works. Never one with a limit: it is copied as it is made, so somebody has it by now, and the next friend would find it used up
const invLogged = (s, link) => [...s.g.invites.values()].find((v) => inviteLink(v.i) === link);
const invWorks = (s, x) => { const v = x && invLogged(s, x.link); return !!v && !v.revoked && !v.max && (!v.exp || v.exp > nowSrv() + 36e5); };
const invRoleName = (s, rid) => (s.g.roles.get(rid) || {}).name || "";
const invChName = (s, id) => (id && s.channels.has(id) ? "#" + s.channels.get(id).name : "");
export function openInviteDialog(s, opt = {}) {
  if (!s || s.dm) return;
  const prot = gated(s), may = iCan(s, P.CREATE_INVITE), base = { id: "dlgInvite", title: "Invite people", sub: "To " + (s.name || "this server"), icon: "user-plus", size: "md" };
  if (!may && !opt.inv) return dialogBox({ ...base, size: "sm", body: fmNote({ icon: "lock", text: "You need the permission Create invite for that. Someone who has it can give you a link to pass on." }) });
  if (locked(s)) return dialogBox({ ...base, size: "sm", body: fmNote({ icon: "lock", text: "This device doesn't have the server's current key, so it can't make invites yet. Someone in the server gives it to you as soon as they are online." }) });
  const st = { exp: INV_DEF.exp, max: INV_DEF.max, ch: opt.ch && s.channels.has(opt.ch) ? opt.ch : "", role: "", label: "" }, last = INV_LAST.get(s.id), sent = new Set();
  let made = !prot ? { link: inviteUrl(s.secret) } : opt.inv ? { link: inviteLink(opt.inv.i), inv: opt.inv, joined: opt.joined } : last && last.inv.ch === (st.ch || null) && invWorks(s, last) ? last : null; // {link, inv: {exp, max, ch, role, label}}

  const big = () => qrDialog(s, made.link, prot ? invQrNote(made.inv) : INV_OPEN_QR);
  const link = () => {
    const f = fmField({ label: prot ? "The link" : "The server's one link", value: made.link, readonly: true, tool: prot ? null : { icon: "qr", label: "Show it as a QR code", run: big } });
    f.input.onclick = () => f.input.select();
    return f;
  };
  // its code (a click shows it big; a server's one link is a key for good, so that code only shows when asked for) and what it allows
  const code = () => { try { return mkEl("button", { type: "button", class: "inv-qr", title: "Show it big, to scan", "aria-label": "Show the QR code", onclick: big }, window.HiveQR.toSvg(window.HiveQR.matrix(made.link), { border: 3 })); } catch (e) { console.error(e); return null; } };
  const facts = ({ exp, max, ch, role, label, by }, joined) => fmFacts([
    { icon: "timer", label: "Works", value: invUntil(exp) }, { icon: "users", label: "For", value: invFor(max) + (joined ? `, ${joined} joined` : "") },
    invChName(s, ch) && { icon: "hash", label: "Opens", value: invChName(s, ch) }, role && { icon: "tag", label: "Gives the role", value: invRoleName(s, role) }, label && { icon: "edit", label: "Its name", value: label }, by && by !== s.me && { icon: "user", label: "Made by", value: nameOf(s, by) }]);
  // who lets them in, and where every link is
  const page = SD.s === s && SD.tab === "invites", after = () => fmNote({ icon: "shield", text: `Whoever opens it asks to join. ${s.g.approval === "manual" ? "A moderator lets them in." : "Any member's Hive lets them in by itself."}${made ? " It can be revoked any time." : ""}`,
    act: !page && { label: "All invites", run: () => { w.close(); openServerSettings(s, "invites"); } } });
  const warn = () => fmNote({ tone: "warn", title: "This link can't be taken back", text: "Whoever has it can join and read everything. It never expires. " + (isOwner(s) ? "Protect the server to get links that expire and can be revoked." : "Once its owner protects the server, there are links that expire and can be revoked. Until then, only share it with people you trust."),
    act: isOwner(s) && { label: "Protect…", run: () => { w.close(); setOpenSrv(s, "overview", "Protection"); } } });

  // ---- what a new link allows
  const more = fmMore({ label: "Channel, role and name", icon: "sliders", open: false });
  let look = () => {};
  const said = () => { look(); more.say([invChName(s, st.ch), st.role && invRoleName(s, st.role), clean(st.label, INV_LABEL)].filter(Boolean).join(", ")); };
  const terms = prot && (() => {
    const say = (v) => { const u = invUntil(v ? Date.now() + v * 1000 : null); return u[0].toUpperCase() + u.slice(1); };
    const chans = chanItems(s).map((x) => ({ ...x, sub: chanPrivate(s.g, x.value) ? "Private" : "" })), rids = s.g.roleOrder.filter((rid) => invRoleable(s.g, s.me, rid));
    const roles = rids.length > 0 && fmChoose({ items: roleItems(s, rids), value: "", none: "No role", set: (v) => { st.role = v; said(); } });
    more.querySelector(".fm-fold-in").append(...[
      chans.length > 1 && fmRow({ icon: "hash", title: "Opens", desc: "What they see first.", ctl: fmChoose({ items: chans, value: st.ch, none: "The usual channel", set: (v) => { st.ch = v; said(); } }) }),
      roles ? fmRow({ icon: "tag", title: "Gives the role", desc: "To everyone who joins with it.", more: "Only roles without moderation or management permissions can come with an invite: every member's Hive can let people in with it.", ctl: roles })
        : iCan(s, P.MANAGE_ROLES) && s.g.roleOrder.length > 0 && fmRow({ icon: "tag", title: "Gives the role", off: "None of your roles can come with an invite. Only roles without moderation or management permissions can." }),
      fmField({ label: "Name", optional: true, max: INV_LABEL, placeholder: "Friends from school", hint: "To know your links apart. Members can see it, people who open the link can't.", input: (v) => { st.label = v; said(); } })].filter(Boolean));
    said();
    // the channel may be one that a newcomer can't open: whoever makes the link would think that they are in it now
    const opens = (rid) => !!(permsIn({ ...s.g, timeouts: null, memberRoles: new Map([["?", rid ? [rid] : []]]) }, "?", st.ch) & P.VIEW_CHANNEL);
    const hint = fmLive((again) => {
      look = again;
      if (!st.ch || opens(st.role)) return mkEl("div", { hidden: true });
      const can = rids.filter(opens), one = can.length === 1;
      return fmNote({ icon: "lock", tone: "warn", title: `They won't see ${invChName(s, st.ch)} yet`, text: "It is private. " + (can.length ? `${one ? "The role" : "Roles like"} ${invRoleName(s, can[0])} can open it.` : "Someone lets them in afterwards: Channel settings, Access."),
        act: can.length > 0 && { label: one ? "Give it" : "Pick a role", run: () => { more.open = true; if (one) { roles.put(can[0]); st.role = can[0]; said(); } else roles.click(); } } });
    });
    return [fmAmount({ title: "Works for", options: INV_EXP, value: st.exp, own: { unit: "days", min: 1, max: 30, start: 3, each: 86400 }, say, set: (v) => { st.exp = v; } }),
      fmAmount({ title: "For how many people", options: INV_MAX, value: st.max, own: { unit: "people", min: 1, max: 1000, start: 3 }, set: (v) => { st.max = v; } }), more, hint];
  })();
  const create = async () => {
    if (!terms[0].ok() || !terms[1].ok()) throw quietError("pick a number that fits");
    const p = { exp: terms[0].value, max: terms[1].value, ch: st.ch || null, role: st.role || null, label: clean(st.label, INV_LABEL) }, out = await createInvite(s, p.exp, p.max, p.ch, null, p);
    made = { link: out, inv: { ...p, exp: p.exp ? Date.now() + p.exp * 1000 : null } };
    if (p.max) INV_LAST.delete(s.id); else INV_LAST.set(s.id, made);
    given.clear();
    return made;
  };

  // ---- friends who aren't in this server yet, and my groups: it goes there as a message of mine
  const to = [...friendsList().filter((r) => !inRoster(s, r.uid) && !s.g.bans.has(r.uid)).map((r) => ({ id: r.uid, d: dmServerOf(r.uid), name: peerName(r.uid), st: peerStatus(r.uid), pic: () => peerAvatarEl(r.uid) })).sort((x, y) => (x.st === "offline") - (y.st === "offline") || nameOrder(x.name, y.name)),
    ...dmList().filter((d) => d.dm.kind === "group").map((d) => ({ id: d.id, d, name: dmTitle(d), pic: () => groupAvatarEl(d) }))].filter((x) => x.d && dmChan(x.d) && !dmBlockNote(x.d));
  let q = "", again = () => {};
  const given = new Set(); // who got this link from here
  // a link for so many people: do that many have it, those who joined with it and those it was sent to?
  const full = () => { const v = made && prot && made.inv.max && invLogged(s, made.link); return !!v && new Set([...(s.g.admits.get(v.id) || []), ...given]).size >= made.inv.max; };
  const people = to.length > 0 && fmLive((redraw) => {
    again = redraw;
    const shown = to.filter((x) => !q || x.name.toLowerCase().includes(q)), out = full() ? `This link is only for ${invFor(made.inv.max)}: make a new one` : "";
    return lsList({ label: "Friends", few: q ? 30 : 4, empty: { small: true, text: "Nobody by that name" }, rows: shown.map((x) => ({ pic: x.pic(), title: x.name, sub: x.st ? ST_LABEL[x.st] : "Group", value: sent.has(x.id) ? "Sent" : undefined,
      acts: sent.has(x.id) ? [] : [{ words: true, label: "Send", icon: "send", aria: "Send it to " + x.name, off: out, fbKey: "inv-send:" + s.id + x.id, fb: { busy: "Sending…", done: "Sent", fail: "Not sent" }, run: async () => {
        const fresh = !made, one = made || await create();
        await inviteSend(x.d, one.link);
        sent.add(x.id); given.add(x.id);
        setTimeout(() => { if (fresh) draw(); again(); }, 900);
      } }] })) });
  });
  const friends = people && fmGroup({ title: "Send it to a friend", bare: true }, to.length > 8 && lsFind({ label: "Find a friend", input: (v) => { q = v.trim().toLowerCase(); again(); } }), people);

  // ---- the window: the settings of a link, or the link
  const share = typeof navigator.share === "function" && { label: "Share…", icon: "external", keep: true, run: async () => {
    try { await navigator.share({ title: `Join ${s.name} on Hive`, text: `Join ${s.name} on Hive`, url: made.link }); } catch (e) { if (e && e.name !== "AbortError") { console.error(e); w.say("Couldn't share it. Copy the link instead."); } }
    return false;
  } };
  const body = () => [...(made ? [prot && mkEl("div", { class: "inv-ticket" }, code(), facts(made.inv, made.joined)), link(), prot ? after() : warn()] : [...terms, after()]), friends];
  const acts = () => (made ? [prot && may && { label: "New link", icon: "plus", left: true, keep: true, run: () => { made = null; draw(); again(); } }, share, { label: "Copy link", primary: true, keep: true, fb: { busy: "Copying…", done: "Copied" }, run: () => copied() }]
    : [{ label: "Cancel", close: true }, { label: "Create link", primary: true, keep: true, fb: { busy: "Creating…", done: "Created", fail: "No link made" }, run: () => create().then(() => { setTimeout(() => { if (w.el.open) { draw(); copied(true); } }, 250); }) }]);
  const copied = async (quiet) => {
    try { await navigator.clipboard.writeText(made.link); } catch { if (!quiet) { w.say("Couldn't copy it. It is marked now: copy it by hand."); w.el.querySelector("input[readonly]").select(); } return false; }
    w.say("Copied. Give it to whoever you want in here.", "ok");
    return true;
  };
  const draw = () => { w.set({ body: body(), acts: acts() }); const b = w.el.querySelector("#dlgInviteOk"); if (b) b.focus({ preventScroll: true }); }; // (the button that was pressed is busy, so it has no focus to keep)
  const w = dialogBox({ ...base, body: body(), acts: acts(), focus: "ok" });
}
// the link as a message of mine in a conversation (a direct message with a friend, a group)
async function inviteSend(d, link) {
  const r = d.dm.uid && peerOf(d.dm.uid);
  if (r && !dmOpen(r)) dmNoted(r, true); // (one I closed is in my list again)
  if (!inRoster(d)) await sendMeta(d, { k: "member", name: S.name, ...myProfile(d) });
  await sendEvent(d, dmChan(d), { k: "msg", t: link });
}
// a lobby per invite: rows there are join requests and grants. Not for the invites that ended (they stay in the settings log, there
// can be many): nobody can ask with one any more, and who asked in time waits a week at most
const lobbyInvites = (s) => [...s.g.invites.values()].filter((inv) => !inv.revoked && !(inv.exp && inv.exp <= nowSrv() - INV_GRACE) && B64K.test(inv.g));
const newLobbies = (s) => lobbyInvites(s).filter((inv) => !s.lobbies.has(inv.id));
async function deriveLobbies(s) {
  await Promise.all(newLobbies(s).map(async (inv) => {
    const lob = await lobbyKeys(unb64u(inv.g));
    s.lobbies.set(inv.id, lob); s.lobbyRooms.set(lob.room, inv.id);
  }));
}
// lobby and knock rooms: every row since the last look (requests wait there while nobody is online)
export async function lobbyCatchUp(s) {
  if (!s.g.prot || s.lobbyBusy || !S.servers.has(s.id)) return;
  s.lobbyBusy = true;
  try {
    await deriveLobbies(s);
    // side by side, and first the ones that somebody may be asking with right now
    const all = lobbyInvites(s).reverse(), ended = new Set(all.filter((inv) => invEnded(s.g, inv, nowSrv())));
    const rooms = [...all.filter((inv) => !ended.has(inv)), ...ended].map((inv) => s.lobbies.get(inv.id)).filter(Boolean).map((lob) => lob.room);
    await sideBySide([s.knockRoom, ...rooms], 6, async (room) => {
      try { s.lobbyLast.set(room, (await readForward(s, room, s.lobbyLast.get(room) || 0, false)).last); } catch (e) { console.error(e); }
    });
  } catch (e) { console.error(e); } finally { s.lobbyBusy = false; }
}
// handleRow's hook for knock and lobby rooms
export async function lobbyRow(s, row) {
  const id = String(row.id);
  if (s.lobbySeen.has(id)) return;
  s.lobbySeen.add(id);
  if (!s.g.prot || row.server !== s.pid) return;
  let p;
  if (row.room === s.knockRoom) {
    const l = layerOf(row.iv);
    if (l.L !== "x") return;
    try { p = await unseal(s.kx, s.knockRoom, l.iv, row.ct); } catch { return; }
    const ver = await verifyEvent(s.lobCtx, row, p);
    if (!ver.ok || p.k !== "knock" || !fitsRe(EK_RE, p.ek)) return;
    s.knocks.set(ver.uid, { uid: ver.uid, ek: p.ek, row: Number(row.id), at: row.created_at });
  } else {
    const invId = s.lobbyRooms.get(row.room), lob = invId && s.lobbies.get(invId);
    if (!lob) return;
    try { p = await unseal(lob.key, row.room, row.iv, row.ct); } catch { return; }
    const ver = await verifyEvent(s.lobCtx, row, p);
    if (!ver.ok || p.k !== "join" || p.inv !== invId || !fitsRe(EK_RE, p.ek)) return;
    s.joinReqs.set(id, { req: id, uid: ver.uid, ek: p.ek, n: clean(p.name, 30) || "someone", inv: invId, at: row.created_at });
  }
  protSoon(s);
}
// may this join request get in? null, or why not
export function joinWhy(s, r) {
  const g = s.g, inv = g.invites.get(r.inv), admitted = g.admits.get(r.inv);
  if (!inv) return "unknown invite";
  if (inv.revoked) return "the invite was revoked";
  if (inv.exp && Date.parse(r.at) > inv.exp) return "the invite had expired";
  if (inv.max && admitted && admitted.size >= inv.max && !admitted.has(r.uid)) return "the invite was used up";
  if (g.bans.has(r.uid)) return "banned";
  if (g.panic) return "the panic button is on";
  if (g.moved.has(r.uid)) return "an old key of someone";
  return null;
}
// join requests nobody has answered yet. An answer counts for what the same person asked before it (they may have opened two
// links), and so does being in. Whoever is in and has asked since lost the server, by leaving it without internet, say
export function openJoins(s) {
  const g = s.g, all = [...s.joinReqs.values()], done = new Map();
  for (const r of all) if (g.reqDone.has(r.req)) done.set(r.uid, Math.max(done.get(r.uid) || 0, Number(r.req)));
  const inSince = (uid) => (inRoster(s, uid) && (g.access.get(uid) ?? -1) >= g.epoch ? Number(g.roster.get(uid).joinedId) || 0 : 0);
  return all.filter((r) => Number(r.req) > Math.max(done.get(r.uid) || 0, inSince(r.uid)));
}
// let a newcomer in: version e for them in the settings log, the secret for them in the lobby
export async function grantJoin(s, r) {
  if (s.granting.has(r.req)) return;
  s.granting.add(r.req);
  try {
    const e = s.g.epoch;
    const { epk, w } = await makeWraps(s.pid, [{ u: r.uid, ek: r.ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}) } }]);
    await sendMeta(s, { k: "keys", e, epk, w, admit: { u: r.uid, inv: r.inv, req: r.req } });
    const lob = s.lobbies.get(r.inv);
    const gw = await makeWraps(s.pid, [{ u: r.uid, ek: r.ek, x: { s: s.secret } }]);
    const body = await signEvent(s.lobCtx, lob.room, { k: "grant", req: r.req, u: r.uid, epk: gw.epk, w: gw.w, n: S.name });
    const sealed = await seal(lob.key, lob.room, body);
    await postRow(s, lob.room, sealed.iv, sealed.ct);
  } finally { s.granting.delete(r.req); }
}
// a version-e wrap for someone already in (knock, missed by a key change, new moderator)
export async function grantMember(s, uid, ek, withManage) {
  const e = s.g.epoch, M = withManage ? s.ks.m[e] : null;
  const { epk, w } = await makeWraps(s.pid, [{ u: uid, ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}), ...(M ? { m: M } : {}) } }]);
  await sendMeta(s, { k: "keys", e, epk, w });
}
// who answers: the online key holder with the lowest uid goes first; everyone else waits a while
// (so two apps rarely answer the same request, and a request still gets answered if that one is gone)
export function firstHelper(s) {
  const g = s.g;
  const here = s.members.map((m) => m.s).filter((u) => UID_RE.test(u) && inRoster(s, u) && (g.access.get(u) ?? -1) >= g.epoch);
  return here.sort()[0] || null;
}
export function protSoon(s, ms = null) {
  clearTimeout(s.protTimer);
  s.protTimer = setTimeout(() => protTick(s).catch((e) => console.error(e)), ms ?? (firstHelper(s) === s.me ? 400 : 5000 + Math.random() * 4000));
}
async function protTick(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g.prot) return;
  if (locked(s)) return knockMaybe(s);
  const g = s.g, tried = (k) => { const t = s.grantTry.get(k); if (t && Date.now() - t < 60000) return true; s.grantTry.set(k, Date.now()); return false; };
  await deriveLobbies(s);
  await ownerTakeover(s, tried);
  for (const r of openJoins(s)) {
    if (joinWhy(s, r) || g.approval === "manual" || tried("j" + r.req)) continue;
    await grantJoin(s, r).catch((e) => console.error(e));
  }
  const members = keyMembers(s);
  for (const k of s.knocks.values()) if (inRoster(s, k.uid) && !g.bans.has(k.uid) && !g.moved.has(k.uid) && (g.access.get(k.uid) ?? -1) < g.epoch && !members.has(k.uid)) members.set(k.uid, k.ek);
  for (const [uid, ek] of members) {
    if (uid === s.me || g.bans.has(uid)) continue;
    const knock = s.knocks.get(uid);
    const needKey = (g.access.get(uid) ?? -1) < g.epoch, needM = isModIn(g, uid) && (g.maccess.get(uid) ?? -1) < g.epoch && !!s.ks.m[g.epoch];
    if ((!needKey && !needM) || tried("m" + uid + "." + g.epoch + "." + needM)) continue;
    await grantMember(s, uid, knock && needKey ? knock.ek : ek, needM).catch((e) => console.error(e));
  }
  // the invites; and whoever asks to join meanwhile is counted beside them in the menu, and on the page of the panic button
  const asks = openJoins(s).map((r) => r.req).join(), news = asks !== (s.asksDrawn || "");
  s.asksDrawn = asks;
  if (SD.s === s && (news || SD.tab === "invites")) refreshServerSettings();
}
// I'm in the roster but without the current key: ask in the knock room (again after 10 minutes)
async function knockMaybe(s) {
  if (!locked(s) || !inRoster(s) || s.g.bans.has(s.me) || !ID.ek) return;
  const k = "hive-knock-" + s.id + "-" + s.g.epoch;
  if (Date.now() - (Number(store.get(k)) || 0) < 600000) return;
  store.set(k, String(Date.now()));
  try {
    const body = await signEvent(s.lobCtx, s.knockRoom, { k: "knock", ek: ID.ek, n: S.name });
    const { iv, ct } = await seal(s.kx, s.knockRoom, body);
    await postRow(s, s.knockRoom, "x:" + iv, ct, s.knockToken);
  } catch (e) { console.error(e); store.del(k); }
}
// govAfterLoad's hook: is it deleted in the database? then the lobbies and my keys
export async function protAfterLoad(s) {
  if (await protAvailable()) {
    try {
      s.dbInfo = await serverRpc("hive_server_info", { p_server: s.pid });
      if (s.dbInfo.registered && s.dbInfo.deleted) { serverGone(s); return; }
    } catch (e) { console.error(e); }
  }
  if (s.g.prot) lobbyCatchUp(s).then(() => protSoon(s));
}
// govChanged's hook
export function protChanged(s) {
  if (!s.g.prot) return;
  if (s.trackedE !== curEpoch(s)) { s.trackedE = curEpoch(s); trackMe(s); } // presence under the new key
  if (newLobbies(s).length) setTimeout(() => lobbyCatchUp(s), 0);
  protSoon(s);
}
