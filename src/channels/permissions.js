import { aiShut, P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { toast } from "../core/helpers.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmGroup, fmLive, fmNote, fmPill, fmRow, fmSwitch } from "../kit/form.js";
import { lsFind, lsLong, nameOrder } from "../kit/list.js";
import { fmChoose, fmTri, pickBox } from "../kit/choose.js";
import { iCan, isOwner } from "../server/governance.js";
import { OW_INFO } from "../server/gov-apply.js";
import { nameOf } from "../server/rekey.js";
import { memberAvatar, rosterAll } from "../server/settings-dialog.js";
import { CH_TABS, chanSet, chDraft, chDrop, chGo, chShow, CS, renderChannelSettings } from "./settings.js";
import { canSee, chanPrivate } from "./private.js";
import { dispName } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { personItems, roleItems } from "../ui/choosers.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- channel settings: Permissions ----------
// What people may do in this channel where that isn't the same as in the rest of the server: everyone, a role or a person can
// have something allowed or denied here ({k: "channel-perms", id, t: "r" | "m", tid, a, d}: the bits; shared/governance.js
// chanPerms counts them). The page is a list of who does, and each has a page of its own: "r:everyone", "r:<role>", "m:<person>".
// What is changed there waits for the save bar, line by line, and goes onto what is set by then: two people can change the same
// role at once, and neither puts back what the other did.
CH_TABS.push({ id: "perms", label: "Permissions", icon: "shield", lead: "Who may do more or less here.", dm: { lead: "What people may do in this group.", grp: "Who may do what" },
  render: (s, el, c, sub) => (sub ? chPermsOf(s, el, c, sub) : chPerms(s, el, c)), tools: (s, c) => (iCan(s, P.MANAGE_CHANNELS, c.id) ? [fmBtn({ label: "Add…", icon: "plus", primary: true, aria: "Add " + owKinds(s), tip: "Add " + owKinds(s), run: () => { chPermsAdd(s, c); } })] : null),
  sub: (s, id, c) => chPermsSub(s, c, id), show: (s) => s.g.secured, grp: "Who can see and post" });

export const owOf = (s, c, id) => { const x = chanSet(s.g, c.id); return (id[0] === "r" ? x.ow.r : x.ow.m).get(id.slice(2)) || [0, 0]; };
const owKinds = (s) => (s.g.roleOrder.length ? "a role or a person" : "a person"); // (a group has no roles)
export const setOw = (s, c, id, a, d) => sendGov(s, { k: "channel-perms", id: c.id, t: id[0], tid: id.slice(2), a, d });
export const owName = (s, id) => (id === "r:everyone" ? "Everyone" : id[0] === "r" ? (s.g.roles.get(id.slice(2)) || {}).name || "" : dispName(s, id.slice(2), nameOf(s, id.slice(2))));
// the same as an element: a name is people's own words, and "crown Alice" is no icon (kit: a title that is text may start with one)
export const owTitle = (s, id) => mkEl("span", { text: owName(s, id) || "Someone who left" });
// roles and people as chips, for someone who can only read it
export const owPills = (s, ids) => [...ids.slice(0, 12).map((q) => fmPill(owTitle(s, q))), ids.length > 12 && fmPill(`and ${ids.length - 12} more`)].filter(Boolean);
const owFace = (s, id) => (id === "r:everyone" ? { icon: "users" } : id[0] === "r" ? { color: s.g.roles.get(id.slice(2)).color || "var(--muted)" } : { pic: memberAvatar(owName(s, id), id.slice(2), "avatar sm", s) });
// why I can't change what is set for one of them, "" when I can (the same rule as checkOverride, which every Hive holds to)
function owWhy(s, c, id) {
  const g = s.g, t = id[0], tid = id.slice(2), top = topPos(g, s.me);
  if (!iCan(s, P.MANAGE_CHANNELS, c.id)) return s.dm ? "Only the group's owner can change this" : "You need Manage channels to change this";
  if (isOwner(s) || (t === "r" ? tid === "everyone" || rolePos(g, tid) < top : tid === s.me || (tid !== g.owner && topPos(g, tid) < top))) return "";
  return t === "r" ? "That role isn't below your own top role" : tid === g.owner ? "Nobody changes what the owner may do" : "That person isn't below your own top role";
}
export const owMine = (s, bit) => isOwner(s) || !!(permsIn(s.g, s.me) & bit);
// every change sends all that is set for someone, so whoever isn't allowed all of it can't change a part of it: only clear it
const owOver = (s, [a, d]) => OW_INFO.some(([bit]) => (a | d) & bit && !owMine(s, bit));
export const owCant = (s, c, id) => owWhy(s, c, id) || (owOver(s, owOf(s, c, id)) ? `Something is set for ${id === "r:everyone" ? "everyone" : id === "m:" + s.me ? "you" : "them"} in Permissions that your own roles don't allow` : "");

// ---- before it is saved: what it comes to. steps: what would be sent, in that order: {id, a, d} (whose, and the bits) or
// {min} (another lowest role). The rules themselves say it, on a copy with those steps taken
export function chIf(s, c, steps) {
  const g = s.g, x = chanSet(g, c.id), ow = { r: new Map(x.ow.r), m: new Map(x.ow.m) };
  let min = x.minRole || null;
  for (const q of steps) if ("min" in q) min = q.min || null; else ow[q.id[0]].set(q.id.slice(2), [q.a, q.d]);
  return { ...g, chans: new Map(g.chans).set(c.id, { ...x, ow, minRole: min }) };
}
export const opensIn = (g, c, uid) => !!(permsIn(g, uid, c.id, nowSrv()) & P.VIEW_CHANNEL);
// Who comes into a channel reads what was written before, and nobody can take that back. So whatever opens a channel to people
// who can't open it now asks first, on every page that can, and says who they are. steps() gives what would be sent as things
// are by then: someone else may change the channel while the question is open, and whoever wasn't named is asked about again.
// → what to send, null: don't
export async function askOpens(s, c, steps) {
  const here = s.dm ? "this group" : "#" + c.name;
  for (let said = [], open = false; ;) {
    const now = steps(), g = chIf(s, c, now), all = chanPrivate(s.g, c.id) && !chanPrivate(g, c.id), come = rosterAll(s).filter((m) => !canSee(s, c.id, m.uid) && opensIn(g, c, m.uid));
    if ((!all || open) && come.every((m) => said.includes(m.uid))) return now;
    const more = come.map((m) => dispName(s, m.uid, m.name)), n = more.length;
    if (!(await confirmBox(all
      ? { title: `Open ${here} to everyone?`, icon: "unlock", danger: true, ok: "Open it to everyone", text: `Everyone will be able to read back, also what was written while it was private. ${n ? `That is ${n === 1 ? more[0] : `${n} more people`} now, and whoever joins later.` : "So will whoever joins later."}` }
      : { title: `Let ${n === 1 ? more[0] : `${n} more people`} into ${here}?`, icon: "user-plus", ok: "Let them in",
        text: `${n === 1 ? more[0] : n < 6 ? `${more.slice(0, -1).join(", ")} and ${more[n - 1]}` : `${more.slice(0, 5).join(", ")} and ${n - 5} more`} will be able to read back, also what was written before now.` }))) return null;
    said = come.map((m) => m.uid); open = all;
  }
}
// Whoever changes it stays in, or they couldn't change it back either: what would shut me out gets my own permission in front of
// it. null: nothing would keep me in
export const CH_STAY = "You stay on the list, or you couldn't open it any more";
// what would shut me out all the same isn't done, and says why
export const chShut = (s, c) => { const no = owCant(s, c, "m:" + s.me); return "You couldn't open it any more yourself" + (no ? ": " + no[0].toLowerCase() + no.slice(1) : ""); };
export const chLost = () => { throw Object.assign(new Error("You couldn't open it any more yourself"), { plain: true, quiet: true }); }; // (at Save: someone else changed it since)
function chStay(s, c, steps) {
  const me = "m:" + s.me, V = P.VIEW_CHANNEL, [a, d] = owOf(s, c, me), more = [{ id: me, a: a | V, d: d & ~V }, ...steps], sees = (l) => opensIn(chIf(s, c, l), c, s.me);
  if (!canSee(s, c.id) || sees(steps)) return steps;
  return !steps.some((q) => q.id === me) && owMine(s, V) && !owCant(s, c, me) && sees(more) ? more : null;
}

// ---- the list
function chPerms(s, el, c) {
  const x = chanSet(s.g, c.id), g = s.g, may = iCan(s, P.MANAGE_CHANNELS, c.id);
  const ids = ["r:everyone", ...g.roleOrder.filter((r) => x.ow.r.has(r)).map((r) => "r:" + r), ...[...x.ow.m.keys()].map((u) => "m:" + u).sort((a, b) => nameOrder(owName(s, a), owName(s, b)))];
  const title = s.dm ? "Who may do what" : "What is different here", f = CS.find && CS.find.id === c.id ? CS.find : (CS.find = { id: c.id, q: "", seen: {} }), many = ids.length > 12;
  const hits = () => (many && f.q.trim() ? ids.filter((id) => owName(s, id).toLowerCase().includes(f.q.trim().toLowerCase())) : ids);
  const list = lsLong({ label: title, items: hits(), seen: f.seen, empty: { small: true, text: "Nobody by that name" },
    row: (id) => { const row = fmRow({ ...owFace(s, id), title: owTitle(s, id), desc: owSays(owOf(s, c, id)) || (s.dm ? "Nothing set" : "As in the rest of the server"), go: () => chGo("perms", id) }); row.dataset.sub = id; return row; } });
  el.append(chReadOnly(s, c, x), fmGroup({ title, bare: true, more: "What is set for a person counts before their roles, and a role before Everyone. The owner and administrators can do everything, whatever is set here.",
    foot: !may ? (s.dm ? "Only the group's owner can change this." : "You need Manage channels to change this.") : ids.length < 2 && `With Add you give ${owKinds(s)} more or less than the others in this ${s.dm ? "group" : "channel"}.` },
    many && lsFind({ label: "Find " + owKinds(s), value: f.q, input: (q) => { f.q = q; list.items(hits()); } }), list));
}
// "Allowed: send messages. Not allowed: attach files."
function owSays([a, d]) {
  const list = (bits) => OW_INFO.filter(([b]) => bits & b).map(([, name]) => name.toLowerCase()).join(", ");
  return [a && `Allowed: ${list(a)}.`, d && `Not allowed: ${list(d)}.`].filter(Boolean).join(" ");
}
// only some write: @everyone may not send messages here, and who still may. An announcement channel has its managers too.
// Each click works at once, one after the other, on what is set at that moment
function chReadOnly(s, c, x) {
  const SEND = P.SEND, id = "r:everyone", locked = !!(owOf(s, c, id)[1] & SEND), only = locked || x.ann, may = iCan(s, P.MANAGE_CHANNELS, c.id);
  const why = owCant(s, c, id) || (owMine(s, SEND) ? "" : "You aren't allowed to send messages in this server yourself, so you can't set this"), foot = may && why ? why + "." : "";
  const list = [...x.ow.r].filter(([r, o]) => r !== "everyone" && o[0] & SEND && s.g.roles.has(r)).map(([r]) => "r:" + r).concat([...x.ow.m].filter(([, o]) => o[0] & SEND).map(([u]) => "m:" + u));
  const items = () => whoItems(s, (q) => list.includes(q) || (q !== "m:" + s.g.owner && !owCant(s, c, q)));
  let said = list, job = Promise.resolve();
  const change = (now) => {
    const was = said, moved = [...new Set([...was, ...now])].filter((q) => was.includes(q) !== now.includes(q));
    said = now;
    job = job.catch(() => {}).then(async () => { for (const q of moved) { const [a, d] = owOf(s, c, q), on = now.includes(q); if (!!(a & SEND) !== on) await setOw(s, c, q, on ? a | SEND : a & ~SEND, on ? d & ~SEND : d); } });
    return job.then(() => chShow(s, c), (e) => { said = was; throw e; });
  };
  const who = only && (why ? list.length > 0 && fmRow({ title: "Who still writes", ctl: owPills(s, list) }) : fmRow({ title: "Who still writes", desc: locked ? `Besides the owner${s.dm ? "" : " and administrators"}.` : s.dm ? "Besides the group's owner." : "Besides everyone with Manage server or Manage channels.", ctl: fmChoose({ many: true, value: list, items, add: "Add", gone: "Someone who left", set: change }) }));
  if (x.ann && !locked) return fmGroup({ foot }, fmRow({ icon: "megaphone", title: "Only managers write", desc: s.dm ? "Everyone else reads and reacts." : "It is an announcement channel. Everyone else reads and reacts.", ...(may && { value: s.dm ? "Options" : "Type & options", go: () => chGo("options") }), sub: who || [] }));
  if (why) return fmGroup({ foot }, fmRow({ icon: "lock", title: "Read only", desc: "Nobody writes here, except who is allowed to.", value: locked ? "On" : "Off", sub: who || [] }));
  return fmGroup({}, fmSwitch({ icon: "lock", title: "Read only", desc: "Nobody writes here, except who you let. Everyone who can open it still reads and reacts.", on: locked, set: (on) => { const [a, d] = owOf(s, c, id); return setOw(s, c, id, a & ~SEND, on ? d | SEND : d & ~SEND).then(() => chShow(s, c)); }, sub: who || [] }));
}

// ---- roles and people to pick from: "r:<role>" and "m:<person>". yes(id): only those
export const whoItems = (s, yes) => [...roleItems(s).map((r) => ({ ...r, value: "r:" + r.value, group: "Roles" })), ...personItems(s).map((p) => ({ ...p, value: "m:" + p.value, group: "People" }))].filter((q) => yes(q.value));
async function chPermsAdd(s, c) {
  const x = chanSet(s.g, c.id);
  const id = await pickBox({ id: "dlgPermAdd", title: "Add " + owKinds(s), sub: `What may they do in ${s.dm ? "this group" : "#" + c.name}?`, icon: "shield", search: s.g.roleOrder.length ? "Search roles and people" : "Search people",
    items: whoItems(s, (q) => !(q[0] === "r" ? x.ow.r : x.ow.m).has(q.slice(2)) && !owWhy(s, c, q) && q !== "m:" + s.g.owner), empty: { icon: "users", title: "Nobody left to add", text: "Everyone you may change is on the list already." } });
  if (id && CS.s === s && CS.chId === c.id) chGo("perms", id);
}

// ---- one of them. set: the lines that were changed and wait for the save bar: {bit: 1 | 0 | -1}
const owLine = ([a, d], bit) => (a & bit ? 1 : d & bit ? -1 : 0);
function owWant(s, c, id, set) {
  let [a, d] = owOf(s, c, id);
  for (const [k, v] of Object.entries(set)) { const bit = Number(k); a = v > 0 ? a | bit : a & ~bit; d = v < 0 ? d | bit : d & ~bit; }
  return [a, d];
}
// what has to be sent for that, [] when nothing differs from what is set (null: chStay's)
function owSteps(s, c, id, set) {
  const [a, d] = owOf(s, c, id), [na, nd] = owWant(s, c, id, set);
  return a === na && d === nd ? [] : chStay(s, c, [{ id, a: na, d: nd }]);
}
function chPermsSub(s, c, id) {
  const t = id[0], tid = id.slice(2);
  if (!/^[rm]:./.test(id) || (t === "r" ? tid !== "everyone" && !s.g.roles.has(tid) : !s.g.roster.has(tid) && !chanSet(s.g, c.id).ow.m.has(tid))) return null;
  return { label: owName(s, id), icon: id === "r:everyone" ? "users" : t === "r" ? "medal" : "user", pic: t === "m" ? () => memberAvatar(owName(s, id), tid, "avatar", s) : null,
    lead: id === "r:everyone" ? "Unless a role or a person has something else set." : t === "r" ? "Goes before Everyone. What a person has goes before this." : "Only for this person. Goes before their roles.",
    tools: () => (owOf(s, c, id).some(Boolean) && !owWhy(s, c, id) ? [fmBtn({ label: "Clear all", icon: "undo", tip: "Every line back to: not set here", run: () => { owClear(s, c, id); } })] : null) };
}
// every line back to "not set here", in the draft like any other click there. The button stays until that is saved
function owClear(s, c, id) {
  const d = chDraft("perms:" + id), now = owOf(s, c, id);
  d.set = Object.fromEntries(OW_INFO.filter(([bit]) => owLine(now, bit)).map(([bit]) => [bit, 0]));
  if (!owSteps(s, c, id, d.set)) { delete d.set[P.VIEW_CHANNEL]; toast(chShut(s, c)); }
  renderChannelSettings();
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
  const why = owWhy(s, c, id), page = "perms:" + id, d = chDraft(page), key = "ch-perm:" + c.id + id, g = s.g, uid = id[0] === "m" ? id.slice(2) : "", V = P.VIEW_CHANNEL;
  const set = (d.set ||= {}), stuck = !why && owOver(s, owWant(s, c, id, set)), off = (bit) => (owMine(s, bit) ? stuck : "Your own roles don't allow this, so you can't set it");
  let tell = () => {};
  const put = (bit, to) => {
    const had = set[bit], back = () => { if (had === undefined) delete set[bit]; else set[bit] = had; };
    if (to === owLine(owOf(s, c, id), bit)) delete set[bit]; else set[bit] = to;
    if (!owSteps(s, c, id, set)) { back(); toast(chShut(s, c)); return false; }
    tell();
    return true;
  };
  const line = ([bit, title, says]) => {
    const desc = bit !== V ? says : id === "r:everyone" && !s.dm ? "Open it at all. Without this it is a private channel." : `Open ${s.dm ? "the group" : "the channel"} and its threads.`;
    const v = owLine(owWant(s, c, id, set), bit), base = owBase(s, c, id, bit);
    if (why) return fmRow({ title, desc, badge: v ? "Set here" : null, value: (v ? v > 0 : base) ? "Allowed" : "Not allowed" });
    return fmTri({ title, desc, value: v, base, off: off(bit), set: (to) => put(bit, to) });
  };
  const part = (title, want) => fmGroup({ title }, OW_INFO.filter(([b]) => want.includes(b)).map(line));
  const save = async () => {
    const steps = await askOpens(s, c, () => owSteps(s, c, id, set) || chLost());
    if (!steps) return false;
    for (const q of steps) await setOw(s, c, q.id, q.a, q.d);
    chDrop(page); chShow(s, c);
    return true;
  };
  el.append(...[
    uid && (uid === g.owner || permsIn(g, uid) & P.ADMIN) ? fmNote({ icon: "crown", text: uid === g.owner ? "Owns the server, and can do everything whatever is set here." : "An administrator can do everything, whatever is set here." }) : null,
    uid && aiShut(g, uid, c.id) ? fmNote({ icon: "bot", title: "An AI, and this channel is only for people", text: "Nothing set here lets it in.", act: { label: "AI", run: () => chGo("ai") } }) : null,
    why && fmNote({ icon: "lock", text: why + "." }),
    stuck && fmNote({ icon: "lock", text: "Something is set here that your own roles don't allow, so you can't change a single line. Clear all first, then set what you may." }),
    part("Reading and writing", [V, P.SEND, P.REACT, P.ATTACH]),
    !why && fmLive((again) => { tell = again; const l = owSteps(s, c, id, set); return l && l.length > 1 ? fmNote({ icon: "user", text: CH_STAY + "." }) : mkEl("div", { hidden: true }); }),
    part("Keeping order", [P.MANAGE_MESSAGES, P.MANAGE_THREADS]),
    !why && saveBar(fmBtn({ label: "Save", primary: true, fbKey: key, fb: { fail: "Not saved" }, run: save }),
      { dirty: () => { const l = owSteps(s, c, id, set); return !l || l.length > 0; }, discard: () => { chDrop(page, key); renderChannelSettings(); } }),
  ].filter(Boolean));
}
