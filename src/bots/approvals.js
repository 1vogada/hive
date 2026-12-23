import { channelSlug, clean } from "../shared/basics.js";
import { isBotIn, P, permsIn } from "../shared/governance.js";
import { chanOf, normRole } from "../shared/gov-rules.js";
import { dateMs, EH_WARN } from "../shared/messages.js";
import {
  BOT_ABL, BOT_CMD, BOT_MGMT, botCfgNorm, botCfgWhy, botCmdWhy, botWhy, botWordOf, PROP_FIELDS, PROP_TTL, PROP_WHY,
  propNeed, propSelfWhy, propState,
} from "../shared/bots.js";
import { $, DEMO } from "../core/constants.js";
import { quoted, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { refusalText, sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmBtns, fmGroup, fmMore, fmNote, fmPoints, fmRow } from "../kit/form.js";
import { lsEmpty, lsList, lsLong } from "../kit/list.js";
import { dayText, dayValue, whenText } from "../kit/when.js";
import { catName, catOf } from "../server/lifecycle.js";
import { authorize, iCan, PERM_INFO } from "../server/governance.js";
import { OW_INFO } from "../server/gov-apply.js";
import { nameOf } from "../server/rekey.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { rotateKey } from "../protected/wraps.js";
import { banInvNote, banRevokeInvites, createInvite, revokeInvite } from "../protected/invites.js";
import { quietError } from "../server/role-picker.js";
import { fmtDate, openServerSettings, renderServerSettings, SD, srvGo, uidTag } from "../server/settings-dialog.js";
import { chanTwin } from "../channels/new-channel.js";
import { canSee } from "../channels/private.js";
import { ckSoon } from "../channels/keys.js";
import { openProfile } from "../people/profile-card.js";
import { aiBots, chanAi } from "../server/ai-modes.js";
import { botAsks, botCfgOf, botCmdMissing, botDefaults, botEvent, botSlash, botSummary } from "./settings.js";
import { faceBy } from "./changes.js";
import { BD } from "./settings-page.js";
import { dispName, otherName } from "../people/profiles.js";
import { cur } from "../render/render.js";
import { fmtTime } from "../render/message.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { channelMode, MODE_INFO } from "../channels/notify-types.js";
import { fmtAgo } from "../threads/rules.js";
import { fmtTtl } from "../features/disappearing.js";
import { plCareful, plSays } from "../plugins/parts.js";

// ---------- bot approvals: what bots ask to change, approved or rejected by a person ----------
// Server settings → Bot approvals (srvApprovals; docs/bot-approvals.md). The rules (bot-proposal, bot-proposal-done, the
// bypass) are in src/shared/bots.js with the bot settings rules (the MCP server runs them too). Here: the page, the plain-words preview of each
// step (baStep), approving (baApprove: this app posts the steps itself, signed by me, then the decision), rejecting,
// the pending count on the server name and in the server menu, and the audit log's lines.
// What waits: everyone who sees the page, each request as a card with its steps; Approve and Reject only with every permission
// the steps need (else why not). History (decided, expired, and what bots did directly with "Apply without approval"): View
// audit log; a click opens a request as a page of its own.
const BA_ANY = P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.KICK | P.BAN | P.TIMEOUT | P.MANAGE_SERVER | P.MANAGE_NICKNAMES;
const baNow = () => Date.now() + CLOCK.off; // proposals expire by the database's clock (their row's time)
const baAll = (s) => (s && s.g && s.g.props ? [...s.g.props.values()] : []);
const baPending = (s) => { const now = baNow(); return baAll(s).filter((p) => propState(p, now) === "pending"); };
export const baWaits = (s, uid) => baPending(s).filter((p) => p.by === uid).length; // (of this bot, whoever may decide)
const permNamesOf = (bits) => PERM_INFO.filter(([k]) => bits & P[k]).map(([, n]) => n);
// may I approve / reject it? null, or why not (for the greyed buttons)
function baDecideWhy(s, p) {
  if (isBotIn(s.g, s.me)) return "Bots can't approve or reject.";
  const need = propNeed(p.acts), have = permsIn(s.g, s.me, null, baNow());
  return (have & need) === need ? null : `You need ${permNamesOf(need & ~have).join(" and ")} to approve or reject this.`;
}
menuAdd("server", "main", { id: "approvals", name: "Bot approvals", short: "Bots", icon: "bot", at: 30, make: ({ s }) => baCount(s) > 0 && { hint: "A bot asks to do something", badge: baCount(s), run: () => openServerSettings(s, "approvals") } });
export const baCount = (s) => (s && !s.dm && s.g && s.g.secured ? baPending(s).filter((p) => !baDecideWhy(s, p)).length : 0);
export const baShow = (s) => !s.dm && s.g.secured && (iCan(s, P.VIEW_AUDIT_LOG) || (permsIn(s.g, s.me, null, baNow()) & BA_ANY) !== 0 || baPending(s).length > 0);
// a channel's settings in words, those that are in a
function baChanWords(a, role) {
  const p = [];
  if ("slow" in a) p.push(a.slow ? `slowmode ${fmtSlow(a.slow)}` : "slowmode off");
  if ("ttl" in a) p.push(a.ttl ? `disappearing messages ${fmtTtl(a.ttl)}` : "disappearing messages off");
  if ("ann" in a) p.push(a.ann ? "an announcement channel" : "a normal text channel");
  if ("ai" in a) p.push(a.ai === "members" ? "AI + users (bots can read new messages)" : "user only (no bot can read it)");
  if ("aiHelper" in a) p.push(a.aiHelper ? "AI helper allowed" : "AI helper off");
  if ("issues" in a) p.push(a.issues ? "issue mode on" : "issue mode off");
  if ("issueTriage" in a) p.push(a.issueTriage === "everyone" ? "everyone may set issue statuses" : "only Manage messages sets issue statuses");
  if ("minRole" in a) p.push(a.minRole ? "only " + role(a.minRole) + " and above see it" : "no minimum role");
  return p.join(", ");
}
// one step in plain words: {text, danger, says}. says: what would stand in the server, in full, as people there would read it.
// made: the names of what earlier steps create. What is there already keeps its own name, or a bot could "create" something with
// the id of #general and have the next step read "Delete #old-tests"
const baMade = () => ({ ch: new Map(), cat: new Map(), role: new Map() });
const baText = (v, max) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max).replace(/\n{3,}/g, "\n\n");
const BA_STRONG = P.ADMIN | P.MANAGE_SERVER | P.MANAGE_ROLES;
function baStep(s, a, made = baMade()) {
  const g = s.g, ch = (id) => (s.channels.has(id) ? "#" + s.channels.get(id).name : made.ch.has(id) ? "#" + made.ch.get(id) : "a deleted channel");
  const cat = (id) => (s.cats.has(id) ? s.cats.get(id).name : made.cat.get(id) || "a deleted category");
  const role = (rid) => (rid === "everyone" ? "@everyone" : g.roles.has(rid) ? g.roles.get(rid).name : made.role.get(rid) || "a deleted role");
  const who = (uid) => { const n = nameOf(s, uid); return [...g.roster.values()].some((r) => r.uid !== uid && !r.left && r.name.toLowerCase() === n.toLowerCase()) ? `${n} ${uidTag(uid)}` : n; }; // (two people by that name: which one)
  const why = a.reason ? ` (reason: ${clean(a.reason, 200)})` : "", T = (text, danger = false, says = "") => ({ text, danger, says });
  const bits = (x) => OW_INFO.filter(([b]) => x & b).map(([, l]) => l).join(", ");
  switch (a.k) {
    case "channel": {
      made.ch.set(a.id, channelSlug(a.name));
      const kind = a.ann ? "announcement channel" : ["forum", "media", "voice", "stage"].includes(a.type) ? a.type + " channel" : "channel", mode = a.mode !== "normal" && MODE_INFO[a.mode];
      return T(`Create ${kind} #${channelSlug(a.name)}${typeof a.cat === "string" ? " in category " + cat(a.cat) : ""}${mode ? ` · ${mode.choice.toLowerCase()}` : ""}${g.prot ? (a.ai === "members" ? " · AI + users (bots can read it)" : " · user only (no bot can read it)") : ""}`);
    }
    case "rename-channel": return T(`Rename ${ch(a.id)} to #${channelSlug(a.name)}`);
    case "topic": return T(clean(a.topic, 200) ? `Set the topic of ${ch(a.id)} to ${quoted(clean(a.topic, 200))}` : `Clear the topic of ${ch(a.id)}`);
    case "delete-channel": return T(`Delete ${ch(a.id)} for everyone`, true);
    case "order": return T(`Reorder the channels: ${(Array.isArray(a.ids) ? a.ids : []).filter((id) => s.channels.has(id) || made.ch.has(id)).slice(0, 8).map(ch).join(", ")}${Array.isArray(a.ids) && a.ids.length > 8 ? ", …" : ""}`);
    case "channel-category": return T(typeof a.cat === "string" ? `Move ${ch(a.id)} to category ${cat(a.cat)}` : `Move ${ch(a.id)} out of its category`);
    case "channel-mode": return T(`Make ${ch(a.id)} ${((MODE_INFO[a.mode] || MODE_INFO.normal).label || a.mode).toLowerCase()}`);
    case "channel-settings": return T(`Set ${ch(a.id)}: ${baChanWords(a, role) || "no change"}`, "ai" in a);
    case "channel-perms": {
      const t = a.t === "r" ? role(a.tid) : who(a.tid);
      return T(!a.a && !a.d ? `In ${ch(a.id)}: ${t} back to the default permissions` : `In ${ch(a.id)}, ${t}:${a.a ? " allow " + bits(a.a) : ""}${a.a && a.d ? " ·" : ""}${a.d ? " deny " + bits(a.d) : ""}`);
    }
    case "category": made.cat.set(a.id, catName(a.name)); return T(`Create category ${catName(a.name)}`);
    case "rename-category": return T(`Rename category ${cat(a.id)} to ${catName(a.name)}`);
    case "delete-category": return T(`Delete category ${cat(a.id)} (its channels stay, without a category)`, true);
    case "category-order": return T("Reorder the categories");
    case "role": {
      const old = g.roles.get(a.rid), nr = normRole(a.rid, a, old), wide = [["nickSame", "the same"], ["nickHigher", "a higher"]].filter(([k]) => nr[k] !== !!(old && old[k])); // (whom it may rename: Manage nicknames' reach)
      if (!old) { made.role.set(a.rid, nr.name); return T(`Create role ${nr.name}${nr.color ? " (colour " + nr.color + ")" : ""} with ${permNamesOf(nr.perms).join(", ") || "no permissions"}${wide.map(([, t]) => `, renames people with ${t} top role too`).join("")}`, !!(nr.perms & BA_STRONG)); }
      const p = [], add = nr.perms & ~old.perms, del = old.perms & ~nr.perms;
      if (a.rid !== "everyone" && nr.name !== old.name) p.push("rename to " + nr.name);
      if (a.rid !== "everyone" && nr.color !== old.color) p.push(nr.color ? "colour " + nr.color : "no colour");
      if (add) p.push("add " + permNamesOf(add).join(", "));
      if (del) p.push("remove " + permNamesOf(del).join(", "));
      if (a.rid !== "everyone" && nr.hoist !== !!old.hoist) p.push(nr.hoist ? "show its members separately" : "don't show its members separately");
      if (a.rid !== "everyone" && nr.mentionable !== !!old.mentionable) p.push(nr.mentionable ? "anyone may @mention it" : "not @mentionable");
      for (const [k, t] of wide) p.push(`${nr[k] ? "may also" : "may no longer"} rename people with ${t} top role`);
      return T(`Change role ${role(a.rid)}: ${p.join(", ") || "no change"}`, !!(add & BA_STRONG));
    }
    case "role-delete": return T(`Delete role ${role(a.rid)}`, true);
    case "role-order": return T(`Reorder the roles (top first): ${(Array.isArray(a.ids) ? a.ids : []).map(role).join(", ")}`);
    case "member-roles": {
      const before = new Set(g.memberRoles.get(a.uid) || []), after = new Set(Array.isArray(a.roles) ? a.roles : []);
      const add = [...after].filter((r) => !before.has(r)), del = [...before].filter((r) => !after.has(r)).map(role);
      return T(`${who(a.uid)}: ${[add.length && "give " + add.map(role).join(", "), del.length && "take away " + del.join(", ")].filter(Boolean).join(" · ") || "no role change"}`, add.some((r) => ((g.roles.get(r) || {}).perms & BA_STRONG) !== 0));
    }
    case "timeout": return T(a.dur ? `Time out ${who(a.uid)} for ${fmtTtl(Math.round(a.dur / 1000))}${why}` : `Lift ${who(a.uid)}'s timeout`, !!a.dur);
    case "kick": return T(`Kick ${who(a.uid)}${why}${g.prot ? " · the server key changes" : ""}`, true);
    case "ban": return T(`Ban ${who(a.uid)}${why}${g.prot ? " · the server key changes" : ""}`, true);
    case "unban": return T(`Unban ${who(a.uid)}`);
    case "invite": return T(`Create an invite: ${a.exp ? "works for " + fmtTtl(a.exp) : "never expires"} · ${a.max ? "up to " + a.max + (a.max === 1 ? " person" : " people") : "no use limit"}${a.ch ? " · opens " + ch(a.ch) : ""}. The bot gets the link.`);
    case "invite-revoke": { const inv = g.invites.get(a.id); return T(`Revoke ${inv && inv.by ? who(inv.by) + "'s" : "an"} invite${inv && inv.exp ? " (expires " + fmtDate(dateMs(inv.exp)) + ")" : ""}`); }
    case "nick": return T(clean(a.nick, 32) ? `Change ${who(a.uid)}'s nickname to ${quoted(clean(a.nick, 32))}` : `Reset ${who(a.uid)}'s nickname`);
    case "role-pick": return T(`Set the role picker: ${(Array.isArray(a.groups) ? a.groups : []).map((x) => `${clean(x && x.name, 40) || "Roles"}${x && x.one ? " (pick one)" : ""}: ${(x && Array.isArray(x.roles) ? x.roles : []).map(role).join(", ")}`).join(" · ") || "no groups (turns it off)"}`);
    case "rename-server": return T(`Rename the server to ${quoted(clean(a.name, 60))}`);
    case "server-profile": return T(baText(a.desc, 1000) ? "Set the server description" : "Clear the server description", false, baText(a.desc, 1000));
    case "server-setting":
      if (a.key === "edithist") return T(a.value === "on" ? "Turn edit history ON. " + EH_WARN : "Turn edit history off (earlier versions are hidden again)", a.value === "on");
      if (a.key === "viewonce") return T(a.value === "on" ? `Turn view-once mode on: messages disappear ${fmtTtl(a.grace || 30)} after everyone has seen them, at the latest after ${fmtTtl(a.max || 86400)}` : "Turn view-once mode off", a.value === "on");
      if (a.key === "receipts") return T(a.value === "read" ? "Read receipts: also show who read a message" : "Read receipts: only show that a message was delivered");
      return T(`Server setting ${clean(a.key, 30)}`);
    case "welcome": return T(a.on ? `Turn on the welcome screen${baText(a.rules, 2000) ? " with rules" : ""}${Array.isArray(a.roles) && a.roles.length ? " · self-assignable roles: " + a.roles.map(role).join(", ") : ""}` : "Turn off the welcome screen", false, a.on ? baText(a.rules, 2000) : "");
    default: return T(clean(a.k, 30));
  }
}
// what a step would replace, as it is now, in a few words ("" when that adds nothing, or isn't mine to see)
function baIsNow(s, a) {
  const g = s.g, c = s.channels.get(a.id), x = chanOf(g, a.id) || {}, q = (v, max) => (clean(v, max) ? quoted(clean(v, max)) : ""), role = (rid) => (g.roles.get(rid) || { name: "a deleted role" }).name;
  if (BOT_MGMT[a.k] === "channels" && (!c || !canSee(s, a.id))) return "";
  switch (a.k) {
    case "topic": return q(c.topic, 200) || "no topic";
    case "channel-category": return catOf(s, a.id) ? s.cats.get(catOf(s, a.id)).name : "no category";
    case "channel-mode": return MODE_INFO[channelMode(s, a.id)].label.toLowerCase();
    case "channel-settings": {
      if ("ai" in a && chanAi(s, a.id) === "open") return "";
      const now = { slow: x.slow || 0, ttl: x.ttl || 0, ann: !!x.ann, ai: chanAi(s, a.id), aiHelper: !!x.aiHelper, issues: !!x.issues, issueTriage: x.issueTriage || null, minRole: x.minRole || null };
      return baChanWords(Object.fromEntries(Object.entries(now).filter(([k]) => k in a)), role);
    }
    case "channel-perms": {
      const [al, de] = (x.ow && (a.t === "r" ? x.ow.r : x.ow.m).get(a.tid)) || [0, 0], bits = (v) => OW_INFO.filter(([b]) => v & b).map(([, l]) => l).join(", ");
      return [al && "allow " + bits(al), de && "deny " + bits(de)].filter(Boolean).join(" · ") || "the default permissions";
    }
    case "member-roles": return (g.memberRoles.get(a.uid) || []).map(role).join(", ") || "no roles";
    case "nick": return q(g.nicks.get(a.uid), 32) || "no nickname";
    case "rename-server": return q(s.name, 60);
    case "server-profile": return q(g.profile.desc, 200) || "no description";
    case "welcome": return g.welcome.on ? "on" : "off";
    default: return "";
  }
}
// (odd: a step with something in it that can't be put in words. It says so, the page and the other requests stay as they are, and
// nobody can approve it: baNever)
const baSteps = (s, acts) => { const made = baMade(); return (Array.isArray(acts) ? acts : []).map((a) => { try { return baStep(s, a, made); } catch { return { text: "Something that Hive can't show", danger: true, says: "", odd: true }; } }); };
const baLine = (acts, steps) => steps.map((x, i) => (acts[i].k === "member-roles" ? x.text : x.text.charAt(0).toLowerCase() + x.text.slice(1)) + (x.says ? `: ${quoted(clean(x.says, 200))}` : "")).join("; "); // (those start with someone's name)
// The words of a request that is over are those from when it was made (said, kept as it is applied): on the server as it is now
// "Create role Helper" would read "Change role Helper: no change", once somebody approved it
export const baKeep = (s, id) => { const p = s.g.props.get(id); if (p) p.said = baSteps(s, p.acts); };
const baWords = (s, p) => (propState(p, baNow()) !== "pending" && p.said) || baSteps(s, p.acts);
// why nobody can approve it, whatever their permissions ("" when somebody can)
function baNever(s, p) {
  if (baSteps(s, p.acts).some((x) => x.odd)) return "Hive can't show part of it, so nobody can know what it would do.";
  const self = propSelfWhy(s.g, p.by, p.acts); // never more rights for the bot, also when its request looked harmless when it was made
  return self ? `It would give the bot itself more: ${self}. A bot never gets more rights through an approval.` : "";
}
// the audit log's lines (describeMeta)
export function baDesc(s, m) {
  if (m.k === "bot-proposal") return "asked for approval: " + baLine(m.acts, baSteps(s, m.acts)) + (typeof m.why === "string" && m.why ? ` (${quoted(clean(m.why, PROP_WHY))})` : "");
  const p = s.g.props.get(m.ref), what = p ? baLine(p.acts, p.said || baSteps(s, p.acts)) : "a request", bot = p ? nameOf(s, p.by) : "a bot";
  if (m.w === 1) return "withdrew its request: " + what;
  return `${m.ok ? "approved" : "rejected"} ${bot}'s request: ${what}` + (typeof m.note === "string" && m.note ? ` (${clean(m.note, PROP_WHY)})` : "");
}
// the event this app posts for a step (only the fields the rules allow; a timeout counted from now)
function baEvent(a, dry = false) {
  if (a.k === "timeout") return { k: "timeout", uid: a.uid, until: a.dur ? Date.now() + CLOCK.off + a.dur : 0, ...(a.reason ? { reason: clean(a.reason, 200) } : {}) };
  if (a.k === "invite" && dry) return { k: "invite", id: "0".repeat(64), i: "A".repeat(43), g: "A".repeat(43), exp: a.exp ? Date.now() + a.exp * 1000 : null, max: a.max || null };
  const ev = { k: a.k };
  for (const f of PROP_FIELDS[a.k] || []) if (f in a) ev[f] = a[f];
  return ev;
}
// would the replay take this event from me now? null, or why not (the same authorize every app runs)
function baDry(s, ev) {
  const g = s.g, keep = g.now;
  const e = { id: s.metaApplied + 0.5, at: new Date(Date.now() + CLOCK.off).toISOString(), m: { ...ev, s: s.me }, ver: { ok: true, uid: s.me }, ep: g.prot ? g.epoch : 0, srv: g.prot ? g.prot.pid : null };
  g.now = Date.now();
  try { return authorize(s, e, s.me); } finally { if (keep === undefined) delete g.now; else g.now = keep; }
}
// every step against the state now; a step about something an earlier step creates is only checked when it runs
function baDryAll(s, p) {
  const made = new Set();
  for (const a of p.acts.slice(baRan(s, p).done)) {
    const refs = [a.id, a.rid, a.tid, a.cat].filter((x) => typeof x === "string");
    if (!refs.some((x) => made.has(x))) { const w = baDry(s, baEvent(a, true)); if (w) return w; }
    for (const x of [a.k === "channel" || a.k === "category" ? a.id : null, a.k === "role" ? a.rid : null]) if (x) made.add(x);
  }
  return null;
}
// what became of a request that someone still has on their screen, as of right now: "" while it waits, else "Alice turned it down
// a moment ago"
function baLate(s, p) {
  const now = s.g.props.get(p.id), state = now ? propState(now, baNow()) : "gone", d = now && now.done, at = d ? baMyTime(d.at) : 0;
  const who = d && (d.by === s.me ? "You" : otherName(d.by, baName(s, d.by))), when = Date.now() - at < 120e3 ? "a moment ago" : fmtAgo(at);
  return state === "pending" ? "" : state === "gone" ? "This request isn't there any more" : state === "expired" ? "It expired: nobody decided in 7 days"
    : `${who} ${{ approved: "approved it", rejected: "turned it down", withdrawn: "took it back" }[state]} ${when}`;
}
// how far my Approve of a request got: how many steps are done, the rows they posted, what else there is to say
const baKey = (s, p) => s.id + "|" + p.id;
const baRan = (s, p) => BA.ran.get(baKey(s, p)) || { done: 0, rows: [], note: "" };
// Approve: each step as me (sendGov waits until the replay took it), then the decision with the steps' row ids. Others may decide
// at the same time, also between two steps: a request that doesn't wait any more gets nothing done. If the decision can't be sent
// (no connection), the request still waits, and the next Approve goes on where this one stopped (baRan).
// Gives back null, or what to look at: {title, text, half: it wasn't me who decided}
async function baApprove(s, p) {
  const never = baNever(s, p);
  if (never) throw quietError("This can't be approved. " + never);
  const ran = baRan(s, p), rows = ran.rows, n = p.acts.length;
  let stop = "", late = baLate(s, p);
  if (late) throw quietError(late);
  BA.ran.set(baKey(s, p), ran);
  for (const a of p.acts.slice(ran.done)) {
    try {
      if (a.k === "invite") { const out = {}; await createInvite(s, a.exp, a.max, a.ch && s.channels.has(a.ch) ? a.ch : null, out); if (out.row) rows.push(Number(out.row.id)); }
      else if (a.k === "invite-revoke") { const inv = s.g.invites.get(a.id); if (!inv) throw quietError("that invite is gone"); await revokeInvite(s, inv); }
      else {
        const row = await sendGov(s, baEvent(a));
        rows.push(Number(row.id));
        if (a.k === "ban" && s.g.prot) ran.note += banInvNote(await banRevokeInvites(s));
        if ((a.k === "kick" || a.k === "ban") && s.g.prot) { try { await rotateKey(s); } catch (e) { console.error(e); ran.note += ` The server key didn't change (${e.message}): Server settings → Overview → Reset server key.`; } }
        if (a.k === "channel-settings" && "ai" in a) ckSoon(s, 300); // a new channel key for the new AI mode (AI modes)
      }
    } catch (e) { stop = e.refusal ? refusalText(e.refusal) : e.message || String(e); break; }
    ran.done++;
    late = baLate(s, p);
    if (late) break;
  }
  const { done, note } = ran;
  if (stop && !done && !rows.length) throw quietError(baLate(s, p) || stop); // nothing happened: it stays pending
  const failed = stop ? `Partly applied: step ${done + 1} of ${n} failed (${stop}).` : "";
  if (!late && !(late = baLate(s, p))) {
    try { await sendGov(s, { k: "bot-proposal-done", ref: p.id, ok: true, rows, ...(failed ? { note: failed.slice(0, PROP_WHY) } : {}) }); }
    catch (e) { late = baLate(s, p); if (!late) throw e; } // (someone decided just before it came in)
  }
  if (late) return { half: true, title: "Someone decided while you approved it", text: `${late}. ${failed || `Already done by then, and it stays: ${done === n ? "all of it" : done === 1 ? `step 1 of ${n}` : `steps 1 to ${done} of ${n}`}.`}${note}` };
  return failed || note ? { title: "Approved, but look at this", text: (failed || "Approved and applied.") + note } : null;
}
async function baReject(s, p) {
  await ask({ title: `Reject ${baName(s, p.by)}'s request?`, hint: "The bot sees that it was rejected, and your note.", placeholder: "Note for the bot (optional)", ok: "Reject", max: PROP_WHY, danger: true,
    run: async (v) => { const late = baLate(s, p); if (late) throw quietError(late); return sendGov(s, { k: "bot-proposal-done", ref: p.id, ok: false, ...(clean(v, PROP_WHY) ? { note: clean(v, PROP_WHY) } : {}) }); }, fb: { busy: "Rejecting…", done: "Rejected", fail: "Not rejected" } });
}
const baAgo = (ms) => { const d = Math.round((ms - baNow()) / 3600e3); return d >= 48 ? `in ${Math.round(d / 24)} days` : d >= 1 ? `in ${d} hours` : "within the hour"; };
// ---- the page
const BA = { ids: "", at: 0, said: null, past: {}, ran: new Map() }; // ids, at: which requests wait, and since when the list looks like this; said: {s, title, text}: what an approval left to look at; past: how much of the history was there; ran: baRan
const BA_WAIT = 700;
const BA_STATE = { pending: ["Waiting", "warn"], approved: ["Approved", "ok"], rejected: ["Rejected", "bad"], withdrawn: ["Withdrawn", ""], expired: ["Expired", ""] };
const BA_ICON = { channel: "hash", "delete-channel": "trash", "channel-category": "folder", "channel-mode": "bell", "channel-settings": "gear", "channel-perms": "shield", category: "folder", "delete-category": "trash", order: "list", "category-order": "list", "role-order": "list",
  role: "tag", "role-delete": "trash", "member-roles": "tag", "role-pick": "tag", timeout: "timer", kick: "user-x", ban: "hammer", unban: "user-plus", invite: "link", "invite-revoke": "link", "server-setting": "gear", welcome: "hand" };
