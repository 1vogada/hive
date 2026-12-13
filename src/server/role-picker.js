import { DEMO } from "../core/constants.js";
import { clean, rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { iCan, isOwner, P, PERM_INFO, SELF_SAFE } from "./governance.js";
import { RP_GID, RP_GROUPS, rpGroups, rpSafe, rpWhy, rsWhy } from "./gov-apply.js";
import { mkEl } from "./settings-dialog.js";
import { canSee } from "../channels/private.js";
import { cur } from "../render/render.js";
import { sendEvent } from "../chat/actions.js";
import { cfDialog } from "../settings/prefs.js";

// ---------- role picker (UI): Pick your roles…, the join step, role picker messages ----------
// The rules are in "role picker: self-assignable roles (rules)". Here: the chips members pick with (the server menu's
// "Pick your roles…", the welcome screen, a one-time step for newcomers), the role editor's "Members can pick this
// role themselves" (Server settings → Roles), and role picker messages.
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
  if (to && Date.now() < to.until) return "You're timed out";
  return "";
}
// newcomers (joined after the groups were set up), once per server and browser, when they hold none of them
function rpNewcomer(s) {
  if (!rpOffered(s) || isOwner(s) || store.get(rpSeenKey(s)) || rpBlock(s)) return false;
  const g = s.g, r = g.roster.get(s.me), mine = new Set(g.memberRoles.get(s.me) || []);
  return r.joinedId > g.pickSince && !rpLive(g).some((x) => x.roles.some((rid) => mine.has(rid)));
}
// the chips: pick: a Set of role ids (changed in place); every click redraws
export function rpChips(s, pick, groups = rpLive(s.g)) {
  const g = s.g, wrap = mkEl("div", { class: "rp-groups" });
  const draw = () => {
    wrap.textContent = "";
    for (const x of groups) {
      const chips = mkEl("div", { class: "chips wel-roles", role: x.one ? "radiogroup" : "group", "aria-label": x.name });
      for (const rid of x.roles) {
        const r = g.roles.get(rid), on = pick.has(rid);
        chips.append(mkEl("button", { type: "button", class: "role-chip pick" + (on ? " on" : ""), [x.one ? "aria-checked" : "aria-pressed"]: String(on), role: x.one ? "radio" : null,
          onclick: () => { if (on) pick.delete(rid); else { if (x.one) for (const o of x.roles) pick.delete(o); pick.add(rid); } draw(); } },
          mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), (on ? "✓ " : "") + r.name));
      }
      wrap.append(mkEl("div", { class: "rp-group" }, mkEl("div", { class: "rp-gname" }, mkEl("b", { text: x.name }), mkEl("small", { class: "muted", text: x.one ? " · pick one" : " · pick any" })), chips));
    }
  };
  draw();
  return wrap;
}
// what I hold now among the pickable roles
export const rpHeld = (s) => { const live = new Set(rpLive(s.g).flatMap((x) => x.roles)); return new Set((s.g.memberRoles.get(s.me) || []).filter((rid) => live.has(rid))); };
// send the difference between pick and what I hold; false when there's none
export async function rpSend(s, pick) {
  const held = rpHeld(s), add = [...pick].filter((rid) => !held.has(rid)), rm = [...held].filter((rid) => !pick.has(rid));
  if (!add.length && !rm.length) return false;
  await sendGov(s, { k: "role-self", add, rm });
  return true;
}
// Pick your roles… (server menu, and the newcomer step: first)
export function openRolePicker(s, { first = false } = {}) {
  if (!rpOffered(s)) return toast("This server has no roles to pick");
  const why = rpBlock(s);
  if (why) return toast(why);
  const dlg = cfDialog("dlgRolePick");
  dlg.classList.add("welcome-dlg", "rp-pick-dlg");
  const pick = rpHeld(s);
  const go = mkEl("button", { type: "submit", class: "primary", text: "Save", "data-fb": "rp-save:" + s.id });
  const form = mkEl("form", { noValidate: true },
    mkEl("h3", { itext: "🏷 Pick your roles" }),
    mkEl("p", { class: "muted small", text: (first ? `Optional: what you're into in ${s.name}. ` : "") + "Roles can show you more channels, give you a colour and let people @mention you by them. You can change them any time from the server menu." }),
    rpChips(s, pick),
    saveBar(go, { before: mkEl("button", { type: "button", class: "ghost", text: first ? "Skip" : "Cancel", onclick: () => dlg.close() }),
      dirty: () => { const held = rpHeld(s); return held.size !== pick.size || [...pick].some((rid) => !held.has(rid)); } }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    let sent = false;
    if (!(await withFeedback(go, async () => { sent = await rpSend(s, pick); return sent ? "Saved" : "No changes"; }, { done: "Saved", fail: "Roles not changed" }))) return;
    if (sent) await new Promise((r) => setTimeout(r, 600));
    dlg.close();
  };
  dlg.append(form);
  emojify(dlg);
  dlg.showModal();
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
// a received rp field: {g: group id | "*"}, else null
export const cleanRp = (x) => (x && typeof x === "object" && typeof x.g === "string" && (x.g === "*" || x.g === "welcome" || RP_GID.test(x.g)) ? { g: x.g } : null);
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
  const card = mkEl("div", { class: "rp-card" }, mkEl("div", { class: "rp-title", itext: "🏷 Pick your roles" }));
  if (!gs.length) { card.append(mkEl("p", { class: "muted small", text: "This role picker has no roles to pick any more." })); return card; }
  const why = rpBlock(s), held = rpHeld(s);
  for (const x of gs) {
    const row = mkEl("div", { class: "rp-btns" });
    for (const rid of x.roles) {
      const r = g.roles.get(rid), on = held.has(rid);
      row.append(mkEl("button", { type: "button", class: "rp-btn" + (on ? " on" : ""), "aria-pressed": String(on), disabled: !!m.local || !!why, title: why || (on ? `Drop ${r.name}` : `Take ${r.name}`),
        "data-fb": `rp:${m.id}:${rid}`, onclick: (e) => { e.stopPropagation(); rpToggle(s, rid, !on, e.currentTarget); } },
        mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), (on ? "✓ " : "") + r.name));
    }
    card.append(mkEl("div", { class: "rp-group" }, mkEl("div", { class: "rp-gname" }, mkEl("b", { text: x.name }), mkEl("small", { class: "muted", text: x.one ? " · pick one" : " · pick any" })), row));
  }
  if (why) card.append(mkEl("p", { class: "muted small", text: why }));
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
export const rpPre = () => { const s = cur(); return !s || !s.g || !s.g.secured || s.dm ? "Only in servers with an owner" : !iCan(s, P.MANAGE_ROLES) ? "Needs Manage roles" : !rpLive(s.g).length ? "No self-assignable roles yet: Server settings → Roles" : ""; };
function rpFindGroup(s, name) {
  const n = String(name || "").trim().toLowerCase();
  if (!n || n === "all") return "*";
  const gs = rpLive(s.g), x = gs.find((y) => y.name.toLowerCase() === n) || gs.find((y) => y.name.toLowerCase().startsWith(n));
  return x ? x.id : null;
}
async function rpPost(s, chId, gid, btn = null) {
  const rp = { g: gid };
  return withFeedback(btn, () => sendEvent(s, chId, { k: "msg", t: rpText(s.g, rp), rp }), { busy: "Posting…", done: "Posted", fail: "Not posted" });
}
export function slashRolePicker(k, arg) {
  const s = cur(), why = rpPre();
  if (why) return toast(why);
  if (k !== "main") return toast("Post a role picker in the channel itself, not in a thread");
  const gid = rpFindGroup(s, arg);
  if (!gid) return toast(`No role group called "${arg}"`);
  rpPost(s, s.current, gid);
}
// Server settings → Roles → Post a role picker…: which channel, which group
function rpPostDialog(s) {
  const dlg = cfDialog("dlgRpPost");
  const chs = s.chOrder.filter((id) => canSee(s, id) && iCan(s, P.SEND, id));
  const ch = mkEl("select", { class: "cf-select", "aria-label": "Channel" }, chs.map((id) => mkEl("option", { value: id, text: "#" + s.channels.get(id).name, selected: id === s.current })));
  const grp = mkEl("select", { class: "cf-select", "aria-label": "Roles" }, mkEl("option", { value: "*", text: "Every group" }), rpLive(s.g).map((x) => mkEl("option", { value: x.id, text: x.name })));
  const go = mkEl("button", { type: "submit", class: "primary", text: "Post", "data-fb": "rp-post:" + s.id });
  const form = mkEl("form", { noValidate: true, class: "rp-post-form" }, mkEl("h3", { itext: "🏷 Post a role picker" }),
    mkEl("p", { class: "muted small", text: "A message with a button per role: members click to take or drop a role. It always shows the roles as they are set up now." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Channel" }), ch), mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Roles" }), grp),
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() }), go));
  if (!chs.length) go.disabled = true;
  form.onsubmit = async (e) => { e.preventDefault(); if (await rpPost(s, ch.value, grp.value, go)) setTimeout(() => dlg.close(), 700); };
  dlg.append(form);
  emojify(dlg);
  dlg.showModal();
}

