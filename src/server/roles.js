import { clean } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { chanOf, nickScopeWhy } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { copy, rand, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveHolds, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmColor, fmField, fmGroup, fmPick, fmProgress } from "../kit/form.js";
import { lsEmpty, lsRow, lsSort } from "../kit/list.js";
import { pickBox } from "../kit/choose.js";
import { fmWhen } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner, PERM_INFO } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError, rpLive, rpSummary } from "./role-picker.js";
import { renderServerSettings, rosterAll, SD, srvGo } from "./settings-dialog.js";
import { canSee } from "../channels/private.js";
import { rolePage, roleTabGo } from "./role-page.js";
import { memberRoleWhy } from "./members.js";
import { END_STEPS } from "./ends.js";
import { sendManyIn } from "./send-many.js";
import { confirmBox } from "../ui/dialogs.js";
import { personItems } from "../ui/choosers.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- roles: the list (Server settings → Roles) ----------
// In rank order, the highest first: dragged (or moved with the arrow keys) to change it, a click opens a role on a page of
// its own (role-page.js). Under it the groups people pick from themselves (role-picker.js).
export const ROLE_COLORS = [["#e5484d", "Red"], ["#d9691f", "Orange"], ["#b7860b", "Gold"], ["#3f9650", "Green"], ["#13928a", "Teal"], ["#3b82e0", "Blue"], ["#7a74e8", "Indigo"], ["#a865d6", "Purple"], ["#dc5593", "Pink"], ["#a4745a", "Brown"], ["#7f8893", "Grey"]]; // (each at least 3:1 on the light and on the dark theme)
const ROLE_MAX = 250; // (gov-apply.js checkRoles)
export const peopleN = (n) => (n === 1 ? "1 person" : `${n} people`);
export const roleHolders = (s, rid) => rosterAll(s).filter((m) => (s.g.memberRoles.get(m.uid) || []).includes(rid));
// a role as a picture: its colour
export const rolePic = (r) => mkEl("span", { class: "role-pic", style: r.color ? `--c:${r.color}` : null });
export function canEditRole(s, rid) {
  const g = s.g;
  if (!g.secured || !iCan(s, P.MANAGE_ROLES)) return false;
  return isOwner(s) || rolePos(g, rid) < topPos(g, s.me);
}
// why I can't change this role ("" when I can)
export const roleLockWhy = (s, rid) => (canEditRole(s, rid) ? "" : iCan(s, P.MANAGE_ROLES) ? "It isn't below your own top role, so you can't change it" : "You need Manage roles to change roles");
// why I can't make a role like r (null: a new, empty one)
function roleMakeWhy(s, r = null) {
  const g = s.g;
  if (!iCan(s, P.MANAGE_ROLES)) return "You need Manage roles to make roles";
  if (g.roleOrder.length >= ROLE_MAX) return `A server can have ${ROLE_MAX} roles`;
  if (isOwner(s)) return "";
  if (topPos(g, s.me) < 1) return "You need a role of your own to make roles";
  return !r ? "" : r.perms & ~permsIn(g, s.me) ? "It has permissions you don't have" : nickScopeWhy(g, s.me, r, null) ? "It may change nicknames that you may not" : "";
}

// beside the page's title
const roleNew = (s) => ({ label: "New role", icon: "plus", primary: true, off: roleMakeWhy(s), run: () => { createRoleFlow(s); } });
export const roleTools = (s) => (s.g.secured && s.g.roleOrder.length > 0 && iCan(s, P.MANAGE_ROLES) ? [fmBtn(roleNew(s))] : []); // (none yet: it stands in the empty list)

