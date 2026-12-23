import { P } from "../shared/governance.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmGroup, fmMore, fmNote, fmPick, fmPoints, fmProgress, fmRow } from "../kit/form.js";
import { lsEmpty, lsList } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { locked, PROT, protAvailable, serverRpc, withWrite } from "./keys.js";
import { keyless, keyMembers, protectServer, rotateKey } from "./wraps.js";
import { copyInvite, inviteLink, invQrNote, qrDialog, revokeInvite, showInviteQr } from "./invites.js";
import { grantJoin, joinWhy, openInviteDialog, openJoins } from "./invite-dialog.js";
import {
  memberAvatar, openServerSettings, refreshServerSettings, renderServerSettings, roleChip, SD, srvGo, srvSection,
  uidTag,
} from "../server/settings-dialog.js";
import { confirmBox } from "../ui/dialogs.js";

// ---------- protected servers in Server settings: the Protection card and the Invites tab ----------
// Overview's Protection card: protected or not, and the way there
export function protCard(s) {
  const g = s.g, card = mkEl("div", { class: "srv-card" }), section = srvSection("Protection", card);
  if (g.prot) {
    const mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER);
    const waiting = [...keyMembers(s).keys()].filter((u) => u !== s.me && (g.access.get(u) ?? -1) < g.epoch);
    const without = keyless(s);
    card.append(mkEl("p", { itext: `🛡 Protected server · key version ${g.epoch}` }),
      mkEl("p", { class: "muted", text: "Kicks and bans are real here: the server key changes, the removed person can't read anything new, and the database refuses their posts. People join with invites that expire or can be revoked. What someone already read before they were removed, they keep." }));
    if (waiting.length || without.length) card.append(mkEl("p", { class: "muted", text: [waiting.length && `Waiting for the current key: ${waiting.map((u) => nameOf(s, u)).join(", ")} (anyone online gives it to them).`, without.length && `On an older Hive, no key until they update: ${without.map((r) => r.name).join(", ")}.`].filter(Boolean).join(" ") }));
    // force: the owner without the current key (nobody gives it to them; a moderator may have changed it
    // and kept it to themselves): the owner token still lets them make a new one for everyone
    const reset = (force) => mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: force ? "Reset server key anyway…" : "Reset server key…", onclick: async () => {
      let n = 0;
      if (await confirmBox({ title: "Reset the server key?", text: force
        ? "Only if nobody gives you the current key: a moderator may have changed it and kept it to themselves. Everyone in the server gets a new key from you. What was posted with the key you don't have stays unreadable to you, and people who join later can't read back past this point. Then check who has moderator roles."
        : "Everyone in the server gets a new key; anyone who still has the old one (someone you removed, a device you lost) can't read or post anything new. Useful after taking moderator roles away, too.", ok: "Reset key",
        run: async () => { n = await rotateKey(s, force); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } }))
        toast(`New server key (version ${s.g.epoch}) for ${n} ${n === 1 ? "person" : "people"}`);
      if (SD.s === s) renderServerSettings();
    } }));
    const ownerKey = isOwner(s) && !!s.ks.o;
    if (locked(s)) card.append(mkEl("p", { class: "muted", itext: "🔒 This device doesn't have the current key." + (ownerKey ? " If nobody gives it to you, you can still reset it:" : "") }), ...(ownerKey ? [reset(true)] : []));
    else if (mod) card.append(reset(false));
    return section;
  }
  if (PROT.sql === false) {
    card.append(mkEl("p", { class: "muted", text: "Server setup needed: protected servers (invites that expire, real kicks and bans) need setup-servers.sql in this Hive's database." }));
    return section;
  }
  if (PROT.sql == null) protAvailable().then(() => { if (SD.s === s) refreshServerSettings(); });
  card.append(mkEl("p", { class: "muted", text: "Not protected: the invite link is the key. Anyone who ever had it can read everything, kicks and bans only work on honest apps, and links can't expire or be revoked." }));
  if (!g.secured) card.append(mkEl("p", { class: "muted", text: "Nobody owns this server yet. Claim it first (above); then the owner can protect it." }));
  else if (!isOwner(s)) card.append(mkEl("p", { class: "muted", text: "Only the owner can protect this server." }));
  else {
    const without = keyless(s);
    card.append(mkEl("p", { text: "Protecting it gives the server a new key that only current members get, invites instead of the secret link, and kicks and bans that lock people out for real. Old links stop letting new people in." }),
      without.length ? mkEl("p", { class: "muted", itext: `⚠ On an older Hive (they get the key once they update): ${without.map((r) => r.name).join(", ")}` }) : null,
      mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Protect this server…", disabled: PROT.sql !== true, onclick: () => protectServer(s) })));
  }
  return section;
}

