import { UID_RE } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { chanOf, SLOW_STEPS } from "../shared/gov-rules.js";
import { oneEmoji } from "../ui/emoji-packs.js";
import { nameOf } from "../server/rekey.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { CH_TYPES, normTags } from "./forums.js";
import { ARCH_STEPS, archLabel } from "./options.js";
import { aiSettingWhy } from "../server/ai-modes.js";
import { nowSrv } from "../features/disappearing.js";
import { SPK_MAX } from "../calls/stage.js";

// ---------- channel features: private channels and their keys ----------
// Private channels. VIEW_CHANNEL (P) is a permission like the others: on for @everyone by default (an
// older app's role events can't turn it off, see normRole), and overridable per role and member in a
// channel (channel-perms, Discord's order). On top of that, {k:"channel-settings", id, minRole: rid|null}:
// only members whose top role is at or above that role see the channel (the owner and Administrators
// always do; a deleted role hides it from everybody else). Not seeing a channel means no permissions in
// it at all (chanPerms), so its rows from such a person are dropped like any other unpermitted row.
// Whoever can't see a channel doesn't get it in the sidebar, quick switcher, search, inbox, unread
// counts or notifications, and links to it say "you don't have access" (canSee).
//
// Unprotected server: that is all it can be, hiding by honest apps (everyone with the link has the key).
// Protected server: a channel that some member can't see gets its own key (random, versioned), wrapped
// (ECDH, like the server key) to exactly the members who can see it:
//   {k:"chan-keys", id: channel, cv: version, kid, epk, w: [{u, iv, ct}], rot?: true, prev?: {iv, ct}}
//     sealed with the server key (never layer x), in the settings log. kid = first 16 hex of
//     sha256("hive/chankey|" + key): which key version cv is (two people changing it at once: the first
//     event wins, the other key is never used). Wrap context "<pid>|ch|<channel>", content {v, k}.
//     rot: version v = current + 1, by someone who can see the channel and has Manage channels there, or
//       by anyone who can see it when it's due: version 1 when somebody in the roster can't see the
//       channel, a new version when somebody who had the current one can't see it anymore (role taken,
//       override changed, minimum role, kicked, banned, left). prev = the previous key sealed with the
//       new one (AAD "hive/chprev|<server id>|<channel>|<v>"): history for people let in later.
//     else (a grant): the current version for more people, by someone who has it.
//   Rows of the channel and its threads after version 1 carry "c<v>:" in front of their iv and only count
//   when sealed with the version in force at their row id (rowAllowed); its files "c<v>.<channel>:".
//   Members who can't see the channel get no wrap: they can't read it, moderators included, unless they
//   are allowed in (or are the owner or an Administrator, who see every channel).
// The database can't tell channels apart: anyone with the server's write token can still add rows to a
// private channel's room (every app drops them: no permission, wrong key), and everyone in the server
// sees how many rows it gets, when, and how big. Messages from before the channel's first key stay
// sealed with the server key.
// may uid (default: me) see this channel? Legacy servers nobody owns: everything is visible.
export function canSee(s, chId, uid = s && s.me) {
  if (!s || !s.g || !s.g.secured) return true;
  return !!(permsIn(s.g, uid, chId, nowSrv()) & P.VIEW_CHANNEL);
}
// does a member with no roles (and no own override) miss it? (the sidebar's lock)
export function chanPrivate(g, chId) {
  const c = chanOf(g, chId);
  if (!g || !g.secured) return false;
  let p = g.roles.get("everyone").perms;
  const ev = c && c.ow.r.get("everyone");
  if (ev) p = (p & ~ev[1]) | ev[0];
  return !(p & P.VIEW_CHANNEL) || !!(c && c.minRole);
}
// channel-settings fields of the channel features: what's wrong with them (null: fine)
//   minRole: rid | null     private channels, above
//   tslow: seconds          slowmode of the channel's threads (SLOW_STEPS)
//   sx: [rid]               roles exempt from the channel's slowmodes (besides Manage messages / channels)
export function chanExtraWhy(s, g, actor, m) {
  if ("minRole" in m) {
    if (m.minRole !== null && (typeof m.minRole !== "string" || m.minRole === "everyone" || !g.roles.has(m.minRole))) return "bad minimum role";
    if (m.minRole && actor !== g.owner && rolePos(g, m.minRole) > topPos(g, actor)) return "minimum role is above theirs";
  }
  if ("tslow" in m && !SLOW_STEPS.includes(m.tslow)) return "bad thread slowmode";
  if ("sx" in m && (!Array.isArray(m.sx) || m.sx.length > 25 || m.sx.some((r) => typeof r !== "string" || r === "everyone" || !g.roles.has(r)))) return "bad exempt roles";
  if ("type" in m && !CH_TYPES[m.type]) return "bad channel type";
  if ("tags" in m && !normTags(m.tags)) return "bad tags";
  if ("fsort" in m && m.fsort !== "latest" && m.fsort !== "created") return "bad sort order";
  if ("nsfw" in m && typeof m.nsfw !== "boolean") return "bad age restriction";
  if ("icon" in m && m.icon !== null && (typeof m.icon !== "string" || oneEmoji(m.icon) !== m.icon)) return "bad icon";
  if ("arch" in m && !ARCH_STEPS.includes(m.arch)) return "bad auto-archive";
  if ("notif" in m && m.notif !== null && !["all", "mentions", "none"].includes(m.notif)) return "bad notification level";
  if ("desc" in m && (typeof m.desc !== "string" || m.desc.length > 1000)) return "bad description";
  if ("guide" in m && (typeof m.guide !== "string" || m.guide.length > 2000)) return "bad guidelines";
  if ("issues" in m && typeof m.issues !== "boolean") return "bad issue mode"; // (issue mode)
  if ("issueTriage" in m && m.issueTriage !== null && m.issueTriage !== "everyone") return "bad issue triage";
  if ("spk" in m && (!m.spk || typeof m.spk !== "object" || !UID_RE.test(m.spk.uid || "") || typeof m.spk.on !== "boolean" || (m.spk.on && ((chanOf(g, m.id) || {}).spk || []).length >= SPK_MAX))) return "bad speaker"; // (a stage's speakers: calls/stage.js)
  const aw = aiSettingWhy(s, g, m); // (AI modes)
  if (aw) return aw;
  return null;
}
// ...and how they change the channel (g.chans entry)
export function chanExtraPatch(m, patch, old) {
  if ("minRole" in m) patch.minRole = m.minRole || null;
  if ("tslow" in m) patch.tslow = m.tslow;
  if ("sx" in m) patch.sx = [...new Set(m.sx)];
  if ("type" in m) patch.type = m.type;
  if ("tags" in m) patch.tags = normTags(m.tags);
  if ("fsort" in m) patch.fsort = m.fsort;
  if ("nsfw" in m) patch.nsfw = m.nsfw;
  if ("icon" in m) patch.icon = m.icon || null;
  if ("arch" in m) patch.arch = m.arch;
  if ("notif" in m) patch.notif = m.notif || null;
  if ("desc" in m) patch.desc = m.desc.replace(/\r/g, "").trim();
  if ("guide" in m) patch.guide = m.guide.replace(/\r/g, "").trim();
  if ("issues" in m) patch.issues = m.issues; // (issue mode)
  if ("issueTriage" in m) patch.issueTriage = m.issueTriage || null;
  if ("spk" in m) patch.spk = [...(old.spk || []).filter((u) => u !== m.spk.uid), ...(m.spk.on ? [m.spk.uid] : [])];
  if ("ai" in m) patch.ai = m.ai; // (AI modes)
  if ("aiHelper" in m) patch.aiHelper = m.aiHelper;
}
// ...and the audit log's words for them
export function chanExtraDesc(s, m) {
  const out = [], role = (rid) => (s.g.roles.get(rid) || {}).name || "a role";
  if ("minRole" in m) out.push(m.minRole ? `only ${role(m.minRole)} and above can see it` : "no minimum role");
  if ("tslow" in m) out.push(m.tslow ? `thread slowmode ${fmtSlow(m.tslow)}` : "thread slowmode off");
  if ("sx" in m) out.push(Array.isArray(m.sx) && m.sx.length ? `slowmode exempt: ${m.sx.map(role).join(", ")}` : "no roles exempt from slowmode");
  if ("type" in m && CH_TYPES[m.type]) out.push(`a ${CH_TYPES[m.type].label.toLowerCase()} channel`);
  if ("tags" in m) { const t = normTags(m.tags) || []; out.push(t.length ? `tags ${t.map((x) => x.n).join(", ")}` : "no tags"); }
  if ("fsort" in m) out.push(m.fsort === "created" ? "posts sorted by creation" : "posts sorted by latest activity");
  if ("nsfw" in m) out.push(m.nsfw ? "age-restricted" : "not age-restricted");
  if ("icon" in m) out.push(m.icon ? `icon ${m.icon}` : "no icon");
  if ("arch" in m) out.push(m.arch ? `threads archived after ${archLabel(m.arch)} without messages` : "threads never archived");
  if ("notif" in m) out.push(m.notif ? `default notifications: ${m.notif === "all" ? "all messages" : m.notif === "mentions" ? "only @mentions" : "nothing"}` : "default notifications: the server's");
  if ("desc" in m) out.push(m.desc ? "a new description" : "no description");
  if (m.spk && typeof m.spk === "object") out.push(`${nameOf(s, m.spk.uid)} ${m.spk.on ? "may speak" : "may no longer speak"}`);
  if ("guide" in m) out.push(m.guide ? "new guidelines" : "no guidelines");
  if ("issues" in m) out.push(m.issues ? "issue mode on" : "issue mode off"); // (issue mode)
  if ("issueTriage" in m) out.push(m.issueTriage === "everyone" ? "everyone can change issue statuses" : "only authors and Manage messages change issue statuses");
  if ("ai" in m) out.push(m.ai === "members" ? "AI members can read it (AI + users)" : "user only: no AI can read it"); // (AI modes)
  if ("aiHelper" in m) out.push(m.aiHelper ? "AI helper allowed" : "AI helper off");
  return out;
}
