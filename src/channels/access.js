import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { ckAllowed, ckAt, ckCur, ckDue, ckMembers, ckOf, layerOf } from "../shared/keys.js";
import { DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { openRow } from "../protected/keys.js";
import { createInvite } from "../protected/invites.js";
import { rosterAll, srvCard, srvSwitch } from "../server/settings-dialog.js";
import { CH_TABS, CS, renderChannelSettings } from "./settings.js";
import { canSee, chanPrivate } from "./private.js";
import { slowExemptAt } from "./slowmode.js";
import { chanLayer, ckHave, ckRotate, ckTick } from "./keys.js";
import { postRoleCard } from "./options.js";
import { setMemberRole } from "../server/roles.js";
import { dispName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { fmtWhen } from "../render/message.js";
import { openChannel } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { sendEvent } from "../chat/actions.js";
import { sendThreadEvent } from "../threads/sending.js";
import { openThread } from "../threads/panel.js";

// --- Channel settings → Access: who can see the channel (and, in a protected server, its key)
CH_TABS.push({ id: "access", label: "Access", icon: "lock", lead: "Who can open this channel. For everyone else it isn't there.", render: (s, el, c) => chAccessTab(s, el, c), show: (s) => s.g.secured, grp: "Who can see and post" });
function chAccessTab(s, el, c) {
  const g = s.g, cs = chanOf(g, c.id), ow = cs ? cs.ow : { r: new Map(), m: new Map() }, V = P.VIEW_CHANNEL;
  const manage = iCan(s, P.MANAGE_CHANNELS, c.id), owner = isOwner(s), top = topPos(g, s.me);
  const below = (rid) => owner || rolePos(g, rid) < top;
  const priv = chanPrivate(g, c.id), ev = ow.r.get("everyone") || [0, 0];
  const privBox = mkEl("input", { type: "checkbox", checked: !!(ev[1] & V) || !(g.roles.get("everyone").perms & V), disabled: !manage });
  const roleBoxes = new Map();
  const roles = mkEl("div", { class: "perm-list" });
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), o = ow.r.get(rid) || [0, 0];
    const cb = mkEl("input", { type: "checkbox", checked: !!(o[0] & V), disabled: !manage || !below(rid), "aria-label": r.name });
    roleBoxes.set(rid, cb);
    roles.append(mkEl("label", { class: "perm" }, mkEl("span", { class: "role-line" }, mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), " ", mkEl("b", { text: r.name })), cb));
  }
  if (!g.roleOrder.length) roles.append(mkEl("p", { class: "muted", text: "No roles yet: make some in Server settings → Roles, or add members in the Permissions tab." }));
  const min = mkEl("select", { disabled: !manage, "aria-label": "Minimum role" }, mkEl("option", { value: "", text: "No minimum" }),
    g.roleOrder.map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name + " and above", disabled: !(owner || rolePos(g, rid) <= top) })));
  min.value = cs && cs.minRole && g.roles.has(cs.minRole) ? cs.minRole : "";
  const accNow = () => [privBox.checked, ...[...roleBoxes.values()].map((cb) => cb.checked), min.value].join(); // (save bar)
  const accBase = accNow();
  // a refused Save keeps what was ticked (the redraws after it would reset it)
  const acc = CS.acc && CS.acc.id === c.id ? CS.acc : null;
  if (acc) {
    privBox.checked = acc.priv;
    for (const [rid, cb] of roleBoxes) if (!cb.disabled) cb.checked = acc.roles.includes(rid);
    if ([...min.options].some((o) => o.value === acc.min && !o.disabled)) min.value = acc.min;
  }
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-access-save:" + c.id, onclick: () => {
    const roleSet = new Set([...roleBoxes].filter(([, cb]) => cb.checked).map(([rid]) => rid));
    CS.acc = { id: c.id, priv: privBox.checked, roles: [...roleSet], min: min.value };
    return saveAccess(s, c, privBox.checked, roleSet, min.value || null, save);
  } });
  const seeing = rosterAll(s).filter((m) => canSee(s, c.id, m.uid));
  const note = !g.prot
    ? mkEl("p", { class: "warn-note", itext: "⚠ Hidden, not secret: anyone with the server link could still read it. Protect the server to make private channels truly private." })
    : c.plain ? mkEl("p", { class: "warn-note", itext: "⚠ This channel isn't encrypted, so hiding it only works in honest apps." })
      : ckNote(s, c);
  el.append(srvCard("Who can see #" + c.name,
    mkEl("p", { itext: priv ? "🔒 Private: only the roles and members allowed below (and the owner and Administrators) see it." : "🌐 Everyone in the server can see it." }),
    note,
    srvSwitch(privBox, "Private channel", "@everyone can't see it; the roles you tick can. Single members: Permissions tab → View channel."),
    mkEl("h4", { text: "Roles that can see it" }), roles,
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Minimum role" }), min),
    mkEl("p", { class: "muted small", text: "Only members whose highest role is this one or above can see the channel, whatever else they're allowed." }),
    manage ? saveBar(save, { dirty: () => accNow() !== accBase, discard: () => { CS.acc = null; fbReset(save.dataset.fb); renderChannelSettings(); } })
      : mkEl("p", { class: "muted", text: "You need Manage channels to change this." }),
    mkEl("details", {}, mkEl("summary", { text: `Can see it now: ${seeing.length} member${seeing.length === 1 ? "" : "s"}` }),
      mkEl("p", { class: "muted", text: seeing.map((m) => dispName(s, m.uid, m.name)).join(", ") || "nobody" }))),
    postRoleCard(s, c));
}
// what the Access tab says about a protected server's channel key
function ckNote(s, c) {
  const g = s.g, cur = ckCur(g, c.id), box = mkEl("div", { class: "ck-note" });
  if (!cur) {
    box.append(mkEl("p", { class: "muted", itext: chanPrivate(g, c.id) || ckDue(g, c.id)
      ? "🛡 This channel gets its own key as soon as someone who can see it is online: from then on only people who can see it can read it, moderators included."
      : "🛡 Protected server: make the channel private and it gets its own key. Only people who can see it can read it then, moderators included." }));
    return box;
  }
  const acc = ckOf(g, c.id).access, waiting = ckMembers(g).filter((r) => ckAllowed(g, r.uid, c.id) && (acc.get(r.uid) ?? -1) < cur.v);
  const first = ckOf(g, c.id).vers[0], since = (g.audit.find((a) => a.id === first.at) || {}).at;
  box.append(mkEl("p", { itext: `🛡 Truly private: new messages here are sealed with the channel's own key (version ${cur.v}). Only people who can see the channel get it, and it changes when someone loses access.` }),
    mkEl("p", { class: "muted small", text: `Messages from before ${since ? fmtWhen(since) : "its first key"} stay readable with the server key. What someone already read, they keep. The database still sees when and how much is posted here.` }));
  if (waiting.length) box.append(mkEl("p", { class: "muted small", text: "Waiting for the key: " + waiting.map((r) => dispName(s, r.uid, r.name)).join(", ") + " (anyone who has it gives it to them when online)." }));
  // Without the current key a manager can still reset it: someone who could see the channel may have made
  // a new version and kept it to themselves (any member may when one is due), which freezes it for everyone else
  const have = ckHave(s, c.id, cur.kid), manage = iCan(s, P.MANAGE_CHANNELS, c.id), by = cur.by && cur.by !== s.me ? (s.g.roster.has(cur.by) ? nameOf(s, cur.by) + " " : "") + "#" + cur.by.slice(0, 6) : "";
  if (!have) box.append(mkEl("p", { class: "muted small", itext: `🔒 This device doesn't have the channel's current key yet (version ${cur.v}${by ? ", made by " + by : ""}). Anyone who has it gives it to you when they're online.` + (manage ? " If nobody does, you can still reset it:" : "") }));
  if (manage) box.append(mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: have ? "Reset channel key…" : "Reset channel key anyway…", onclick: async () => {
    let did = false;
    if (!(await confirmBox({ title: "Reset this channel's key?", text: have ? "Everyone who can see the channel gets a new key; anyone who still has the old one can't read anything new here."
      : `Only if nobody gives you the current key: ${by || "someone"} may have made it and kept it to themselves. Everyone who can see the channel gets a new key from you. What was posted with the key you don't have stays unreadable to you, and people who get access later can't read back past this point.`, ok: "Reset key",
      run: async () => { did = await ckRotate(s, c.id); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } }))) return;
    toast(did ? "New channel key" : "Someone else changed it just now");
    renderChannelSettings();
  } })));
  return box;
}
if (DEMO) window.hiveChan = { canSee, chanPrivate, ckCur, ckOf, ckAt, ckDue, ckAllowed, ckRotate, ckTick, chanLayer, layerOf, openRow, saveAccess: (...a) => saveAccess(...a), createInvite, setMemberRole: (...a) => setMemberRole(...a), openChannel, sendEvent, boxFor, P, sendThreadEvent: (...a) => sendThreadEvent(...a), openThread: (...a) => openThread(...a), slowExemptAt };
// Save in the Access tab: roles first (and me, when none of my roles can see it), then @everyone, so
// whoever makes a channel private doesn't lock themselves out; then the minimum role
async function saveAccess(s, c, priv, roleSet, minRole, btn = null) {
  const g = s.g, V = P.VIEW_CHANNEL, ow = (chanOf(g, c.id) || { ow: { r: new Map(), m: new Map() } }).ow, evs = [];
  for (const rid of g.roleOrder) {
    const o = ow.r.get(rid) || [0, 0], want = roleSet.has(rid);
    if (want !== !!(o[0] & V)) evs.push({ t: "r", tid: rid, a: want ? o[0] | V : o[0] & ~V, d: o[1] & ~V });
  }
  const strong = isOwner(s) || !!(permsIn(g, s.me) & P.ADMIN);
  if (priv && !strong && !(g.memberRoles.get(s.me) || []).some((rid) => roleSet.has(rid))) {
    const o = ow.m.get(s.me) || [0, 0];
    if (!(o[0] & V)) evs.push({ t: "m", tid: s.me, a: o[0] | V, d: o[1] & ~V });
  }
  const e0 = ow.r.get("everyone") || [0, 0];
  if (priv !== !!(e0[1] & V)) evs.push({ t: "r", tid: "everyone", a: e0[0] & ~V, d: priv ? e0[1] | V : e0[1] & ~V });
  // "✓ Saved" once every part was accepted; the first refusal stops it and says why (the draft stays, CS.acc)
  const ok = await withFeedback(btn, async () => {
    for (const x of evs) await sendGov(s, { k: "channel-perms", id: c.id, ...x });
    const cs = chanOf(s.g, c.id);
    if (((cs && cs.minRole) || null) !== minRole) await sendGov(s, { k: "channel-settings", id: c.id, minRole });
  }, { done: "Saved", fail: "Not saved" });
  if (ok) CS.acc = null;
  renderChannelSettings();
  return ok;
}
