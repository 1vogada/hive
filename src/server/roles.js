import { clean } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { nickScope } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { colorFor, rand } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, saveHolds, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { mkEl } from "../kit/el.js";
import { iCan, isOwner, PERM_INFO } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError, rpDraft, rpEditorSection, rpEditSave, rpSummary } from "./role-picker.js";
import { renderServerSettings, rosterAll, SD, srvCard, srvSwitch, uidTag } from "./settings-dialog.js";
import { ask, confirmBox } from "../ui/dialogs.js";

// --- roles
function canEditRole(s, rid) {
  const g = s.g;
  if (!g.secured || !iCan(s, P.MANAGE_ROLES)) return false;
  return isOwner(s) || rolePos(g, rid) < topPos(g, s.me);
}
export function srvRoles(s, el) {
  const g = s.g;
  if (!g.secured) {
    el.append(srvCard("Roles", mkEl("p", { text: "Roles need an owner. Claim the server first (in Overview); until then anyone can change anything anyway." })));
    return;
  }
  const manage = iCan(s, P.MANAGE_ROLES);
  if (!SD.role || !g.roles.has(SD.role)) { SD.role = g.roleOrder[0] || "everyone"; SD.draft = null; }
  const list = mkEl("ul", { class: "role-list" });
  const count = (rid) => rid === "everyone" ? rosterAll(s).length : rosterAll(s).filter((m) => (g.memberRoles.get(m.uid) || []).includes(rid)).length;
  for (const rid of [...g.roleOrder, "everyone"]) {
    const r = g.roles.get(rid);
    const movable = rid !== "everyone" && canEditRole(s, rid);
    const li = mkEl("li", { class: (rid === SD.role ? "on" : "") + (movable ? " movable" : ""), "data-rid": rid, draggable: movable ? "true" : null, tabindex: 0,
      onclick: () => { if (SD.role !== rid && !saveHolds($("dlgServer"))) { SD.role = rid; SD.draft = null; renderServerSettings(); } },
      onkeydown: (e) => { if (e.key === "Enter") li.click(); } },
    movable && mkEl("span", { class: "grip-dots", text: "⋮⋮", title: "Drag to reorder" }),
    mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), mkEl("span", { class: "nm", text: r.name }), mkEl("span", { class: "n", text: String(count(rid)) }));
    list.append(li);
  }
  wireRoleDrag(s, list);
  const left = mkEl("div", { class: "role-col" },
    manage && mkEl("button", { type: "button", class: "primary", text: "+ Create role", onclick: () => createRoleFlow(s) }),
    list,
    mkEl("p", { class: "muted small", text: "Higher roles outrank lower ones. You can only edit, hand out and move roles below your own top role." }),
    rpSummary(s)); // (role picker)
  el.append(mkEl("div", { class: "roles-grid" }, left, roleEditor(s)));
}
function roleEditor(s) {
  const g = s.g, rid = SD.role, r = g.roles.get(rid);
  const editable = canEditRole(s, rid), mine = permsIn(g, s.me), owner = isOwner(s);
  if (!SD.draft || SD.draft.id !== rid) SD.draft = { ...r };
  const d = SD.draft, every = rid === "everyone";
  const box = mkEl("div", { class: "role-edit" });
  box.append(mkEl("h3", { text: every ? "@everyone" : "Edit role" }));
  if (every) box.append(mkEl("p", { class: "muted", text: "What everybody in the server may do, whatever their roles." }));
  if (!editable) box.append(mkEl("p", { class: "muted", text: every || iCan(s, P.MANAGE_ROLES) ? "You can't change this role: it isn't below your top role, or you lack Manage roles." : "You need Manage roles to change roles." }));
  if (!every) {
    const nm = mkEl("input", { value: d.name, maxLength: 40, disabled: !editable, "aria-label": "Role name", oninput: () => { d.name = nm.value; } });
    const col = mkEl("input", { type: "color", value: d.color || "#99aab5", disabled: !editable || !d.color, "aria-label": "Role color", oninput: () => { d.color = col.value; } });
    const noCol = mkEl("input", { type: "checkbox", checked: !d.color, disabled: !editable, onchange: () => { d.color = noCol.checked ? null : col.value; col.disabled = noCol.checked; } });
    const hoist = mkEl("input", { type: "checkbox", checked: d.hoist, disabled: !editable, onchange: () => { d.hoist = hoist.checked; } });
    const ment = mkEl("input", { type: "checkbox", checked: d.mentionable, disabled: !editable, onchange: () => { d.mentionable = ment.checked; } });
    box.append(
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), nm),
      mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Color" }), mkEl("div", { class: "row" }, col, mkEl("label", { class: "check" }, noCol, " No color"))),
      srvSwitch(hoist, "Show members with this role separately in the member list"),
      srvSwitch(ment, "Let anyone @mention this role"));
  }
  const perms = mkEl("div", { class: "perm-list" });
  const nickBox = nickScopeEditor(s, d, editable); // the two "Manage nicknames" drop-downs, under that permission
  for (const [key, label, hint] of PERM_INFO) {
    const bit = P[key];
    const grantable = editable && (owner || (mine & bit) || (d.perms & bit));
    const cb = mkEl("input", { type: "checkbox", class: "us-switch", role: "switch", "aria-label": label, checked: !!(d.perms & bit), disabled: !grantable, onchange: () => { d.perms = cb.checked ? d.perms | bit : d.perms & ~bit; nickBox.sync(); } });
    perms.append(mkEl("label", { class: "perm" + (key === "ADMIN" ? " admin" : "") }, mkEl("span", {}, mkEl("b", { text: label }), mkEl("small", { class: "muted", text: hint })), cb));
    if (key === "MANAGE_NICKNAMES") perms.append(nickBox.el);
  }
  box.append(mkEl("h4", { text: "Permissions" }), perms);
  if (!every && !s.dm) box.append(rpEditorSection(s, d, editable)); // (role picker)
  if (!every) {
    const holders = rosterAll(s).filter((m) => (g.memberRoles.get(m.uid) || []).includes(rid));
    const canGive = editable && (owner || !(r.perms & ~mine));
    const ml = mkEl("div", { class: "role-members" });
    for (const m of holders) {
      const can = canGive && (owner || m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && m.uid !== g.owner;
      ml.append(mkEl("span", { class: "role-chip" }, mkEl("i", { style: `background:${colorFor(m.uid)}` }), m.name, mkEl("small", { class: "uid", text: uidTag(m.uid) }),
        can && mkEl("button", { type: "button", class: "x", ico: "x", title: "Take the role away", onclick: () => setMemberRole(s, m.uid, rid, false) })));
    }
    if (!holders.length) ml.append(mkEl("span", { class: "muted", text: "Nobody has this role yet." }));
    box.append(mkEl("h4", { text: `Members (${holders.length})` }), ml);
    if (canGive) {
      const others = rosterAll(s).filter((m) => !(g.memberRoles.get(m.uid) || []).includes(rid) && (owner || m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && (owner || m.uid !== g.owner));
      if (others.length) {
        const sel = mkEl("select", { "aria-label": "Add a member" }, mkEl("option", { value: "", text: "Add a member…" }), others.map((m) => mkEl("option", { value: m.uid, text: `${m.name} ${uidTag(m.uid)}` })));
        sel.onchange = () => { if (sel.value) setMemberRole(s, sel.value, rid, true); };
        box.append(sel);
      }
    }
  }
  // the action bar goes last: sticky at the bottom of the page while scrolling (style.css .srv-content .sticky),
  // below everything once scrolled to the end
  if (editable) {
    // (save bar) unsaved: the draft differs from the role (or its role picker settings from the server's)
    const same = (a, b) => canon(a == null ? null : a) === canon(b == null ? null : b);
    const changed = () => !(same(d.name, r.name) && same(d.color, r.color) && d.perms === r.perms && !!d.hoist === !!r.hoist && !!d.mentionable === !!r.mentionable
      && !!d.nickSame === !!r.nickSame && !!d.nickHigher === !!r.nickHigher && (!d.pk || same(d.pk, rpDraft(g, rid))));
    box.append(saveBar(mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": "role-save:" + rid, onclick: (e) => saveRole(s, e.currentTarget) }), {
      before: !every && mkEl("button", { type: "button", class: "ghost danger-text", text: "Delete role", onclick: () => deleteRoleFlow(s, rid) }),
      dirty: changed, discard: () => { SD.draft = null; fbReset("role-save:" + rid); renderServerSettings(); } }));
  }
  return box;
}
// Manage nicknames' reach (d.nickSame / d.nickHigher on the role draft): only shown while the draft has Manage
// nicknames or Administrator. A scope I don't have myself (nickScope) can't be turned on, only off.
function nickScopeEditor(s, d, editable) {
  const g = s.g, sc = nickScope(g, s.me), el = mkEl("div", { class: "perm-sub", "data-nick-scope": "" });
  const row = (key, label, mineOk) => {
    const sel = mkEl("select", { "aria-label": label, "data-nick-scope": key, disabled: !editable || (!mineOk && !d[key]),
      title: !mineOk && editable ? "You can only give this if one of your own roles can do it" : "",
      onchange: () => { d[key] = sel.value === "1"; } },
      mkEl("option", { value: "0", text: "Can't change" }), mkEl("option", { value: "1", text: "Can change", disabled: !mineOk && !d[key] }));
    sel.value = d[key] ? "1" : "0";
    return mkEl("label", { class: "srv-field perm-scope" }, mkEl("span", { text: label }), sel);
  };
  el.append(mkEl("small", { class: "muted", text: "Members below this role: Can change. Never the owner's nickname." }),
    row("nickSame", "Members with the same top role", sc.same), row("nickHigher", "Members with a higher role", sc.higher));
  const sync = () => { el.hidden = !(d.perms & (P.MANAGE_NICKNAMES | P.ADMIN)); };
  sync();
  return { el, sync };
}
async function createRoleFlow(s) {
  const rid = rand(9);
  const n = await ask({ title: "Create role", placeholder: "Role name", value: "new role", ok: "Create", max: 40,
    run: async (v) => {
      if (!clean(v, 40)) throw quietError("give it a name");
      await sendGov(s, { k: "role", rid, name: clean(v, 40), color: null, perms: 0, pv: 1, pn: 1, hoist: false, mentionable: false });
    }, fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
  if (n === null) return;
  if (s.g.roles.has(rid)) { SD.role = rid; SD.draft = null; }
  renderServerSettings();
}
// Save changes: "✓ Saved" only once the replay accepted it; refused (hierarchy, a permission I don't
// have): the reason next to the button, and the draft stays
async function saveRole(s, btn) {
  const d = SD.draft;
  if (!d) return;
  const nk = { pn: 1, nickSame: !!d.nickSame, nickHigher: !!d.nickHigher }; // pn: 1 = this app knows Change nickname and the nickname scopes (normRole)
  const ev = d.id === "everyone" ? { k: "role", rid: "everyone", perms: d.perms, pv: 1, ...nk }
    : { k: "role", rid: d.id, name: clean(d.name, 40) || "new role", color: d.color, perms: d.perms, pv: 1, ...nk, hoist: !!d.hoist, mentionable: !!d.mentionable };
  if (await withFeedback(btn, async () => { await sendGov(s, ev); await rpEditSave(s, d); }, { done: "Saved", fail: "Not saved" }) && SD.draft === d) { SD.draft = null; renderServerSettings(); } // (role picker: rpEditSave)
}
async function deleteRoleFlow(s, rid) {
  const r = s.g.roles.get(rid);
  if (!r || !(await confirmBox({ title: `Delete the role ${r.name}?`, text: "Everyone who has it loses it.", ok: "Delete",
    run: () => sendGov(s, { k: "role-delete", rid }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return;
  SD.role = null; SD.draft = null;
  renderServerSettings();
}
// from a menu or the role editor's member list: the outcome as a toast
export async function setMemberRole(s, uid, rid, on) {
  const now = s.g.memberRoles.get(uid) || [];
  const roles = on ? [...new Set([...now, rid])] : now.filter((x) => x !== rid);
  const rn = (s.g.roles.get(rid) || {}).name || "role", who = nameOf(s, uid);
  await withFeedback(null, () => sendGov(s, { k: "member-roles", uid, roles }),
    { done: on ? `${who} has ${rn} now` : `${rn} taken away from ${who}`, fail: on ? `${rn} not given` : `${rn} not taken away` });
  if (SD.s === s) renderServerSettings();
}
function wireRoleDrag(s, list) {
  let dragRid = null;
  list.addEventListener("dragstart", (e) => { const li = e.target.closest("li[data-rid]"); if (!li) return; dragRid = li.dataset.rid; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", dragRid); } catch {} li.classList.add("dragging"); });
  list.addEventListener("dragend", () => { dragRid = null; list.querySelectorAll(".drop-above, .drop-below, .dragging").forEach((x) => x.classList.remove("drop-above", "drop-below", "dragging")); });
  const target = (e) => {
    const li = e.target.closest("li[data-rid]");
    if (!li || !dragRid || li.dataset.rid === dragRid || li.dataset.rid === "everyone") return null;
    const r = li.getBoundingClientRect();
    return { li, after: e.clientY > r.top + r.height / 2 };
  };
  list.addEventListener("dragover", (e) => {
    const t = target(e);
    list.querySelectorAll(".drop-above, .drop-below").forEach((x) => x.classList.remove("drop-above", "drop-below"));
    if (!t) return;
    e.preventDefault();
    t.li.classList.add(t.after ? "drop-below" : "drop-above");
  });
  list.addEventListener("drop", async (e) => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    const ids = s.g.roleOrder.filter((x) => x !== dragRid);
    const at = ids.indexOf(t.li.dataset.rid) + (t.after ? 1 : 0);
    ids.splice(at, 0, dragRid);
    await withFeedback(null, () => sendGov(s, { k: "role-order", ids }), { done: "Role order saved", fail: "Order not saved" });
    renderServerSettings();
  });
}
