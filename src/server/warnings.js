import { clean, UID_RE } from "../shared/basics.js";
import { permsIn, RID_RE, topPos, WARN_PERMS } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmMore, fmText } from "../kit/form.js";
import { lsList, lsRow, nameOrder } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { closePanel, panelOf, pnItem, sidePanel } from "../kit/panel.js";
import { isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { memberAvatar } from "./settings-dialog.js";
import { modAsk } from "./moderation.js";
import { closeProfile } from "../people/profile-card.js";
import { dispName, srvName } from "../people/profiles.js";
import { away } from "../chat/notifications.js";
import { cur } from "../render/render.js";
import { fmtWhen } from "../render/message.js";
import { openServer } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { T } from "../threads/rules.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- warnings: /warn, !warn, /warnings, /unwarn ----------
// Discord-bot style warnings, kept in the server's signed settings log like kicks and timeouts (so every app checks
// them the same way, and they're end-to-end encrypted with everything else; no database change):
//   {k:"warn", uid, wid, reason}   wid: a new random id (RID_RE), reason ≤ WARN_REASON (optional)
//   {k:"unwarn", uid, wid}         removes that warning; wid "*" removes all of the member's warnings
// Who: anyone with Kick, Ban or Timeout members (the owner and Administrators too), for a member below their own top
// role, never the owner or themselves (checkMod). Nobody can warn in DMs.
// Commands, in both message boxes: /warn @member [reason], /warnings [@member] (yours with nothing after it; anyone's
// for a moderator), /unwarn @member <number|all> (the number /warnings shows, oldest = 1). "!warn", "!warnings" and
// "!unwarn" do the same (warnBang). Member menu: Warn… and Warnings.
// The warned member's app tells them once (warnNotice: a dialog, and a notification while they're away); what they
// were already told is remembered per server in "hive-warn-seen-<server>" (RESET_WIPE).
const WARN_REASON = 300, WARN_KEEP = 100; // per member: the newest WARN_KEEP stay
export const warnFind = (g, uid, wid) => ((g && g.warns.get(uid)) || []).find((w) => w.wid === wid) || null;
export function warnWhy(g, m) {
  if (m.reason != null && typeof m.reason !== "string") return "bad reason";
  if (m.k === "warn") return typeof m.wid === "string" && RID_RE.test(m.wid) && !warnFind(g, m.uid, m.wid) ? null : "bad warning id";
  const l = g.warns.get(m.uid) || [];
  if (m.wid === "*") return l.length ? null : "no warnings to remove";
  return warnFind(g, m.uid, m.wid) ? null : "no such warning";
}
export function warnApply(s, e, actor) {
  const g = s.g, m = e.m, l = (g.warns.get(m.uid) || []).slice();
  if (m.k === "warn") {
    l.push({ wid: m.wid, by: actor, at: e.at, id: e.id, reason: clean(m.reason, WARN_REASON) });
    if (l.length > WARN_KEEP) l.splice(0, l.length - WARN_KEEP);
  } else if (m.wid === "*") l.length = 0;
  else l.splice(l.findIndex((w) => w.wid === m.wid), 1);
  if (l.length) g.warns.set(m.uid, l); else g.warns.delete(m.uid);
  if (m.k === "warn" && m.uid === s.me) warnSoon(s);
  warnRedraw(s);
}
const warnsOf = (s, uid) => (s && s.g && s.g.warns.get(uid)) || [];
// how many warnings of theirs I may see (mine always, others' as a moderator)
export const warnCount = (s, uid) => (s && s.g && s.g.secured && !s.dm && (uid === s.me || !!(permsIn(s.g, s.me, null, nowSrv()) & WARN_PERMS)) ? warnsOf(s, uid).length : 0);
// the server a message box is in (the thread panel's own one)
export const warnSrv = (k = "main") => (k === "thread" ? T.s : cur()) || null;
// may I warn anyone at all here (the command list shows /warn and /unwarn)
export const warnMayHere = (k = "main") => { const s = warnSrv(k); return !!s && !s.dm && !!s.g && s.g.secured && !!(permsIn(s.g, s.me, null, nowSrv()) & WARN_PERMS); };
// may I warn (or unwarn) this member: the same rules as checkMod
const mayWarn = (s, uid) => !!s && !s.dm && !!s.g && s.g.secured && uid !== s.me && uid !== s.g.owner && !!(permsIn(s.g, s.me, null, nowSrv()) & WARN_PERMS) && (isOwner(s) || topPos(s.g, uid) < topPos(s.g, s.me));
// "!warn @x spam" → "/warn @x spam" (the other bang commands too); anything else as it is
const WARN_BANG = /^\s*!(warn|warnings|unwarn)(?=\s|$)/i;
export const warnBang = (t) => (WARN_BANG.test(String(t || "")) ? String(t).replace(WARN_BANG, (_, c) => "/" + c.toLowerCase()) : t);
// the members a command can name: roster first (not left), then who's online; [@name, hint]
function warnPeople(s) {
  const out = new Map();
  if (!s || !s.g) return out;
  for (const r of s.g.roster.values()) if (!r.left && r.uid !== s.me) out.set(r.uid, srvName(s, r.uid, r.name));
  for (const m of s.members) if (UID_RE.test(m.s) && m.s !== s.me && !out.has(m.s)) out.set(m.s, srvName(s, m.s, m.n));
  return out;
}
export function warnOpts() {
  const s = cur();
  return [...warnPeople(s)].filter(([uid]) => mayWarn(s, uid)).sort((a, b) => nameOrder(a[1], b[1])).map(([uid, n]) => { // (all of them: the list shows those that fit what is typed)
    const c = warnsOf(s, uid).length;
    return ["@" + n, c ? `${c} warning${c === 1 ? "" : "s"}` : "", uid];
  });
}
// "@Ivo Petkov spamming links" → {uid, name, rest: "spamming links"}: the longest name that fits (names may have
// spaces), by server nickname, name or my private nickname, any case; a bare user id works too
function warnTarget(s, text) {
  const t = String(text || "").trim().replace(/^@/, ""), low = t.toLowerCase();
  let best = null;
  for (const [uid, n] of warnPeople(s)) {
    const r = s.g.roster.get(uid);
    for (const name of new Set([n, dispName(s, uid, n), r ? r.name : ""].filter(Boolean))) {
      const nl = name.toLowerCase();
      if ((low === nl || low.startsWith(nl + " ") || low.startsWith(nl + "\n")) && (!best || name.length > best.len)) best = { uid, name: n, len: name.length, rest: t.slice(name.length).trim() };
    }
  }
  if (best) return best;
  const id = /^(\S+)\s*([\s\S]*)$/.exec(t);
  if (id && UID_RE.test(id[1]) && s.g && (s.g.roster.has(id[1]) || s.g.warns.has(id[1]))) return { uid: id[1], name: nameOf(s, id[1]), rest: id[2].trim() };
  return null;
}
export function warnMemberWhy(v, partial) {
  const s = cur();
  if (!s || !s.g) return "";
  const w = v.replace(/^@/, "").toLowerCase();
  if (!w) return partial ? "" : "Name a member: @name";
  const names = [...warnPeople(s)].flatMap(([uid, n]) => [n, dispName(s, uid, n)]).map((x) => x.toLowerCase());
  if (names.some((n) => n === w || n.startsWith(w + " ") || (partial && n.startsWith(w)))) return "";
  return UID_RE.test(v) ? "" : `No member called "${v.replace(/^@/, "")}" here`;
}
// what's wrong with warning uid in s, for a person to read ("" = fine); the replay checks it again
// (verb: "warn" or "remove warnings from")
function warnRefusal(s, uid, name, verb = "warn") {
  if (!s || !s.g) return "Open a server first";
  if (s.dm) return "Warnings are for servers, not direct messages";
  if (!s.g.secured) return "Nobody owns this server yet, so there are no moderators here";
  if (!(permsIn(s.g, s.me, null, nowSrv()) & WARN_PERMS)) return `Only moderators can ${verb} members: you need Kick, Ban or Timeout members`;
  if (uid === s.me) return `You can't ${verb} yourself`;
  if (uid === s.g.owner) return `${name} owns this server: nobody can ${verb} them`;
  if (!isOwner(s) && topPos(s.g, uid) >= topPos(s.g, s.me)) return `${name}'s top role isn't below yours, so you can't ${verb} them`;
  return "";
}
async function warnSend(s, uid, name, reason) {
  const why = warnRefusal(s, uid, name);
  if (why) throw Object.assign(quietError(why), { plain: true });
  const ev = { k: "warn", uid, wid: rand(9) };
  if (clean(reason, WARN_REASON)) ev.reason = clean(reason, WARN_REASON);
  await sendGov(s, ev);
  const c = warnsOf(s, uid).length;
  return `${name} was warned${ev.reason ? ": " + ev.reason : ""} (${c} warning${c === 1 ? "" : "s"} now)`;
}
export async function slashWarn(k, arg) {
  const s = warnSrv(k), tg = s && s.g ? warnTarget(s, arg) : null;
  if (!tg) return toast(`Who? /warn @member reason${arg ? ` (no member "${clean(arg, 40)}" here)` : ""}`, { ms: 4000 });
  try { toast("⚠ " + await warnSend(s, tg.uid, tg.name, tg.rest), { action: "Warnings", run: () => openWarnings(s, tg.uid), ms: 6000 }); }
  catch (e) { if (!e || !e.quiet) console.error(e); toast(fbText(e, "Not warned"), { ms: 5000 }); }
}
export function slashWarnings(k, arg) {
  const s = warnSrv(k);
  if (!s || !s.g || s.dm) return toast("Warnings are for servers, not direct messages");
  if (!arg.trim()) return openWarnings(s, s.me);
  const tg = warnTarget(s, arg);
  if (!tg) return toast(`No member called "${clean(arg.replace(/^@/, ""), 40)}" here`);
  if (tg.uid !== s.me && !(permsIn(s.g, s.me, null, nowSrv()) & WARN_PERMS)) return toast("Only moderators can see other people's warnings. /warnings on its own shows yours");
  openWarnings(s, tg.uid);
}
export function slashUnwarn(k, arg) {
  const s = warnSrv(k), tg = s && s.g ? warnTarget(s, arg) : null;
  if (!tg) return toast("Who? /unwarn @member <number|all>", { ms: 4000 });
  const l = warnsOf(s, tg.uid), w = tg.rest.toLowerCase().replace(/^#/, "");
  if (!l.length) return toast(`${tg.name} has no warnings`);
  const one = w === "all" || w === "*" ? null : /^\d+$/.test(w) ? l[Number(w) - 1] : l.find((x) => x.wid === tg.rest);
  if (!one && w !== "all" && w !== "*") return toast(`Which one? 1 to ${l.length}, or all (/warnings @${tg.name} lists them)`, { ms: 4000 });
  withFeedback(null, () => unwarnSend(s, tg.uid, tg.name, one ? one.wid : "*"), { done: one ? `Removed warning ${l.indexOf(one) + 1} from ${tg.name}` : `Cleared ${tg.name}'s warnings`, fail: "Not removed" });
}
async function unwarnSend(s, uid, name, wid) {
  const why = warnRefusal(s, uid, name, "remove warnings from");
  if (why) throw Object.assign(quietError(why), { plain: true });
  await sendGov(s, { k: "unwarn", uid, wid });
}
// in a member's menu: Warn, and Warnings with how many
menuAdd("member", "main", { id: "warnings", name: "Warnings", icon: "list", at: 90, make: ({ s, uid, me, signed }) => {
  if (!s.g || s.dm || !s.g.secured || !signed) return null;
  const n = warnsOf(s, uid).length;
  return n > 0 && (me || !!(permsIn(s.g, s.me, null, nowSrv()) & WARN_PERMS)) && { value: String(n), run: () => openWarnings(s, uid) };
} });
menuAdd("member", "mod", { id: "warn", name: "Warn", icon: "warn", at: 40, make: ({ s, uid, shown, signed }) => !!s.g && !s.dm && s.g.secured && signed && mayWarn(s, uid) && { danger: true, run: () => warnFlow(s, uid, shown) } });
async function warnFlow(s, uid, name) {
  closeProfile();
  let msg = "";
  const did = await modAsk(s, uid, name, { title: "Warn", sub: "They're told right away, and it stays on their record until a moderator removes it.", placeholder: "They see it too", rows: 2, max: WARN_REASON,
    ready: ["Spam", "Insults", "Arguing", "Off topic"], fb: { busy: "Warning…", done: "Warned", fail: "Not warned" } }, async (r) => { msg = await warnSend(s, uid, name, r); });
  if (did && msg) toast("⚠ " + msg);
}
// a warning as a row: for what, from whom, when
const warnRow = (s, w) => lsRow({ title: w.reason || "No reason given", sub: `by ${nameOf(s, w.by)} · ${fmtWhen(w.at)}`, pic: memberAvatar(nameOf(s, w.by), w.by, "avatar", s) });
// what they were warned for so far, folded: for the windows that ask about them (moderation.js modAsk)
const WARN_SHOWN = 5;
export function warnFold(s, uid) {
  const n = warnCount(s, uid), l = n > 0 && warnsOf(s, uid).slice(-WARN_SHOWN).reverse();
  return l && fmMore({ label: n === 1 ? "1 warning so far" : `${n} warnings so far`, icon: "warn" }, l.map((w) => warnRow(s, w)), n > l.length && fmText(`And ${n - l.length} earlier.`, "muted"));
}
// the list: a panel next to the messages, newest first, numbered like /unwarn takes them (oldest = 1)
export function openWarnings(s, uid) {
  if (S.current !== s.id) { openServer(s.id).then(() => openWarnings(s, uid)); return; }
  const o = () => { // (what it says about uid now)
    const n = warnsOf(s, uid).length, self = uid === s.me, may = mayWarn(s, uid), name = nameOf(s, uid);
    return { title: self ? "Your warnings" : `${name}'s warnings`, sub: s.name, icon: "warn", tools: may ? [{ icon: "plus", label: `Warn ${name}`, run: () => warnFlow(s, uid, name) }, n > 1 && { icon: "trash", label: "Remove all of them", run: () => {
      confirmBox({ title: `Remove all ${n} warnings of ${name}?`, text: "Their record here is empty after that.", ok: "Remove all", danger: true, run: () => unwarnSend(s, uid, name, "*"), fb: { busy: "Removing…", done: "Removed", fail: "Not removed" } });
    } }] : [] };
  };
  let p = panelOf("warnings");
  if (p && p._uid === uid && p._sv === s.id) return;
  if (p) closePanel();
  p = sidePanel("warnings", { ...o(), draw: () => drawWarnings(s, uid) });
  if (!p) return;
  p._sv = s.id; p._uid = uid;
  p._again = () => p.set(o()).draw();
}
function drawWarnings(s, uid) {
  const l = warnsOf(s, uid), may = mayWarn(s, uid), name = nameOf(s, uid);
  if (!l.length) return { icon: "shield", title: uid === s.me ? "You have no warnings here" : `${name} has no warnings`, text: may ? "A warning reaches them right away and stays on their record until a moderator removes it." : "" };
  return l.map((w, i) => pnItem({ pic: memberAvatar(nameOf(s, w.by), w.by, "avatar", s), who: `#${i + 1}`, where: "by " + nameOf(s, w.by), when: fmtWhen(w.at), text: w.reason || "No reason given",
    acts: may ? [{ icon: "x", label: "Remove this warning", run: () => withFeedback(null, () => unwarnSend(s, uid, name, w.wid), { done: "Warning removed", fail: "Not removed" }) }] : [] })).reverse();
}
// the replay changed a list: redraw an open warnings panel
function warnRedraw(s) {
  const p = panelOf("warnings");
  if (p && p._sv === s.id) p._again();
}
// I was warned: tell me once (after the replay settles, so a reload or a burst gives one notice, not one per row)
const warnTimers = new Map();
function warnSoon(s) {
  clearTimeout(warnTimers.get(s.id));
  warnTimers.set(s.id, setTimeout(() => { warnTimers.delete(s.id); warnNotice(s); }, 400));
}
function warnNotice(s) {
  if (!s || !s.g || s.gone || !S.servers.has(s.id)) return;
  const key = "hive-warn-seen-" + s.id, seen = Number(store.get(key)) || 0, l = warnsOf(s, s.me);
  const fresh = l.filter((w) => w.id > seen);
  if (!fresh.length) return;
  store.set(key, String(Math.max(...l.map((w) => w.id))));
  const w = fresh[fresh.length - 1], total = l.length;
  const title = fresh.length > 1 ? `You got ${fresh.length} warnings in ${s.name}` : `You were warned in ${s.name}`;
  const text = (fresh.length > 1 ? "The last one, " : "") + `from ${nameOf(s, w.by)}: ${w.reason || "no reason given"}. You have ${total} warning${total === 1 ? "" : "s"} here (/warnings lists them).`;
  if ("Notification" in window && Notification.permission === "granted" && away()) {
    try { new Notification("⚠ " + title, { body: text, tag: "hive-warn-" + s.id, icon: "icon-192.png" }); } catch {}
  }
  if (document.querySelector("dialog[open]")) toast("⚠ " + title, { action: "Show", run: () => openWarnings(s, s.me), ms: 10000 });
  else dialogBox({ id: "dlgWarned", title, icon: "warn", tone: "warn", focus: "none", // (not on a button: they may be typing)
    sub: `${total > fresh.length ? `That makes ${total} here. ` : ""}A moderator can remove ${total > 1 ? "them" : "it"} again.`,
    body: lsList({ label: "What for", rows: fresh.slice(-3).reverse().map((x) => warnRow(s, x)) }),
    acts: [{ label: "Your warnings", run: () => { openWarnings(s, s.me); } }, { label: "I understand", primary: true, run: () => true }] });
}
if (DEMO) window.hiveWarn = { warnTarget, warnSend, unwarnSend, warnsOf, warnBang, warnRefusal, openWarnings, cur: () => cur() }; // test handle
