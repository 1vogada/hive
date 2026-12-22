import { clean, UID_RE } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { iCan, isOwner, rolesOf } from "./governance.js";
import { nameOf } from "./rekey.js";
import { saveKeys, serverRpc } from "../protected/keys.js";
import { protTransfer } from "../protected/deletes.js";
import { quietError } from "./role-picker.js";
import {
  fmtDate, memberAvatar, mkEl, openServerSettings, renderServerSettings, roleChip, rosterAll, SD, uidTag,
} from "./settings-dialog.js";
import { setMemberRole } from "./roles.js";
import { fmtEnd, roleEnd, roleForDialog, roleTimeable } from "./ends.js";
import { badgeItems } from "./badges.js";
import { modItems, openProfile } from "../people/profile-card.js";
import { paintName } from "../people/name-style.js";
import { nickItems } from "../people/nicknames.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { menuEl, openMenu, refreshSubMenu } from "../ui/menus.js";

// --- members
export function srvMembers(s, el) {
  const g = s.g, online = new Set(s.members.map((m) => m.s));
  const q = mkEl("input", { type: "search", placeholder: "Search members", value: SD.memberQ, "aria-label": "Search members",
    oninput: () => { SD.memberQ = q.value; draw(); } });
  const table = mkEl("div", { class: "mem-table" });
  const draw = () => {
    table.textContent = "";
    const needle = SD.memberQ.trim().toLowerCase();
    const all = rosterAll(s).filter((m) => !needle || m.name.toLowerCase().includes(needle) || m.uid.toLowerCase().startsWith(needle.replace(/^#/, "")));
    for (const m of all) {
      const nm = mkEl("span", { class: "nm", text: m.name });
      paintName(nm, s, m.uid);
      const row = mkEl("div", { class: "mem-row" + (online.has(m.uid) ? " online" : "") },
        memberAvatar(m.name, m.uid),
        mkEl("div", { class: "who-col" }, mkEl("div", {}, nm, g.secured && m.uid === g.owner && mkEl("span", { class: "crown", title: "Owner", ico: "crown" }), m.uid === s.me && mkEl("span", { class: "muted", text: " (you)" })),
          mkEl("div", { class: "muted small" }, mkEl("span", { class: "uid", text: uidTag(m.uid) }), m.joined ? " · joined " + fmtDate(m.joined) : "", online.has(m.uid) ? " · online" : "")),
        mkEl("div", { class: "chips" }, rolesOf(g, m.uid).map((rid) => roleChip(g.roles.get(rid), null, roleEnd(g, m.uid, rid)))),
        mkEl("button", { type: "button", class: "icon-btn", ico: "more", title: "Member options", "aria-label": "Options for " + m.name,
          onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); memberActions(s, m, r.left, r.bottom + 4); } }));
      table.append(row);
    }
    if (!all.length) table.append(mkEl("p", { class: "muted", text: needle ? "Nobody matches." : "Nobody has joined with a new version of Hive yet." }));
  };
  draw();
  el.append(mkEl("p", { class: "muted", text: "Everyone who joined with this version of Hive, online or not. People on older versions only show while they're online." }), q, table);
}
// one list of what can be done to a member; kick, ban, timeout and nickname slot in here next
export function memberActions(s, m, x, y) {
  const owner = isOwner(s);
  openMenu(x, y, [
    { title: m.name },
    { label: "View profile", icon: "👤", run: () => openProfile(s, m.uid, m.name) },
    ...nickItems(s, m.uid), // Change nickname… / Reset nickname
    ...memberRoleItems(s, m.uid, { edit: false }), // Roles ▸ (a tick box per role)
    ...badgeItems(s, m.uid),
    "-",
    { label: "Copy user id", icon: "⧉", run: () => copy(m.uid, "User id copied") },
    ...modItems(s, m.uid, m.name),
    owner && m.uid !== s.me && { label: "Transfer ownership to " + m.name, icon: "👑", danger: true, run: () => transferTo(s, m.uid) },
  ], null, "member");
}
// --- roles from a member's menu: right-click a member (member list, a name, picture or @mention in a message,
// the profile card's ⋯) → Roles ▸, a tick box per role. A toggle sends the member's new role list
// (member-roles) through sendGov, says how it went in a toast, and the tick boxes follow what's accepted
// (also changes made elsewhere: govChanged refreshes an open submenu).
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
  if (!(g.memberRoles.get(uid) || []).includes(rid) && (g.roles.get(rid).perms & ~permsIn(g, s.me))) return "This role has permissions you don't have";
  return null;
}
const rolePending = new Map(); // "uid|rid" -> on: toggles on their way (shown ticked or not, busy)
const roleQueue = new Map(); // uid -> the last toggle's promise: one member's toggles go one after the other
function toggleMemberRole(s, uid, rid, on) {
  const k = uid + "|" + rid;
  if (rolePending.has(k)) return;
  rolePending.set(k, on);
  refreshSubMenu();
  // setMemberRole sends the full list, so it waits for the toggle before (else that one would be undone)
  const p = (roleQueue.get(uid) || Promise.resolve()).then(() => setMemberRole(s, uid, rid, on)).catch((e) => console.error(e))
    .finally(() => { rolePending.delete(k); if (roleQueue.get(uid) === p) roleQueue.delete(uid); refreshSubMenu(); });
  roleQueue.set(uid, p);
}
// the submenu: one tick box per role (highest first), disabled with the reason as its tooltip
function roleSubItems(s, uid) {
  const g = s.g;
  if (!g || !g.roles) return [];
  const has = new Set(g.memberRoles.get(uid) || []);
  const list = g.roleOrder.filter((rid) => g.roles.has(rid)).map((rid) => {
    const r = g.roles.get(rid), k = uid + "|" + rid, busy = rolePending.has(k), why = memberRoleWhy(s, uid, rid);
    const end = roleEnd(g, uid, rid);
    return { label: r.name + (end ? ` · until ${fmtEnd(end)}` : ""), dot: r.color || "var(--muted)", check: busy ? rolePending.get(k) : has.has(rid), busy, disabled: !!why, title: why || "", keep: true,
      run: () => toggleMemberRole(s, uid, rid, !has.has(rid)) };
  });
  return list.length ? list : [{ title: "No roles yet" }];
}
// the items for a member menu: Roles ▸ and Edit roles… (edit: false where the Members tab is already open)
export function memberRoleItems(s, uid, { edit = true } = {}) {
  const g = s && s.g;
  if (!g || !g.secured || !UID_RE.test(uid || "") || !g.roleOrder.length) return [];
  const manage = iCan(s, P.MANAGE_ROLES);
  if (!manage && !(g.memberRoles.get(uid) || []).length) return [];
  return [
    { label: "Roles", icon: "🏷", sub: () => roleSubItems(s, uid) },
    roleTimeable(s, uid).length > 0 && { label: "Role for a while…", icon: "hourglass", run: () => roleForDialog(s, uid) },
    edit && manage && { label: "Edit roles…", icon: "⚙", run: () => openMemberRoles(s, uid) },
  ];
}
// Edit roles…: Server settings → Members, filtered to that person, with their menu and its Roles open
function openMemberRoles(s, uid) {
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  openServerSettings(s, "members");
  SD.memberQ = uidTag(uid);
  renderServerSettings();
  const row = [...document.querySelectorAll("#dlgServer .mem-row")].find((r) => r.querySelector(".uid") && r.querySelector(".uid").textContent === uidTag(uid));
  const b = row && row.querySelector(".icon-btn");
  if (!b) return;
  row.classList.add("focus");
  b.focus({ preventScroll: true });
  const r = b.getBoundingClientRect(), m = rosterAll(s).find((x) => x.uid === uid);
  if (!m) return;
  memberActions(s, m, r.left, r.bottom + 4);
  const it = menuEl && menuEl.querySelector("button.has-sub");
  const sec = it && it.closest(".ctx-g[hidden]"); // (grouped menus) its section closed: open it first, without remembering that
  if (sec && sec.previousElementSibling && sec.previousElementSibling._set) sec.previousElementSibling._set(true, false);
  if (it) it.click();
}
export async function transferFlow(s) {
  const people = rosterAll(s).filter((m) => m.uid !== s.me);
  if (!people.length) return toast("Nobody else has joined with this version of Hive yet");
  const r = document.querySelector("#dlgServer .us-scroll").getBoundingClientRect();
  openMenu(r.left + 16, r.top + 16, [{ title: "Transfer ownership to" }, ...people.map((m) => ({ label: `${m.name} ${uidTag(m.uid)}`, icon: "👑", run: () => transferTo(s, m.uid) }))]);
}
async function transferTo(s, uid) {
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

// --- bans
export function srvBans(s, el) {
  const g = s.g, list = mkEl("div", { class: "mem-table" });
  for (const [uid, b] of [...g.bans].reverse()) {
    list.append(mkEl("div", { class: "mem-row ban-row" }, memberAvatar(b.name || nameOf(s, uid), uid, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: b.name || nameOf(s, uid) }), " ", mkEl("span", { class: "uid", text: uidTag(uid) })),
        mkEl("div", { class: "muted small", text: `banned ${fmtDate(b.at)} by ${nameOf(s, b.by)}` + (b.reason ? ` · ${b.reason}` : "") + (b.until ? ` · ends ${fmtEnd(b.until)}` : "") })),
      mkEl("button", { type: "button", text: "Unban", onclick: async () => {
        if (!(await confirmBox({ title: `Unban ${b.name || nameOf(s, uid)}?`, text: "They can join again with the invite link, and what they send counts again.", ok: "Unban",
          run: () => sendGov(s, { k: "unban", uid }), fb: { busy: "Unbanning…", done: "Unbanned", fail: "Not unbanned" } }))) return;
        renderServerSettings();
      } })));
  }
  if (!g.bans.size) list.append(mkEl("p", { class: "muted", text: "Nobody is banned." }));
  el.append(mkEl("p", { class: "muted", text: "Banned people can't rejoin, and everything they send after the ban is hidden on up-to-date Hive apps. A ban with an end stops by itself: then they can join again with an invite. Someone who still has the invite link can technically read along: real, cryptographic bans come with protected servers." }), list);
}

