import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { cleanTask } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn } from "../kit/form.js";
import { lsEmpty } from "../kit/list.js";
import { closePanel, panelOf, pnItem, sidePanel } from "../kit/panel.js";
import { authAt, iCan } from "../server/governance.js";
import { createInvite } from "../protected/invites.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/options.js";
import { dispName } from "../people/profiles.js";
import { boxFor, loadChannel, loadOlder } from "../chat/incoming.js";
import { snippet } from "../chat/files.js";
import { cur, curChannel } from "../render/render.js";
import { renderLog, scheduleRender } from "../render/log.js";
import { fmtWhen } from "../render/message.js";
import { confirmBox } from "../ui/dialogs.js";
import { sendEvent, setCompose } from "../chat/actions.js";
import { nowSrv } from "./disappearing.js";
import { jumpToMessage } from "../chat/message-links.js";
import { issueBoardOn, issueViewToggle } from "./issue-board.js";
import { taskDialog } from "./tasks.js";

// ---------- issue mode ----------
// A channel can track its messages as issues (an #improvements channel: every idea or bug is one).
//   {k:"channel-settings", id, issues: true|false, issueTriage: "everyone"|null}   in the settings log, Manage
//                       channels (checkChan → chanExtraWhy), so only in an owned server. issueTriage "everyone": every
//                       member may set statuses.
//   {k:"issue", ref: "<message row id>", st: "open"|"doing"|"done"|"wontfix"|null}   signed, in the channel's room,
//                       with the message's exp (outExp: ref). null = not an issue. The latest valid one per ref
//                       (row-id order) wins.
//   {k:"issue", ref, as: {u, d}}   who the issue is for and its day (src/features/tasks.js); who may: the author, Manage
//                       messages, every member with issueTriage "everyone"
//   {k:"issue-archive", ids: ["<row id>", ... ≤ 200], un?: true}   signed, in the channel's room; exp = the latest
//                       expiry of the messages it names when all of them disappear (else none). un: unarchive.
// A top-level message (not a reply, not in a thread) posted while the channel was in issue mode (as of its row:
// authAt) is "open" by itself, no event needed. Who may set a status (judged at the event's row): the message's
// signed author (open / done / wontfix on their own), the person it was given to then (any status), anyone with Manage messages in the channel (anyone signed in
// a server nobody owns), and every member when issueTriage was "everyone" then. Archive / unarchive: Manage messages,
// or the author for their own. Unsigned, forged or unauthorized events never count, the same in every app, on a
// reload and for a late joiner.
// Events are kept per box (box.iss / box.isa: ref -> [{rid, s, mm, tri, st | un}], row-id order) and judged when
// needed against their message (issueOf, which knows its author), so one that arrives before its message (older
// pages) still counts. Archived issues leave the log (appendMessage → issueHides) while the channel is in issue
// mode; the 🗄 View archived list has them (jump shows one again, "Unarchive"). Search, the inbox, unread counts
// and threads are unchanged. The counts and the archived list cover the loaded messages.
export const ISS_ST = {
  open: { label: "Open", icon: "iss-open" },
  doing: { label: "In progress", icon: "iss-doing" },
  done: { label: "Done", icon: "iss-done" },
  wontfix: { label: "Won't fix", icon: "iss-wontfix" },
};
export const ISS_ORDER = ["open", "doing", "done", "wontfix"];
const ISS_REF = /^\d{1,18}$/;
const ISS_SELF = new Set(["open", "done", "wontfix"]); // what an author may set on their own message
// filter: "<server>|<channel>" -> a status (else all); peek: "<server>|<id>" archived issues shown again (jumped to);
// last: the last message whose issue menu was opened ({sv, ch, id, at}: /done without a reply, for ISS_LAST_MS)
export const ISS = { filter: new Map(), peek: new Set(), last: null, sig: "" };
const ISS_LAST_MS = 5 * 60e3; // a menu opened longer ago than this doesn't pick /done's target
export const issueMode = (s, chId) => !!s && !!s.g && !s.dm && !!chId && !!s.channels.get(chId) && (chanOf(s.g, chId) || {}).issues === true && !isPostChan(s, chId);
export const issueModeAt = (s, chId, rowId) => !!s && !s.dm && (chanOf(authAt(s, rowId), chId) || {}).issues === true;
const issKey = (s, chId) => s.id + "|" + chId;
export const issFilter = (s, chId) => ISS.filter.get(issKey(s, chId)) || "all";
export const issueSlashOk = (k) => k === "main" && issueMode(cur(), cur() && cur().current);
// handleRowInner's part: keep a signed issue / issue-archive event; true when it was kept
export function issueRow(s, box, chId, row, p, gate) {
  if (!gate.ok || s.dm) return false; // signed only
  const rid = Number(row.id);
  const e = { rid, s: String(p.s || ""), mm: gate.mm || !gate.sec, tri: (chanOf(authAt(s, rid), chId) || {}).issueTriage === "everyone" };
  let kept = false;
  const add = (map, ref, x) => {
    if (!ISS_REF.test(ref) || Number(ref) >= rid) return; // only about earlier rows
    const l = map.get(ref) || [];
    if (l.some((y) => y.rid === rid)) return;
    l.push(x); l.sort((a, b) => a.rid - b.rid);
    const own = l.filter((y) => y.s === x.s); // (judged later, so nobody's may push out anybody else's: of each person's the newest 200 stay)
    if (own.length > 200) l.splice(l.indexOf(own[0]), 1);
    map.set(ref, l);
    kept = true;
  };
  if (p.k === "issue" && p.as) { // (tasks)
    const as = cleanTask(p.as);
    if (as) add(box.ist ||= new Map(), String(p.ref ?? ""), { ...e, n: clean(p.n, 30) || "someone", at: row.created_at, as });
  } else if (p.k === "issue") {
    if (!(p.st === null || (typeof p.st === "string" && Object.prototype.hasOwnProperty.call(ISS_ST, p.st)))) return false;
    add(box.iss ||= new Map(), String(p.ref ?? ""), { ...e, st: p.st });
  } else {
    if (!Array.isArray(p.ids)) return false;
    for (const x of p.ids.slice(0, 200)) add(box.isa ||= new Map(), String(x), { ...e, un: p.un === true });
  }
  return kept;
}
// a message's issue state: {st, arch, task} or null (not an issue)
export function issueOf(s, box, m) {
  if (!m || !box || m.th || m.local || m.deleted) return null;
  const own = (e) => !!m.v && e.s === m.s;
  let st = m.iss0 ? "open" : null, arch = false, task = null;
  const tasks = ((box.ist && box.ist.get(m.id)) || []).filter((e) => e.mm || e.tri || own(e)); // (tasks)
  const given = (e) => { let u = null; for (const t of tasks) if (t.rid < e.rid) u = t.as.u; return u === e.s; }; // it was theirs then
  for (const e of (box.iss && box.iss.get(m.id)) || []) if (e.mm || e.tri || (own(e) && ISS_SELF.has(e.st)) || (e.st && given(e))) st = e.st;
  for (const e of (box.isa && box.isa.get(m.id)) || []) if (e.mm || own(e)) arch = !e.un;
  const last = tasks[tasks.length - 1];
  if (last && (last.as.u || last.as.d)) task = { ...last.as, s: last.s, n: last.n, at: last.at, rid: last.rid };
  return st ? { st, arch, task } : null;
}
// what I may do now (the UI; every app checks again on arrival)
export function issueMay(s, m, st) {
  if (issueTriage(s, m) || (!!m.v && m.s === s.me && ISS_SELF.has(st))) return true;
  const i = st ? issueOf(s, boxFor(s, m.vch), m) : null;
  return !!(i && i.task && i.task.u === s.me);
}
const issueTriage = (s, m) => !s.g || !s.g.secured || iCan(s, P.MANAGE_MESSAGES, m.vch) || (chanOf(s.g, m.vch) || {}).issueTriage === "everyone";
export const issueMayGive = (s, m) => issueTriage(s, m) || (!!m.v && m.s === s.me); // (tasks)
export const issueMayArchive = (s, m) => !s.g || !s.g.secured || iCan(s, P.MANAGE_MESSAGES, m.vch) || (!!m.v && m.s === s.me);
export const issueMayAny = (s, m) => ISS_ORDER.some((k) => issueMay(s, m, k)) || issueMayArchive(s, m);
// appendMessage's part: archived issues leave the log (unless jumped to), and the filter
export function issueHides(s, box, m) {
  if (m.th || m.local || !m.vch || !issueMode(s, m.vch)) return false;
  if (ISS.peek.has(s.id + "|" + m.id)) return false;
  const i = issueOf(s, box, m), f = issFilter(s, m.vch);
  if (i && i.arch) return true;
  return f !== "all" && (!i || i.st !== f);
}
// a new event: redraw what shows it
export function issueChanged(s, chId, viewing) {
  if (viewing) scheduleRender(); // (renderLog → issueHead)
}
// the pill in an issue's name line; a click opens the status menu when I may change something
export function issuePill(s, m, i) {
  const st = ISS_ST[i.st], may = issueMayAny(s, m);
  const kids = [mkEl("i", { class: "iss-dot", "aria-hidden": "true" }), mkEl("span", { text: st.label }), i.arch ? mkEl("span", { class: "iss-arch-tag", text: "· archived" }) : null];
  if (!may) return mkEl("span", { class: "iss-pill iss-" + i.st, title: "Issue: " + st.label + (i.arch ? " (archived)" : "") }, ...kids);
  return mkEl("button", { type: "button", class: "iss-pill iss-" + i.st, title: "Issue: " + st.label + (i.arch ? " (archived)" : "") + " · click to change", "aria-haspopup": "menu",
    onclick: (e) => { e.stopPropagation(); issueMenu(s, m, e.currentTarget); } }, ...kids);
}
// the entries: the statuses (one I may not set says so), Not an issue, who has it, Archive / Unarchive
function issueItems(s, m) {
  const i = issueOf(s, boxFor(s, m.vch), m), now = i ? i.st : null, out = [];
  for (const k of ISS_ORDER) if (k === now || issueMay(s, m, k)) out.push({ label: ISS_ST[k].label, icon: ISS_ST[k].icon, cls: "iss-" + k, ...(now ? { picked: k === now } : {}), run: () => (k === now ? null : issueSet(s, m, k)) });
  if (now && issueMay(s, m, null)) out.push({ label: "Not an issue", icon: "x", run: () => issueSet(s, m, null) });
  const more = [now && issueMayGive(s, m) && issueGive(s, m, i), now && issueMayArchive(s, m) && { label: i.arch ? "Unarchive" : "Archive", icon: "archive", hint: i.arch ? "" : "Out of the channel, under View archived", run: () => issueArchiveOne(s, m, i.arch) }].filter(Boolean);
  return more.length ? [...out, "-", ...more] : out;
}
// the menu item that gives an issue to someone (tasks)
export const issueGive = (s, m, i) => ({ label: i.task ? "Change person or day…" : "Give to someone…", icon: "user-plus", run: () => taskDialog(s, { m, key: null, text: snippet(m, 100), task: i.task }) });
const issueNow = (s, m) => { const i = issueOf(s, boxFor(s, m.vch), m); return i ? ISS_ST[i.st].label + (i.arch ? ", archived" : "") : ""; };
export function issueMenu(s, m, at) {
  ISS.last = { sv: s.id, ch: m.vch, id: m.id, at: Date.now() };
  if (!issueMayAny(s, m)) return toast("Only the person who posted it, the person it was given to, or someone with Manage messages, can change this issue");
  return openMenu(at, () => issueItems(s, m), { kind: "issue", label: "Issue status", head: { title: "Issue status", sub: snippet(m, 60), icon: "issue" } });
}
// in a message's menu: Issue status ▸
menuAdd("message", "org", { id: "issue", name: "Issue status", short: "Issue", icon: "issue", at: 20, make: ({ s, m }) => {
  if (m.th || !m.vch || !issueMode(s, m.vch) || !issueMayAny(s, m)) return null;
  const now = issueNow(s, m);
  return { label: now ? "Issue status" : "Mark as an issue", value: now, sub: () => { ISS.last = { sv: s.id, ch: m.vch, id: m.id, at: Date.now() }; return issueItems(s, m); } };
} });
export async function issueSet(s, m, st) {
  if (!issueMay(s, m, st)) return toast(st === "doing" ? "Only people with Manage messages can mark an issue In progress" : "You can't change this issue's status");
  await withFeedback(null, () => sendEvent(s, m.vch, { k: "issue", ref: m.id, st }),
    { done: st ? `Marked ${ISS_ST[st].label}` : "No longer an issue", fail: "Status not changed" });
}
// archive (or unarchive) messages of a channel: one event per 200
async function issueArchive(s, chId, list, un = false) {
  for (let i = 0; i < list.length; i += 200) {
    const part = list.slice(i, i + 200), exps = part.map((m) => m.exp || 0);
    const body = { k: "issue-archive", ids: part.map((m) => m.id), ...(un ? { un: true } : {}) };
    if (exps.every((x) => x > 0)) body.exp = Math.max(...exps); // all of them disappear: so does the event
    await sendEvent(s, chId, body);
  }
}
export function issueArchiveOne(s, m, un) {
  if (!issueMayArchive(s, m)) return toast("Only the person who posted it, or someone with Manage messages, can archive this issue");
  return withFeedback(null, () => issueArchive(s, m.vch, [m], un), { done: un ? "Unarchived" : "Archived: find it under View archived", fail: un ? "Not unarchived" : "Not archived" });
}
// the loaded issues that are over (Done, Won't fix) and still in the channel, and that I may archive
const issueOver = (s, chId, box = boxFor(s, chId)) => box.rows.filter((m) => { const i = issueOf(s, box, m); return i && !i.arch && (i.st === "done" || i.st === "wontfix") && !(m.exp && m.exp <= nowSrv()) && issueMayArchive(s, m); });
// /archive done: every Done and Won't fix issue of the channel (the loaded ones, after up to 10 older pages)
async function issueArchiveDone(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !issueMode(s, chId)) return toast("Issue mode isn't on in this channel");
  const box = boxFor(s, chId);
  if (!box.loaded) await loadChannel(s, chId);
  for (let i = 0; i < 10 && box.more; i++) { const was = box.firstId; await loadOlder(s, chId); if (box.firstId === was) break; }
  const mod = !s.g.secured || iCan(s, P.MANAGE_MESSAGES, chId);
  const list = issueOver(s, chId);
  if (!list.length) return toast(`No Done or Won't fix issues to archive in #${c.name}` + (mod ? "" : " (you can archive your own)"));
  const n = list.length, one = n === 1;
  await confirmBox({
    title: `Archive ${n} finished issue${one ? "" : "s"}?`, ok: "Archive",
    text: `${one ? "1 issue" : n + " issues"} marked Done or Won't fix in #${c.name} will leave the channel for everyone. ` + (mod ? "" : "You can only archive your own. ") + "They stay under View archived, where they can be unarchived.",
    run: async () => { await issueArchive(s, chId, list); return `Archived ${n}`; }, fb: { busy: "Archiving…", done: "Archived", fail: "Not archived" },
  });
}
// /done, /issue <status>: the message I'm replying to, else the last one whose issue menu I opened
export function issueTarget(s, chId) {
  const box = boxFor(s, chId);
  const re = S.compose && S.compose.mode === "reply" ? box.byId.get(S.compose.id) : null;
  if (re) return re;
  const l = ISS.last;
  return l && l.sv === s.id && l.ch === chId && Date.now() - l.at < ISS_LAST_MS ? box.byId.get(l.id) || null : null;
}
export const ISS_WORDS = { open: "open", reopen: "open", doing: "doing", progress: "doing", "in-progress": "doing", wip: "doing", done: "done", fixed: "done", closed: "done",
  wontfix: "wontfix", "won't-fix": "wontfix", "wont-fix": "wontfix", none: null, off: null, "not-an-issue": null };