// --- Server settings → Roles: the role editor's "Members can pick this role themselves", and the summary card
// d.pk: {on, group (name), one} in the role editor's draft; saveRole sends role-pick when it changed (rpEditSave)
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
  return groups.filter((x) => x.roles.length).slice(0, RP_GROUPS);
}
const selfSafeNames = () => PERM_INFO.filter(([k]) => SELF_SAFE & P[k]).map(([, n]) => n).join(", ");
// what makes a role unpickable ("" when it's pick-safe), for the editor (perms: the draft's)
function rpUnsafeWhy(s, rid, perms) {
  const extra = PERM_INFO.filter(([k]) => perms & ~SELF_SAFE & P[k]).map(([, n]) => n);
  if (extra.length) return `It has ${extra.slice(0, 3).join(", ")}${extra.length > 3 ? "…" : ""}: only roles with nothing beyond ${selfSafeNames()} can be self-assignable.`;
  for (const [id, c] of s.g.chans) { const o = c.ow && c.ow.r.get(rid); if (o && (o[0] & ~SELF_SAFE)) return `A channel override in #${(s.channels.get(id) || {}).name || "a channel"} gives it more than ${selfSafeNames()}, so it can't be self-assignable.`; }
  return "";
}
export function rpEditorSection(s, d, editable) {
  const g = s.g, rid = d.id;
  if (!d.pk) d.pk = rpDraft(g, rid);
  const pk = d.pk, legacy = g.welcome.on && g.welcome.roles.includes(rid) && !(g.pick || []).some((x) => x.roles.includes(rid));
  const unsafe = rpUnsafeWhy(s, rid, d.perms);
  const names = [...new Set((g.pick || []).map((x) => x.name))];
  const dl = mkEl("datalist", { id: "rpGroupNames" }, names.map((n) => mkEl("option", { value: n })));
  const off = () => !editable || !pk.on || !!unsafe;
  const mode = mkEl("select", { "aria-label": "Group mode", disabled: off(), onchange: () => { pk.one = mode.value === "one"; } },
    mkEl("option", { value: "any", text: "pick any of them" }), mkEl("option", { value: "one", text: "pick one of them" }));
  mode.value = pk.one ? "one" : "any";
  const grp = mkEl("input", { value: pk.group, maxLength: 40, placeholder: "Roles", "aria-label": "Group", disabled: off(),
    oninput: () => { pk.group = grp.value; const x = (g.pick || []).find((y) => y.name.toLowerCase() === clean(grp.value, 40).toLowerCase()); if (x) { pk.one = x.one; mode.value = x.one ? "one" : "any"; } } });
  grp.setAttribute("list", "rpGroupNames");
  const on = mkEl("input", { type: "checkbox", checked: (pk.on || legacy) && !unsafe, disabled: !editable || !!unsafe || legacy,
    onchange: () => { pk.on = on.checked; grp.disabled = mode.disabled = off(); } });
  return mkEl("div", { class: "rp-edit" }, mkEl("h4", { itext: "🏷 Self-assignable" }),
    mkEl("label", { class: "check" }, on, mkEl("span", { text: "Members can pick this role themselves" })),
    unsafe ? mkEl("p", { class: "small warn-text", text: unsafe + (pk.on ? " Saving takes it out of the role picker." : "") }) : null,
    legacy ? mkEl("p", { class: "muted small", text: "Picked on the welcome screen's older list (Server settings → Welcome)." }) : null,
    mkEl("div", { class: "rp-edit-row" }, mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Group (optional)" }), grp, dl), mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Members in this group" }), mode)),
    mkEl("p", { class: "muted small", text: "Members pick from the server menu (Pick your roles…), when they join, and on role picker messages. A group's mode is the same for all its roles." }));
}
// saveRole's hook, after the role itself is saved: the role picker list, when this role's part changed
export async function rpEditSave(s, d) {
  if (!d.pk || d.id === "everyone") return;
  const pk = { ...d.pk, on: d.pk.on && !rpUnsafeWhy(s, d.id, d.perms) };
  const groups = rpEditList(s.g, d.id, pk);
  if (groups) await sendGov(s, { k: "role-pick", groups });
}
// the Roles tab's card under the list: the groups, Post a role picker…
export function rpSummary(s) {
  const g = s.g, gs = rpLive(g);
  return mkEl("div", { class: "rp-summary" }, mkEl("h4", { itext: "🏷 Role picker" }),
    gs.length ? mkEl("ul", { class: "rp-sum-list" }, gs.map((x) => mkEl("li", {}, mkEl("b", { text: x.name }), mkEl("small", { class: "muted", text: (x.one ? " · pick one: " : " · pick any: ") + x.roles.map((rid) => g.roles.get(rid).name).join(", ") }))))
      : mkEl("p", { class: "muted small", text: "No self-assignable roles yet. Open a role and tick “Members can pick this role themselves”." }),
    gs.length && iCan(s, P.MANAGE_ROLES) ? mkEl("button", { type: "button", class: "ghost", itext: "🏷 Post a role picker…", onclick: () => rpPostDialog(s) }) : null);
}
if (DEMO) window.hiveRolePick = { rpGroups, rpLive, rpSafe, rpWhy, rsWhy, rpNewcomer, openRolePicker, rpText, rpEditList, gov: (ev) => sendGov(cur(), ev).then(() => true), state: () => cur() && cur().g }; // test handle (gov: a settings event in the open server)

// an expected refusal (slowmode, no permission): a toast, not a console error
export const quietError = (msg) => Object.assign(new Error(msg), { quiet: true });
export function fmtLeft(ms) { const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`; }