// ---- the page Invites (docs/invites.md): who asks to join, the links that work, who answers a request, and in a fold the
// links that don't work any more. A server without protection has one link, which can't end
const inviteMod = (s) => isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER); // who may answer a request
const mayInvite = (s) => iCan(s, P.CREATE_INVITE) && !locked(s);
export const inviteTools = (s) => (s.g.prot && mayInvite(s) ? [fmBtn({ label: "New invite", icon: "plus", primary: true, run: () => openInviteDialog(s) })] : []);
// requests that wait for me: a moderator has to answer them by hand
export const joinsWaiting = (s) => (s && !s.dm && s.g && s.g.prot && s.joinReqs && s.g.approval === "manual" && !locked(s) && inviteMod(s) ? openJoins(s).filter((r) => !joinWhy(s, r)).length : 0);
menuAdd("server", "main", { id: "joins", name: "Asking to join", short: "Joins", icon: "users", at: 25, make: ({ s }) => joinsWaiting(s) > 0 && { hint: "Waiting for a moderator", badge: joinsWaiting(s), run: () => openServerSettings(s, "invites") } });

export function srvInvites(s, el) {
  const g = s.g, again = () => { if (SD.s === s) renderServerSettings(); };
  if (!g.prot) return el.append(...oneLink(s));
  if (locked(s)) return el.append(lsEmpty({ icon: "lock", title: "No key on this device yet", text: "This device doesn't have the server's current key, so it can't show or make invites. Someone in the server gives it to you as soon as they are online." }));
  const manual = g.approval === "manual", mod = inviteMod(s), reqs = openJoins(s).sort((x, y) => Date.parse(x.at) - Date.parse(y.at));

  // who asks to join: the oldest first
  const reqRow = (r) => {
    const why = joinWhy(s, r), inv = g.invites.get(r.inv), role = inv && inv.role && g.roles.get(inv.role);
    return { id: r.req, pic: memberAvatar(r.n, r.uid, "avatar sm", s), title: r.n, tone: why ? "warn" : "", badges: [why ? { text: "Can't get in", tone: "warn" } : null, role && roleChip(role)].filter(Boolean),
      sub: [why && `Because ${why}`, `${why ? "asked" : "Asked"} ${whenText(Date.parse(r.at))}`, inv && (inv.label ? `with "${inv.label}"` : `with ${inv.by === s.me ? "your" : nameOf(s, inv.by) + "'s"} invite`), uidTag(r.uid)].filter(Boolean).join(" · "),
      value: mod || why ? undefined : manual ? "Waiting for a moderator" : "Being let in…",
      acts: mod ? [!why && { words: true, label: "Let in", primary: true, aria: "Let in " + r.n, fbKey: "join-in:" + r.req, fb: { busy: "Letting in…", done: "Let in", fail: "Not let in" }, run: async () => { await grantJoin(s, r); toast(`${r.n} is in`); setTimeout(again, 900); } },
        { words: true, label: "Turn down", aria: "Turn down " + r.n, fbKey: "join-deny:" + r.req, fb: { busy: "Turning down…", done: "Turned down", fail: "Not turned down" }, run: async () => { await sendGov(s, { k: "join-deny", req: r.req, u: r.uid }); setTimeout(again, 900); } }] : [] };
  };
  if (reqs.length) el.append(fmGroup({ title: "Asking to join", bare: true, act: mod && reqs.length > 1 && fmBtn({ label: "Answer all…", ghost: true, small: true, run: () => joinsAll(s, reqs, again) }) }, lsList({ label: "Asking to join", few: 8, rows: reqs.map(reqRow) })));
  else if (manual) el.append(fmGroup({ title: "Asking to join" }, fmRow({ icon: "hourglass", title: "Nobody is waiting", desc: mod ? "Whoever opens a link shows up here, to let in or turn down." : "Whoever opens a link shows up here until a moderator lets them in." })));

  // the links: how often each was opened comes from the database, at most every 15 seconds
  const st = SD.invStats && SD.invStats.s === s ? SD.invStats : null;
  if (!st || Date.now() - st.at > 15000) {
    SD.invStats = { s, at: Date.now(), map: st ? st.map : new Map() };
    withWrite(s, (wt) => serverRpc("hive_invite_list", { p_server: s.pid, p_token: wt }))
      .then((rows) => { SD.invStats = { s, at: Date.now(), map: new Map(rows.map((x) => [x.id, x])) }; if (SD.s === s && SD.tab === "invites") refreshServerSettings(); })
      .catch((e) => console.error(e));
  }
  const stats = (SD.invStats && SD.invStats.map) || new Map(), mine = (inv) => inv.by === s.me || iCan(s, P.MANAGE_SERVER);
  const all = [...g.invites.values()].reverse().map((inv) => {
    const db = stats.get(inv.id), joined = (g.admits.get(inv.id) || new Set()).size, dbExp = db && db.expires_at ? Date.parse(db.expires_at) : null, until = inv.exp && dbExp ? Math.min(inv.exp, dbExp) : inv.exp || dbExp;
    return { inv, joined, until, opened: db ? db.uses : null, dead: inv.revoked || (db && db.revoked) ? "Revoked" : until && until <= Date.now() ? "Expired" : inv.max && joined >= inv.max ? "Used up" : "" };
  });
  const revoke = async (list, title) => {
    if (!(await confirmBox({ title, text: `${list.length === 1 ? "The link stops" : "The links stop"} working right away. People already let in stay.`, ok: list.length === 1 ? "Revoke" : "Revoke all", fb: { busy: "Revoking…", done: "Revoked", fail: "Not revoked" },
      run: async () => { for (const x of list) await revokeInvite(s, x.inv); } }))) return SD.s === s && list.length > 1 && again(); // (some may be done)
    SD.invStats = null; toast(list.length === 1 ? "Invite revoked" : `${list.length} invites revoked`);
    again();
  };
  const linkRow = ({ inv, joined, until, opened, dead }) => {
    const me = inv.by === s.me, by = me ? "you" : nameOf(s, inv.by), role = inv.role && g.roles.get(inv.role), show = () => openInviteDialog(s, { inv: { ...inv, exp: until }, joined });
    return { id: inv.id, pic: memberAvatar(nameOf(s, inv.by), inv.by, "avatar sm", s), title: inv.label || (me ? "Your invite" : `${by}'s invite`), off: !!dead && dead, badges: [role && roleChip(role), dead && { text: dead }].filter(Boolean),
      sub: [inv.max ? `${joined} of ${inv.max} joined` : joined ? `${joined} joined` : opened ? "Nobody joined" : "Not used yet", opened > joined && `opened ${opened === 1 ? "once" : `${opened} times`}`, dead === "Expired" ? `ended ${whenText(until)}` : !dead && (until ? `works until ${whenText(until)}` : "never expires"), `made ${whenText(Date.parse(inv.at) || inv.at).split(" at ")[0]}${inv.label ? " by " + by : ""}`].filter(Boolean).join(" · "),
      run: dead ? null : show, acts: dead || isTouch ? [] : [{ icon: "copy", label: "Copy link", run: () => copy(inviteLink(inv.i), "Invite link copied") }],
      menu: dead ? null : () => [{ label: "Copy link", icon: "copy", run: () => copy(inviteLink(inv.i), "Invite link copied") }, { label: "Show it as a QR code", icon: "qr", run: () => qrDialog(s, inviteLink(inv.i), invQrNote({ max: inv.max, exp: until })) }, { label: "Send it to a friend", icon: "send", run: show },
        mine(inv) && "-", mine(inv) && { label: "Revoke…", icon: "x", danger: true, run: () => revoke([{ inv }], "Revoke this invite?") }] };
  };
  const live = all.filter((x) => !x.dead), dead = all.filter((x) => x.dead), may = live.filter((x) => mine(x.inv));
  el.append(fmGroup({ title: "Links that work", bare: true, more: "Whoever opens one asks to join with it. It works until it expires, is used up or someone revokes it. Everyone in the server can see these links and pass them on.",
    act: may.length > 1 && fmBtn({ label: "Revoke all…", ghost: true, small: true, run: () => revoke(may, `Revoke ${may.length} invites?`) }) },
  lsList({ label: "Links that work", few: 12, rows: live.map(linkRow), empty: { icon: "link", title: all.length ? "No link works right now" : "No invites yet", text: mayInvite(s) ? "Make a link and give it to whoever you want in here. You decide how long it works and for how many people." : "You need the permission Create invite to make one.", act: mayInvite(s) && { label: "New invite", icon: "plus", run: () => openInviteDialog(s) } } })));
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
  let stop = false;
  const look = () => {
    const all = left(), no = all.filter((r) => joinWhy(s, r)).length;
    return { title: all.length === 1 ? "One person is asking to join" : `${all.length} people are asking to join`, body: fmPoints([
      { icon: "check", title: "Let all in", text: `They are members right away${all.some((r) => (s.g.invites.get(r.inv) || {}).role) ? ", with the role their invite gives" : ""}.` },
      { icon: "x", title: "Turn all down", text: "They stay out, and nobody tells them. With a link that works they can ask again." },
      no > 0 && { icon: "warn", tone: "warn", title: no === all.length ? "Nobody can get in right now" : no === 1 ? "One of them can't get in" : `${no} of them can't get in`, text: "The list says why, beside each name. You can only turn them down." }].filter(Boolean)) };
  };
  const each = (one, may, words) => async () => {
    const list = left().filter(may);
    let n = 0;
    w.set({ body: bar });
    try {
      for (const [i, r] of list.entries()) {
        if (stop) break;
        if (!may(r)) continue; // (their invite is used up by now)
        bar.set(i / list.length, `${r.n}, ${i + 1} of ${list.length}`);
        await one(r); n++;
      }
    } catch (e) { w.set(look()); throw Object.assign(new Error((n ? `${n} of ${list.length} ${words}. ` : "") + e.message), { cause: e }); } finally { again(); }
    return `${n} ${words}`;
  };
  const w = dialogBox({ id: "dlgJoinAll", icon: "users", focus: "none", ...look(), onclose: () => { stop = true; },
    acts: [{ label: "Turn all down", left: true, fb: { busy: "Turning down…", fail: "Stopped" }, run: each((r) => sendGov(s, { k: "join-deny", req: r.req, u: r.uid }), () => true, "turned down") }, { label: "Cancel", close: true },
      { label: "Let all in", primary: true, off: left().every((r) => joinWhy(s, r)) && "Nobody can get in right now", fb: { busy: "Letting in…", fail: "Stopped" }, run: each((r) => grantJoin(s, r), (r) => !joinWhy(s, r), "let in") }] });
}
// a server without protection: the one link, and what that means
function oneLink(s) {
  const may = iCan(s, P.CREATE_INVITE);
  return [lsEmpty({ icon: "link", title: "One link for everyone", text: "Whoever has this server's link can join and read everything. It never expires, it can't be taken back, and nobody can be removed for real.",
    act: may ? [{ label: "Invite people…", icon: "user-plus", primary: true, run: () => openInviteDialog(s) }, { label: "Copy link", icon: "copy", run: () => copyInvite(s) }, { label: "QR code", icon: "qr", run: () => showInviteQr(s) }] : null }),
  !may && fmNote({ icon: "lock", text: "You need the permission Create invite to see the link here." }),
  isOwner(s) ? fmNote({ icon: "shield", title: "Protect the server", text: "Then there are invites that expire and can be revoked, and kicks and bans that lock people out for real.", act: { label: "To Overview", run: () => srvGo("overview") } })
    : fmNote({ icon: "shield", text: "Once its owner protects the server there are invites that expire, and kicks and bans that lock people out for real. Until then, only share the link with people you trust." })].filter(Boolean);
}