let roleMoved = null; // {s, ids, t}: an order someone just made. It is sent once it stays like that for a moment (the arrow keys go past every place on the way)
function roleOrderSoon(s, ids) {
  if (roleMoved) clearTimeout(roleMoved.t);
  const m = roleMoved = { s, ids, t: 0 };
  m.t = setTimeout(async () => {
    const now = s.g.roleOrder, to = [...ids.filter((x) => now.includes(x)), ...now.filter((x) => !ids.includes(x))]; // (made or deleted elsewhere meanwhile)
    if (to.join() !== now.join()) await withFeedback(null, () => sendGov(s, { k: "role-order", ids: to }), { done: "Role order saved", fail: "Order not saved" });
    if (roleMoved !== m) return;
    roleMoved = null;
    if (SD.s === s && SD.tab === "roles" && !SD.sub) renderServerSettings();
  }, 700);
}
// what a role allows beyond what everyone may do, in a few words
function roleGist(g, r) {
  if (r.perms & P.ADMIN) return "can do everything";
  const l = PERM_INFO.filter(([k]) => P[k] & r.perms & ~g.roles.get("everyone").perms).map(([, n]) => n);
  return l.slice(0, 2).join(", ") + (l.length > 2 ? ` and ${l.length - 2} more` : "");
}
export function srvRoles(s, el, sub) {
  const g = s.g;
  if (!g.secured) {
    el.append(lsEmpty({ icon: "tag", title: "Roles need an owner", text: "Until someone claims this server, anyone in it can change anything.", act: { label: "Open Overview", icon: "home", primary: true, run: () => srvGo("overview") } }));
    return;
  }
  if (sub) { rolePage(s, el, sub); return; }
  const all = rosterAll(s), count = new Map([["everyone", all.length]]), owner = isOwner(s), manage = iCan(s, P.MANAGE_ROLES);
  for (const m of all) for (const rid of g.memberRoles.get(m.uid) || []) count.set(rid, (count.get(rid) || 0) + 1);
  const order = (roleMoved && roleMoved.s === s ? roleMoved.ids : g.roleOrder).filter((rid) => g.roles.has(rid)), picks = new Set(rpLive(g).flatMap((x) => x.roles));
  const free = order.filter((rid) => canEditRole(s, rid)); // (only what may be moved takes part: what stands above it and Everyone stay where they are)
  const row = (rid) => {
    const r = g.roles.get(rid), every = rid === "everyone", may = canEditRole(s, rid), why = roleLockWhy(s, rid), n = count.get(rid) || 0, gist = every ? "what everybody may do, whatever their roles" : roleGist(g, r);
    const x = lsRow({
      id: rid, title: every ? "Everyone" : r.name, ...(every ? { icon: "users" } : { pic: rolePic(r) }), grip: may && !every && free.length > 1, go: true, run: () => srvGo("roles", rid),
      sub: [every || n ? peopleN(n) : "Nobody yet", gist && mkEl("span", { class: "role-gist", text: " · " + gist })],
      badges: every ? [] : [!!(r.perms & P.ADMIN) && { text: "Administrator", tone: "warn" }, r.hoist && mkEl("span", { class: "fm-pill role-gist", text: "Shown separately" }), picks.has(rid) && "People pick it"],
      acts: manage && !may ? [mkEl("span", { class: "role-lock", role: "img", ico: "lock", title: why, "aria-label": why })] : [], menu: every || !manage ? null : () => roleMenu(s, rid),
    });
    x.querySelector(".ls-main").dataset.sub = rid; // (settings/frame.js: the focus comes back here)
    return x;
  };
  const list = mkEl("div", { class: "ls fm-card", role: "group", "aria-label": "Roles, the highest first" }, order.map(row), row("everyone"));
  lsSort(list, { row: ":scope > .ls-row:has(> .ls-grip)", done: (ids) => roleOrderSoon(s, [...order.filter((rid) => !free.includes(rid)), ...ids]) });
  if (!order.length) { // a new server
    el.append(lsEmpty({ icon: "tag", title: "No roles yet", text: "A role gives the people who have it more rights, a colour for their name, or a channel of their own.", act: manage && roleNew(s) }), list);
    return;
  }
  const rank = order.length > 1 ? "A role outranks the ones below it. " : "";
  el.append(fmGroup({ bare: true, desc: rank + (owner ? rank && "Drag one to move it." : manage ? "You can change, give and move the ones below your own top role." : "Changing them needs Manage roles.") }, list), ...[rpSummary(s)].filter(Boolean)); // (role picker)
}
// a role's ⋯, in the list and on its page
export function roleMenu(s, rid) {
  const r = s.g.roles.get(rid), may = canEditRole(s, rid);
  return r ? [
    may && { label: "Give it to…", icon: "user-plus", off: roleGiveWhy(s, rid), run: () => giveRole(s, rid) },
    iCan(s, P.MANAGE_ROLES) && { label: "Duplicate", icon: "copy", off: roleMakeWhy(s, r), run: () => copyRole(s, rid) },
    { label: "Copy id", icon: "key", run: () => copy(rid, "Role id copied") },
    may && "-", may && { label: "Delete…", icon: "trash", danger: true, run: () => deleteRoleFlow(s, rid) },
  ].filter(Boolean) : [];
}

