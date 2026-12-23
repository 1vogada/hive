import { clean } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { nickScopeWhy } from "../shared/gov-rules.js";
import { toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu, redrawMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmDrop, fmGroup } from "../kit/form.js";
import { lsBar, lsFind, lsLong, lsRow } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { whenText } from "../kit/when.js";
import { iCan, isOwner, rolesOf } from "./governance.js";
import { nameOf } from "./rekey.js";
import { locked, saveKeys, serverRpc } from "../protected/keys.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { protTransfer } from "../protected/deletes.js";
import { quietError } from "./role-picker.js";
import {
  fmtDate, memberAvatar, openServerSettings, refreshServerSettings, renderServerSettings, roleChip, rosterAll, SD,
  uidTag,
} from "./settings-dialog.js";
import { peopleN, setMemberRole } from "./roles.js";
import { timedOut } from "./moderation.js";
import { fmtEnd, roleEnd, roleForDialog, roleTimeable } from "./ends.js";
import { badgeMarks } from "./badges.js";
import { closeProfile, openProfile } from "../people/profile-card.js";
import { warnCount } from "./warnings.js";
import { aiMemberTag, isBotUid } from "./ai-modes.js";
import { srvName } from "../people/profiles.js";
import { paintName } from "../people/name-style.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { memberMenu } from "../menus/member.js";
import { STATUSES } from "../settings/prefs.js";
import { roleItems } from "../ui/choosers.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- Server settings → Members ----------
// Everyone who joined, as rows that are made while scrolling: a click opens the profile card, ⋯ (or a right-click) the menu
// a person has everywhere, here also with "Transfer ownership" for the owner.
const MEM_SORTS = [["name", "By name"], ["new", "Newest first"], ["old", "Longest here first"], ["rank", "Highest role first"]];
let memSort = "name", memOnly = "", memSeen = { s: null, n: 0 }, memSoon = 0;
export const memberTools = (s) => (!s.dm && iCan(s, P.CREATE_INVITE) && !locked(s) ? [fmBtn({ label: "Invite people", icon: "user-plus", primary: true, run: () => openInviteDialog(s) })] : []);
// who the filter shows: {value: [label, icon, (m) => is it one of them]}; only what there is here, then the roles
function memFilters(s, all) {
  const g = s.g, on = new Set(s.members.map((m) => m.s));
  const list = [
    ["on", "Online now", "st-online", (m) => on.has(m.uid)], ["out", "Timed out", "timer", (m) => timedOut(s, m.uid) > 0], ["warned", "Warned", "warn", (m) => warnCount(s, m.uid) > 0],
    ["bot", "Bots", "bot", (m) => isBotUid(s, m.uid)], ["none", "Without a role", "tag", (m) => g.secured && g.roleOrder.length > 0 && !rolesOf(g, m.uid).length]].filter((x) => all.some(x[3])).map(([value, label, icon, fits]) => ({ value, label, icon, fits }));
  if (g.secured) for (const x of roleItems(s)) list.push({ ...x, group: "Has the role", fits: (m) => (g.memberRoles.get(m.uid) || []).includes(x.value) });
  return list;
}
function memRow(s, m, on) {
  const g = s.g, uid = m.uid, name = srvName(s, uid, m.name), roles = g.secured ? rolesOf(g, uid) : [], until = timedOut(s, uid), n = warnCount(s, uid), nm = mkEl("span", { text: name });
  paintName(nm, s, uid);
  const pic = memberAvatar(name, uid, "avatar", s), marks = badgeMarks(s, uid);
  if (on) { pic.dataset.st = on.st || (on.idle ? "idle" : "online"); pic.title = STATUSES[pic.dataset.st] || "Online"; }
  return lsRow({
    id: uid, title: uid === s.me ? mkEl("span", {}, nm, mkEl("span", { class: "mem-you", text: " (you)" })) : nm, pic, run: () => openProfile(s, uid, m.name, pic), menuAt: (at, row) => memberActions(s, m, at, row),
    badges: [marks, g.secured && uid === g.owner && mkEl("span", { class: "fm-pill" }, icon("crown"), "Owner"), aiMemberTag(s, uid), until > 0 && { text: `Timed out until ${whenText(until)}`, tone: "warn" }, n > 0 && { text: n === 1 ? "1 warning" : `${n} warnings`, tone: "warn" }].filter(Boolean),
    sub: [[name !== m.name && m.name, uidTag(uid), m.joined && `joined ${fmtDate(m.joined)}`].filter(Boolean).join(" · "), on && mkEl("span", { class: "fm-heard", text: ` · ${STATUSES[pic.dataset.st] || "Online"}` })], // (the dot on the picture, in words)
    when: roles.length ? mkEl("span", { class: "mem-roles" }, roles.slice(0, 2).map((rid) => roleChip(g.roles.get(rid), roleEnd(g, uid, rid))), roles.length > 2 && mkEl("span", { class: "fm-pill", title: roles.slice(2).map((rid) => g.roles.get(rid).name).join(", "), text: "+" + (roles.length - 2) })) : null,
  });
}
export function srvMembers(s, el) {
  const g = s.g, all = rosterAll(s).filter((m) => !g.bans.has(m.uid)), on = new Map(s.members.map((m) => [m.s, m])), named = new Map(all.map((m) => [m.uid, srvName(s, m.uid, m.name)]));
  if (memSeen.s !== s) { memSeen = { s, n: 0 }; memOnly = ""; }
  const filters = memFilters(s, all), at = (m) => (m.joined ? Date.parse(m.joined) : 0), rank = (m) => (g.secured ? (m.uid === g.owner ? Infinity : topPos(g, m.uid)) : 0), by = (a, b) => named.get(a.uid).localeCompare(named.get(b.uid), undefined, { numeric: true });
  if (memOnly && !filters.some((x) => x.value === memOnly)) memOnly = "";
  const order = { name: by, new: (a, b) => at(b) - at(a) || by(a, b), old: (a, b) => (at(a) || Infinity) - (at(b) || Infinity) || by(a, b), rank: (a, b) => rank(b) - rank(a) || by(a, b) };
  const shown = () => {
    const q = SD.memberQ.trim().toLowerCase(), only = filters.find((x) => x.value === memOnly);
    return all.filter((m) => (!only || only.fits(m)) && (!q || `${m.name}\n${named.get(m.uid)}`.toLowerCase().includes(q) || m.uid.toLowerCase().startsWith(q.replace(/^#/, "")))).sort(order[memSort] || by);
  };
  const count = mkEl("span", { role: "status" }), said = (n) => { count.textContent = n === all.length ? peopleN(n) : `${n} of ${peopleN(all.length)}`; };
  const find = lsFind({ label: "Search members", value: SD.memberQ, input: (v) => { SD.memberQ = v; show(); } });
  const only = filters.length > 0 && fmChoose({ label: "Show", none: "Everyone", items: filters, value: memOnly, set: (v) => { memOnly = v; show(); } });
  const list = lsLong({ label: "Members", items: shown(), seen: memSeen, cls: "mem-list", row: (m) => memRow(s, m, on.get(m.uid)),
    empty: () => (all.length ? { icon: "search", title: "Nobody found", text: "Nobody here fits what you picked.", act: { label: "Show everyone", run: () => { SD.memberQ = memOnly = ""; find.input.value = ""; if (only) only.put(""); show(); } } } : { icon: "users", title: "Nobody here yet", text: "People show up once they join with this version of Hive." }) });
  const show = () => { const l = shown(); list.items(l); said(l.length); };
  said(shown().length);
  // the next timeout that runs out: the page says so then
  clearTimeout(memSoon);
  const next = Math.min(...all.map((m) => timedOut(s, m.uid) || Infinity));
  if (next < Infinity) memSoon = setTimeout(() => { if (list.isConnected) refreshServerSettings(); }, Math.min(2 ** 31 - 1, next - nowSrv() + 300));
  el.append(...[(all.length > 5 || SD.memberQ || memOnly) && lsBar(find, only, fmDrop({ label: "Order", options: g.secured ? MEM_SORTS : MEM_SORTS.slice(0, 3), value: memSort, set: (v) => { memSort = v; show(); } })),
    fmGroup({ title: count, more: "Everyone who joined with this version of Hive, online or not. People with an older version only show while they're online.", bare: true }, list)].filter(Boolean));
}
// a member's menu, with what only fits here (the owner hands the server over)
const memberActions = (s, m, at, row) => memberMenu(s, { s: m.uid, n: m.name }, at, { table: true, owner: row, align: "end" });
// --- roles from a member's menu: right-click a member (member list, a name, picture or @mention in a message,
// the profile card's ⋯) → Roles ▸, a tick box per role. A toggle sends the member's new role list
// (member-roles) through sendGov, says how it went in a toast, and the tick boxes follow what's accepted
// (also changes made elsewhere: govChanged redraws an open menu).
// Why I can't give or take this role (null: I can). The same rules as checkRoles, from my side.
export function memberRoleWhy(s, uid, rid) {
  const g = s.g;
  if (!g || !g.secured) return "Roles need a server owner";
  if (!iCan(s, P.MANAGE_ROLES)) return "You need Manage roles to change roles";
  if (isOwner(s)) return null;
  if (uid === g.owner) return "You can't change the owner's roles";
  const top = topPos(g, s.me);
  if (uid !== s.me && topPos(g, uid) >= top) return `${nameOf(s, uid)}'s top role isn't below yours`;
  if (rolePos(g, rid) >= top) return "This role isn't below your own top role";
  if ((g.memberRoles.get(uid) || []).includes(rid)) return null; // (taking it away is fine)
  return g.roles.get(rid).perms & ~permsIn(g, s.me) ? "This role has permissions you don't have" : nickScopeWhy(g, s.me, g.roles.get(rid), null) ? "This role may change nicknames that you may not" : null;
}
const rolePending = new Map(); // "uid|rid" -> on: toggles on their way (shown ticked or not, busy)
const roleQueue = new Map(); // uid -> the last toggle's promise: one member's toggles go one after the other
function toggleMemberRole(s, uid, rid, on) {
  const k = uid + "|" + rid;
  if (rolePending.has(k)) return;
  rolePending.set(k, on);
  // setMemberRole sends the full list, so it waits for the toggle before (else that one would be undone)
  const p = (roleQueue.get(uid) || Promise.resolve()).then(() => setMemberRole(s, uid, rid, on)).catch((e) => console.error(e))
    .finally(() => { rolePending.delete(k); if (roleQueue.get(uid) === p) roleQueue.delete(uid); redrawMenu(); });
  roleQueue.set(uid, p);
}
// the submenu: one tick box per role (highest first), greyed with the reason as its tooltip
function roleSubItems(s, uid) {
  const g = s.g;
  if (!g || !g.roles) return [];
  const has = new Set(g.memberRoles.get(uid) || []);
  const list = g.roleOrder.filter((rid) => g.roles.has(rid)).map((rid) => {
    const r = g.roles.get(rid), k = uid + "|" + rid, busy = rolePending.has(k), why = memberRoleWhy(s, uid, rid);
    const end = roleEnd(g, uid, rid);
    return { id: rid, label: r.name, hint: end ? `until ${fmtEnd(end)}` : "", dot: r.color || "var(--muted)", check: busy ? rolePending.get(k) : has.has(rid), busy, off: why || "", keep: true,
      run: () => { toggleMemberRole(s, uid, rid, !has.has(rid)); } };
  });
  return list.length ? list : [{ note: "This server has no roles yet" }];
}
// the same as a menu of its own (the + on the profile card)
export const rolesMenu = (s, uid, at) => openMenu(at, () => [...roleSubItems(s, uid), ...(roleTimeable(s, uid).length ? ["-", { label: "Give a role for a while…", icon: "hourglass", run: () => roleForDialog(s, uid) }] : [])],
  { label: "Roles", kind: "roles", search: s.g.roleOrder.length > 9 && "Search roles" });
menuAdd("member", "edit", [
  { id: "roles", name: "Roles", icon: "tag", at: 30, make: ({ s, uid, signed, table }) => {
    const g = s.g, n = signed && g && g.secured ? (g.memberRoles.get(uid) || []).filter((r) => g.roles.has(r)).length : 0;
    return signed && g && g.secured && g.roleOrder.length > 0 && (iCan(s, P.MANAGE_ROLES) || n > 0) && { value: n ? String(n) : "", search: g.roleOrder.length > 9 && "Search roles", sub: () => [...roleSubItems(s, uid), "-",
      roleTimeable(s, uid).length > 0 && { label: "Give a role for a while…", icon: "hourglass", run: () => roleForDialog(s, uid) },
      iCan(s, P.MANAGE_ROLES) && !table && { label: "Open in Server settings", icon: "gear", hint: "Their roles under Members", run: () => openMemberRoles(s, uid) }] };
  } },
]);
// Open in Server settings: Members, only that person, with their menu and its Roles open
function openMemberRoles(s, uid) {
  closeProfile();
  if (!openServerSettings(s, "members")) return;
  SD.memberQ = uidTag(uid); memOnly = "";
  renderServerSettings();
  const row = document.querySelector(`#dlgServer .ls-row[data-id="${CSS.escape(uid)}"]`), b = row && row.querySelector(".ls-act.more");
  if (!b) return;
  b.focus({ preventScroll: true });
  const m = rosterAll(s).find((x) => x.uid === uid), menu = m && memberActions(s, m, b, row), it = menu && menu.el.querySelector('[data-id="roles"]');
  if (!it) return;
  const part = it.closest(".mn-fold-in[hidden]"); // (menus in sections) its section is closed: open it, without remembering that
  if (part) part.previousElementSibling._fold(true, false);
  it.click();
}
export function transferFlow(s, at) {
  const people = rosterAll(s).filter((m) => m.uid !== s.me);
  if (!people.length) return toast("Nobody else has joined with this version of Hive yet");
  return openMenu(at, people.map((m) => ({ label: m.name, hint: uidTag(m.uid), pic: () => memberAvatar(m.name, m.uid, "avatar", s), run: () => transferTo(s, m.uid) })), // (on a line of its own: beside a long name there was no room for it)
    { kind: "transfer", head: { title: "Transfer ownership to", sub: s.name, icon: "crown" }, search: people.length > 8 && "Search members" });
}
export async function transferTo(s, uid) {
  const n = nameOf(s, uid);
  let handed = false; // protected: the owner token went to them already (a retry only resends the owner event)
  if (!(await confirmBox({ title: `Make ${n} the owner?`, text: `${n} (${uidTag(uid)}) gets full control, including deleting the server. You can't take it back yourself.`, ok: "Transfer ownership",
    run: async () => {
      if (s.g.prot && !handed) { await protTransfer(s, uid); handed = true; } // the owner token goes to them first
      await sendGov(s, { k: "owner", uid });
      if (s.g.owner === uid && s.ks && s.ks.o) { s.ks.o = null; saveKeys(s); } // theirs now (the new owner rotates the key if I keep a manage token: protTick)
    }, fb: { busy: "Transferring…", done: "Transferred", fail: "Not transferred" } }))) return;
  toast(`${n} owns ${s.name} now`);
  if (SD.s === s) renderServerSettings();
}
export async function deleteServerFlow(s) {
  await ask({ title: `Delete ${s.name}?`, hint: `It disappears for everyone on an up-to-date Hive. Type the server's name to confirm.`, placeholder: s.name, ok: "Delete server", max: 60,
    run: async (typed) => {
      if (clean(typed, 60) !== s.name) throw quietError("the name didn't match");
      if (s.g.prot && !s.ks.o) throw quietError("this device doesn't have the owner key of this server");
      const prot = s.g.prot, pid = s.pid, owner = s.ks.o;
      await sendGov(s, { k: "delete-server" }); // members who are online leave right away
      // protected: everything under its protected id goes from the database for real
      if (prot) await serverRpc("hive_server_delete", { p_server: pid, p_owner: owner });
    }, fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}
