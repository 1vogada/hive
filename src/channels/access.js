import { aiShut, P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { ckAllowed, ckAt, ckCur, ckDue, ckMembers, ckOf, layerOf } from "../shared/keys.js";
import { DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { fmBtn, fmGroup, fmLive, fmMore, fmNote, fmRow, fmSwitch } from "../kit/form.js";
import { lsLong } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { openRow } from "../protected/keys.js";
import { createInvite } from "../protected/invites.js";
import { rosterAll } from "../server/settings-dialog.js";
import { CH_TABS, chanSet, chDraft, chDrop, chGo, chShow, CS, renderChannelSettings } from "./settings.js";
import { owName, owOf, owPills, owWhy, setOw, whoItems } from "./permissions.js";
import { canSee, chanPrivate } from "./private.js";
import { slowExemptAt } from "./slowmode.js";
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
// new key. {priv, see: ["r:<role>" | "m:<person>"], out: [the same], min: a role's id or ""}
CH_TABS.push({ id: "access", label: "Access", icon: "lock", lead: "Who can open it. For everyone else it isn't there.", render: (s, el, c) => chAccess(s, el, c), show: (s) => s.g.secured && !s.dm, grp: "Who can see and post" });
function accNow(s, c) {
  const g = s.g, x = chanSet(g, c.id), V = P.VIEW_CHANNEL, ids = (n) => [...x.ow.r].filter(([r, o]) => r !== "everyone" && o[n] & V && g.roles.has(r)).map(([r]) => "r:" + r).concat([...x.ow.m].filter(([, o]) => o[n] & V).map(([u]) => "m:" + u));
  return { priv: !!((x.ow.r.get("everyone") || [0, 0])[1] & V) || !(g.roles.get("everyone").perms & V), see: ids(0), out: ids(1), min: x.minRole || "" };
}
// what has to be sent for it, in this order: whoever is let in, then everyone, then whoever goes. So nobody who makes a
// channel private loses it halfway
function accSteps(s, c, want) {
  const V = P.VIEW_CHANNEL, now = accNow(s, c), is = (w, id) => (w.see.includes(id) ? 1 : w.out.includes(id) ? -1 : 0);
  const step = (id, v) => { const [a, d] = owOf(s, c, id); return { id, a: v > 0 ? a | V : a & ~V, d: v < 0 ? d | V : d & ~V }; };
  const ids = [...new Set([...want.see, ...want.out, ...now.see, ...now.out])].filter((id) => is(want, id) !== is(now, id));
  const all = want.priv !== now.priv && step("r:everyone", want.priv ? -1 : s.g.roles.get("everyone").perms & V ? 0 : 1);
  return [...ids.filter((id) => is(want, id) > 0).map((id) => step(id, 1)), all, ...ids.filter((id) => is(want, id) <= 0).map((id) => step(id, is(want, id)))].filter(Boolean);
}
// could this person open it, once that is saved? (the rules themselves, on a copy with those steps taken)
function accSees(s, c, want) {
  const g = s.g, x = chanSet(g, c.id), ow = { r: new Map(x.ow.r), m: new Map(x.ow.m) };
  for (const q of accSteps(s, c, want)) (q.id[0] === "r" ? ow.r : ow.m).set(q.id.slice(2), [q.a, q.d]);
  const g2 = { ...g, chans: new Map(g.chans).set(c.id, { ...x, ow, minRole: want.min || null }) };
  return (uid) => !!(permsIn(g2, uid, c.id, Date.now()) & P.VIEW_CHANNEL);
}
// whoever changes it stays in: without that they couldn't open the channel, or change it back
const accMe = (s, c, want) => (accSees(s, c, want)(s.me) || !accSees(s, c, { ...want, see: [...want.see, "m:" + s.me], out: want.out.filter((q) => q !== "m:" + s.me) })(s.me) ? want : { ...want, see: [...want.see, "m:" + s.me], out: want.out.filter((q) => q !== "m:" + s.me) });
async function saveAccess(s, c, priv, roleSet, min, { people = accNow(s, c).see.filter((q) => q[0] === "m"), out = accNow(s, c).out } = {}) {
  const want = accMe(s, c, { priv, see: [...[...roleSet].map((r) => "r:" + r), ...people], out, min: min || "" });
  for (const q of accSteps(s, c, want)) await setOw(s, c, q.id, q.a, q.d);
  if ((chanSet(s.g, c.id).minRole || "") !== want.min) await sendGov(s, { k: "channel-settings", id: c.id, minRole: want.min || null });
  return true;
}
if (DEMO) window.hiveChan = { canSee, chanPrivate, ckCur, ckOf, ckAt, ckDue, ckAllowed, ckRotate, ckTick, chanLayer, layerOf, openRow, saveAccess: (...a) => saveAccess(...a), createInvite, setMemberRole: (...a) => setMemberRole(...a), openChannel, sendEvent, boxFor, P, sendThreadEvent: (...a) => sendThreadEvent(...a), openThread: (...a) => openThread(...a), slowExemptAt };

function chAccess(s, el, c) {
  const now = accNow(s, c), d = chDraft("access"), key = "ch-access:" + c.id, may = iCan(s, P.MANAGE_CHANNELS, c.id);
  el.append(...(may ? accForm(s, c, now, d) : accFacts(s, c, now)).filter(Boolean));
  const k = chKey(s, c);
  if (k) el.append(k);
  if (!may) return;
  const same = (a, b) => canon({ ...a, see: [...a.see].sort(), out: [...a.out].sort() }) === canon({ ...b, see: [...b.see].sort(), out: [...b.out].sort() });
  const save = fmBtn({ label: "Save", primary: true, fbKey: key, fb: { fail: "Not saved" }, run: async () => {
    const w = { ...now, ...d };
    await saveAccess(s, c, w.priv, new Set(w.see.filter((q) => q[0] === "r").map((q) => q.slice(2))), w.min, { people: w.see.filter((q) => q[0] === "m"), out: w.out });
    chDrop("access"); chShow(s, c);
  } });
  el.append(saveBar(save, { dirty: () => !same(now, { ...now, ...d }), discard: () => { chDrop("access", key); renderChannelSettings(); } }));
}
// a private channel that isn't a secret: in a server without protection, and when it isn't encrypted
const accOpenNote = (s, c) => (!s.g.prot ? fmNote({ tone: "warn", title: "Hidden, not secret", text: "Anyone with the server's link could still read it. Only a protected server can keep a channel truly private." })
  : c.plain ? fmNote({ tone: "warn", title: "Hidden, not secret", text: "This channel isn't encrypted, so hiding it only works in honest apps.", act: { label: "Encryption", run: () => chGo("ai") } }) : null);
function accForm(s, c, now, d) {
  const g = s.g, w = { ...now, ...d }, top = topPos(g, s.me);
  let seen = () => {};
  // two lists of roles and people: who is in the one can't be in the other, and whom I may not change stays where they are
  const list = (k, other) => fmChoose({ many: true, add: "Add people or roles", gone: "Someone who left", value: w[k],
    items: () => whoItems(s, (q) => w[k].includes(q) || (q !== "m:" + g.owner && !owWhy(s, q))).map((q) => (q.value[0] === "m" && aiShut(g, q.value.slice(2), c.id) ? { ...q, off: "An AI, and this channel is only for people" } : q)),
    set: (v) => {
      const stay = [...now[k].filter((q) => !v.includes(q)), ...v.filter((q) => now[other].includes(q))].map((q) => owWhy(s, q)).find(Boolean);
      if (stay) { toast(stay); return false; }
      const next = accMe(s, c, { ...w, [k]: v, [other]: w[other].filter((q) => !v.includes(q)) }), moved = next[other].length !== w[other].length;
      if (k === "see" && next.see.length > v.length) { toast("You stay on the list, or you couldn't open it any more"); return false; }
      Object.assign(w, next); Object.assign(d, { see: w.see, out: w.out }); seen();
      if (moved) chShow(s, c);
      return true;
    } });
  const flip = (priv) => { const x = accMe(s, c, { ...w, priv }); Object.assign(d, { priv, see: x.see, out: x.out }); renderChannelSettings(); };
  return [
    fmGroup({}, fmSwitch({ icon: "lock", title: "Private channel", desc: w.priv ? "Only who you let in can open it. Nobody else sees that it is there." : "Everyone in the server can open it.", on: w.priv, set: flip, sub: [
      w.priv && fmRow({ title: "Who can open it", desc: "Besides the owner and administrators, who always can.", stack: true, ctl: list("see", "out") }),
      (w.priv || w.min) && accOpenNote(s, c),
      w.priv && !now.priv && g.prot && !c.plain && fmNote({ icon: "key", title: "It gets its own key", text: "What is written from then on, only they can read, moderators included. Everything from before stays readable for whoever was here." }),
      !w.priv && now.priv && fmNote({ tone: "warn", title: "Everyone will be able to read back", text: "Also what was written while it was private." })] })),
    fmMore({ label: "Limit it further", desc: "A lowest role, or someone who can't open it whatever else they may.", icon: "sliders", open: !!(w.min || w.out.length) || CS.accMore === c.id, toggle: (on) => { CS.accMore = on ? c.id : null; } },
      fmRow({ title: "Lowest role", desc: "Whoever has no role this high can't open it, whatever else they are allowed.", ctl: fmChoose({ value: w.min, none: "None", gone: "A deleted role: nobody can", items: () => roleItems(s).map((r) => ({ ...r, off: isOwner(s) || rolePos(g, r.value) <= top ? "" : "That role is above your own top role" })), set: (v) => { w.min = d.min = v; seen(); } }) }),
      fmRow({ title: "Keep out", desc: "Can't open it, also when a role of theirs could.", stack: true, ctl: list("out", "see") })),
    fmLive((again) => { seen = again; return accWho(s, c, w); }),
  ];
}
// for someone who can't change it: what it is now
function accFacts(s, c, now) {
  const some = now.priv || !!now.min;
  return [fmGroup({ foot: "You need Manage channels to change this." },
    fmRow({ icon: some ? "lock" : "eye", title: "Private channel", desc: some ? "Only some can open it. Nobody else sees that it is there." : "Everyone in the server can open it.", value: some ? "Yes" : "No" }),
    now.priv && now.see.length > 0 && fmRow({ icon: "users", title: "Who can open it", desc: "Besides the owner and administrators.", ctl: owPills(s, now.see) }),
    now.min && fmRow({ icon: "medal", title: "Lowest role", value: s.g.roles.has(now.min) ? owName(s, "r:" + now.min) : "A deleted role" }),
    now.out.length > 0 && fmRow({ icon: "user-x", title: "Kept out", ctl: owPills(s, now.out) })), some && accOpenNote(s, c), accWho(s, c, now)];
}
// everyone who can open it, and why, as it is with what is chosen now
function accWho(s, c, want) {
  const g = s.g, sees = accSees(s, c, want), all = personItems(s).filter((p) => sees(p.value)), n = all.length, ais = rosterAll(s).filter((r) => aiShut(g, r.uid, c.id)).length, everyone = n + ais === rosterAll(s).length; // (a channel only for people: no AI can)
  const why = (u) => { const by = want.see.find((q) => q[0] === "r" && (g.memberRoles.get(u) || []).includes(q.slice(2))); return u === g.owner ? "Owner" : permsIn(g, u) & P.ADMIN ? "Administrator" : !want.priv ? "" : want.see.includes("m:" + u) ? "Let in" : by ? "As " + owName(s, by) : ""; };
  return fmMore({ label: everyone ? (n === 1 ? "Only you can open it" : `All ${n} people here can open it`) : n === 1 ? "One person can open it" : `${n} people can open it`, desc: (canon(want) === canon(accNow(s, c)) ? "Right now." : "Once you have saved.") + (ais ? " No AI: this channel is only for people." : ""), icon: "users", open: CS.accOpen === c.id, toggle: (on) => { CS.accOpen = on ? c.id : null; } },
    lsLong({ items: all, row: (p) => ({ pic: p.pic(), title: p.label, value: why(p.value) }), label: "Who can open it", empty: { icon: "lock", title: "Nobody", text: "Not even you. Let someone in, or take the lowest role away." } }));
}

// ---- its own key, in a protected server: since when, who still waits for it, and a new one by hand
function chKey(s, c) {
  const g = s.g, cur = ckCur(g, c.id), priv = chanPrivate(g, c.id), may = iCan(s, P.MANAGE_CHANNELS, c.id);
  if (!g.prot || c.plain) return null;
  if (!cur) return priv || ckDue(g, c.id) ? fmGroup({ title: "Its own key" }, fmRow({ icon: "key", title: "On its way", desc: "It is made as soon as someone who can open the channel is online. From then on only they can read it, moderators included." })) : null;
  const acc = ckOf(g, c.id).access, wait = ckMembers(g).filter((r) => ckAllowed(g, r.uid, c.id) && (acc.get(r.uid) ?? -1) < cur.v), first = ckOf(g, c.id).vers[0], since = (g.audit.find((a) => a.id === first.at) || {}).at;
  const have = ckHave(s, c.id, cur.kid), by = cur.by && cur.by !== s.me ? (s.g.roster.has(cur.by) ? nameOf(s, cur.by) + " " : "") + "#" + cur.by.slice(0, 6) : "", names = wait.slice(0, 12).map((r) => dispName(s, r.uid, r.name)).join(", ") + (wait.length > 12 ? ` and ${wait.length - 12} more` : "");
  const reset = may && fmBtn({ label: have ? "Reset…" : "Reset anyway…", small: true, aria: "Reset the channel's key", run: () => { chKeyReset(s, c, have, by); } });
  return fmGroup({ title: "Its own key", more: `Messages from before ${since ? fmtWhen(since) : "its first key"} stay readable with the server's key. What someone already read, they keep. The database still sees when something is posted here and how much. This is version ${cur.v} of the key.` },
    fmRow({ icon: "key", title: priv ? "Truly private" : "Locked with its own key", desc: "Only people who can open the channel get the key, moderators included. It changes when someone may no longer open it.", ctl: have && reset }),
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
