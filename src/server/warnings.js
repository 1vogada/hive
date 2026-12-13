import { clean, UID_RE } from "../shared/basics.js";
import { P, permsIn, RID_RE, topPos, WARN_PERMS } from "../shared/governance.js";
import { nickWhy } from "../shared/gov-rules.js";
import { $, DEMO } from "../core/constants.js";
import { rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText, refusalText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { iCan, isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { dispName, srvName } from "../people/profiles.js";
import { NICK_MAX, nickOf } from "../people/nicknames.js";
import { away } from "../chat/notifications.js";
import { cur } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { T } from "../threads/rules.js";
import { mfEl } from "../chat/extras.js";
import { fmtWhen, openPanel, panelItem } from "../chat/side-panels.js";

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
// the server a message box is in (the thread panel's own one)
export const warnSrv = (k = "main") => (k === "thread" ? T.s : cur()) || null;
// may I warn anyone at all here (the command list shows /warn and /unwarn)
export const warnMayHere = (k = "main") => { const s = warnSrv(k); return !!s && !s.dm && !!s.g && s.g.secured && !!(permsIn(s.g, s.me, null, Date.now()) & WARN_PERMS); };
// may I warn (or unwarn) this member: the same rules as checkMod
const mayWarn = (s, uid) => !!s && !s.dm && !!s.g && s.g.secured && uid !== s.me && uid !== s.g.owner && !!(permsIn(s.g, s.me, null, Date.now()) & WARN_PERMS) && (isOwner(s) || topPos(s.g, uid) < topPos(s.g, s.me));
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
  return [...warnPeople(s)].filter(([uid]) => mayWarn(s, uid)).slice(0, 25).map(([uid, n]) => {
    const c = warnsOf(s, uid).length;
    return ["@" + n, c ? `${c} warning${c === 1 ? "" : "s"}` : ""];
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
  if (!(permsIn(s.g, s.me, null, Date.now()) & WARN_PERMS)) return `Only moderators can ${verb} members: you need Kick, Ban or Timeout members`;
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
  if (tg.uid !== s.me && !(permsIn(s.g, s.me, null, Date.now()) & WARN_PERMS)) return toast("Only moderators can see other people's warnings. /warnings on its own shows yours");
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
// member menu: Warn… and Warnings (n), for moderators
export function warnItems(s, uid, name) {
  if (!s || !s.g || s.dm || !s.g.secured || !UID_RE.test(uid || "")) return [];
  const n = warnsOf(s, uid).length, mod = !!(permsIn(s.g, s.me, null, Date.now()) & WARN_PERMS);
  return [
    mayWarn(s, uid) && { label: `Warn ${name}…`, icon: "⚠", danger: true, run: () => warnFlow(s, uid, name) },
    (mod || uid === s.me) && n > 0 && { label: `Warnings (${n})`, icon: "📋", run: () => openWarnings(s, uid) },
  ].filter(Boolean);
}
async function warnFlow(s, uid, name) {
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  const n = warnsOf(s, uid).length;
  let msg = "";
  const res = await ask({ title: `Warn ${name}`, hint: `They're told right away, and it stays on their record in ${s.name}${n ? ` (they have ${n} already)` : ""}. Moderators can remove it later.`,
    placeholder: "Reason (they see it)", ok: "Warn", max: WARN_REASON, danger: true,
    run: async (r) => { msg = await warnSend(s, uid, name, r); }, fb: { busy: "Warning…", done: "Warned", fail: "Not warned" } });
  if (res !== null && msg) toast("⚠ " + msg);
}
// the list: a panel next to the messages, newest first, numbered like /unwarn takes them (oldest = 1)
function openWarnings(s, uid) {
  if (S.current !== s.id) { openServer(s.id).then(() => openWarnings(s, uid)); return; }
  const self = uid === s.me, title = self ? "Your warnings · " + s.name : `${nameOf(s, uid)}'s warnings`;
  let p = $("mfPanel");
  if (p && p.dataset.kind === "warnings") { p._head.querySelector("b").textContent = title; p._sig = ""; } // another member's: the same panel
  else p = openPanel("warnings", title, null);
  if (!p) return;
  p.dataset.sv = s.id; p.dataset.uid = uid;
  drawWarnings(p);
}
function drawWarnings(p) {
  const s = S.servers.get(p.dataset.sv), uid = p.dataset.uid;
  if (!s || !s.g) return;
  const l = warnsOf(s, uid), may = mayWarn(s, uid), self = uid === s.me, name = nameOf(s, uid), body = p._body;
  const sig = l.map((w) => w.wid).join() + "|" + may;
  if (p._sig === sig) return;
  p._sig = sig;
  body.textContent = "";
  if (!l.length) body.append(mfEl("p", { className: "mf-empty", textContent: self ? "You have no warnings here." : `${name} has no warnings.` }));
  l.map((w, i) => [w, i]).reverse().forEach(([w, i]) => {
    const it = panelItem({ where: `#${i + 1}`, who: "by " + nameOf(s, w.by), when: fmtWhen(w.at), text: w.reason || "(no reason given)", tag: "⚠ Warning",
      onRemove: may ? () => withFeedback(null, () => unwarnSend(s, uid, name, w.wid), { done: "Warning removed", fail: "Not removed" }) : null });
    body.append(it);
  });
  if (may) {
    const row = mfEl("div", { className: "warn-acts" });
    const add = mfEl("button", { type: "button", textContent: `Warn ${name}…` });
    add.onclick = () => warnFlow(s, uid, name);
    row.append(add);
    if (l.length > 1) {
      const all = mfEl("button", { type: "button", className: "danger-fill", textContent: "Remove all" });
      all.onclick = () => withFeedback(all, () => unwarnSend(s, uid, name, "*"), { busy: "Removing…", done: "Removed", fail: "Not removed" });
      row.append(all);
    }
    body.append(row);
  }
}
// the replay changed a list: redraw an open warnings panel
function warnRedraw(s) {
  const p = $("mfPanel");
  if (p && p.dataset.kind === "warnings" && p.dataset.sv === s.id) drawWarnings(p);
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
  else confirmBox({ title: "⚠ " + title, text, ok: "OK" });
}
if (DEMO) window.hiveWarn = { warnTarget, warnSend, unwarnSend, warnsOf, warnBang, warnRefusal, openWarnings, cur: () => cur() }; // test handle
// the replay's own rule (nickWhy), for me now: null = may, else the refusal
export const nickWhyMe = (s, uid) => !s || !s.g ? "no server" : nickWhy(s.g, s.me, uid, Date.now());
export const mayNick = (s, uid) => !nickWhyMe(s, uid);
async function nickFlow(s, uid) {
  const now = nickOf(s, uid), who = uid === s.me ? "your" : nameOf(s, uid) + "'s";
  await ask({ title: `Change ${who} nickname`, hint: `Only in ${s.name}. Leave it empty to reset it.`, value: now, placeholder: nameOf(s, uid), ok: "Save", max: NICK_MAX,
    run: async (n) => { if (clean(n, NICK_MAX) !== now) await sendGov(s, { k: "nick", uid, nick: clean(n, NICK_MAX) }); },
    fb: { done: "Saved", fail: "Nickname not changed" } });
}
async function nickReset(s, uid) {
  const self = uid === s.me, who = self ? "Your" : nameOf(s, uid) + "'s";
  await withFeedback(null, () => sendGov(s, { k: "nick", uid, nick: null }), { done: `${who} nickname was reset`, fail: "Nickname not reset" });
}
// Change nickname… / Reset nickname for a member menu. Shown: my own always (greyed with the reason when my roles
// don't allow it), someone else's when I have Manage nicknames (greyed when their role is out of my reach), else
// left out. Reset only while there is a nickname.
export function nickItems(s, uid) {
  if (!s || !s.g || !UID_RE.test(uid || "")) return [];
  const self = uid === s.me, why = nickWhyMe(s, uid);
  if (why && !self && !(s.g.secured && iCan(s, P.MANAGE_NICKNAMES))) return [];
  const tip = why ? refusalText(why).replace(/^./, (c) => c.toUpperCase()) : "";
  const has = !!nickOf(s, uid);
  return [
    { label: self ? "Change my nickname…" : "Change nickname…", icon: "✎", disabled: !!why, tip, run: why ? null : () => nickFlow(s, uid) },
    has && { label: self ? "Reset my nickname" : "Reset nickname", icon: "undo", disabled: !!why, tip, run: why ? null : () => nickReset(s, uid) },
  ].filter(Boolean);
}
// @name in a message opens that member's card (nickname or name, as typed)
export function memberByName(s, name) {
  const want = String(name || "").toLowerCase();
  if (!s || !s.g || !want) return null;
  const is = (uid, n) => dispName(s, uid, n).toLowerCase() === want || srvName(s, uid, n).toLowerCase() === want || n.toLowerCase() === want; // (my private nickname too)
  for (const r of s.g.roster.values()) if (!r.left && is(r.uid, r.name)) return r.uid;
  const p = s.members.find((m) => UID_RE.test(m.s) && is(m.s, m.n));
  return p ? p.s : null;
}