const baMyTime = (ms) => ms - CLOCK.off; // (a request's times are the database's)
const baName = (s, uid) => dispName(s, uid, nameOf(s, uid));
const baFace = (s, uid) => faceBy(s, uid, baName(s, uid));
const baAgain = (s) => { if (SD.s === s && SD.tab === "approvals") renderServerSettings(); };
// for each step the other channel that one would take for the one it makes or renames, in words ("" when there is none), as the steps before it leave the names
function baTwins(s, acts, steps) {
  const names = new Map([...s.channels.values()].map((c) => [c.id, { id: c.id, name: c.name }]));
  return steps.map((x, i) => {
    const a = acts[i];
    if (a.k === "delete-channel") names.delete(a.id);
    if (x.odd || a.k !== (names.has(a.id) ? "rename-channel" : "channel")) return "";
    const name = channelSlug(a.name);
    names.set(a.id, { id: a.id, name });
    return chanTwin(names.values(), name, a.id);
  });
}
// the steps as rows, in the order they run. now: what each one would replace, and names that are easy to mix up
const baRows = (s, acts, { now = false, steps = baSteps(s, acts), twins = now ? baTwins(s, acts, steps) : [] } = {}) => steps.map((x, i, all) => {
  const is = now && !x.odd && baIsNow(s, acts[i]), more = [x.says && mkEl("span", { class: "ba-says", text: x.says }), twins[i] && mkEl("span", { class: "ba-twin" }, icon("warn"), " " + twins[i]), is && mkEl("span", { text: "Now: " + is })].filter(Boolean);
  return fmRow({ icon: BA_ICON[acts[i].k] || "edit", title: mkEl("span", { text: (all.length > 1 ? `${i + 1}. ` : "") + x.text }), badge: x.danger && plCareful(), desc: more.length > 0 && more, cls: "ba-step" });
});
async function baYes(s, p, btn) {
  if (Date.now() - BA.at < BA_WAIT) return;
  if (baSteps(s, p.acts).some((x) => x.danger) && !(await confirmBox({ title: `Approve ${baName(s, p.by)}'s request?`, text: "This happens as you, with your permissions.", ok: "Approve", icon: "shield", danger: true, size: "md", extra: () => mkEl("div", { class: "fm-card" }, baRows(s, p.acts)) }))) return;
  const late = baLate(s, p); // (while the question was open: its card is gone by now, so this isn't said there)
  if (late) { toast(`${late}. Nothing was done now.`, { ms: 5000 }); return void baAgain(s); }
  let look = null;
  if (await withFeedback(btn, async () => { look = await baApprove(s, p); return look && look.half ? false : "Approved"; }, { busy: "Applying…", fail: "Not approved" }) && !look) toast("Approved and applied");
  if (look) BA.said = { s, ...look };
  baAgain(s);
}
async function baNo(s, p) { await baReject(s, p); baAgain(s); }
// a request that waits: who asks, why, what would change, and the two answers
function baCard(s, p) {
  const bot = baName(s, p.by), why = baDecideWhy(s, p), never = why ? "" : baNever(s, p), dry = why || never ? null : baDryAll(s, p), no = !why && fmBtn({ label: "Reject…", run: () => { baNo(s, p); } });
  const yes = fmBtn({ label: "Approve", primary: true, fbKey: "ba-" + p.id, fb: false, run: (e, b) => baYes(s, p, b) }), left = BA.at + BA_WAIT - Date.now();
  if (left > 0) { yes.classList.add("ba-wait"); setTimeout(() => yes.classList.remove("ba-wait"), left); }
  return mkEl("section", { class: "fm-card ba-card", "data-prop": String(p.id), "aria-label": `${bot} asks` },
    lsList({ plain: true, rows: [{ title: mkEl("span", { text: bot }), pic: baFace(s, p.by), sub: `Asked ${whenText(baMyTime(p.at))} · expires ${baAgo(p.at + PROP_TTL)}`, body: p.why && mkEl("p", { class: "ba-why" }, plSays(p.why)),
      menu: () => [{ label: "What it may ask for", icon: "bot", run: () => srvGo("bots", p.by) }, { label: "View profile", icon: "user", run: () => openProfile(s, p.by, nameOf(s, p.by)) }] }] }),
    baRows(s, p.acts, { now: true }),
    why ? fmRow({ icon: "lock", title: why, cls: "ba-end" })
      : never ? fmRow({ icon: "lock", title: "This can't be approved", desc: never, ctl: no, cls: "ba-end" })
        : dry ? fmRow({ icon: "lock", title: "Approving would fail now", desc: refusalText(dry).replace(/^./, (x) => x.toUpperCase()) + ".", ctl: no, cls: "ba-end" })
          : mkEl("div", { class: "ba-end" }, mkEl("span", { class: "fm-d", text: "It happens as you, with your permissions." }), fmBtns(no, yes)));
}
// what became of one: "Approved by Alice" ...
const baEnded = (s, p) => (!p.done ? "Nobody decided in 7 days" : p.done.w ? "The bot took it back" : `${p.done.ok ? "Approved" : "Rejected"} by ${nameOf(s, p.done.by)}`);
export function srvApprovalsSub(s, id) {
  const p = baAll(s).find((x) => String(x.id) === id);
  return p && (propState(p, baNow()) === "pending" || iCan(s, P.VIEW_AUDIT_LOG)) ? { label: `Request from ${baName(s, p.by)}`, lead: `Asked ${whenText(baMyTime(p.at))}`, pic: () => baFace(s, p.by) } : null;
}
function baPage(s, p) {
  const [state, tone] = BA_STATE[propState(p, baNow())], d = p.done;
  return [fmGroup({ title: "What it asked for", badge: { text: state, tone } }, baRows(s, p.acts, { steps: baWords(s, p) })), p.why && fmNote({ icon: "bot", text: plSays(p.why) }),
    fmGroup({ title: "What became of it" }, fmRow({ title: baEnded(s, p), value: d ? whenText(baMyTime(d.at)) : "", desc: d && d.note ? mkEl("span", { text: d.note }) : null })),
    fmGroup({}, fmRow({ icon: "bot", title: "What this bot may ask for", go: () => srvGo("bots", p.by) }))].filter(Boolean);
}
// everything that isn't waiting any more, newest first, a heading per day
function baPast(s, now) {
  const g = s.g, list = baAll(s).filter((p) => propState(p, now) !== "pending").map((p) => ({ at: baMyTime(p.done ? p.done.at : p.at + PROP_TTL), p }));
  for (const a of g.audit) if (a.actor && BOT_MGMT[a.k] && isBotIn(g, a.actor)) list.push({ at: Date.parse(a.at) || 0, a });
  const row = ({ at, p, a }) => {
    const when = fmtTime(new Date(at));
    if (a) return { pic: baFace(s, a.actor), title: mkEl("span", { text: a.desc.replace(/ · applied directly by the bot.*$/, "").replace(/^./, (x) => x.toUpperCase()) }), badges: [{ text: "Applied directly", tone: "warn" }], sub: `${baName(s, a.actor)} did this without approval`, when };
    const steps = baWords(s, p), [state, tone] = BA_STATE[propState(p, now)], id = String(p.id);
    return { pic: baFace(s, p.by), title: mkEl("span", { text: steps[0].text + (steps.length > 1 ? ` (and ${steps.length - 1} more)` : "") }), badges: [{ text: state, tone }], sub: baEnded(s, p) + (p.done && p.done.note ? ` · ${quoted(p.done.note)}` : ""), when, page: id, run: () => srvGo("approvals", id) };
  };
  return lsLong({ label: "History", cls: "ba-past", seen: BA.past, items: list.sort((x, y) => y.at - x.at), row, group: (x) => dayText(dayValue(new Date(x.at))), empty: { small: true, icon: "history", title: "Nothing yet", text: "What was approved, rejected or done by a bot shows here." } });
}
export function srvApprovals(s, el, sub) {
  const now = baNow(), open = sub && baAll(s).find((x) => String(x.id) === sub);
  const wait = baPending(s).reverse().sort((a, b) => !!baDecideWhy(s, a) - !!baDecideWhy(s, b)), ids = wait.map((p) => p.id).join(); // (mine to decide first, then newest first)
  if (ids !== BA.ids) { BA.ids = ids; BA.at = Date.now(); } // (the list moved: a click on Approve now may be meant for another request)
  if (open) return el.append(...(propState(open, now) === "pending" ? [baCard(s, open)] : baPage(s, open)));
  const direct = aiBots(s).filter((r) => { const c = botCfgOf(s, r.uid); return c && c.on && c.direct && botAsks(c); }), said = BA.said && BA.said.s === s && BA.said;
  return el.append(...[
    said && fmNote({ tone: "warn", title: said.title, text: said.text, act: { label: "Got it", run: () => { BA.said = null; baAgain(s); } } }),
    direct.length > 0 && fmNote({ tone: "warn", title: `${direct.map((r) => baName(s, r.uid)).join(" and ")} ${direct.length === 1 ? "changes" : "change"} things without approval`, text: "That happens at once, as far as its own roles allow, and only shows in the history below.", act: { label: "See its settings", run: () => srvGo("bots", direct[0].uid) } }),
    fmGroup({ title: "Waiting for approval", badge: wait.length > 0 && String(wait.length), bare: true },
      wait.length ? mkEl("div", { class: "ba-list" }, wait.map((p) => baCard(s, p))) : lsEmpty({ icon: "check", title: "Nothing is waiting", text: "When a bot asks to change something in this server, it shows here.", act: { label: "What bots may ask for", icon: "bot", primary: true, run: () => srvGo("bots") } })),
    fmGroup({ title: "History", bare: iCan(s, P.VIEW_AUDIT_LOG) }, iCan(s, P.VIEW_AUDIT_LOG) ? baPast(s, now) : fmRow({ icon: "lock", title: "You need View audit log for this", desc: "It shows what was approved, rejected and done by bots before." })),
    fmMore({ label: "How this works", icon: "info" }, fmPoints([
      { icon: "bot", title: "Bots can't change this server by themselves", text: "When one (like Claude, through Hive's MCP server) wants to change channels, categories, roles, nicknames or the server's settings, time out, kick or ban someone, or make an invite, its request waits here." },
      { icon: "shield", title: "Approving does it as you", text: "Your Hive posts each step, signed by you, with your permissions. So deciding takes the permission that every step needs: Manage channels, Manage roles, Kick, Ban or Timeout members, Manage nicknames, Manage server or Create invite." },
      { icon: "lock", title: "A bot never gets more rights this way", text: "A request that would give the bot itself more can't be approved." },
      { icon: "clock", title: "Requests expire after 7 days", text: "The bot sees what became of its request, and your note when you reject it." }]),
    fmRow({ icon: "bot", title: "What bots may ask for", desc: "Bots → the bot → Management (risky).", go: () => srvGo("bots") }))].filter(Boolean));
}
// the pending count on the server name (approvers only); renderSide and govChanged call it
export function baBadge(s) {
  const btn = $("serverMenu");
  if (!btn) return;
  let b = btn.querySelector(".ba-badge");
  const n = s && !S.home ? baCount(s) : 0;
  if (!n) { if (b) b.remove(); return; }
  if (!b) { b = mkEl("span", { class: "ba-badge" }); btn.querySelector(".chev") ? btn.querySelector(".chev").before(b) : btn.append(b); }
  b.textContent = n > 9 ? "9+" : String(n);
  b.title = `${n} bot request${n === 1 ? "" : "s"} waiting for your approval (Server settings → Bot approvals)`;
}
if (DEMO) window.hiveApprovals = { // demo hooks: a tab that marked itself as a bot proposes, withdraws and posts directly like the MCP server does
  beBot: (s = cur()) => sendGov(s, { k: "bot-mark", uid: s.me, on: true }),
  propose: (acts, why = "", s = cur()) => sendGov(s, { k: "bot-proposal", acts, ...(why ? { why } : {}) }),
  withdraw: (ref, s = cur()) => sendGov(s, { k: "bot-proposal-done", ref, ok: false, w: 1 }),
  direct: (ev, s = cur()) => sendGov(s, ev),
  list: (s = cur()) => baAll(s).map((p) => ({ ...p, state: propState(p, baNow()), steps: baWords(s, p).map((x) => x.text) })),
  count: (s = cur()) => baCount(s), dry: (p, s = cur()) => baDryAll(s, p), approve: (ref, s = cur()) => baApprove(s, s.g.props.get(ref)),
};

if (DEMO) window.hiveBots = { BOT_ABL, BOT_CMD, botCfgWhy, botCfgNorm, botWhy, botCmdWhy, botWordOf, botEvent, botDefaults, botSlash, botCmdMissing, botSummary, BD, sendGov: (...a) => sendGov(...a) };
