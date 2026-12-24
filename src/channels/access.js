import { aiShut, P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { ckAllowed, ckAt, ckCur, ckDue, ckMembers, ckOf, layerOf } from "../shared/keys.js";
import { slowExemptAt } from "../shared/rows.js";
import { DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmGroup, fmLive, fmMore, fmNote, fmRow, fmSwitch } from "../kit/form.js";
import { lsLong } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { openRow } from "../protected/keys.js";
import { createInvite } from "../protected/invites.js";
import { rosterAll } from "../server/settings-dialog.js";
import { CH_TABS, chanSet, chDraft, chDrop, chGo, chShow, CS, renderChannelSettings } from "./settings.js";
import {
  askOpens, CH_STAY, chIf, chLost, chShut, opensIn, owCant, owMine, owName, owOf, owPills, owTitle, setOw, whoItems,
} from "./permissions.js";
import { canSee, chanPrivate } from "./private.js";
import { chanLayer, ckHave, ckRotate, ckTick } from "./keys.js";
import { setMemberRole } from "../server/roles.js";
import { dispName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { fmtWhen } from "../render/message.js";
import { openChannel } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { sendEvent } from "../chat/actions.js";
import { sendThreadEvent } from "../threads/sending.js";
import { openThread } from "../threads/panel.js";
import { personItems, roleItems } from "../ui/choosers.js";

// ---------- channel settings: Access ----------
// Who can open the channel: "View channel" allowed or denied for everyone, for a role or for a person (channel-perms), and a
// lowest role (channel-settings minRole). In a protected server a private channel has a key of its own (channels/keys.js).
// Everything here is one draft with a save bar: several roles and people go together, and each change of who is in can mean a
// new key. As a whole it is {priv, see: ["r:<role>" | "m:<person>"], out: [the same], min: a role's id or ""}. The draft only
// has what was changed, and goes onto what is set by then: whom someone else let in or took out meanwhile stays in or out.
// In some servers not everyone sees channels, a role lets people see them all. Such a role opens a private channel too, until
// the channel says no to everyone itself (accByRole; shut: it is to say so now).
CH_TABS.push({ id: "access", label: "Access", icon: "lock", lead: "Who can open it.", render: (s, el, c) => chAccess(s, el, c), show: (s) => s.g.secured && !s.dm, grp: "Who can see and post" });
function accNow(s, c) {
  const g = s.g, x = chanSet(g, c.id), V = P.VIEW_CHANNEL, [a, d] = x.ow.r.get("everyone") || [0, 0], ids = (n) => [...x.ow.r].filter(([r, o]) => r !== "everyone" && o[n] & V && g.roles.has(r)).map(([r]) => "r:" + r).concat([...x.ow.m].filter(([, o]) => o[n] & V).map(([u]) => "m:" + u));
  return { priv: !(((g.roles.get("everyone").perms & ~d) | a) & V), see: ids(0), out: ids(1), min: x.minRole || "" }; // (nobody sees channels in some servers until one lets them: private is what it comes to)
}
// what was changed on the page: {priv, min, see: {id: true | false}, out: {id: true | false}}, on top of what is set now. Who
// is put on one list is on the other no more. While it isn't private, nobody has to be let in; a role that is gone counts no more
function accWant(s, c, d) {
  const now = accNow(s, c), priv = d.priv ?? now.priv, see = priv ? d.see || {} : {}, out = d.out || {};
  const list = (was, mine, other) => [...was.filter((q) => mine[q] !== false && !other[q]), ...Object.keys(mine).filter((q) => mine[q] && !was.includes(q) && (q[0] === "m" || s.g.roles.has(q.slice(2))))];
  return { priv, see: list(now.see, see, out), out: list(now.out, out, see), min: d.min ?? now.min, shut: priv && !!d.shut };
}
// what has to be sent for it (permissions.js chIf), in an order in which nobody gets in halfway who isn't in before or after, and
// whoever makes a channel private never loses it: who is kept out, a higher lowest role, who is let in, everyone, then what is
// taken back, and a lower lowest role
function accSteps(s, c, want) {
  const g = s.g, V = P.VIEW_CHANNEL, now = accNow(s, c), is = (w, id) => (w.see.includes(id) ? 1 : w.out.includes(id) ? -1 : 0), high = (r) => (!r ? 0 : g.roles.has(r) ? rolePos(g, r) : Infinity);
  const step = (id, v) => { const [a, d] = owOf(s, c, id); return { id, a: v > 0 ? a | V : a & ~V, d: v < 0 ? d | V : d & ~V }; };
  const ids = [...new Set([...want.see, ...want.out, ...now.see, ...now.out])].filter((id) => is(want, id) !== is(now, id)), to = (v, was) => ids.filter((id) => is(want, id) === v && (v || is(now, id) === was)).map((id) => step(id, v));
  const min = want.min === now.min ? [] : [{ min: want.min }], up = high(want.min) > high(now.min), all = want.priv !== now.priv || (want.shut && !(owOf(s, c, "r:everyone")[1] & V));
  return [...to(-1), ...(up ? min : []), ...to(1), ...(all ? [step("r:everyone", want.priv ? -1 : g.roles.get("everyone").perms & V ? 0 : 1)] : []), ...to(0, 1), ...to(0, -1), ...(up ? [] : min)];
}
const accSend = async (s, c, steps) => { for (const q of steps) await ("min" in q ? sendGov(s, { k: "channel-settings", id: c.id, minRole: q.min || null }) : setOw(s, c, q.id, q.a, q.d)); };
// could this person open it, once that is saved?
const accSees = (s, c, want) => { const g = chIf(s, c, accSteps(s, c, want)); return (uid) => opensIn(g, c, uid); };
// the roles that see every channel, in a server where not everyone does (administrators do anyway), and those of them that open
// this one without being on its list, once that is saved (a lowest role comes on top of that, as for who is on the list)
const seeAll = (g) => (g.roles.get("everyone").perms & P.VIEW_CHANNEL ? [] : g.roleOrder.filter((r) => g.roles.get(r).perms & P.VIEW_CHANNEL && !(g.roles.get(r).perms & P.ADMIN)));
function accByRole(s, c, want) {
  const all = want.priv ? seeAll(s.g) : [], g = all.length && { ...chIf(s, c, [...accSteps(s, c, want), { min: "" }]), timeouts: null };
  return all.filter((r) => !want.see.includes("r:" + r) && opensIn({ ...g, memberRoles: new Map([["?", [r]]]) }, c, "?"));
}
// whoever changes it stays in: without that they couldn't open the channel, or change it back. null: they can't be put on the list
function accMe(s, c, want) {
  const me = "m:" + s.me, more = { ...want, see: [...want.see.filter((q) => q !== me), me], out: want.out.filter((q) => q !== me) };
  return accSees(s, c, want)(s.me) ? want : !owCant(s, c, me) && accSees(s, c, more)(s.me) ? more : null;
}
async function saveAccess(s, c, priv, roleSet, min, { people = accNow(s, c).see.filter((q) => q[0] === "m"), out = accNow(s, c).out } = {}) {
  await accSend(s, c, accSteps(s, c, accMe(s, c, { priv, see: [...[...roleSet].map((r) => "r:" + r), ...people], out, min: min || "" }) || chLost()));
  return true;
}
if (DEMO) window.hiveChan = { canSee, chanPrivate, ckCur, ckOf, ckAt, ckDue, ckAllowed, ckRotate, ckTick, chanLayer, layerOf, openRow, saveAccess: (...a) => saveAccess(...a), createInvite, setMemberRole: (...a) => setMemberRole(...a), openChannel, sendEvent, boxFor, P, sendThreadEvent: (...a) => sendThreadEvent(...a), openThread: (...a) => openThread(...a), slowExemptAt };

function chAccess(s, el, c) {
  const d = chDraft("access"), key = "ch-access:" + c.id, may = iCan(s, P.MANAGE_CHANNELS, c.id), mine = owMine(s, P.VIEW_CHANNEL);
  el.append(...(may && mine ? accForm(s, c, d) : accFacts(s, c, may ? "You aren't allowed View channels in this server yourself, so you can't set who can open this one." : "You need Manage channels to change this.")).filter(Boolean));
  const k = chKey(s, c);
  if (k) el.append(k);
  if (!may || !mine) return;
  const steps = () => { const w = accMe(s, c, accWant(s, c, d)); return w && accSteps(s, c, w); };
  const save = fmBtn({ label: "Save", primary: true, fbKey: key, fb: { fail: "Not saved" }, run: async () => {
    if (d.min && !s.g.roles.has(d.min)) throw Object.assign(new Error("bad minimum role"), { refusal: "bad minimum role", quiet: true }); // (before anything is sent: without it more people could open it than was meant)
    const send = await askOpens(s, c, () => steps() || chLost());
    if (!send) return false;
    await accSend(s, c, send);
    chDrop("access"); chShow(s, c);
    return true;
  } });
  el.append(saveBar(save, { dirty: () => { const l = steps(); return !l || l.length > 0; }, discard: () => { chDrop("access", key); renderChannelSettings(); } }));
}
// who can open it, in a sentence, and what a private channel doesn't hide
export const ACC_NAME = "Its name can still show in the audit log.";
const accRead = (s, open) => (s.g.prot && !open ? "open and read" : "open");
export const accSays = (s, open = false) => `Only people you let in can ${accRead(s, open)} it.`;
// ...and a channel that isn't private, before anything is set for it
export function accOpenSays(s) {
  const g = s.g, l = g.secured ? seeAll(g).map((r) => g.roles.get(r).name) : [], n = l.length;
  return !g.secured || g.roles.get("everyone").perms & P.VIEW_CHANNEL ? "Everyone in the server can open it."
    : n ? `Only people with a role that sees every channel can open it: ${l.slice(0, 3).join(", ")}${n > 3 ? ` and ${n - 3} more` : ""}.` : "Only the owner and administrators can open it until someone is let in.";
}
// who opens a channel that isn't private, in a few words (an AI in one that is only for people has its own line)
export function accEveryone(s, c) {
  const n = rosterAll(s).filter((m) => !canSee(s, c.id, m.uid) && !aiShut(s.g, m.uid, c.id)).length;
  return n ? `Everyone except ${n === 1 ? "one person" : n + " people"}` : "Everyone";
}
function accLine(s, c, w) {
  if (w.priv) return accByRole(s, c, w).length ? `Only some can ${accRead(s, c.plain)} it: who you let in, and whoever has a role that sees every channel.` : accSays(s, c.plain);
  const r = s.g.roles.get(w.min), but = w.out.length ? ", except who is kept out" : "";
  return !w.min ? `Everyone in the server can open it${but}.` : r ? `Everyone with the role ${r.name} or a higher one can open it${but}.` : "Its lowest role was deleted: only the owner and administrators can open it.";
}
// a private channel that isn't a secret: in a server without protection, and when it isn't encrypted
const accOpenNote = (s, c) => (!s.g.prot ? fmNote({ tone: "warn", title: "Hidden, not secret", text: "Anyone with the server's link could still read it. Only a protected server can keep a channel truly private." })
  : c.plain ? fmNote({ tone: "warn", title: "Hidden, not secret", text: "This channel isn't encrypted, so hiding it only works in honest apps.", act: { label: "Encryption", run: () => chGo("ai") } }) : null);
function accForm(s, c, d) {
  const g = s.g, top = topPos(g, s.me), now = accNow(s, c), me = "m:" + s.me, boxes = {}, people = (list) => list.filter((q) => q[0] === "m");
  d.see ||= {}; d.out ||= {};
  let w = accMe(s, c, accWant(s, c, d)) || accWant(s, c, d), seen = () => {}, roles = () => {}, denied = [], lets = () => {}, byRole = [];
  const cant = (q) => owCant(s, c, q), line = mkEl("span", { text: accLine(s, c, w) });
  // the lists, and what hangs on them, say what the draft comes to now
  const other = (a, b) => a.length !== b.length || a.some((q) => !b.includes(q)), gone = () => w.out.filter((q) => q[0] === "r");
  const paint = () => {
    for (const [k, b] of Object.entries(boxes)) { const is = k === "out" ? people(w.out) : w.see; if (other(is, b.value)) b.put(is); }
    if (other(gone(), denied)) roles();
    if (other(accByRole(s, c, w), byRole)) lets();
    line.textContent = accLine(s, c, w);
    seen();
  };
  // q goes on the list k (on), or off it
  const mark = (k, q, on) => {
    if (on) delete d[k === "see" ? "out" : "see"][q];
    if (on === accNow(s, c)[k].includes(q)) delete d[k][q]; else d[k][q] = on;
  };
  // one change of the draft. If it would shut me out I'm put on the list, and when I can't be it isn't done
  const tried = (fn) => {
    const was = { priv: d.priv, min: d.min, shut: d.shut, see: { ...d.see }, out: { ...d.out } };
    fn();
    const plain = accWant(s, c, d), kept = accMe(s, c, plain);
    if (!kept) { Object.assign(d, was); toast(chShut(s, c)); return ""; }
    if (kept !== plain) mark("see", me, true);
    w = kept;
    return kept === plain ? "done" : "stay";
  };
  const change = (k, had, v) => {
    const came = v.filter((q) => !had.includes(q)), went = had.filter((q) => !v.includes(q)), no = [...came, ...went].map(cant).find(Boolean);
    if (no) { toast(no); return false; }
    const did = tried(() => { for (const q of came) mark(k, q, true); for (const q of went) mark(k, q, false); });
    if (did === "stay") toast(CH_STAY);
    if (did) paint();
    return !!did;
  };
  // a role that sees every channel, taken out of this one: the channel says no to everyone then, and the others of its kind go on the list
  const noRole = (r) => {
    const others = byRole.filter((x) => x !== r).map((x) => "r:" + x), did = tried(() => { d.shut = true; for (const q of others) mark("see", q, true); });
    if (did === "stay") toast(CH_STAY);
    if (did) paint();
  };
  const byRow = (r) => fmRow({ color: g.roles.get(r).color || "var(--muted)", title: owTitle(s, "r:" + r), desc: "Sees every channel, so this one too",
    ctl: fmBtn({ icon: "x", ghost: true, cls: "icon-btn", tip: "Take out", aria: `Take out ${owName(s, "r:" + r)}`, off: ["r:everyone", ...byRole.filter((x) => x !== r).map((x) => "r:" + x)].map(cant).find(Boolean) || "", run: () => noRole(r) }) });
  const list = (k, o) => (boxes[k] = fmChoose({ many: true, gone: "Someone who left", value: k === "out" ? people(w.out) : w.see, set: (v) => change(k, k === "out" ? people(w.out) : w.see, v), ...o }));
  const pick = (yes) => whoItems(s, yes).map((q) => (q.value[0] === "m" && aiShut(g, q.value.slice(2), c.id) ? { ...q, off: "An AI, and this channel is only for people" } : q));
  const flip = (priv) => { const did = tried(() => { d.priv = priv === accNow(s, c).priv ? undefined : priv; }); if (did) renderChannelSettings(); return !!did; };
  return [
    fmGroup({}, fmSwitch({ icon: "lock", title: "Private channel", desc: line, more: ACC_NAME, on: w.priv, off: cant("r:everyone"), set: flip, sub: [
      w.priv && fmLive((again) => { lets = again; byRole = accByRole(s, c, w); return fmRow({ title: "Who can open it", desc: "Besides the owner and administrators, who always can.", stack: true, ctl: boxes.see || list("see", { add: "Add people or roles", items: () => pick((q) => w.see.includes(q) || (q !== "m:" + g.owner && !cant(q))) }), sub: byRole.map(byRow) }); }),
      (w.priv || w.min) && accOpenNote(s, c),
      w.priv && !now.priv && g.prot && !c.plain && fmNote({ icon: "key", title: "It gets its own key", text: "From then on nobody else can read what is written here, not even a moderator. What was written before stays readable for whoever was here." })] })),
    fmMore({ label: "Limit it further", desc: "A lowest role, or someone who can't open it whatever else they may.", icon: "sliders", open: !!(w.min || w.out.length) || CS.accMore === c.id, toggle: (on) => { CS.accMore = on ? c.id : null; } },
      fmRow({ title: "Lowest role", desc: "Whoever has no role this high can't open it, whatever else they are allowed.", ctl: fmChoose({ value: w.min, none: "None", gone: "A deleted role: nobody can", items: () => roleItems(s).map((r) => ({ ...r, off: isOwner(s) || rolePos(g, r.value) <= top ? "" : "That role is above your own top role" })), set: (v) => { const did = tried(() => { d.min = v === accNow(s, c).min ? undefined : v; }); if (did) paint(); return !!did; } }) }),
      // (people only: a role that is denied, in Permissions, keeps nobody out whom another role lets in. One that is stands under it)
      fmLive((again) => { roles = again; denied = gone(); return fmRow({ title: "Keep out", desc: "Can't open it, also when a role of theirs could.", stack: true, ctl: boxes.out || list("out", { add: "Add people", items: () => pick((q) => q[0] === "m" && (w.out.includes(q) || (q !== "m:" + g.owner && q !== me && !cant(q)))).map((q) => (!w.out.includes(q.value) && permsIn(g, q.value.slice(2)) & P.ADMIN ? { ...q, off: "An administrator can always open it" } : q)) }),
        sub: denied.map((q) => fmRow({ color: g.roles.get(q.slice(2)).color || "var(--muted)", title: owTitle(s, q), desc: "Unless another role lets them in", ctl: fmBtn({ icon: "x", ghost: true, cls: "icon-btn", tip: "Take out", aria: `Take out ${owName(s, q)}`, off: cant(q), run: () => { change("out", [q], []); } }) })) }); })),
    fmLive((again) => { seen = again; return accWho(s, c, w); }),
  ];
}
// for someone who can't change it: what it is now
function accFacts(s, c, foot) {
  const now = accNow(s, c), some = now.priv || !!now.min, see = [...now.see, ...accByRole(s, c, now).map((r) => "r:" + r)], out = now.out.filter((q) => q[0] === "m"), denied = now.out.filter((q) => q[0] === "r");
  return [fmGroup({ foot },
    fmRow({ icon: some ? "lock" : "eye", title: "Private channel", desc: now.priv ? "Only some can open it." : accLine(s, c, now), more: some && ACC_NAME, value: some ? "Yes" : "No" }),
    now.priv && see.length > 0 && fmRow({ icon: "users", title: "Who can open it", desc: "Besides the owner and administrators.", ctl: owPills(s, see) }),
    now.min && fmRow({ icon: "medal", title: "Lowest role", value: s.g.roles.has(now.min) ? owName(s, "r:" + now.min) : "A deleted role" }),
    out.length > 0 && fmRow({ icon: "user-x", title: "Kept out", ctl: owPills(s, out) }),
    denied.length > 0 && fmRow({ icon: "user-x", title: "Can't open it", desc: "Unless another role lets them in", ctl: owPills(s, denied) })), some && accOpenNote(s, c), accWho(s, c, now)];
}
// everyone who can open it, and why, as it is with what is chosen now
function accWho(s, c, want) {
  const g = s.g, sees = accSees(s, c, want), all = personItems(s).filter((p) => sees(p.value)), n = all.length, ais = rosterAll(s).filter((r) => aiShut(g, r.uid, c.id)).length, everyone = n + ais === rosterAll(s).length; // (a channel only for people: no AI can)
  const roles = [...want.see.filter((q) => q[0] === "r"), ...accByRole(s, c, want).map((r) => "r:" + r)], why = (u) => { const by = roles.find((q) => (g.memberRoles.get(u) || []).includes(q.slice(2))); return u === g.owner ? "Owner" : permsIn(g, u) & P.ADMIN ? "Administrator" : !want.priv ? "" : want.see.includes("m:" + u) ? "Let in" : by ? "As " + owName(s, by) : ""; };
  return fmMore({ label: everyone ? (n === 1 ? "Only you can open it" : `All ${n} people here can open it`) : n === 1 ? "One person can open it" : `${n} people can open it`, desc: (accSteps(s, c, want).length ? "Once you have saved." : "Right now.") + (ais ? " No AI: this channel is only for people." : ""), icon: "users", open: CS.accOpen === c.id, toggle: (on) => { CS.accOpen = on ? c.id : null; } },
    lsLong({ items: all, row: (p) => ({ pic: p.pic(), title: p.label, value: why(p.value) }), label: "Who can open it", empty: { icon: "lock", title: "Nobody", text: "Not even you. Let someone in, or take the lowest role away." } }));
}

// ---- its own key, in a protected server: since when, who still waits for it, and a new one by hand
function chKey(s, c) {
  const g = s.g, cur = ckCur(g, c.id), priv = chanPrivate(g, c.id), may = iCan(s, P.MANAGE_CHANNELS, c.id);
  if (!g.prot || c.plain) return null;
  if (!cur) return priv || ckDue(g, c.id) ? fmGroup({ title: "Its own key" }, fmRow({ icon: "key", title: "On its way", desc: "It is made as soon as someone who can open the channel is online. From then on nobody else can read what is written here, not even a moderator." })) : null;
  const acc = ckOf(g, c.id).access, wait = ckMembers(g).filter((r) => ckAllowed(g, r.uid, c.id) && (acc.get(r.uid) ?? -1) < cur.v), first = ckOf(g, c.id).vers[0], since = (g.audit.find((a) => a.id === first.at) || {}).at;
  const have = ckHave(s, c.id, cur.kid), by = cur.by && cur.by !== s.me ? (s.g.roster.has(cur.by) ? nameOf(s, cur.by) + " " : "") + "#" + cur.by.slice(0, 6) : "", names = wait.slice(0, 12).map((r) => dispName(s, r.uid, r.name)).join(", ") + (wait.length > 12 ? ` and ${wait.length - 12} more` : "");
  const reset = may && fmBtn({ label: have ? "Reset…" : "Reset anyway…", aria: "Reset the channel's key", run: () => { chKeyReset(s, c, have, by); } });
  return fmGroup({ title: "Its own key", more: `Messages from before ${since ? fmtWhen(since) : "its first key"} stay readable with the server's key. What someone already read, they keep. The database still sees when something is posted here and how much. This is version ${cur.v} of the key.` },
    fmRow({ icon: "key", title: priv ? "Truly private" : "Locked with its own key", desc: "Only people who can open the channel get the key: a moderator who can't open it doesn't. It changes when someone may no longer open it.", ctl: have && reset }),
    // without the current key a manager can still reset it: someone who could see the channel may have made a new version and
    // kept it to themselves (any member may when one is due), which freezes it for everyone else
    !have && fmRow({ icon: "lock", tone: "warn", title: "This device doesn't have it yet", desc: `Anyone who has it gives it to you when they are online.${by ? ` ${by} made it.` : ""}`, ctl: reset }),
    wait.length > 0 && fmRow({ icon: "hourglass", title: wait.length === 1 ? "One person waits for it" : `${wait.length} people wait for it`, desc: names + ". Anyone who has it gives it to them when both are online." }));
}
async function chKeyReset(s, c, have, by) {
  let did = false;
  if (!(await confirmBox({ title: "Reset this channel's key?", icon: "key", text: have ? "Everyone who can open the channel gets a new key. Whoever still has the old one can't read anything new here."
    : `Only if nobody gives you the current key: ${by || "someone"} may have made it and kept it. Everyone who can open the channel gets a new key from you. What was posted with the key you don't have stays unreadable to you, and people who are let in later can't read back past this point.`, ok: "Reset key",
    run: async () => { did = await ckRotate(s, c.id); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } }))) return;
  toast(did ? "New channel key" : "Someone else changed it just now");
  chShow(s, c);
}
