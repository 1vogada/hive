import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { cleanRp, RP_GROUPS, RP_ROLES, rpGroups, rpSafe, rpWhy, rsWhy, SELF_SAFE } from "../shared/gov-rules.js";
import { DEMO } from "../core/constants.js";
import { rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import {
  fmField, fmGroup, fmLabel, fmMore, fmNote, fmPick, fmPoints, fmPreview, fmRow, fmSwitch, fmTicks,
} from "../kit/form.js";
import { lsEmpty } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner, PERM_INFO } from "./governance.js";
import { roleChip, srvGo } from "./settings-dialog.js";
import { canSee } from "../channels/private.js";
import { cur } from "../render/render.js";
import { sendEvent } from "../chat/actions.js";
import { chanItems } from "../ui/choosers.js";
import { nowSrv } from "../features/disappearing.js";

// ---------- role picker (UI): Pick your roles, the join step, role picker messages ----------
// The rules are in src/shared/gov-rules.js ("role picker"). Here: the chips people pick with (the server menu's "Pick your
// roles", the welcome screen, a one-time step for newcomers), a role's "Pick it yourself" (Server settings → Roles → a
// role: role-page.js), and role picker messages.
// A role picker message: {k:"msg", t: plain-text fallback, rp: {g: group id | "*" (every group)}}, posted with
// /rolepicker [group] or Server settings → Roles → Post a role picker. It only counts as a card when its signed sender
// had Manage roles at that row (msgExtras); the card is drawn from the CURRENT groups (renders follow govChanged), and
// each button sends role-self for me (save feedback on the button). Older apps and the MCP show the text.
export const rpSeenKey = (s) => "hive-rolepick-seen-" + s.id; // the newcomer step was shown (in RESET_WIPE)
// the groups I can pick from right now, with only the pick-safe roles
export const rpLive = (g) => rpGroups(g).map((x) => ({ ...x, roles: x.roles.filter((rid) => rpSafe(g, rid)) })).filter((x) => x.roles.length);
export const rpOffered = (s) => !!s && !!s.g && s.g.secured && !s.dm && rpLive(s.g).length > 0;
// why I can't pick right now ("" when I can)
function rpBlock(s) {
  const g = s.g, r = g.roster.get(s.me);
  if (!r || r.left) return "Join the server first";
  const to = g.timeouts.get(s.me);
  if (to && nowSrv() < to.until) return "You're timed out";
  return "";
}
// newcomers (joined after the groups were set up), once per server and browser, when they hold none of them
function rpNewcomer(s) {
  if (!rpOffered(s) || isOwner(s) || store.get(rpSeenKey(s)) || rpBlock(s)) return false;
  const g = s.g, r = g.roster.get(s.me), mine = new Set(g.memberRoles.get(s.me) || []);
  return r.joinedId > g.pickSince && !rpLive(g).some((x) => x.roles.some((rid) => mine.has(rid)));
}
const howMany = (x) => (x.one ? "pick one" : "pick any");
// the chips, a group each. pick: a Set of role ids (changed in place)
export function rpChips(s, pick, groups = rpLive(s.g)) {
  const g = s.g, wrap = mkEl("div", { class: "rp-groups" });
  for (const x of groups) {
    const title = [x.name, " ", mkEl("small", {}, howMany(x))], label = `${x.name}, ${howMany(x)}`;
    const options = x.roles.map((rid) => { const r = g.roles.get(rid); return { value: rid, label: r.name, color: r.color || "var(--muted)" }; });
    wrap.append(x.one ? fmPick({ title, label, look: "chips", value: x.roles.find((rid) => pick.has(rid)) || "", options: [...options, { value: "", label: "None" }], set: (v) => { for (const rid of x.roles) pick.delete(rid); if (v) pick.add(v); } })
      : fmTicks({ title, label, look: "chips", on: pick, options, set: (rid, on) => { if (on) pick.add(rid); else pick.delete(rid); } }));
  }
  emojify(wrap);
  return wrap;
}
// what I hold now among the pickable roles
export const rpHeld = (s) => { const live = new Set(rpLive(s.g).flatMap((x) => x.roles)); return new Set((s.g.memberRoles.get(s.me) || []).filter((rid) => live.has(rid))); };
// send what I changed: pick against was, what I held when the window opened (a moderator may have given or taken one since);
// false when that is nothing
export async function rpSend(s, pick, was) {
  const held = rpHeld(s), add = [...pick].filter((rid) => !was.has(rid) && !held.has(rid)), rm = [...was].filter((rid) => !pick.has(rid) && held.has(rid));
  if (!add.length && !rm.length) return false;
  await sendGov(s, { k: "role-self", add, rm });
  return true;
}
// Pick your roles (server menu, and the newcomer step: first)
export function openRolePicker(s, { first = false } = {}) {
  const why = rpOffered(s) ? rpBlock(s) : "This server has no roles to pick";
  if (why) return toast(why);
  const was = rpHeld(s), pick = new Set(was);
  return dialogBox({
    id: "dlgRolePick", title: first ? `What are you into in ${s.name}?` : "Pick your roles", icon: "tag", size: "md",
    sub: "For more channels, a colour for your name, or to be @mentioned with it. You can change this any time in the server's menu.",
    body: rpChips(s, pick), acts: [{ label: first ? "Skip" : "Cancel", close: true }, { label: "Save", primary: true, run: async () => ((await rpSend(s, pick, was)) ? "Saved" : "No changes"), fb: { fail: "Roles not changed" } }],
  });
}
// composerExtras' hook: the newcomer step opens by itself once (after the rules, if the server has a welcome screen)
export function rpOfferStep(s, c) {
  if (!c || !rpNewcomer(s) || s.rpShown) return;
  s.rpShown = true;
  setTimeout(() => {
    if (cur() !== s || !rpNewcomer(s) || document.querySelector("dialog[open]")) { s.rpShown = false; return; } // another dialog: next time
    store.set(rpSeenKey(s), "1");
    openRolePicker(s, { first: true });
  }, 400);
}

