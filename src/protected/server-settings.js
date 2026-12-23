import { P } from "../shared/governance.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmGroup, fmMore, fmNote, fmPick, fmPoints, fmProgress, fmRow } from "../kit/form.js";
import { lsEmpty, lsList } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { locked, serverRpc, withWrite } from "./keys.js";
import { copyInvite, inviteLink, invQrNote, qrDialog, revokeInvite, showInviteQr } from "./invites.js";
import { grantJoin, joinWhy, openInviteDialog, openJoins } from "./invite-dialog.js";
import {
  memberAvatar, openServerSettings, refreshServerSettings, renderServerSettings, roleChip, SD, uidTag,
} from "../server/settings-dialog.js";
import { sendManyIn } from "../server/send-many.js";
import { otherName } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { setOpenSrv } from "../settings/search.js";
import { nowSrv } from "../features/disappearing.js";

// ---- the page Invites (docs/invites.md): who asks to join, the links that work, who answers a request, and in a fold the
// links that don't work any more. A server without protection has one link, which can't end
const inviteMod = (s) => isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER); // who may answer a request
const mayInvite = (s) => iCan(s, P.CREATE_INVITE) && !locked(s);
const newInvite = (s) => ({ label: "New invite", icon: "plus", primary: true, run: () => { openInviteDialog(s); } });
export const inviteTools = (s) => (s.g.prot && mayInvite(s) && inviteLinks(s).some((x) => !x.dead) ? [fmBtn(newInvite(s))] : []); // (without a link that works the list has the button)
// who asks to join, the oldest first, and everybody once: whoever opens another link asks again with it. The newest request that
// can be let in stands for them, an answer to one counts for those before it, and turning somebody down answers all of theirs
function asking(s) {
  const open = new Set(openJoins(s)), who = new Map();
  if (open.size) for (const r of [...s.joinReqs.values()].sort((x, y) => x.req - y.req)) {
    if (!open.has(r)) who.delete(r.uid);
    else if (!who.has(r.uid) || joinWhy(s, who.get(r.uid)) || !joinWhy(s, r)) who.set(r.uid, r);
  }
  return [...who.values()];
}
const turnDown = async (s, uid) => { for (const r of openJoins(s)) if (r.uid === uid) await sendGov(s, { k: "join-deny", req: r.req, u: uid }); };
// requests that wait for me: a moderator has to answer them by hand
export const joinsWaiting = (s) => (s && !s.dm && s.g && s.g.prot && s.joinReqs && s.g.approval === "manual" && !locked(s) && inviteMod(s) ? asking(s).filter((r) => !joinWhy(s, r)).length : 0);
menuAdd("server", "main", { id: "joins", name: "Asking to join", short: "Joins", icon: "users", at: 25, make: ({ s }) => joinsWaiting(s) > 0 && { hint: "Waiting for a moderator", badge: joinsWaiting(s), run: () => openServerSettings(s, "invites") } });

// every link, the newest first: how many joined with it, until when it works, how often it was opened (the database says), and
// dead: why it doesn't work any more, "" while it does
function inviteLinks(s) {
  const g = s.g, stats = (SD.invStats && SD.invStats.s === s && SD.invStats.map) || new Map();
  return [...g.invites.values()].reverse().map((inv) => {
    const db = stats.get(inv.id), joined = (g.admits.get(inv.id) || new Set()).size, dbExp = db && db.expires_at ? Date.parse(db.expires_at) : null, until = inv.exp && dbExp ? Math.min(inv.exp, dbExp) : inv.exp || dbExp;
    return { inv, joined, until, opened: db ? db.uses : null, dead: inv.revoked || (db && db.revoked) ? "Revoked" : until && until <= nowSrv() ? "Expired" : inv.max && Math.max(joined, db ? db.uses : 0) >= inv.max ? "Used up" : "" }; // (opening it takes a place, also for someone who gave up or was turned down)
  });
}

