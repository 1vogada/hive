import { UID_RE } from "../shared/basics.js";
import { mkEl } from "../kit/el.js";
import { nameOrder } from "../kit/list.js";
import { hoistOf } from "./governance.js";
import { fmtUntilShort } from "./legacy-claim.js";
import { memberAvatar } from "./settings-dialog.js";
import { badgeMarks } from "./badges.js";
import { openProfile } from "../people/profile-card.js";
import { aiMemberTag } from "./ai-modes.js";
import { dispName } from "../people/profiles.js";
import { paintName } from "../people/name-style.js";
import { memberStatusClass, memberText } from "../settings/status.js";
import { nowSrv } from "../features/disappearing.js";

// --- member list (right side): hoisted roles, then Online, then Offline (the roster minus who's here)
// keep(m): only these members (the member list tabs, renderMembers)
export function memberGroups(s, keep = null) {
  const g = s.g, online = new Map();
  for (const m of s.members) if (!online.has(m.s) && !(g && g.bans.has(m.s)) && (!keep || keep(m))) online.set(m.s, m);
  // (in the order of the names it shows: a nickname counts, not the name behind it)
  const names = new Map(), named = (m) => { if (!names.has(m.s)) names.set(m.s, dispName(s, m.s, m.n)); return names.get(m.s); }, byName = (a, b) => nameOrder(named(a), named(b));
  const people = [...online.values()].sort((a, b) => (a.st === "invisible") - (b.st === "invisible") || a.idle - b.idle || byName(a, b));
  const groups = [], used = new Set();
  if (g && g.secured) for (const rid of g.roleOrder) {
    const r = g.roles.get(rid);
    if (!r || !r.hoist) continue;
    const list = people.filter((m) => !used.has(m.s) && hoistOf(g, m.s) === rid);
    for (const m of list) used.add(m.s);
    if (list.length) groups.push({ title: r.name, list });
  }
  const rest = people.filter((m) => !used.has(m.s));
  if (rest.length) groups.push({ title: "Online", list: rest });
  const here = keep ? new Set(s.members.filter((m) => !(g && g.bans.has(m.s))).map((m) => m.s)) : online; // online but in the other tab: not offline here
  const off = g ? [...g.roster.values()].filter((r) => !r.left && !here.has(r.uid)).map((r) => ({ s: r.uid, n: r.name, offline: true })).filter((m) => !keep || keep(m)).sort(byName) : [];
  if (off.length) groups.push({ title: "Offline", list: off });
  return groups;
}
export function memberRow(s, m) {
  const li = mkEl("li", {});
  li.dataset.member = m.s;
  const shown = UID_RE.test(m.s) ? dispName(s, m.s, m.n) : m.n;
  li.dataset.name = shown;
  if (m.offline) { li.className = "offline"; li.title = "Offline"; } else memberStatusClass(li, m); // online / idle / dnd / invisible
  const n = mkEl("span", { class: "name", text: shown });
  if (s.g) paintName(n, s, m.s); // role color or their own name style
  li.append(memberAvatar(shown, m.s, "avatar sm", s), m.offline ? n : memberText(m, n));
  if (s.g && s.g.secured && m.s === s.g.owner) li.append(mkEl("span", { class: "crown", title: "Server owner", ico: "crown" }));
  const to = s.g && s.g.secured && s.g.timeouts.get(m.s);
  if (to && to.until > nowSrv()) li.append(mkEl("span", { class: "crown", title: "Timed out until " + fmtUntilShort(to.until), ico: "timer" }));
  const bd = badgeMarks(s, m.s); if (bd) li.append(bd); // (badges)
  const bt = aiMemberTag(s, m.s); if (bt) li.append(bt); // an AI member (AI modes)
  if (m.s === s.me) li.append(mkEl("span", { class: "you", text: "(you)" }));
  li.setAttribute("aria-label", [shown + (m.s === s.me ? " (you)" : ""), li.title, m.cs && m.cs.t, li.querySelector(".crown") && [...li.querySelectorAll(".crown")].map((x) => x.title).join(", ")].filter(Boolean).join(", "));
  li.onclick = () => { if (UID_RE.test(m.s)) openProfile(s, m.s, m.n, li); };
  return li;
}
