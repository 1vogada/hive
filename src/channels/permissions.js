import { aiShut, P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { fmBtn, fmGroup, fmNote, fmPill, fmRow, fmSwitch } from "../kit/form.js";
import { lsFind, lsLong } from "../kit/list.js";
import { fmChoose, fmTri, pickBox } from "../kit/choose.js";
import { iCan, isOwner } from "../server/governance.js";
import { OW_INFO } from "../server/gov-apply.js";
import { nameOf } from "../server/rekey.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { CH_TABS, chanSet, chDraft, chDrop, chGo, chShow, CS, renderChannelSettings } from "./settings.js";
import { dispName } from "../people/profiles.js";
import { personItems, roleItems } from "../ui/choosers.js";

// ---------- channel settings: Permissions ----------
// What people may do in this channel where that isn't the same as in the rest of the server: everyone, a role or a person can
// have something allowed or denied here ({k: "channel-perms", id, t: "r" | "m", tid, a, d}: the bits; shared/governance.js
// chanPerms counts them). The page is a list of who does, and each has a page of its own: "r:everyone", "r:<role>", "m:<person>".
CH_TABS.push({ id: "perms", label: "Permissions", icon: "shield", lead: "Who may do more or less here.", dm: { lead: "What people may do in this group.", grp: "Who may do what" },
  render: (s, el, c, sub) => (sub ? chPermsOf(s, el, c, sub) : chPerms(s, el, c)), tools: (s, c) => (iCan(s, P.MANAGE_CHANNELS) ? [fmBtn({ label: "Add…", icon: "plus", primary: true, small: true, aria: "Add " + owKinds(s), tip: "Add " + owKinds(s), run: () => { chPermsAdd(s, c); } })] : null),
  sub: (s, id, c) => chPermsSub(s, c, id), show: (s) => s.g.secured, grp: "Who can see and post" });

export const owOf = (s, c, id) => { const x = chanSet(s.g, c.id); return (id[0] === "r" ? x.ow.r : x.ow.m).get(id.slice(2)) || [0, 0]; };
const owKinds = (s) => (s.g.roleOrder.length ? "a role or a person" : "a person"); // (a group has no roles)
export const setOw = (s, c, id, a, d) => sendGov(s, { k: "channel-perms", id: c.id, t: id[0], tid: id.slice(2), a, d });
export const owName = (s, id) => (id === "r:everyone" ? "Everyone" : id[0] === "r" ? (s.g.roles.get(id.slice(2)) || {}).name || "" : dispName(s, id.slice(2), nameOf(s, id.slice(2))));
// roles and people as chips, for someone who can only read it
export const owPills = (s, ids) => [...ids.slice(0, 12).map((q) => fmPill(owName(s, q) || "Someone who left")), ids.length > 12 && fmPill(`and ${ids.length - 12} more`)].filter(Boolean);
const owFace = (s, id) => (id === "r:everyone" ? { icon: "users" } : id[0] === "r" ? { color: s.g.roles.get(id.slice(2)).color || "var(--muted)" } : { pic: memberAvatar(owName(s, id), id.slice(2), "avatar sm", s) });
// why I can't change what is set for one of them, "" when I can (the same rule as checkOverride, which every Hive holds to)
export function owWhy(s, id) {
  const g = s.g, t = id[0], tid = id.slice(2), top = topPos(g, s.me);
  if (!iCan(s, P.MANAGE_CHANNELS)) return s.dm ? "Only the group's owner can change this" : "You need Manage channels to change this";
  if (isOwner(s) || (t === "r" ? tid === "everyone" || rolePos(g, tid) < top : tid === s.me || (tid !== g.owner && topPos(g, tid) < top))) return "";
  return t === "r" ? "That role isn't below your own top role" : tid === g.owner ? "Nobody changes what the owner may do" : "That person isn't below your own top role";
}
const owMine = (s, bit) => isOwner(s) || !!(permsIn(s.g, s.me) & bit);

// ---- the list
function chPerms(s, el, c) {
  const x = chanSet(s.g, c.id), g = s.g;
  const ids = ["r:everyone", ...g.roleOrder.filter((r) => x.ow.r.has(r)).map((r) => "r:" + r), ...[...x.ow.m.keys()].map((u) => "m:" + u).sort((a, b) => owName(s, a).localeCompare(owName(s, b)))];
  const title = s.dm ? "Who may do what" : "What is different here", f = CS.find && CS.find.id === c.id ? CS.find : (CS.find = { id: c.id, q: "", seen: {} }), many = ids.length > 12;
  const hits = () => (many && f.q.trim() ? ids.filter((id) => owName(s, id).toLowerCase().includes(f.q.trim().toLowerCase())) : ids);
  const list = lsLong({ label: title, items: hits(), seen: f.seen, empty: { small: true, text: "Nobody by that name" },
    row: (id) => { const row = fmRow({ ...owFace(s, id), title: owName(s, id) || "Someone who left", desc: owSays(owOf(s, c, id)) || (s.dm ? "Nothing set" : "As in the rest of the server"), go: () => chGo("perms", id) }); row.dataset.sub = id; return row; } });
  el.append(chReadOnly(s, c, x), fmGroup({ title, bare: true, more: "What is set for a person counts before their roles, and a role before Everyone. The owner and administrators can do everything, whatever is set here.",
    foot: !iCan(s, P.MANAGE_CHANNELS) ? (s.dm ? "Only the group's owner can change this." : "You need Manage channels to change this.") : ids.length < 2 && `With Add you give ${owKinds(s)} more or less than the others in this ${s.dm ? "group" : "channel"}.` },
    many && lsFind({ label: "Find " + owKinds(s), value: f.q, input: (q) => { f.q = q; list.items(hits()); } }), list));
}
// "Allowed: send messages. Not allowed: attach files."
function owSays([a, d]) {
  const list = (bits) => OW_INFO.filter(([b]) => bits & b).map(([, name]) => name.toLowerCase()).join(", ");
  return [a && `Allowed: ${list(a)}.`, d && `Not allowed: ${list(d)}.`].filter(Boolean).join(" ");
}
// only some write: @everyone may not send messages here, and who still may. An announcement channel has its managers too
function chReadOnly(s, c, x) {
  const SEND = P.SEND, id = "r:everyone", [a, d] = owOf(s, c, id), locked = !!(d & SEND), only = locked || x.ann, why = owWhy(s, id) || (owMine(s, SEND) ? "" : "You can't write here yourself, so you can't set it");
  const may = [...x.ow.r].filter(([r, o]) => r !== "everyone" && o[0] & SEND && s.g.roles.has(r)).map(([r]) => "r:" + r).concat([...x.ow.m].filter(([, o]) => o[0] & SEND).map(([u]) => "m:" + u));
  const items = () => whoItems(s, (q) => may.includes(q) || (q !== "m:" + s.g.owner && !owWhy(s, q)));
  const change = async (now) => { for (const q of new Set([...may, ...now])) { const had = may.includes(q), has = now.includes(q), [qa, qd] = owOf(s, c, q); if (had !== has) await setOw(s, c, q, has ? qa | SEND : qa & ~SEND, has ? qd & ~SEND : qd); } chShow(s, c); };
  const who = only && (why ? may.length > 0 && fmRow({ title: "Who still writes", ctl: owPills(s, may) }) : fmRow({ title: "Who still writes", desc: locked ? "Besides the owner and administrators." : "Besides everyone with Manage server or Manage channels.", ctl: fmChoose({ many: true, value: may, items, add: "Add", gone: "Someone who left", set: change }) }));
  if (x.ann && !locked) return fmGroup({}, fmRow({ icon: "megaphone", title: "Only managers write", desc: "It is an announcement channel. Everyone else reads and reacts.", ctl: iCan(s, P.MANAGE_CHANNELS, c.id) && fmBtn({ label: "Type & options", small: true, run: () => chGo("options") }), sub: who || [] }));
  if (why) return fmGroup({}, fmRow({ icon: "lock", title: "Read only", desc: "Nobody writes here, except who is allowed to.", value: locked ? "On" : "Off", sub: who || [] }));
  return fmGroup({}, fmSwitch({ icon: "lock", title: "Read only", desc: "Nobody writes here, except who you let. Everyone who can open it still reads and reacts.", on: locked, set: (on) => setOw(s, c, id, a & ~SEND, on ? d | SEND : d & ~SEND).then(() => chShow(s, c)), sub: who || [] }));
}

// ---- roles and people to pick from: "r:<role>" and "m:<person>". yes(id): only those
export const whoItems = (s, yes) => [...roleItems(s).map((r) => ({ ...r, value: "r:" + r.value, group: "Roles" })), ...personItems(s).map((p) => ({ ...p, value: "m:" + p.value, group: "People" }))].filter((q) => yes(q.value));
async function chPermsAdd(s, c) {
  const x = chanSet(s.g, c.id);
  const id = await pickBox({ id: "dlgPermAdd", title: "Add " + owKinds(s), sub: `What may they do in ${s.dm ? "this group" : "#" + c.name}?`, icon: "shield", search: s.g.roleOrder.length ? "Search roles and people" : "Search people",
    items: whoItems(s, (q) => !(q[0] === "r" ? x.ow.r : x.ow.m).has(q.slice(2)) && !owWhy(s, q) && q !== "m:" + s.g.owner), empty: { icon: "users", title: "Nobody left to add", text: "Everyone you may change is on the list already." } });
  if (id && CS.s === s && CS.chId === c.id) chGo("perms", id);
}

// ---- one of them
function chPermsSub(s, c, id) {
  const t = id[0], tid = id.slice(2);
  if (!/^[rm]:./.test(id) || (t === "r" ? tid !== "everyone" && !s.g.roles.has(tid) : !s.g.roster.has(tid) && !chanSet(s.g, c.id).ow.m.has(tid))) return null;
  const [a, d] = owOf(s, c, id);
  return { label: owName(s, id), icon: id === "r:everyone" ? "users" : t === "r" ? "medal" : "user", pic: t === "m" ? () => memberAvatar(owName(s, id), tid, "avatar", s) : null,
    lead: id === "r:everyone" ? "Unless a role or a person has something else set." : t === "r" ? "Goes before Everyone. What a person has goes before this." : "Only for this person. Goes before their roles.",
    tools: () => ((a || d) && !owWhy(s, id) ? [fmBtn({ label: "Clear all", icon: "undo", small: true, tip: "Nothing of their own here any more", fb: { done: "Cleared", fail: "Not cleared" }, run: () => setOw(s, c, id, 0, 0).then(() => { chDrop("perms:" + id); if (CS.sub === id) chGo("perms", id === "r:everyone" ? id : ""); }) })] : null) };
}
// what a line that isn't set here comes to: the same rules, with only this left out. Every line but the first is about
// someone who can see the channel, or it would say "not allowed" everywhere in a private one
function owBase(s, c, id, bit) {
  const g = s.g, V = P.VIEW_CHANNEL, x = chanSet(g, c.id), ow = { r: new Map(x.ow.r), m: new Map(x.ow.m) }, tid = id.slice(2), uid = id[0] === "m" ? tid : "?";
  const mine = id[0] === "m" ? ow.m : ow.r, [a, d] = mine.get(tid) || [0, 0];
  mine.set(tid, [a & ~bit, d & ~bit]);
  if (bit !== V) { const [ma, md] = ow.m.get(uid) || [0, 0]; ow.m.set(uid, [ma | V, md & ~V]); }
  const g2 = { ...g, timeouts: null, chans: new Map(g.chans).set(c.id, { ...x, ow, minRole: bit === V ? x.minRole : null }), memberRoles: id[0] === "m" ? g.memberRoles : new Map([["?", tid === "everyone" ? [] : [tid]]]) };
  return !!(permsIn(g2, uid, c.id) & bit);
}
function chPermsOf(s, el, c, id) {
  const now = owOf(s, c, id), why = owWhy(s, id), page = "perms:" + id, d = chDraft(page), key = "ch-perm:" + c.id + id, g = s.g, uid = id[0] === "m" ? id.slice(2) : "";
  const bits = d.bits || now, V = P.VIEW_CHANNEL, off = (bit) => (owMine(s, bit) ? "" : "You aren't allowed this yourself, so you can't set it");
  const line = ([bit, title, says]) => {
    const desc = bit !== V ? says : id === "r:everyone" && !s.dm ? "Open it at all. Without this it is a private channel." : `Open ${s.dm ? "the group" : "the channel"} and its threads.`;
    const v = bits[0] & bit ? 1 : bits[1] & bit ? -1 : 0, base = owBase(s, c, id, bit);
    if (why) return fmRow({ title, desc, badge: v ? "Set here" : null, value: (v ? v > 0 : base) ? "Allowed" : "Not allowed" });
    return fmTri({ title, desc, value: v, base, off: off(bit), set: (to) => { const [a, n] = d.bits || now; d.bits = [to > 0 ? a | bit : a & ~bit, to < 0 ? n | bit : n & ~bit]; } });
  };
  const part = (title, want) => fmGroup({ title }, OW_INFO.filter(([b]) => want.includes(b)).map(line));
  el.append(...[
    uid && (uid === g.owner || permsIn(g, uid) & P.ADMIN) ? fmNote({ icon: "crown", text: uid === g.owner ? "Owns the server, and can do everything whatever is set here." : "An administrator can do everything, whatever is set here." }) : null,
    uid && aiShut(g, uid, c.id) ? fmNote({ icon: "bot", title: "An AI, and this channel is only for people", text: "Nothing set here lets it in.", act: { label: "AI", run: () => chGo("ai") } }) : null,
    why && fmNote({ icon: "lock", text: why + "." }),
    part("Reading and writing", [V, P.SEND, P.REACT, P.ATTACH]), part("Keeping order", [P.MANAGE_MESSAGES, P.MANAGE_THREADS]),
    !why && saveBar(fmBtn({ label: "Save", primary: true, fbKey: key, fb: { fail: "Not saved" }, run: async () => { const [a, n] = d.bits || now; await setOw(s, c, id, a, n); chDrop(page); chShow(s, c); } }),
      { dirty: () => !!d.bits && (d.bits[0] !== now[0] || d.bits[1] !== now[1]), discard: () => { chDrop(page, key); renderChannelSettings(); } }),
  ].filter(Boolean));
}