// --- role picker messages
export const rpOf = (m) => m.rp || (m.local && m.send && cleanRp(m.send.payload.rp)) || null;
const rpGroupsOf = (g, rp) => rpLive(g).filter((x) => rp.g === "*" || x.id === rp.g);
// the plain-text fallback (older apps, the MCP, notifications): the groups as they are when it's posted
function rpText(g, rp) {
  const gs = rpGroupsOf(g, rp);
  return "🏷 Pick your roles" + (gs.length ? "\n" + gs.map((x) => `${x.name}${x.one ? " (pick one)" : ""}: ${x.roles.map((rid) => g.roles.get(rid).name).join(", ")}`).join("\n") : "")
    + "\n(server menu → Pick your roles…)";
}
// the card that replaces the text of a role picker message (appendMessage)
export function rpCard(s, m, rp) {
  const g = s.g, gs = g && g.secured ? rpGroupsOf(g, rp) : [];
  const card = mkEl("div", { class: "rp-card" }, mkEl("div", { class: "rp-title" }, icon("tag"), "Pick your roles"));
  if (!gs.length) { card.append(mkEl("p", { class: "rp-say", text: "There are no roles to pick here any more." })); return card; }
  const why = rpBlock(s), held = rpHeld(s);
  for (const x of gs) {
    const row = mkEl("div", { class: "rp-btns", role: "group", "aria-label": `${x.name}, ${howMany(x)}` });
    for (const rid of x.roles) {
      const r = g.roles.get(rid), on = held.has(rid);
      row.append(mkEl("button", { type: "button", class: "rp-btn" + (on ? " on" : ""), "aria-pressed": String(on), disabled: !!m.local || !!why, title: why || (on ? `Drop ${r.name}` : `Take ${r.name}`),
        "data-fb": `rp:${m.id}:${rid}`, onclick: (e) => { e.stopPropagation(); rpToggle(s, rid, !on, e.currentTarget); } },
        on ? icon("check") : mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), r.name));
    }
    card.append(mkEl("div", { class: "rp-group" }, mkEl("div", { class: "rp-gname" }, mkEl("b", { text: x.name }), mkEl("small", { text: howMany(x) })), row));
  }
  if (why) card.append(mkEl("p", { class: "rp-say", text: why }));
  return card;
}
async function rpToggle(s, rid, on, btn) {
  const r = s.g.roles.get(rid), name = r ? r.name : "role";
  await withFeedback(btn, () => sendGov(s, on ? { k: "role-self", add: [rid], rm: [] } : { k: "role-self", add: [], rm: [rid] }),
    { busy: on ? "Adding…" : "Removing…", done: on ? `You have ${name} now` : `${name} removed`, fail: on ? `${name} not added` : `${name} not removed` });
}
// /rolepicker [group]: posts a picker for one group (by name, or the start of it) or every group (nothing, or "all")
export function rpGroupWhy(v, partial) {
  const s = cur(), n = String(v || "").trim().toLowerCase();
  if (!s || !s.g || !n || rpFindGroup(s, n) || (partial && rpLive(s.g).some((x) => x.name.toLowerCase().startsWith(n)))) return "";
  return `No role group "${v}": ${["all", ...rpLive(s.g).map((x) => x.name)].join(", ")}`;
}
export const rpPre = () => { const s = cur(); return !s || !s.g || !s.g.secured || s.dm ? "Only in servers with an owner" : !iCan(s, P.MANAGE_ROLES) ? "Needs Manage roles" : !rpLive(s.g).length ? "No roles to pick yet: Server settings → Roles" : ""; };
function rpFindGroup(s, name) {
  const n = String(name || "").trim().toLowerCase();
  if (!n || n === "all") return "*";
  const gs = rpLive(s.g), x = gs.find((y) => y.name.toLowerCase() === n) || gs.find((y) => y.name.toLowerCase().startsWith(n));
  return x ? x.id : null;
}
function rpPost(s, chId, gid) { const rp = { g: gid }; return sendEvent(s, chId, { k: "msg", t: rpText(s.g, rp), rp }); }
export function slashRolePicker(k, arg) {
  const s = cur(), why = rpPre();
  if (why) return toast(why);
  if (k !== "main") return toast("Post a role picker in the channel itself, not in a thread");
  const gid = rpFindGroup(s, arg);
  if (!gid) return toast(`No role group called "${arg}"`);
  return withFeedback(null, () => rpPost(s, s.current, gid), { busy: "Posting…", done: "Posted", fail: "Not posted" });
}
// Server settings → Roles → Post a role picker: which channel, which groups, and how it will look
function rpPostDialog(s) {
  const items = chanItems(s, { only: (c) => canSee(s, c.id) && iCan(s, P.SEND, c.id) }), has = (id) => items.some((x) => x.value === id);
  let ch = has(s.current) ? s.current : items.length ? items[0].value : "", gid = "*";
  const look = fmPreview(), paint = () => { look.replaceChildren(rpCard(s, { id: "sample" }, { g: gid })); emojify(look); }, live = rpLive(s.g);
  paint();
  dialogBox({
    id: "dlgRpPost", title: "Post a role picker", icon: "tag", size: "md", sub: "A message with a button for each role: one click takes it, another drops it.",
    body: [fmLabel({ label: "Channel" }, fmChoose({ items, value: ch, hold: "Pick a channel", empty: { icon: "hash", title: "No channel you can write in" }, set: (v) => { ch = v; } })),
      live.length > 1 && fmPick({ title: "Roles", look: "chips", value: gid, options: [["*", "All of them"], ...live.map((x) => [x.id, x.name])], set: (v) => { gid = v; paint(); } }),
      fmLabel({ label: "How it looks", hint: "It follows the roles as they are set up, also when you change them later." }, look)],
    acts: [{ label: "Cancel", close: true }, { label: "Post", primary: true, off: items.length ? "" : "There is no channel you can write in", run: () => rpPost(s, ch, gid), fb: { busy: "Posting…", done: "Posted", fail: "Not posted" } }],
  });
}

