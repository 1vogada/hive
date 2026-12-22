import { clean } from "../shared/basics.js";
import { isBotIn, P, permsIn } from "../shared/governance.js";
import { normRole } from "../shared/gov-rules.js";
import { EH_WARN } from "../shared/messages.js";
import {
  BOT_ABL, BOT_CMD, BOT_MGMT, botCfgNorm, botCfgWhy, botCmdWhy, botWhy, botWordOf, PROP_FIELDS, PROP_TTL, PROP_WHY,
  propNeed, propSelfWhy, propState,
} from "../shared/bots.js";
import { $, DEMO } from "../core/constants.js";
import { channelSlug } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { refusalText, sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { catName } from "../server/lifecycle.js";
import { authorize, iCan, PERM_INFO } from "../server/governance.js";
import { OW_INFO } from "../server/gov-apply.js";
import { nameOf } from "../server/rekey.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { rotateKey } from "../protected/wraps.js";
import { banInvNote, banRevokeInvites, createInvite, revokeInvite } from "../protected/invites.js";
import { quietError } from "../server/role-picker.js";
import {
  fmtDate, memberAvatar, openServerSettings, renderServerSettings, SD, srvCard,
} from "../server/settings-dialog.js";
import { ckSoon } from "../channels/keys.js";
import { aiBots } from "../server/ai-modes.js";
import { botCfgOf, botCmdMissing, botDefaults, botEvent, botSlash, botSummary } from "./settings.js";
import { BD } from "./settings-page.js";
import { dispName } from "../people/profiles.js";
import { cur } from "../render/render.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { MODE_INFO } from "../channels/notify-types.js";
import { fmtTtl } from "../features/disappearing.js";

// ---------- bot approvals: what bots ask to change, approved or rejected by a person ----------
// Server settings → Bot approvals (srvApprovals; docs/bot-approvals.md). The rules (bot-proposal, bot-proposal-done, the
// bypass) are in src/shared/bots.js with the bot settings rules (the MCP server runs them too). Here: the page, the plain-words preview of each
// step (baStep), approving (baApprove: this app posts the steps itself, signed by me, then the decision), rejecting,
// the pending count on the server name and in the server menu, and the audit log's lines.
// Pending: everyone who sees the page; Approve / Reject only with every permission the steps need (else greyed, with
// why). History (decided, expired, and what bots did directly with "Apply without approval"): View audit log.
const BA_ANY = P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.KICK | P.BAN | P.TIMEOUT | P.MANAGE_SERVER | P.MANAGE_NICKNAMES;
const baNow = () => Date.now() + CLOCK.off; // proposals expire by the database's clock (their row's time)
const baAll = (s) => (s && s.g && s.g.props ? [...s.g.props.values()] : []);
const baPending = (s) => { const now = baNow(); return baAll(s).filter((p) => propState(p, now) === "pending"); };
const permNamesOf = (bits) => PERM_INFO.filter(([k]) => bits & P[k]).map(([, n]) => n);
// may I approve / reject it? null, or why not (for the greyed buttons)
function baDecideWhy(s, p) {
  if (isBotIn(s.g, s.me)) return "Bots can't approve or reject.";
  const need = propNeed(p.acts), have = permsIn(s.g, s.me, null, Date.now());
  return (have & need) === need ? null : `You need ${permNamesOf(need & ~have).join(" and ")} to approve or reject this.`;
}
menuAdd("server", "main", { id: "approvals", name: "Bot approvals", short: "Bots", icon: "bot", at: 30, make: ({ s }) => baCount(s) > 0 && { hint: "A bot asks to do something", badge: baCount(s), run: () => openServerSettings(s, "approvals") } });
export const baCount = (s) => (s && !s.dm && s.g && s.g.secured ? baPending(s).filter((p) => !baDecideWhy(s, p)).length : 0);
export const baShow = (s) => !s.dm && s.g.secured && (iCan(s, P.VIEW_AUDIT_LOG) || (permsIn(s.g, s.me, null, Date.now()) & BA_ANY) !== 0 || baPending(s).length > 0);
// one step in plain words: {text, danger}. made: names of channels / roles / categories earlier steps create
function baStep(s, a, made = {}) {
  const g = s.g, ch = (id) => (made[id] ? "#" + made[id] : s.channels.get(id) ? "#" + s.channels.get(id).name : "a deleted channel");
  const cat = (id) => (made[id] || (s.cats.get(id) ? s.cats.get(id).name : "a deleted category"));
  const role = (rid) => (rid === "everyone" ? "@everyone" : made[rid] || (g.roles.get(rid) ? g.roles.get(rid).name : "a deleted role"));
  const who = (uid) => nameOf(s, uid), why = a.reason ? ` (reason: ${clean(a.reason, 200)})` : "", T = (text, danger = false) => ({ text, danger });
  const bits = (x) => OW_INFO.filter(([b]) => x & b).map(([, l]) => l).join(", ");
  switch (a.k) {
    case "channel": {
      made[a.id] = channelSlug(a.name);
      const kind = a.ann ? "announcement channel" : ["forum", "media", "voice", "stage"].includes(a.type) ? a.type + " channel" : "channel";
      return T(`Create ${kind} #${channelSlug(a.name)}${typeof a.cat === "string" ? " in category " + cat(a.cat) : ""}${g.prot ? (a.ai === "members" ? " · AI + users (bots can read it)" : " · user only (no bot can read it)") : ""}`);
    }
    case "rename-channel": return T(`Rename ${ch(a.id)} to #${channelSlug(a.name)}`);
    case "topic": return T(clean(a.topic, 200) ? `Set the topic of ${ch(a.id)} to “${clean(a.topic, 200)}”` : `Clear the topic of ${ch(a.id)}`);
    case "delete-channel": return T(`Delete ${ch(a.id)} for everyone`, true);
    case "order": return T(`Reorder the channels: ${(Array.isArray(a.ids) ? a.ids : []).filter((id) => s.channels.has(id) || made[id]).slice(0, 8).map(ch).join(", ")}${Array.isArray(a.ids) && a.ids.length > 8 ? ", …" : ""}`);
    case "channel-category": return T(typeof a.cat === "string" ? `Move ${ch(a.id)} to category ${cat(a.cat)}` : `Move ${ch(a.id)} out of its category`);
    case "channel-mode": return T(`Make ${ch(a.id)} ${((MODE_INFO[a.mode] || MODE_INFO.normal).label || a.mode).toLowerCase()}`);
    case "channel-settings": {
      const p = [];
      if ("slow" in a) p.push(a.slow ? `slowmode ${fmtSlow(a.slow)}` : "slowmode off");
      if ("ttl" in a) p.push(a.ttl ? `disappearing messages ${fmtTtl(a.ttl)}` : "disappearing messages off");
      if ("ann" in a) p.push(a.ann ? "an announcement channel" : "a normal text channel");
      if ("ai" in a) p.push(a.ai === "members" ? "AI + users (bots can read new messages)" : "user only (no bot can read it)");
      if ("aiHelper" in a) p.push(a.aiHelper ? "AI helper allowed" : "AI helper off");
      if ("issues" in a) p.push(a.issues ? "issue mode on" : "issue mode off");
      if ("issueTriage" in a) p.push(a.issueTriage === "everyone" ? "everyone may set issue statuses" : "only Manage messages sets issue statuses");
      if ("minRole" in a) p.push(a.minRole ? "only " + role(a.minRole) + " and above see it" : "no minimum role");
      return T(`Set ${ch(a.id)}: ${p.join(", ") || "no change"}`, "ai" in a);
    }
    case "channel-perms": {
      const t = a.t === "r" ? role(a.tid) : who(a.tid);
      return T(!a.a && !a.d ? `In ${ch(a.id)}: ${t} back to the default permissions` : `In ${ch(a.id)}, ${t}:${a.a ? " allow " + bits(a.a) : ""}${a.a && a.d ? " ·" : ""}${a.d ? " deny " + bits(a.d) : ""}`);
    }
    case "category": made[a.id] = catName(a.name); return T(`Create category ${catName(a.name)}`);
    case "rename-category": return T(`Rename category ${cat(a.id)} to ${catName(a.name)}`);
    case "delete-category": return T(`Delete category ${cat(a.id)} (its channels stay, without a category)`, true);
    case "category-order": return T("Reorder the categories");
    case "role": {
      const old = g.roles.get(a.rid), nr = normRole(a.rid, a, old);
      if (!old) { made[a.rid] = nr.name; return T(`Create role ${nr.name}${nr.color ? " (colour " + nr.color + ")" : ""} with ${permNamesOf(nr.perms).join(", ") || "no permissions"}`, !!(nr.perms & (P.ADMIN | P.MANAGE_SERVER | P.MANAGE_ROLES))); }
      const p = [], add = nr.perms & ~old.perms, del = old.perms & ~nr.perms;
      if (a.rid !== "everyone" && nr.name !== old.name) p.push("rename to " + nr.name);
      if (a.rid !== "everyone" && nr.color !== old.color) p.push(nr.color ? "colour " + nr.color : "no colour");
      if (add) p.push("add " + permNamesOf(add).join(", "));
      if (del) p.push("remove " + permNamesOf(del).join(", "));
      if (a.rid !== "everyone" && nr.hoist !== !!old.hoist) p.push(nr.hoist ? "show its members separately" : "don't show its members separately");
      if (a.rid !== "everyone" && nr.mentionable !== !!old.mentionable) p.push(nr.mentionable ? "anyone may @mention it" : "not @mentionable");
      return T(`Change role ${role(a.rid)}: ${p.join(", ") || "no change"}`, !!(add & (P.ADMIN | P.MANAGE_SERVER | P.MANAGE_ROLES)));
    }
    case "role-delete": return T(`Delete role ${role(a.rid)}`, true);
    case "role-order": return T(`Reorder the roles (top first): ${(Array.isArray(a.ids) ? a.ids : []).map(role).join(", ")}`);
    case "member-roles": {
      const before = new Set(g.memberRoles.get(a.uid) || []), after = new Set(Array.isArray(a.roles) ? a.roles : []);
      const add = [...after].filter((r) => !before.has(r)).map(role), del = [...before].filter((r) => !after.has(r)).map(role);
      return T(`${who(a.uid)}: ${[add.length && "give " + add.join(", "), del.length && "take away " + del.join(", ")].filter(Boolean).join(" · ") || "no role change"}`);
    }
    case "timeout": return T(a.dur ? `Time out ${who(a.uid)} for ${fmtTtl(Math.round(a.dur / 1000))}${why}` : `Lift ${who(a.uid)}'s timeout`, !!a.dur);
    case "kick": return T(`Kick ${who(a.uid)}${why}${g.prot ? " · the server key changes" : ""}`, true);
    case "ban": return T(`Ban ${who(a.uid)}${why}${g.prot ? " · the server key changes" : ""}`, true);
    case "unban": return T(`Unban ${who(a.uid)}`);
    case "invite": return T(`Create an invite: ${a.exp ? "works for " + fmtTtl(a.exp) : "never expires"} · ${a.max ? "up to " + a.max + (a.max === 1 ? " person" : " people") : "no use limit"}${a.ch ? " · opens " + ch(a.ch) : ""}. The bot gets the link.`);
    case "invite-revoke": { const inv = g.invites.get(a.id); return T(`Revoke ${inv && inv.by ? who(inv.by) + "'s" : "an"} invite${inv && inv.exp ? " (expires " + fmtDate(inv.exp) + ")" : ""}`); }
    case "nick": return T(clean(a.nick, 32) ? `Change ${who(a.uid)}'s nickname to “${clean(a.nick, 32)}”` : `Reset ${who(a.uid)}'s nickname`);
    case "role-pick": return T(`Set the role picker: ${(Array.isArray(a.groups) ? a.groups : []).map((x) => `${clean(x && x.name, 40) || "Roles"}${x && x.one ? " (pick one)" : ""}: ${(x && Array.isArray(x.roles) ? x.roles : []).map(role).join(", ")}`).join(" · ") || "no groups (turns it off)"}`);
    case "rename-server": return T(`Rename the server to “${clean(a.name, 60)}”`);
    case "server-profile": return T(clean(a.desc, 1000) ? `Set the server description to “${clean(a.desc, 200)}”` : "Clear the server description");
    case "server-setting":
      if (a.key === "edithist") return T(a.value === "on" ? "Turn edit history ON. " + EH_WARN : "Turn edit history off (earlier versions are hidden again)", a.value === "on");
      if (a.key === "viewonce") return T(a.value === "on" ? `Turn view-once mode on: messages disappear ${fmtTtl(a.grace || 30)} after everyone has seen them, at the latest after ${fmtTtl(a.max || 86400)}` : "Turn view-once mode off", a.value === "on");
      if (a.key === "receipts") return T(a.value === "read" ? "Message receipts: also show who read a message" : "Message receipts: only show that a message was delivered");
      return T(`Server setting ${clean(a.key, 30)}`);
    case "welcome": return T(a.on ? `Turn on the welcome screen${clean(a.rules, 2000) ? " with rules" : ""}${Array.isArray(a.roles) && a.roles.length ? " · self-assignable roles: " + a.roles.map(role).join(", ") : ""}` : "Turn off the welcome screen");
    default: return T(clean(a.k, 30));
  }
}
const baSteps = (s, acts) => { const made = {}; return (Array.isArray(acts) ? acts : []).map((a) => baStep(s, a, made)); };
const baLine = (s, acts) => baSteps(s, acts).map((x) => x.text.charAt(0).toLowerCase() + x.text.slice(1)).join("; ");
// the audit log's lines (describeMeta)
export function baDesc(s, m) {
  if (m.k === "bot-proposal") return "asked for approval: " + baLine(s, m.acts) + (typeof m.why === "string" && m.why ? ` (“${clean(m.why, PROP_WHY)}”)` : "");
  const p = s.g.props.get(m.ref), what = p ? baLine(s, p.acts) : "a request", bot = p ? nameOf(s, p.by) : "a bot";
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
  for (const a of p.acts) {
    const refs = [a.id, a.rid, a.tid, a.cat].filter((x) => typeof x === "string");
    if (!refs.some((x) => made.has(x))) { const w = baDry(s, baEvent(a, true)); if (w) return w; }
    for (const x of [a.k === "channel" || a.k === "category" ? a.id : null, a.k === "role" ? a.rid : null]) if (x) made.add(x);
  }
  return null;
}
// Approve: each step as me (sendGov waits until the replay took it), then the decision with the steps' row ids
async function baApprove(s, p) {
  const self = propSelfWhy(s.g, p.by, p.acts); // never more rights for the bot, also when its request looked harmless when it was made
  if (self) throw Object.assign(new Error("Can't be approved: " + self), { quiet: true });
  const rows = [];
  let stop = null, keyNote = "";
  for (let i = 0; i < p.acts.length && !stop; i++) {
    const a = p.acts[i];
    try {
      if (a.k === "invite") { const out = {}; await createInvite(s, a.exp, a.max, a.ch && s.channels.has(a.ch) ? a.ch : null, out); if (out.row) rows.push(Number(out.row.id)); }
      else if (a.k === "invite-revoke") { const inv = s.g.invites.get(a.id); if (!inv) throw quietError("that invite is gone"); await revokeInvite(s, inv); }
      else {
        const row = await sendGov(s, baEvent(a));
        rows.push(Number(row.id));
        if (a.k === "ban" && s.g.prot) keyNote += banInvNote(await banRevokeInvites(s));
        if ((a.k === "kick" || a.k === "ban") && s.g.prot) { try { await rotateKey(s); } catch (e) { console.error(e); keyNote += ` The server key didn't change (${e.message}): Server settings → Overview → Reset server key.`; } }
        if (a.k === "channel-settings" && "ai" in a) ckSoon(s, 300); // a new channel key for the new AI mode (AI modes)
      }
    } catch (e) { stop = { i, why: e.refusal ? refusalText(e.refusal) : e.message || String(e) }; }
  }
  if (stop && !rows.length && stop.i === 0) throw Object.assign(new Error(stop.why), { quiet: true }); // nothing happened: it stays pending
  const note = stop ? `Partly applied: step ${stop.i + 1} of ${p.acts.length} failed (${stop.why}).` : "";
  await sendGov(s, { k: "bot-proposal-done", ref: p.id, ok: true, rows, ...(note ? { note: note.slice(0, PROP_WHY) } : {}) });
  return (note || "Approved and applied.") + keyNote;
}
async function baReject(s, p) {
  await ask({ title: `Reject ${nameOf(s, p.by)}'s request?`, hint: "The bot sees that it was rejected, and your note.", placeholder: "Note for the bot (optional)", ok: "Reject", max: PROP_WHY, danger: true,
    run: (v) => sendGov(s, { k: "bot-proposal-done", ref: p.id, ok: false, ...(clean(v, PROP_WHY) ? { note: clean(v, PROP_WHY) } : {}) }), fb: { busy: "Rejecting…", done: "Rejected", fail: "Not rejected" } });
}
const baAgo = (ms) => { const d = Math.round((ms - baNow()) / 3600e3); return d >= 48 ? `in ${Math.round(d / 24)} days` : d >= 1 ? `in ${d} hours` : "within the hour"; };
function baItem(s, p, now) {
  const st = propState(p, now), steps = baSteps(s, p.acts), bot = dispName(s, p.by, nameOf(s, p.by));
  const why = st === "pending" ? baDecideWhy(s, p) : null, self = st === "pending" && !why ? propSelfWhy(s.g, p.by, p.acts) : null, dry = st === "pending" && !why && !self ? baDryAll(s, p) : null;
  const li = mkEl("li", { class: "ba-item ba-" + st, "data-prop": String(p.id) },
    mkEl("div", { class: "ba-head" }, memberAvatar(bot, p.by, "avatar sm", s), mkEl("b", { text: bot }), mkEl("span", { class: "tag bot-tag", text: "BOT" }),
      mkEl("span", { class: "us-pill " + (st === "approved" ? "ok" : st === "pending" ? "warn" : st === "rejected" ? "bad" : ""), text: { pending: "Waiting", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn", expired: "Expired" }[st] }),
      mkEl("span", { class: "muted small", text: `asked ${new Date(p.at - CLOCK.off).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${st === "pending" ? " · expires " + baAgo(p.at + PROP_TTL) : ""}` })),
    p.why && mkEl("p", { class: "ba-why-text", text: "“" + p.why + "”" }),
    mkEl("ol", { class: "ba-steps" }, ...steps.map((x) => mkEl("li", { class: x.danger ? "ba-danger" : "", text: x.text }))));
  if (p.done) {
    const d = p.done;
    li.append(mkEl("p", { class: "muted small", text: `${d.w ? "Withdrawn by the bot" : (d.ok ? "Approved" : "Rejected") + " by " + nameOf(s, d.by)} · ${new Date(d.at - CLOCK.off).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${d.note ? " · " + d.note : ""}` }));
  }
  if (st !== "pending") return li;
  const ok = mkEl("button", { type: "button", class: "primary", text: "Approve", disabled: !!(why || self || dry), title: why || (self ? "Can't be approved: " + self : dry ? "Approving would fail now: " + refusalText(dry) : "Do this now, as you") });
  const no = mkEl("button", { type: "button", text: "Reject", disabled: !!why, title: why || "Turn it down (the bot sees it)" });
  ok.onclick = async () => {
    if (steps.some((x) => x.danger) && !(await confirmBox({ title: `Approve ${bot}'s request?`, text: "This happens as you, with your permissions:", ok: "Approve",
      extra: () => mkEl("ul", { class: "ba-steps" }, ...steps.map((x) => mkEl("li", { class: x.danger ? "ba-danger" : "", text: x.text }))) }))) return;
    await withFeedback(ok, () => baApprove(s, p), { busy: "Applying…", fail: "Not approved" });
    if (SD.s === s) renderServerSettings();
  };
  no.onclick = async () => { await baReject(s, p); if (SD.s === s) renderServerSettings(); };
  if (why || self || dry) li.append(mkEl("p", { class: "muted small ba-cant", itext: "🔒 " + (why || (self ? `Can't be approved: ${self}. A bot never gets more rights through an approval; reject it.` : "Approving would fail now: " + refusalText(dry) + ".")) }));
  li.append(mkEl("div", { class: "row end ba-acts" }, no, ok));
  return li;
}
export function srvApprovals(s, el) {
  const g = s.g, now = baNow(), audit = iCan(s, P.VIEW_AUDIT_LOG);
  const direct = aiBots(s).filter((r) => { const c = botCfgOf(s, r.uid); return c && c.on && c.direct; });
  el.append(srvCard(null,
    mkEl("p", { class: "muted", text: "Bots can't change this server by themselves. When a bot (like Claude's MCP server) wants to create or change channels, categories or roles, give or take roles, time out, kick or ban someone, change a nickname or the server's settings, or make an invite, its request waits here. Approving does it as you: your app posts each step, signed by you, with your permissions." }),
    mkEl("p", { class: "muted small", text: "Who may approve: whoever has the permission every step needs (Manage channels, Manage roles, Kick / Ban / Timeout members, Manage nicknames, Manage server, Create invite). Requests expire after 7 days. A request that would give the bot itself more rights can't be approved. What bots may ask for at all: Server settings → Bots → Management (risky)." }),
    direct.length > 0 && mkEl("p", { class: "pl-warn", itext: `⚠ "Apply without approval" is on for ${direct.map((r) => dispName(s, r.uid, r.name)).join(", ")}: its changes happen at once (only with its own roles' permissions) and only show in the history below.` })));
  const pend = baAll(s).filter((p) => propState(p, now) === "pending").reverse();
  const list = mkEl("ol", { class: "ba-list" }, ...pend.map((p) => baItem(s, p, now)));
  if (!pend.length) list.append(mkEl("li", { class: "muted", text: "Nothing is waiting. When a bot asks to change something, it shows here." }));
  el.append(srvCard(`Waiting for approval (${pend.length})`, list));
  if (!audit) { el.append(srvCard("History", mkEl("p", { class: "muted", text: "You need View audit log to see what was approved, rejected or done by bots before." }))); return; }
  const hist = baAll(s).filter((p) => propState(p, now) !== "pending").map((p) => ({ at: p.done ? p.done.at : p.at + PROP_TTL, el: () => baItem(s, p, now) }));
  for (const a of g.audit) if (a.actor && BOT_MGMT[a.k] && isBotIn(g, a.actor)) hist.push({ at: Date.parse(a.at) || 0, el: () => mkEl("li", { class: "ba-item ba-direct" },
    mkEl("div", { class: "ba-head" }, memberAvatar(nameOf(s, a.actor), a.actor, "avatar sm", s), mkEl("b", { text: nameOf(s, a.actor) }), mkEl("span", { class: "tag bot-tag", text: "BOT" }),
      mkEl("span", { class: "us-pill warn", text: "Applied directly" }), mkEl("span", { class: "muted small", text: new Date(a.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) })),
    mkEl("p", { class: "ba-why-text", text: a.desc })) });
  hist.sort((x, y) => y.at - x.at);
  const hl = mkEl("ol", { class: "ba-list" }, ...hist.slice(0, 200).map((x) => x.el()));
  if (!hist.length) hl.append(mkEl("li", { class: "muted", text: "Nothing yet." }));
  el.append(srvCard(`History (${hist.length})`, hl));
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
  list: (s = cur()) => baAll(s).map((p) => ({ ...p, state: propState(p, baNow()), steps: baSteps(s, p.acts).map((x) => x.text) })),
  count: (s = cur()) => baCount(s), dry: (p, s = cur()) => baDryAll(s, p), approve: (ref, s = cur()) => baApprove(s, s.g.props.get(ref)),
};

if (DEMO) window.hiveBots = { BOT_ABL, BOT_CMD, botCfgWhy, botCfgNorm, botWhy, botCmdWhy, botWordOf, botEvent, botDefaults, botSlash, botCmdMissing, botSummary, BD, sendGov: (...a) => sendGov(...a) };
