import { P, permsIn } from "../shared/governance.js";
import { nickScopeWhy } from "../shared/gov-rules.js";
import { DATE_MAX } from "../shared/messages.js";
import { toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { fmLabel } from "../kit/form.js";
import { fmChoose } from "../kit/choose.js";
import { fmWhen, whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner } from "./governance.js";
import { quietError } from "./role-picker.js";
import { memberAvatar } from "./settings-dialog.js";
import { memberRoleWhy } from "./members.js";
import { srvName } from "../people/profiles.js";
import { fmtTime } from "../render/message.js";
import { roleItems } from "../ui/choosers.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- bans and roles with an end ----------
// The rules (who, when, how every app agrees on it): src/shared/governance.js "bans and roles that end by themselves".
// Here: the ends to pick from (fmWhen counts them on the database's clock, nowSrv), and the window that gives a role for a while.
// fmtEnd: a day and a time for what stays written down (the audit log), where "tomorrow" would soon be wrong
export const fmtEnd = (ms) => { const d = new Date(Math.min(ms, DATE_MAX)); return `${d.toLocaleDateString([], { dateStyle: "medium" })}, ${fmtTime(d)}`; };
export const END_STEPS = [[36e5, "1 hour"], [864e5, "1 day"], [2592e5, "3 days"], [6048e5, "1 week"], [2592e6, "30 days"]];
export const roleEnd = (g, uid, rid) => (g.roleEnds.get(uid) && g.roleEnds.get(uid).get(rid)) || 0;
// may I give (or time) this role: what checkRoles asks of a role that is being given
function mayTime(s, uid, rid) {
  const g = s.g, r = g.roles.get(rid);
  return !memberRoleWhy(s, uid, rid) && (isOwner(s) || (!(r.perms & ~permsIn(g, s.me)) && !nickScopeWhy(g, s.me, r, null)));
}
export const roleTimeable = (s, uid) => (iCan(s, P.MANAGE_ROLES) ? s.g.roleOrder.filter((rid) => mayTime(s, uid, rid)) : []);
// give someone a role with an end, or change when it ends. rid: this role, to begin with
export function roleForDialog(s, uid, rid = "") {
  const rids = roleTimeable(s, uid), who = srvName(s, uid), has = (x) => (s.g.memberRoles.get(uid) || []).includes(x), endOf = (x) => roleEnd(s.g, uid, x); // (s.g every time: while the window is open a new one can take its place)
  if (!rids.length) return null;
  let on = rids.includes(rid) ? rid : rids.find(endOf) || "", when = null; // (nothing chosen: none of them is a good guess)
  const say = (x) => (!has(x) ? "" : endOf(x) ? `Has it until ${whenText(endOf(x))}` : "Has it");
  const acts = () => [{ label: "Cancel", close: true }, { label: has(on) ? "Save" : "Give role", primary: true, off: on ? "" : "Pick a role first", fb: has(on) ? { busy: "Saving…", done: "Saved", fail: "Not saved" } : { busy: "Giving…", done: "Given", fail: "Not given" }, run: async () => {
    if (!when.ok()) return false;
    const end = when.value, x = on, r = s.g.roles.get(x);
    if (!r) throw quietError("The role was deleted meanwhile");
    await sendGov(s, { k: "member-roles", uid, roles: [...new Set([...(s.g.memberRoles.get(uid) || []), x])], ends: { [x]: end } });
    toast(`${who} has ${r.name} ${end ? `until ${whenText(end)}` : "for good"}`);
    return true;
  } }];
  const body = () => [
    fmLabel({ label: "Role" }, fmChoose({ items: roleItems(s, rids).map((x) => ({ ...x, sub: say(x.value) })), value: on, hold: "Pick a role", set: (v) => { on = v; w.set({ body: body(), acts: acts() }); } })),
    when = fmWhen({ title: "For how long", none: "For good", options: END_STEPS, value: on ? endOf(on) : 0, start: on && has(on) ? -1 : 1, now: nowSrv, say: (ms) => `Ends ${whenText(ms)}` })];
  const w = dialogBox({ id: "dlgRoleFor", title: `A role for ${who}`, pic: memberAvatar(who, uid, "avatar", s), sub: "When the time is up, the role goes by itself.", body: body(), acts: acts(), focus: "none" });
  return w;
}