// --- Server settings → Roles: a role's "Pick it yourself", and the groups under the list
// d.pk: {on, group (name), one} in the role's draft (role-page.js); saveRole sends role-pick when it changed (rpEditSave)
export function rpDraft(g, rid) {
  const x = (g.pick || []).find((y) => y.roles.includes(rid));
  return x ? { on: true, group: x.name, one: x.one } : { on: false, group: "", one: false };
}
// the whole list after this role's change (null: no change). Roles that stopped being pick-safe drop out.
function rpEditList(g, rid, pk) {
  const was = rpDraft(g, rid), name = clean(pk.group, 40) || "Roles";
  if (was.on === pk.on && (!pk.on || (was.group === name && was.one === pk.one))) return null;
  const groups = (g.pick || []).map((x) => ({ ...x, roles: x.roles.filter((r) => r !== rid && g.roles.has(r) && rpSafe(g, r)) }));
  if (pk.on) {
    let x = groups.find((y) => y.name.toLowerCase() === name.toLowerCase());
    if (!x) { x = { id: rand(9), name, one: pk.one, roles: [] }; groups.push(x); }
    x.one = pk.one;
    x.roles.push(rid);
  }
  return groups.filter((x) => x.roles.length);
}
const selfSafeNames = () => PERM_INFO.filter(([k]) => SELF_SAFE & P[k]).map(([, n]) => n).join(", ");
// what makes a role unpickable ("" when it's pick-safe), for the editor (perms: the draft's)
function rpUnsafeWhy(s, rid, perms) {
  const extra = PERM_INFO.filter(([k]) => perms & ~SELF_SAFE & P[k]).map(([, n]) => n);
  if (extra.length) return `It allows too much for that: ${extra.slice(0, 3).join(", ")}${extra.length > 3 ? ` and ${extra.length - 3} more` : ""}.`;
  for (const [id, c] of s.g.chans) { const o = c.ow && c.ow.r.get(rid); if (o && (o[0] & ~SELF_SAFE)) return `The permissions of #${(s.channels.get(id) || {}).name || "a channel"} give it too much for that.`; }
  return "";
}
export function rpRolePart(s, d, may, again) {
  const g = s.g, rid = d.id, pk = d.pk, groups = g.pick || [], unsafe = rpUnsafeWhy(s, rid, d.perms), on = pk.on && !unsafe;
  const legacy = g.welcome.on && g.welcome.roles.includes(rid) && !groups.some((x) => x.roles.includes(rid));
  const byName = (n) => groups.find((x) => x.name.toLowerCase() === clean(n, 40).toLowerCase()), known = byName(pk.group);
  const mates = known ? known.roles.filter((x) => x !== rid && g.roles.has(x)).map((x) => g.roles.get(x)) : [];
  const into = (x) => { pk.group = x.name; pk.one = x.one; };
  const name = !known && fmField({ label: "Name of the group", value: pk.group, placeholder: "Roles", max: 40, off: !may, hint: "People see it above its roles: Colours, Interests…", input: (v) => { pk.group = v; }, set: (v) => { const x = byName(v); if (x) { into(x); again(); } } });
  const parts = () => [
    groups.length > 0 && fmPick({ title: "Group", look: "chips", off: !may, value: known ? known.id : "", options: [...groups.map((x) => ({ value: x.id, label: x.name })), { value: "", label: "New group", icon: "plus" }],
      set: (v) => { const x = groups.find((y) => y.id === v); if (x) into(x); else pk.group = ""; again(); } }),
    name, fmPick({ title: "How many of its roles can someone have?", desc: known && mates.length ? `The same for every role in ${known.name}: also ${mates.map((x) => x.name).join(", ")}.` : null, look: "seg", off: !may, value: pk.one ? "one" : "any", options: [["any", "As many as they like"], ["one", "Only one"]], set: (v) => { pk.one = v === "one"; } })];
  return [
    legacy && !unsafe && fmNote({ text: "People pick it on the welcome screen, from its older list.", act: iCan(s, P.MANAGE_SERVER) ? { label: "Open Welcome", run: () => srvGo("welcome") } : null }),
    fmGroup({}, fmSwitch({ title: "People can pick it themselves", desc: "Nobody has to give it to them, and they can drop it again.", on: (pk.on || legacy) && !unsafe, off: unsafe ? unsafe + (d.was.pk.on ? " Saving takes it out of the role picker." : "") : !may || legacy,
      more: `Only for a role that allows no more than ${selfSafeNames()}: so nobody can give themselves more rights.`,
      set: (v) => { pk.on = v; if (v && !pk.group && groups.length) into(groups[0]); again(); }, sub: on ? parts() : undefined })),
    fmMore({ label: "Where people pick their roles", icon: "hand" }, fmPoints([
      { icon: "menu", title: "In the server's menu", text: "Pick your roles, any time." },
      { icon: "user-plus", title: "When they join", text: "New people are asked once, and can skip it." },
      { icon: "send", title: "On a message in a channel", text: "A button for each role: Post a role picker, under the list of roles, or /rolepicker." }])),
  ].filter(Boolean);
}
// saveRole's hook, after the role itself is saved: the role picker list, when this role's part changed
export async function rpEditSave(s, d) {
  if (!d.pk || d.id === "everyone") return;
  const pk = { ...d.pk, on: d.pk.on && !rpUnsafeWhy(s, d.id, d.perms) };
  const groups = rpEditList(s.g, d.id, pk);
  if (!groups) return;
  if (groups.length > RP_GROUPS) throw quietError(`there are ${RP_GROUPS} groups already, and that is the most a server can have. Put it in one of them`);
  if (groups.some((x) => x.roles.length > RP_ROLES)) throw quietError(`a group can have ${RP_ROLES} roles. Put it in another one`);
  await sendGov(s, { k: "role-pick", groups });
}
// the card under the list of roles: the groups people pick from
export function rpSummary(s) {
  const g = s.g, gs = rpLive(g), manage = iCan(s, P.MANAGE_ROLES);
  if (s.dm || (!gs.length && !manage)) return null;
  return fmGroup({ title: "Roles people pick themselves", act: gs.length && manage ? { label: "Post a role picker…", icon: "send", run: () => { rpPostDialog(s); } } : null },
    gs.length ? gs.map((x) => fmRow({ title: mkEl("span", { text: x.name }), desc: mkEl("span", { class: "chips" }, x.roles.map((rid) => roleChip(g.roles.get(rid)))), value: x.one ? "Pick one" : "Pick any" }))
      : lsEmpty({ small: true, icon: "hand", title: "None yet", text: "For a colour, an interest, or a channel to opt in to: open a role and turn on “People can pick it themselves”." }));
}
if (DEMO) window.hiveRolePick = { rpGroups, rpLive, rpSafe, rpWhy, rsWhy, rpNewcomer, openRolePicker, rpText, rpEditList, gov: (ev) => sendGov(cur(), ev).then(() => true), state: () => cur() && cur().g }; // test handle (gov: a settings event in the open server)

// an expected refusal (slowmode, no permission): a toast, not a console error
export const quietError = (msg) => Object.assign(new Error(msg), { quiet: true });
export function fmtLeft(ms) { const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`; }
