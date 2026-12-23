import { clean } from "../shared/basics.js";
import { P, permsIn, TIMEOUT_MAX, topPos, WARN_PERMS } from "../shared/governance.js";
import { isTouch, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmField, fmMore, fmNote, fmPoints } from "../kit/form.js";
import { lsBar, lsFind, lsLong, lsRow } from "../kit/list.js";
import { pickBox } from "../kit/choose.js";
import { fmWhen, whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { rotateKey } from "../protected/wraps.js";
import { banInvNote, banRevokeInvites } from "../protected/invites.js";
import { fmtDate, memberAvatar, renderServerSettings, SD, uidTag } from "./settings-dialog.js";
import { END_STEPS } from "./ends.js";
import { closeProfile } from "../people/profile-card.js";
import { warnFold } from "./warnings.js";
import { srvName } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { personItems } from "../ui/choosers.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- timeout, kick, ban (a member's menu) and Server settings → Bans ----------
// What is sent and who may: governance.js "Moderation" and checkMod. Here: the window they ask in (for how long, why, what
// they were warned for so far, and what it does for who wants to know), and the list of who is banned. A warning asks in the
// same window; the rest of it is in warnings.js.
const MOD_REASON = 200;
const TIMEOUTS = [[6e4, "1 minute"], [3e5, "5 minutes"], [6e5, "10 minutes"], [36e5, "1 hour"], [864e5, "1 day"], [6048e5, "1 week"]];
const MOD_ASK = {
  timeout: { title: "Time out", fb: { busy: "Timing out…", done: "Timed out", fail: "Not timed out" }, ready: ["Spam", "Insults", "Arguing", "Off topic"],
    sub: "They can still read, but not write, react or start threads until it runs out." },
  kick: { title: "Kick", fb: { busy: "Kicking…", done: "Kicked", fail: "Not kicked" }, ready: ["Spam", "Insults", "Inactive"],
    sub: "They leave the server, and can come back with an invite link." },
  ban: { title: "Ban", fb: { busy: "Banning…", done: "Banned", fail: "Not banned" }, ready: ["Spam", "Insults", "Harassment", "Scam"],
    sub: "They leave the server and can't come back while the ban lasts." },
};
// until when someone is timed out (0: they aren't), for moderators and for themselves
export function timedOut(s, uid) {
  const g = s.g, to = g && g.secured && g.timeouts.get(uid);
  return to && to.until > nowSrv() && (uid === s.me || !!(permsIn(g, s.me, null, nowSrv()) & WARN_PERMS)) ? to.until : 0;
}
// may I do this to them (the same rules as checkMod)
export function mayMod(s, uid, perm) {
  const g = s.g;
  return !!g && g.secured && uid !== s.me && uid !== g.owner && iCan(s, perm) && (isOwner(s) || topPos(g, uid) < topPos(g, s.me));
}
menuAdd("member", "mod", [
  { id: "timeout", name: "Time out", icon: "timer", at: 50, make: ({ s, uid, shown, signed }) => {
    if (!signed || !mayMod(s, uid, P.TIMEOUT)) return null;
    const to = s.g.timeouts.get(uid);
    return to && to.until > nowSrv() ? { label: "Remove timeout", run: () => modFlow(s, uid, shown, "untimeout") } : { danger: true, run: () => modFlow(s, uid, shown, "timeout") };
  } },
  { id: "kick", name: "Kick", icon: "user-x", at: 60, make: ({ s, uid, shown, signed }) => signed && mayMod(s, uid, P.KICK) && { danger: true, run: () => modFlow(s, uid, shown, "kick") } },
  { id: "ban", name: "Ban", icon: "hammer", at: 70, make: ({ s, uid, shown, signed }) => signed && mayMod(s, uid, P.BAN) && { danger: true, run: () => modFlow(s, uid, shown, "ban") } },
]);
// what a ban does, point by point
const banPoints = (s) => fmPoints([
  { icon: "user-x", title: "They can't come back", text: "Not with an invite either, for as long as the ban lasts." },
  { icon: "eye-off", title: "What they send is hidden", text: "From now on, for everyone with an up-to-date Hive. Their earlier messages stay." },
  { icon: "hourglass", title: "A ban can end by itself", text: "They need an invite to come back then." },
  s.g.prot ? { icon: "key", title: "The server gets a new key", text: "They can't read or post anything new. Open invites are revoked too: with one of them they could come back as someone new." }
    : { icon: "warn", tone: "warn", title: "They may still be able to read along", text: "This server isn't protected: whoever kept its invite link can read it with a tool of their own. A protected server changes its key." },
]);
// the window all of them ask in. o: {title (the button's word too), sub, ready: [reasons], placeholder, max, rows, when:
// a fmWhen, more: what comes under it, fb}; run(reason) sends it. → true when it was done
export async function modAsk(s, uid, name, o, run) {
  const max = o.max || MOD_REASON, why = fmField({ label: "Reason", optional: true, max, rows: o.rows, placeholder: o.placeholder || "Shows in the audit log", ready: o.ready });
  return !!(await dialogBox({
    id: "dlgMod", title: `${o.title} ${name}`, pic: memberAvatar(nameOf(s, uid), uid, "avatar", s), sub: o.sub, focus: isTouch ? "none" : why.input, body: [o.when, why, warnFold(s, uid), o.more],
    acts: [{ label: "Cancel", close: true }, { label: o.title, primary: true, danger: true, fb: o.fb, run: () => (o.when && !o.when.ok() ? false : run(clean(why.value, max)).then(() => true)) }],
  }).done);
}
// kind: "timeout" | "untimeout" (at once) | "kick" | "ban"
export async function modFlow(s, uid, name, kind) {
  if (kind !== "untimeout") closeProfile();
  if (kind === "untimeout") await withFeedback(null, () => sendGov(s, { k: "timeout", uid, until: 0 }), { done: `${name}'s timeout is lifted`, fail: "Timeout not lifted" });
  else {
    const m = MOD_ASK[kind], prot = !!s.g.prot, ends = (ms) => `Ends ${whenText(ms)}`;
    const when = kind === "ban" ? fmWhen({ title: "For how long", none: "For good", options: END_STEPS, now: nowSrv, say: ends })
      : kind === "timeout" ? fmWhen({ title: "For how long", options: TIMEOUTS, start: 2, now: nowSrv, max: TIMEOUT_MAX, late: "A timeout can last 8 days at most", say: ends }) : null;
    const more = kind === "ban" ? fmMore({ label: "What a ban does", icon: "info" }, banPoints(s)) : kind === "kick" && prot && fmNote({ icon: "key", text: "The server gets a new key, so they can't read anything new until they're back." });
    if (!(await modAsk(s, uid, name, { ...m, when, more }, (reason) => sendGov(s, { k: kind, uid, ...(reason ? { reason } : {}), ...(when && when.value ? { until: when.value } : {}) })))) return;
    toast(kind === "timeout" ? `${name} is timed out` : kind === "kick" ? `${name} was kicked` : `${name} was banned`);
    // protected: a new server key for everyone else, and the database stops taking their posts
    if (prot && (kind === "kick" || kind === "ban")) {
      const inv = kind === "ban" ? banInvNote(await banRevokeInvites(s)) : "";
      try { await rotateKey(s); toast(`${name} was ${kind === "kick" ? "kicked" : "banned"}. The server key changed: they can't read or post anything new.` + inv); }
      catch (e) { console.error(e); toast(`${name} is out, but the server key didn't change: ${e.message} (Server settings → Overview → Reset server key).` + inv); }
    }
  }
  if (SD.s === s) renderServerSettings();
}

// ---- Server settings → Bans: who, why, by whom, until when; the newest first
const banOne = (s) => ({ label: "Ban someone…", icon: "hammer", run: () => { banWhom(s); } });
export const banTools = (s) => (s.g.bans.size ? [fmBtn(banOne(s))] : []); // (nobody yet: it stands in the empty list)
async function banWhom(s) {
  const uid = await pickBox({ id: "dlgBanWho", title: "Ban someone", sub: "People below your own top role.", icon: "hammer", search: "Search members", items: personItems(s, { me: false, only: (m) => mayMod(s, m.uid, P.BAN) }),
    empty: { icon: "users", title: "Nobody you can ban", text: "Only people below your own top role." } });
  if (uid) modFlow(s, uid, srvName(s, uid), "ban");
}
export async function unbanFlow(s, uid, name) {
  if (await confirmBox({ title: `Let ${name} back in?`, text: "They can join again with an invite, and what they send then is shown again.", ok: "Lift the ban", icon: "undo",
    run: () => sendGov(s, { k: "unban", uid }), fb: { busy: "Lifting…", done: "Lifted", fail: "Still banned" } })) renderServerSettings();
}
export function srvBans(s, el) {
  const g = s.g, all = [...g.bans].map(([uid, b]) => ({ uid, ...b, name: b.name || nameOf(s, uid) })).sort((a, b) => new Date(b.at) - new Date(a.at));
  const row = (b) => lsRow({
    id: b.uid, cls: "ban-row", title: b.name, pic: memberAvatar(b.name, b.uid, "avatar", s), badges: [b.until ? `Ends ${whenText(b.until)}` : ""].filter(Boolean),
    sub: [b.reason && mkEl("div", { class: "ban-why", text: b.reason }), `${b.until ? "" : "For good · "}by ${nameOf(s, b.by)}, ${fmtDate(b.at)} · ${uidTag(b.uid)}`],
    acts: [{ label: "Lift the ban", aria: `Lift the ban: ${b.name}`, words: true, run: () => { unbanFlow(s, b.uid, b.name); } }],
  });
  const shown = () => { const q = SD.banQ.trim().toLowerCase().replace(/^#/, ""); return all.filter((b) => `${b.name}\n${b.reason || ""}`.toLowerCase().includes(q) || b.uid.toLowerCase().startsWith(q)); };
  const list = lsLong({ label: "Banned people", items: shown(), row, empty: () => (all.length ? { small: true, icon: "search", title: "Nobody found", text: "Try another name or reason." }
    : { icon: "hammer", title: "Nobody is banned", text: "You can also do it from someone's menu.", act: banOne(s) }) });
  if (all.length > 9 || SD.banQ) el.append(lsBar(lsFind({ label: "Search bans", value: SD.banQ, input: (v) => { SD.banQ = v; list.items(shown()); } })));
  el.append(list, fmMore({ label: "What a ban does", icon: "info" }, banPoints(s)));
}