export function srvInvites(s, el) {
  const g = s.g, again = () => { if (SD.s === s) renderServerSettings(); };
  if (!g.prot) return el.append(...oneLink(s));
  if (locked(s)) return el.append(lsEmpty({ icon: "lock", title: "No key on this device yet", text: "This device doesn't have the server's current key, so it can't show or make invites. Someone in the server gives it to you as soon as they are online." }));
  const manual = g.approval === "manual", mod = inviteMod(s), reqs = asking(s);

  // who asks to join
  const reqRow = (r) => {
    const why = joinWhy(s, r), inv = g.invites.get(r.inv), role = inv && inv.role && g.roles.get(inv.role);
    return { id: r.req, pic: memberAvatar(r.n, r.uid, "avatar sm", s), title: r.n, tone: why ? "warn" : "", badges: [why ? { text: "Can't get in", tone: "warn" } : null, role && roleChip(role)].filter(Boolean),
      sub: [why && `Because ${why}`, `${why ? "asked" : "Asked"} ${whenText(Date.parse(r.at))}`, inv && (inv.label ? `with "${inv.label}"` : `with ${inv.by === s.me ? "your" : nameOf(s, inv.by) + "'s"} invite`), uidTag(r.uid)].filter(Boolean).join(" · "),
      value: mod || why ? undefined : manual ? "Waiting for a moderator" : "Being let in…",
      acts: mod ? [!why && { words: true, label: "Let in", primary: true, aria: "Let in " + r.n, fbKey: "join-in:" + r.req, fb: { busy: "Letting in…", done: "Let in", fail: "Not let in" }, run: async () => { await grantJoin(s, r); toast(`${r.n} is in`); setTimeout(again, 900); } },
        { words: true, label: "Turn down", aria: "Turn down " + r.n, fbKey: "join-deny:" + r.req, fb: { busy: "Turning down…", done: "Turned down", fail: "Not turned down" }, run: async () => { await turnDown(s, r.uid); setTimeout(again, 900); } }] : [] };
  };
  if (reqs.length) el.append(fmGroup({ title: "Asking to join", bare: true, act: mod && reqs.length > 1 && fmBtn({ label: "Answer all…", ghost: true, run: () => { joinsAll(s, reqs, again); } }) }, lsList({ label: "Asking to join", few: 8, rows: reqs.map(reqRow) })));
  else if (manual) el.append(fmGroup({ title: "Asking to join" }, fmRow({ icon: "hourglass", title: "Nobody is waiting", desc: mod ? "Whoever opens a link shows up here, to let in or turn down." : "Whoever opens a link shows up here until a moderator lets them in." })));

  // the links (how often each was opened: asked at most every 15 seconds)
  const st = SD.invStats && SD.invStats.s === s ? SD.invStats : null;
  if (!st || Date.now() - st.at > 15000) {
    SD.invStats = { s, at: Date.now(), map: st ? st.map : new Map() };
    withWrite(s, (wt) => serverRpc("hive_invite_list", { p_server: s.pid, p_token: wt }))
      .then((rows) => { SD.invStats = { s, at: Date.now(), map: new Map(rows.map((x) => [x.id, x])) }; if (SD.s === s && SD.tab === "invites") refreshServerSettings(); })
      .catch((e) => console.error(e));
  }
  const mine = (inv) => inv.by === s.me || iCan(s, P.MANAGE_SERVER), all = inviteLinks(s);
  const revoke = async (list, title) => {
    let n = 0; // (how many are done: it may stop halfway, and then someone gives up)
    await confirmBox({ title, text: `${list.length === 1 ? "The link stops" : "The links stop"} working right away. People already let in stay.`, ok: list.length === 1 ? "Revoke" : "Revoke all", fb: { busy: "Revoking…", done: "Revoked", fail: "Not revoked" },
      run: async () => { while (n < list.length) { await revokeInvite(s, list[n].inv); n++; } } });
    if (!n) return;
    SD.invStats = null; toast(n > 1 ? `${n} invites revoked` : "Invite revoked");
    again();
  };
  const linkRow = ({ inv, joined, until, opened, dead }) => {
    const me = inv.by === s.me, by = me ? "you" : otherName(inv.by, nameOf(s, inv.by)), role = inv.role && g.roles.get(inv.role), show = () => openInviteDialog(s, { inv: { ...inv, exp: until }, joined });
    return { id: inv.id, pic: memberAvatar(nameOf(s, inv.by), inv.by, "avatar sm", s), title: inv.label || (me ? "Your invite" : `${by}'s invite`), off: !!dead && dead, badges: [role && roleChip(role), dead && { text: dead }].filter(Boolean),
      sub: [inv.max ? `${joined} of ${inv.max} joined` : joined ? `${joined} joined` : opened ? "Nobody joined" : "Not used yet", opened > joined && `opened ${opened === 1 ? "once" : `${opened} times`}`, dead === "Expired" ? `ended ${whenText(until)}` : !dead && (until ? `works until ${whenText(until)}` : "never expires"), `made ${whenText(Date.parse(inv.at) || inv.at).split(" at ")[0]}${inv.label ? " by " + by : ""}`].filter(Boolean).join(" · "),
      run: dead ? null : show, acts: dead || isTouch ? [] : [{ icon: "copy", label: "Copy link", run: () => copy(inviteLink(inv.i), "Invite link copied") }],
      menu: dead ? null : () => [{ label: "Copy link", icon: "copy", run: () => copy(inviteLink(inv.i), "Invite link copied") }, { label: "Show it as a QR code", icon: "qr", run: () => qrDialog(s, inviteLink(inv.i), invQrNote({ max: inv.max, exp: until })) }, { label: "Send it to a friend", icon: "send", run: show },
        mine(inv) && "-", mine(inv) && { label: "Revoke…", icon: "x", danger: true, run: () => revoke([{ inv }], "Revoke this invite?") }] };
  };
  const live = all.filter((x) => !x.dead), dead = all.filter((x) => x.dead), may = live.filter((x) => mine(x.inv));
  el.append(fmGroup({ title: "Links that work", bare: true, more: "Whoever opens one asks to join with it. It works until it expires, is used up or someone revokes it. Everyone in the server can see these links and pass them on.",
    act: may.length > 1 && fmBtn({ label: "Revoke all…", ghost: true, run: () => { revoke(may, `Revoke ${may.length} invites?`); } }) },
  lsList({ label: "Links that work", few: 12, rows: live.map(linkRow), empty: { icon: "link", title: all.length ? "No link works right now" : "No invites yet", text: mayInvite(s) ? "Make a link and give it to whoever you want in here. You decide how long it works and for how many people." : "You need the permission Create invite to make one.", act: mayInvite(s) && newInvite(s) } })));
  if (dead.length) el.append(fmMore({ label: "Links that stopped working", icon: "history", value: String(dead.length) }, lsList({ label: "Links that stopped working", plain: true, few: 12, rows: dead.map(linkRow) })));

  // who answers
  const say = { auto: ["Any member's Hive", "It checks the invite and lets people in by itself, as soon as one member is online"], manual: ["A moderator", "Every request waits here until someone who may kick, ban or manage the server answers it"] };
  el.append(iCan(s, P.MANAGE_SERVER)
    ? fmPick({ title: "Who lets people in", options: Object.entries(say).map(([value, [label, desc]]) => ({ value, label, desc, icon: value === "auto" ? "users" : "shield" })), value: g.approval === "manual" ? "manual" : "auto", set: (v) => sendGov(s, { k: "server-setting", key: "approval", value: v }).then(again) })
    : fmGroup({}, fmRow({ icon: manual ? "shield" : "users", title: `${say[g.approval === "manual" ? "manual" : "auto"][0]} lets people in`, desc: say[g.approval === "manual" ? "manual" : "auto"][1] + "." })));
}
// everyone who asks, at once: one after the other, as if the button beside each name was pressed. Closing the window stops it
function joinsAll(s, asked, again) {
  const left = () => { const open = new Set(openJoins(s).map((r) => r.req)); return asked.filter((r) => open.has(r.req)); }, bar = fmProgress({ label: "How far it is" });
  const look = () => {
    const all = left(), no = all.filter((r) => joinWhy(s, r)).length;
    return { title: all.length === 1 ? "One person is asking to join" : `${all.length} people are asking to join`, body: [fmPoints([
      { icon: "check", title: "Let all in", text: `They are members right away${all.some((r) => (s.g.invites.get(r.inv) || {}).role) ? ", with the role their invite gives" : ""}.` },
      { icon: "x", title: "Turn all down", text: "They stay out, and nobody tells them. With a new link they can ask again." },
      no > 0 && { icon: "warn", tone: "warn", title: no === all.length ? "Nobody can get in right now" : no === 1 ? "One of them can't get in" : `${no} of them can't get in`, text: "The list says why, beside each name. You can only turn them down." }].filter(Boolean)), bar] };
  };
  const each = (one, may, say, fail) => async () => {
    const list = left().filter(may), did = new Set();
    try {
      return (await sendManyIn(bar, s, list, (r) => may(r) && (did.add(r.req), one(r)), { say, fail })) && `${did.size} ${say.toLowerCase()}`; // (may: their invite can be used up by now)
    } catch (e) { w.set(look()); throw e; } finally { again(); }
  };
  bar.hidden = true;
  const w = dialogBox({ id: "dlgJoinAll", icon: "users", focus: "none", ...look(), // (sendManyIn has words of its own for what fails)
    acts: [{ label: "Turn all down", left: true, fb: { busy: "Turning down…", fail: "" }, run: each((r) => turnDown(s, r.uid), () => true, "Turned down", "Not turned down") }, { label: "Cancel", close: true },
      { label: "Let all in", primary: true, off: left().every((r) => joinWhy(s, r)) && "Nobody can get in right now", fb: { busy: "Letting in…", fail: "" }, run: each((r) => grantJoin(s, r), (r) => !joinWhy(s, r), "Let in", "Not let in") }] });
}
// a server without protection: the one link, and what that means
function oneLink(s) {
  const may = iCan(s, P.CREATE_INVITE);
  return [lsEmpty({ icon: "link", title: "One link for everyone", text: "Whoever has this server's link can join and read everything. It never expires, it can't be taken back, and nobody can be removed for real.",
    act: may ? [{ label: "Invite people…", icon: "user-plus", primary: true, run: () => { openInviteDialog(s); } }, { label: "Copy link", icon: "copy", run: () => { copyInvite(s); } }, { label: "QR code", icon: "qr", run: () => { showInviteQr(s); } }] : null }),
  !may && fmNote({ icon: "lock", text: "You need the permission Create invite to see the link here." }),
  isOwner(s) ? fmNote({ icon: "shield", title: "Protect the server", text: "Then there are invites that expire and can be revoked, and kicks and bans that lock people out for real.", act: { label: "Go to Protection", run: () => setOpenSrv(s, "overview", "Protection") } })
    : fmNote({ icon: "shield", text: "Once its owner protects the server there are invites that expire, and kicks and bans that lock people out for real. Until then, only share the link with people you trust." })].filter(Boolean);
}