// --- audit log
export function srvAudit(s, el) {
  const g = s.g;
  const actors = new Map();
  for (const a of g.audit) if (a.actor) actors.set(a.actor, nameOf(s, a.actor));
  const kinds = [...new Set(g.audit.map((a) => a.k))].sort();
  const who = mkEl("select", { "aria-label": "Filter by user" }, mkEl("option", { value: "", text: "Everyone" }), mkEl("option", { value: "-", text: "Unsigned (old app)" }),
    [...actors].map(([u, n]) => mkEl("option", { value: u, text: `${n} ${uidTag(u)}` })));
  who.value = SD.auditUser;
  const what = mkEl("select", { "aria-label": "Filter by action" }, mkEl("option", { value: "", text: "All actions" }), kinds.map((k) => mkEl("option", { value: k, text: k })));
  what.value = SD.auditKind;
  who.onchange = () => { SD.auditUser = who.value; renderServerSettings(); };
  what.onchange = () => { SD.auditKind = what.value; renderServerSettings(); };
  el.append(mkEl("div", { class: "row" }, who, what));
  const list = mkEl("ol", { class: "audit" });
  const rows = g.audit.filter((a) => (!SD.auditUser || (SD.auditUser === "-" ? !a.actor : a.actor === SD.auditUser)) && (!SD.auditKind || a.k === SD.auditKind)).slice(-500).reverse();
  for (const a of rows) {
    const n = a.actor ? nameOf(s, a.actor) : a.n;
    list.append(mkEl("li", {}, memberAvatar(n, a.actor || a.n),
      mkEl("div", {}, mkEl("div", {}, mkEl("b", { text: n }), " ", a.actor ? mkEl("span", { class: "uid", text: uidTag(a.actor) }) : mkEl("span", { class: "tag unverified", text: "unsigned" }), " " + a.desc),
        mkEl("div", { class: "muted small", text: new Date(a.at).toLocaleString() }))));
  }
  if (!rows.length) list.append(mkEl("li", { class: "muted", text: "Nothing yet." }));
  el.append(list);
  if (isOwner(s) || !g.secured) {
    const ign = mkEl("details", { class: "srv-card" }, mkEl("summary", { text: `${g.ignored} change${g.ignored === 1 ? " was" : "s were"} ignored (not allowed, unsigned or forged)` }));
    const il = mkEl("ol", { class: "audit" });
    for (const x of g.ignoredList.slice().reverse()) il.append(mkEl("li", {}, mkEl("div", {}, mkEl("div", {}, mkEl("b", { text: x.actor ? nameOf(s, x.actor) : x.n + " (unsigned)" }), ` tried ${x.k}: ${x.why}`), mkEl("div", { class: "muted small", text: new Date(x.at).toLocaleString() }))));
    ign.append(il);
    el.append(ign);
  }
}
