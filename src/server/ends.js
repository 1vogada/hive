import { P, permsIn } from "../shared/governance.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { iCan, isOwner, rolesOf } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { mkEl } from "./settings-dialog.js";
import { memberRoleWhy } from "./members.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- bans and roles with an end ----------
// The rules (who, when, how every app agrees on it): src/shared/governance.js "bans and roles that end by themselves".
// Here: picking the end, and the dialog that gives a role for a while.
export const fmtEnd = (ms) => new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const END_STEPS = [["36e5", "1 hour"], ["864e5", "1 day"], ["2592e5", "3 days"], ["6048e5", "1 week"], ["2592e6", "30 days"]];
// "For how long" with a date of your own. never: the label of no end. {el, get()}: ms, or 0 for no end; throws what to say
export function endPick(never, now = 0) {
  const pad = (n) => String(n).padStart(2, "0"), d0 = new Date(now || Date.now() + 864e5);
  const at = mkEl("input", { type: "datetime-local", hidden: !now, "aria-label": "Ends at", value: `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}T${pad(d0.getHours())}:${pad(d0.getMinutes())}` });
  const sel = mkEl("select", { "aria-label": "For how long", onchange: () => { at.hidden = sel.value !== "at"; } },
    [["0", never], ...END_STEPS, ["at", "Until a date and time…"]].map(([v, l]) => mkEl("option", { value: v, text: l })));
  sel.value = now ? "at" : "0";
  return { el: mkEl("div", { class: "end-pick acc-field" }, mkEl("span", { text: "For how long" }), sel, at), get: () => {
    if (sel.value !== "at") return Number(sel.value) ? Math.round(nowSrv() + Number(sel.value)) : 0;
    const ms = new Date(at.value).getTime();
    if (!(ms > nowSrv() + 6e4)) throw quietError("pick a time in the future");
    return ms;
  } };
}
export const roleEnd = (g, uid, rid) => (g.roleEnds.get(uid) && g.roleEnds.get(uid).get(rid)) || 0;
// may I give (or time) this role: what checkRoles asks of a role that is being given
const mayTime = (s, uid, rid) => !memberRoleWhy(s, uid, rid) && (isOwner(s) || !(s.g.roles.get(rid).perms & ~permsIn(s.g, s.me)));
export const roleTimeable = (s, uid) => (iCan(s, P.MANAGE_ROLES) ? s.g.roleOrder.filter((rid) => mayTime(s, uid, rid)) : []);
export function roleForDialog(s, uid) {
  const g = s.g, rids = roleTimeable(s, uid), has = rolesOf(g, uid), who = nameOf(s, uid);
  if (!rids.length) return;
  const dlg = mkEl("dialog", { class: "mf-dlg role-for-dlg", "aria-label": "Role for a while" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const role = mkEl("select", { "aria-label": "Role", onchange: () => draw() }, rids.map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name + (has.includes(rid) ? " (has it)" : "") })));
  const timed = rids.find((rid) => roleEnd(g, uid, rid));
  role.value = timed || rids.find((rid) => !has.includes(rid)) || rids[0];
  const slot = mkEl("div");
  const err = mkEl("p", { class: "acc-err", hidden: true });
  let pick = null;
  const draw = () => { pick = endPick("No end", roleEnd(g, uid, role.value)); slot.replaceChildren(pick.el); };
  draw();
  dlg.append(mkEl("form", { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    let end = 0;
    try { end = pick.get(); } catch (x) { err.textContent = x.message[0].toUpperCase() + x.message.slice(1) + "."; err.hidden = false; return; }
    const rid = role.value, rn = s.g.roles.get(rid).name;
    close();
    await withFeedback(null, () => sendGov(s, { k: "member-roles", uid, roles: [...new Set([...(s.g.memberRoles.get(uid) || []), rid])], ends: { [rid]: end } }),
      { done: `${who} has ${rn}` + (end ? ` until ${fmtEnd(end)}` : " now"), fail: `${rn} not given` });
  } },
    mkEl("h3", { text: `Role for a while` }), mkEl("p", { class: "muted", text: `${who} loses the role by itself when the time is up.` }),
    mkEl("label", { class: "acc-field" }, mkEl("span", { text: "Role" }), role), slot, err,
    saveBar(mkEl("button", { type: "submit", class: "primary", text: "Give role" }), { before: mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: close }), track: false })));
  document.body.append(dlg);
  dlg.showModal();
}