// ---- making one: a name, a colour, and what it may do to begin with
const ROLE_KITS = [
  ["", "Nothing extra", "A name and a colour. What it may do can be changed any time.", "tag"],
  ["mod", "Moderator", "Deletes messages, times people out, kicks and bans them, and sees who did what.", "shield"],
  ["admin", "Administrator", "Everything, in every channel. Only for people you would trust with the whole server.", "crown"],
];
const KIT_PERMS = { "": 0, mod: P.MANAGE_MESSAGES | P.MANAGE_THREADS | P.TIMEOUT | P.KICK | P.BAN | P.MANAGE_NICKNAMES | P.VIEW_AUDIT_LOG, admin: P.ADMIN };
async function createRoleFlow(s) {
  const rid = rand(9), mine = permsIn(s.g, s.me);
  let color = null, kit = "";
  const name = fmField({ label: "Name", placeholder: "Helper, Artist, Blue team…", max: 40, check: (v) => (clean(v, 40) ? "" : "Give it a name") });
  const w = dialogBox({
    id: "dlgNewRole", title: "New role", icon: "tag", size: "md", body: [name, fmGroup({}, fmColor({ title: "Colour", desc: "For the names of people who have it.", palette: ROLE_COLORS, def: "No colour", set: (v) => { color = v; } })),
      fmPick({ title: "What it may do", value: kit, set: (v) => { kit = v; }, options: ROLE_KITS.map(([value, label, desc, icon]) => ({ value, label, desc, icon, off: isOwner(s) || !(KIT_PERMS[value] & ~mine) ? "" : "You can't give what you don't have yourself" })) })],
    acts: [{ label: "Cancel", close: true }, { label: "Create role", primary: true, fb: { busy: "Creating…", done: "Created", fail: "Not created" }, run: async () => {
      if (!name.ok()) return false;
      await sendGov(s, { k: "role", rid, name: clean(name.value, 40), color, perms: KIT_PERMS[kit], pv: 1, pn: 1, hoist: false, mentionable: false });
      return true;
    } }],
  });
  if (await w.done && s.g.roles.has(rid) && SD.s === s) { roleTabGo("people"); srvGo("roles", rid); } // (how it looks and what it may do is said: who gets it is next)
}
// someone deleted it while its menu was open
const roleGone = (s, rid) => { if (s.g.roles.has(rid)) return false; toast("That role was deleted meanwhile"); return true; };
async function copyRole(s, rid) {
  if (roleGone(s, rid)) return;
  if (saveHolds($("dlgServer"))) return; // (its page opens: what isn't saved on this one would be gone)
  const r = s.g.roles.get(rid), id = rand(9), name = clean(r.name, 35) + " copy";
  const ok = await withFeedback(null, () => sendGov(s, { k: "role", rid: id, name, color: r.color, perms: r.perms, pv: 1, pn: 1, nickSame: !!r.nickSame, nickHigher: !!r.nickHigher, hoist: !!r.hoist, mentionable: !!r.mentionable }),
    { done: `${name} is the lowest role now`, fail: "Not duplicated" });
  if (ok && SD.s === s) { roleTabGo("look"); srvGo("roles", id); }
}
// the channels whose lowest role it is close with it, also for who is higher (permsIn): what the question says about that
function roleCloses(s, rid) {
  const all = s.chOrder.filter((id) => (chanOf(s.g, id) || {}).minRole === rid), see = all.filter((id) => canSee(s, id)), hid = all.length - see.length;
  const l = [...see.slice(0, 5).map((id) => "#" + s.channels.get(id).name), see.length > 5 && `${see.length - 5} more`, hid > 0 && (hid === 1 ? "a channel you can't see" : `${hid} channels you can't see`)].filter(Boolean);
  return l.length ? `It is the lowest role of ${l.join(", ")}: after that only the owner and administrators can open ${all.length === 1 ? "it" : "them"}, until someone picks another one. ` : "";
}
export async function deleteRoleFlow(s, rid) {
  const r = s.g.roles.get(rid), n = r ? roleHolders(s, rid).length : 0;
  if (!r || !(await confirmBox({ title: `Delete the role ${r.name}?`, text: (n ? `${peopleN(n)} ${n === 1 ? "loses" : "lose"} it, and what it lets them do. ` : "Nobody has it. ") + roleCloses(s, rid) + "This can't be undone.", ok: "Delete role",
    run: () => sendGov(s, { k: "role-delete", rid }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return;
  if (SD.s === s) { SD.draft = null; srvGo("roles", "", { sure: true }); }
}

// ---- giving and taking: from a menu or the role's page, at once; the outcome as a toast
export async function setMemberRole(s, uid, rid, on) {
  const now = s.g.memberRoles.get(uid) || [];
  const roles = on ? [...new Set([...now, rid])] : now.filter((x) => x !== rid);
  const rn = (s.g.roles.get(rid) || {}).name || "role", who = nameOf(s, uid);
  await withFeedback(null, () => sendGov(s, { k: "member-roles", uid, roles }),
    { done: on ? `${who} has ${rn} now` : `${rn} taken away from ${who}`, fail: on ? `${rn} not given` : `${rn} not taken away` });
  if (SD.s === s) renderServerSettings();
}
// why I can't give this role to anyone ("" when I can)
export function roleGiveWhy(s, rid) {
  const g = s.g, r = g.roles.get(rid);
  return roleLockWhy(s, rid) || (isOwner(s) ? "" : r.perms & ~permsIn(g, s.me) ? "It has permissions you don't have, so you can't give it" : nickScopeWhy(g, s.me, r, null) ? "It may change nicknames that you may not, so you can't give it" : "");
}
export async function giveRole(s, rid) {
  if (roleGone(s, rid)) return;
  const r = s.g.roles.get(rid), has = (uid) => (s.g.memberRoles.get(uid) || []).includes(rid); // (s.g every time: while the window is open a new one can take its place)
  const items = personItems(s, { only: (m) => !has(m.uid) && !memberRoleWhy(s, m.uid, rid) });
  const when = fmWhen({ title: "For how long", none: "For good", options: END_STEPS, now: nowSrv }), bar = fmProgress({ label: "Giving the role" });
  bar.hidden = true;
  const got = await pickBox({
    id: "dlgGiveRole", title: `Give ${r.name} to`, icon: "tag", items, many: true, ok: "Give role", search: "Search members", extra: items.length ? [when, bar] : null,
    empty: { icon: "users", title: "Nobody left to give it to", text: "Everyone you may give roles to has it already." },
    run: async (uids) => {
      if (!when.ok()) return false;
      const end = when.value;
      return sendManyIn(bar, s, uids, (uid) => {
        if (!s.g.roles.has(rid)) throw quietError("The role was deleted meanwhile");
        return !has(uid) && sendGov(s, { k: "member-roles", uid, roles: [...(s.g.memberRoles.get(uid) || []), rid], ...(end ? { ends: { [rid]: end } } : {}) });
      }, { say: "Given to", fail: "Not given" });
    }, fb: { busy: "Giving…", done: "Given", fail: "" },
  });
  if (got && SD.s === s) renderServerSettings();
}