export function slashIssue(k, arg) {
  const s = cur(), chId = s && s.current;
  if (k !== "main" || !issueMode(s, chId)) return toast("Issue commands work in a channel with issue mode on");
  const w = String(arg || "").trim().toLowerCase().replace(/\s+/g, "-");
  if (!Object.prototype.hasOwnProperty.call(ISS_WORDS, w)) return toast("Usage: /issue open | doing | done | wontfix | none (as a reply to the issue)");
  const m = issueTarget(s, chId);
  if (!m || m.local || m.deleted) return toast("Reply to the issue first (↩ Reply), then send the command");
  if (S.compose && S.compose.mode === "reply") setCompose(null);
  issueSet(s, m, ISS_WORDS[w]);
}
export function slashArchive(k, arg) {
  const s = cur();
  if (k !== "main" || !s || !issueMode(s, s.current)) return toast("Issue commands work in a channel with issue mode on");
  if (String(arg || "").trim().toLowerCase() !== "done") return toast("Usage: /archive done (archives every Done and Won't fix issue in this channel)");
  issueArchiveDone(s, s.current);
}
// the filter bar under the channel header: All / Open / In progress / Done / Won't fix with counts, 🗄 View archived (N)
function issueCounts(s, chId) {
  const box = boxFor(s, chId), n = { all: 0, open: 0, doing: 0, done: 0, wontfix: 0, arch: 0 }, now = nowSrv();
  for (const m of box.rows) {
    if (m.exp && m.exp <= now) continue;
    const i = issueOf(s, box, m);
    if (!i) continue;
    if (i.arch) n.arch++; else { n.all++; n[i.st]++; }
  }
  return n;
}
function issueSetFilter(s, chId, f) {
  if (f === "all") ISS.filter.delete(issKey(s, chId)); else ISS.filter.set(issKey(s, chId), f);
  for (const k of [...ISS.peek]) if (k.startsWith(s.id + "|")) ISS.peek.delete(k); // jumped-to archived ones go back
  renderLog();
}
export function issueHead(s, c) {
  let bar = $("issueBar");
  const on = !!(s && c && S.current === s.id && issueMode(s, c.id) && !nsfwBlocked(s, c));
  const p = panelOf("issues"), other = p && (!on || p._ch !== c.id || p._sv !== s.id);
  if (other) closePanel(); // another channel now
  if (!on) { if (bar) bar.remove(); ISS.sig = ""; return; }
  const n = issueCounts(s, c.id), f = issFilter(s, c.id);
  if (p && !other) p._again();
  const sig = [s.id, c.id, f, n.all, n.open, n.doing, n.done, n.wontfix, n.arch, issueBoardOn(s, c.id)].join("|"); // (issue board: List | Board)
  if (bar && ISS.sig === sig) return;
  ISS.sig = sig;
  if (!bar) {
    bar = mkEl("div", { id: "issueBar", class: "iss-bar", role: "toolbar", "aria-label": "Issues" });
    $("log").parentElement.before(bar);
    if (window.ResizeObserver) new ResizeObserver(() => issFade(bar.querySelector(".iss-chips"))).observe(bar);
  }
  const chip = (k, label) => mkEl("button", { type: "button", class: "iss-chip" + (k !== "all" ? " iss-" + k : "") + (f === k ? " on" : ""), "aria-pressed": String(f === k),
    "data-k": k, title: k === "all" ? "Every message" : `Only ${label} issues`, onclick: () => issueSetFilter(s, c.id, k) },
    k !== "all" ? mkEl("i", { class: "iss-dot", "aria-hidden": "true" }) : null, mkEl("span", { text: label }), mkEl("span", { class: "n", text: String(n[k]) }));
  // the chips scroll sideways in their own strip (no scrollbar, faded edges where there's more); View archived stays
  // outside it, so it never covers a chip. Redrawn on every filter change: keep the scroll position and the focus.
  const old = bar.querySelector(".iss-chips"), left = old ? old.scrollLeft : 0;
  const had = bar.contains(document.activeElement) && document.activeElement.dataset.k;
  const strip = mkEl("div", { class: "iss-chips", onscroll: () => issFade(strip) }, chip("all", "All"), ...ISS_ORDER.map((k) => chip(k, ISS_ST[k].label)));
  strip.addEventListener("wheel", (e) => { // a mouse wheel scrolls it sideways
    if (strip.scrollWidth <= strip.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); strip.scrollLeft += e.deltaY;
  }, { passive: false });
  // (the same button every time: the list that is open belongs to it)
  const arch = bar.querySelector("#issueArchBtn") || mkEl("button", { type: "button", id: "issueArchBtn", class: "iss-chip iss-arch-btn", title: "Archived issues of this channel", onclick: () => openIssueArchive() }), onArch = document.activeElement === arch;
  arch.setAttribute("aria-label", `View archived (${n.arch})`);
  arch.replaceChildren(mkEl("span", { ico: "archive" }), mkEl("span", { class: "hide-sm", text: "View archived" }), mkEl("span", { class: "n", text: String(n.arch) }));
  bar.replaceChildren(issueViewToggle(s, c), strip, arch);
  emojify(bar);
  strip.scrollLeft = left;
  if (onArch) arch.focus({ preventScroll: true });
  if (had) { const b = strip.querySelector(`[data-k="${had}"]`); if (b) b.focus({ preventScroll: true }); }
  issFade(strip);
}
function issFade(strip) {
  if (!strip) return;
  const max = strip.scrollWidth - strip.clientWidth;
  strip.classList.toggle("fade-l", max > 1 && strip.scrollLeft > 1);
  strip.classList.toggle("fade-r", max > 1 && strip.scrollLeft < max - 1);
}
// 🗄 View archived: a read-only list (status, jump, Unarchive); the loaded messages, "Load older" for more
export function openIssueArchive() {
  const s = cur(), c = curChannel();
  if (!s || !c || !issueMode(s, c.id)) return toast("Issue mode isn't on in this channel");
  const box = boxFor(s, c.id);
  const list = () => { const now = nowSrv(); return box.rows.filter((m) => !(m.exp && m.exp <= now) && (issueOf(s, box, m) || {}).arch).reverse(); }; // newest first
  const sigOf = () => { const l = list(); return l.map((m) => m.id + issueOf(s, box, m).st + (issueMayArchive(s, m) ? 1 : 0)).join() + "|" + box.more + "|" + (!l.length && issueOver(s, c.id).length > 0); };
  const p = sidePanel("issues", { title: "Archived issues", sub: "#" + c.name, icon: "archive", btn: $("issueArchBtn"), draw: () => {
    const l = list(), more = box.more && mkEl("div", { class: "srch-more" }, fmBtn({ label: "Load older messages", icon: "history", small: true, fb: { busy: "Loading…", done: "Loaded" }, run: async () => { await loadOlder(s, c.id); if (p) p.draw(); } }));
    if (!l.length) return [lsEmpty({ icon: "archive", title: box.more ? "None among the loaded messages" : "No archived issues yet", text: box.more ? "Older messages may have some." : "What is done, or won't be fixed, can move here from the channel.",
      act: issueOver(s, c.id).length > 0 && { label: "Archive what's finished…", primary: true, tip: "The same as /archive done", run: () => issueArchiveDone(s, c.id) } }), more];
    return [...l.map((m) => {
      const i = issueOf(s, box, m);
      return pnItem({ pic: memberAvatar(m.n, m.s, "avatar", s), who: m.v ? dispName(s, m.s, m.n) : m.n, when: fmtWhen(m.at), text: snippet(m, 200), badges: [mkEl("span", { class: "fm-pill iss-tag iss-" + i.st }, ISS_ST[i.st].label)], run: () => issueJump(s, c.id, m.id),
        acts: issueMayArchive(s, m) ? [{ icon: "undo", label: "Take it out of the archive", run: () => withFeedback(null, () => issueArchive(s, c.id, [m], true), { done: "Unarchived", fail: "Not unarchived" }) }] : [] });
    }), more];
  } });
  if (!p) return;
  p._ch = c.id; p._sv = s.id;
  let sig = sigOf();
  p._again = () => { const now = sigOf(); if (now !== sig) { sig = now; p.draw(); } };
}
// jump to an archived issue: it shows in the log again (marked archived) until the filter changes
export function issueJump(s, chId, id) {
  ISS.peek.add(s.id + "|" + id);
  ISS.filter.delete(issKey(s, chId));
  if (S.current === s.id && s.current === chId) renderLog({ keep: true });
  jumpToMessage(s.id, chId, id);
}
if (DEMO) window.hiveIssues = { ISS, issueOf, issueMode, issueMay, issueSet, issueArchive, issueArchiveDone, issueCounts, openIssueArchive, sendEvent, boxFor, createInvite, cur }; // test handle
