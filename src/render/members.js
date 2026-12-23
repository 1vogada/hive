import { UID_RE } from "../shared/basics.js";
import { aiShut, P, P_ALL, permsIn, topPos } from "../shared/governance.js";
import { chanOf, setChan } from "../shared/gov-rules.js";
import { ckCur } from "../shared/keys.js";
import { $, DEMO } from "../core/constants.js";
import { colorFor, initials, store, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { netBraked, netBrakeText } from "../core/transport.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmTick } from "../kit/form.js";
import { lsRows } from "../kit/list.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { openChannelSettings } from "../channels/settings.js";
import { canSee } from "../channels/private.js";
import { memberGroups, memberRow } from "../server/member-list.js";
import { avatarRef, dispName, profileLocal } from "../people/profiles.js";
import { paintImg } from "../people/pictures.js";
import { renderBell } from "../chat/notifications.js";
import { cur } from "./render.js";
import { confirmBox } from "../ui/dialogs.js";
import { renderMyStatus } from "../settings/status.js";
import { nowSrv } from "../features/disappearing.js";
import { pluginsView } from "../plugins/rpc.js";
import { plActTyping } from "../plugins/activity.js";
import { splitTyping } from "../features/split.js";
import { topBarNum } from "../ui/top-bar.js";

export function renderMembers() {
  pluginsView("members"); // (plugins)
  const s = cur();
  const ul = $("memberList"), keys = lsRows(ul, "li[data-member]", (li) => li.dataset.member);
  ul.textContent = "";
  const list = s ? s.members : [];
  const online = list.filter((m) => m.st !== "invisible").length;
  topBarNum("members", online);
  $("onlineCount2").textContent = online;
  const c = memTabChan(s);
  let groups = null;
  if (c) { // two tabs: who can see the open channel (canSee) and everyone else, each grouped as before
    const seen = new Map(), sees = (m) => { if (!seen.has(m.s)) seen.set(m.s, canSee(s, s.current, m.s)); return seen.get(m.s); };
    const gin = memberGroups(s, sees), gout = memberGroups(s, (m) => !sees(m)), gall = memberGroups(s);
    const count = (gs) => gs.reduce((n, g) => n + g.list.length, 0);
    const tab = memTab();
    memTabsDraw(c, tab, count(gin), count(gout), count(gall));
    groups = tab === "out" ? gout : tab === "all" ? gall : gin;
    if (!groups.length) ul.append(mkEl("li", { class: "mempty", text: tab === "out" ? `Everyone here can see #${c.name}` : `Nobody can see #${c.name}` }));
  } else memTabsDraw(null);
  if (!s) return;
  s.memAt = nowSrv(); // drawn as of now (onPresence: timeoutEnded)
  groups = groups || memberGroups(s); // hoisted roles, Online, Offline
  for (const g of groups) {
    if (groups.length > 1 || g.title !== "Online") ul.append(mkEl("li", { class: "mgroup", text: `${g.title} — ${g.list.length}` }));
    for (const m of g.list) { const li = memberRow(s, m), b = c && chanAccBtn(s, m.s); if (b) li.append(b); ul.append(li); } // Add to / Remove from #channel
  }
  keys();
}

// --- member list tabs: "In #channel" (members who can see the open channel, canSee: View channel with
// the channel's overrides, its minimum role, the owner and Administrators always) and "Others" (the rest
// of the server). Servers only, not DMs / group DMs; a thread follows its channel (s.current). The tab is
// a device UI pref (hive-memtab: "in" | "out" | "all"), the same in every server. "All" lists every member.
let memTabV = null;
const MEM_TABS = ["in", "out", "all"];
const memTab = () => (memTabV ??= MEM_TABS.includes(store.get("hive-memtab")) ? store.get("hive-memtab") : "in");
const memTabChan = (s) => (s && !s.dm && s.current && s.channels.get(s.current)) || null;
function memTabSet(id) {
  const bar = $("memTabs"), had = bar.contains(document.activeElement);
  memTabV = id;
  store.set("hive-memtab", id);
  renderMembers();
  $("memberList").scrollTop = 0;
  if (had) { const b = $("memTab-" + id); if (b) b.focus(); }
}
function memTabsDraw(c, tab, nIn, nOut, nAll) {
  const bar = $("memTabs");
  bar.hidden = !c;
  const a = document.activeElement, keep = bar.contains(a) ? a.dataset.tab : null; // redraws (presence) keep the focus
  bar.textContent = "";
  if (!c) return;
  // (in a narrow list only the chosen one shows its number, so that the channel's name has room: all say it in their tooltip)
  const some = (n, what) => `${n} member${n === 1 ? "" : "s"} ${what}`;
  for (const [id, label, n, tip] of [["in", "#" + c.name, nIn, some(nIn, `who can see #${c.name}`)], ["out", "Others", nOut, some(nOut, `who can't see #${c.name}`)], ["all", "All", nAll, some(nAll, "in this server")]]) {
    const on = id === tab;
    const b = mkEl("button", { type: "button", id: "memTab-" + id, class: "mem-tab" + (on ? " on" : ""), role: "tab", "aria-selected": String(on), "aria-controls": "memberList", tabindex: on ? "0" : "-1", title: tip, onclick: () => memTabSet(id) },
      mkEl("span", { class: "mt-label", text: label }), mkEl("span", { class: "mt-n", text: String(n), "aria-hidden": "true" }));
    b.dataset.tab = id;
    bar.append(b);
  }
  bar.onkeydown = (e) => { // ← → move between the tabs (wrapping), Home, End: move to the tab and show it
    const k = e.key, i = MEM_TABS.indexOf(memTab()), n = MEM_TABS.length;
    const to = k === "Home" ? MEM_TABS[0] : k === "End" ? MEM_TABS[n - 1] : k === "ArrowRight" ? MEM_TABS[(i + 1) % n] : k === "ArrowLeft" ? MEM_TABS[(i + n - 1) % n] : null;
    if (!to || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    memTabSet(to);
  };
  if (keep) { const b = $("memTab-" + keep); if (b) b.focus(); }
}

// --- let a member into the open channel, or out of it, in one click (member list tabs, member menu, profile ⋯).
// A member override (channel-perms, t "m") on top of what they already have there: Add allows View channel and
// clears its deny (plus Send messages / Add reactions, ticked by default); Remove denies View channel. Who may:
// Manage channels in that channel, and only members below their top role (the owner: anyone), like chPermsTab's
// canTarget; the bits must all be ones they have (checkOverride). Not for the owner or Administrators (they always
// see it), not for an AI member in a user-only channel (aiShut: refused, with the way to change the mode). A private
// channel's own key reaches them through ckTick (ckAllowed follows View channel), the next Hive online that has it.
const chanAccOw = (g, ch, uid) => ((chanOf(g, ch) || { ow: { m: new Map() } }).ow.m.get(uid) || [0, 0]);
// would uid see ch with this member override? (minimum role, bans, AI modes all count: permsIn on a copy)
function chanAccSees(g, ch, uid, a, d) {
  const x = { ...g, chans: new Map(g.chans) }, c = chanOf(g, ch), m = new Map(c ? c.ow.m : []);
  if (a || d) m.set(uid, [a, d]); else m.delete(uid);
  setChan(x, ch, { ow: { r: c ? c.ow.r : new Map(), m } });
  return !!(permsIn(x, uid, ch, nowSrv()) & P.VIEW_CHANNEL);
}
// what I may do for uid in the open channel: null (nothing to offer) or {add, c, uid, label, o, why?, link?}
//   why: shown disabled with that reason; link: the Channel settings tab the reason points to
function chanAccOf(s, uid) {
  const c = memTabChan(s), g = s && s.g;
  if (!c || !g || !g.secured || !UID_RE.test(uid || "") || uid === s.me || g.bans.has(uid) || !iCan(s, P.MANAGE_CHANNELS, c.id)) return null;
  const owner = isOwner(s), V = P.VIEW_CHANNEL, ch = "#" + c.name;
  if (!owner && (uid === g.owner || topPos(g, uid) >= topPos(g, s.me))) return null; // not mine to change (canTarget)
  const add = !canSee(s, c.id, uid), o = chanAccOw(g, c.id, uid), mine = owner ? P_ALL : permsIn(g, s.me);
  const r = { add, c, uid, label: (add ? "Add to " : "Remove from ") + ch, o };
  if (add) {
    if (aiShut(g, uid, c.id)) return { ...r, why: "User-only channel: AI can't be added. Switch the channel to AI + users in Channel settings → AI", link: "ai" };
    if (!chanAccSees(g, c.id, uid, o[0] | V, o[1] & ~V)) {
      const min = (chanOf(g, c.id) || {}).minRole;
      return min ? { ...r, why: `${ch} has a minimum role (${(g.roles.get(min) || {}).name || "a deleted role"}): change it in Channel settings → Access`, link: "access" }
        : { ...r, why: `Even with an override they wouldn't see ${ch}. See Channel settings → Permissions`, link: "perms" };
    }
  } else {
    if (uid === g.owner || (permsIn(g, uid) & P.ADMIN)) return { ...r, why: `${uid === g.owner ? "The server owner sees" : "Administrators see"} every channel: they can't be removed from ${ch}` };
    if (chanAccSees(g, c.id, uid, o[0] & ~V, o[1] | V)) return { ...r, why: `They'd still see ${ch}. See Channel settings → Permissions`, link: "perms" };
  }
  if ((o[0] | o[1]) & ~V & ~mine) return { ...r, why: `Their override in ${ch} has permissions you don't have: change it in Channel settings → Permissions`, link: "perms" };
  return r;
}
function chanAccLink(s, x) {
  if (!x.link) return null;
  return () => {
    const pc = $("dlgProfile");
    if (pc && pc.open) pc.close();
    openChannelSettings(s, x.c.id, x.link, x.link === "perms" ? "m:" + x.uid : ""); // (what is set for them, open)
  };
}
// in a member's menu. One that can't be done here says why, and opens the settings where it can
menuAdd("member", "edit", { id: "chan-access", name: "Add to or remove from this channel", short: "Access", icon: "user-plus", at: 50, make: ({ s, uid }) => {
  const x = chanAccOf(s, uid);
  if (!x || (x.why && !x.link)) return null; // the owner / Administrators: only the hover button says why
  return { label: x.label, icon: x.add ? "user-plus" : "user-minus", danger: !x.add, ...(x.why ? { hint: x.why, run: chanAccLink(s, x) } : { run: () => chanAccFlow(s, uid) }) };
} });
// the hover / focus button on a member list row (renderMembers)
function chanAccBtn(s, uid) {
  const x = chanAccOf(s, uid);
  if (!x) return null;
  const name = dispName(s, uid, nameOf(s, uid)), run = x.why ? chanAccLink(s, x) : () => chanAccFlow(s, uid);
  const tip = x.why ? x.why + (run ? " (click to open it)" : "") : `${x.label}: ${x.add ? name + " can see it then" : name + " won't see it anymore"}`;
  return mkEl("button", { type: "button", class: "icon-btn mem-acc" + (x.add ? "" : " rm") + (x.why ? " off" : ""), ico: x.add ? "user-plus" : "user-minus", title: tip,
    "aria-label": `${x.label} (${name})` + (x.why ? ": " + x.why : ""), "aria-disabled": x.why && !run ? "true" : null,
    onclick: (e) => { e.stopPropagation(); if (run) run(); } });
}
async function chanAccFlow(s, uid) {
  const x = chanAccOf(s, uid);
  if (!x || x.why) { if (x) toast(x.why); return; }
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  const g = s.g, c = x.c, ch = "#" + c.name, name = dispName(s, uid, nameOf(s, uid)), V = P.VIEW_CHANNEL, o = x.o;
  const own = g.prot && !c.plain && !!ckCur(g, c.id), mine = isOwner(s) ? P_ALL : permsIn(g, s.me);
  const boxes = x.add ? [[P.SEND, "send messages"], [P.REACT, "add reactions"]].map(([bit, l]) => ({ bit, el: fmTick({ title: "Also let them " + l, on: !!(mine & bit), off: mine & bit ? "" : "You don't have this permission yourself, so you can't give it" }) })) : [];
  await confirmBox({
    title: x.add ? `Add ${name} to ${ch}?` : `Remove ${name} from ${ch}?`,
    text: x.add ? `${name} gets their own permission in ${ch}: View channel allowed.` + (own ? ` ${ch} has its own key: the next Hive online that has it shares it with ${name}, history included.` : "")
      : `${name} gets their own permission in ${ch}: View channel denied. They stop seeing it and its threads.` + (own ? ` ${ch} gets a new key without them; what they already read, they keep.` : ""),
    ok: x.add ? "Add to " + ch : "Remove from " + ch,
    extra: boxes.length ? () => boxes.map((b) => b.el) : null,
    run: () => {
      let a, d;
      if (x.add) {
        const more = boxes.reduce((n, b) => (b.el.input.checked ? n | b.bit : n), 0);
        a = o[0] | V | more; d = o[1] & ~(V | more);
      } else { a = o[0] & ~V; d = o[1] | V; }
      return sendGov(s, { k: "channel-perms", id: c.id, t: "m", tid: uid, a, d });
    },
    fb: x.add ? { busy: "Adding…", done: "Added", fail: "Not added" } : { busy: "Removing…", done: "Removed", fail: "Not removed" },
  });
}
if (DEMO) window.hiveChanAcc = { chanAccOf, chanAccSees, chanAccFlow }; // test handle

export function renderTyping() {
  const s = cur();
  const el = $("typing");
  splitTyping(); // (two chats side by side)
  if (!s || !s.current) { el.textContent = ""; plActTyping(0); return; } // (plugins)
  const names = [...s.typing.values()].filter((t) => t.c === s.current).map((t) => t.n);
  plActTyping(names.length); // (plugins)
  el.textContent = !names.length ? "" : names.length === 1 ? `${names[0]} is typing…`
    : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : "Several people are typing…";
}

export function renderStatus() {
  const s = cur();
  const st = s ? s.status : null;
  const dot = $("dot"), txt = $("statusText");
  if (!s) { dot.className = "dot"; txt.textContent = DEMO ? "demo mode" : "no server"; return; }
  txt.title = "";
  if (!DEMO && netBraked()) { dot.className = "dot bad"; txt.textContent = "database paused"; txt.title = netBrakeText(); return; } // (the database's brake)
  if (st === "SUBSCRIBED") { dot.className = "dot ok"; txt.textContent = DEMO ? "demo mode" : "connected"; }
  else if (st === "CHANNEL_ERROR" || st === "TIMED_OUT" || st === "CLOSED") { dot.className = "dot bad"; txt.textContent = "reconnecting…"; }
  else { dot.className = "dot wait"; txt.textContent = "connecting…"; }
}

// my picture as this server knows it, in el: the bar at the bottom left, menus and settings
export function paintMe(el) {
  el.textContent = initials(S.name || "?");
  el.style.background = colorFor(ID.uid || S.name || "?"); // (the colour everyone sees)
  el.classList.remove("has-img");
  const s = cur();
  paintImg(el, s || [...S.servers.values()][0] || null, (s && avatarRef(s, s.me)) || profileLocal().av);
  return el;
}
export function renderMe() {
  $("meName").textContent = S.name || "Set your name";
  paintMe($("meAvatar"));
  renderBell();
  renderMyStatus();
}
