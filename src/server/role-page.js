import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { nickScope } from "../shared/gov-rules.js";
import { toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmBtn, fmColor, fmField, fmGroup, fmLive, fmMore, fmNote, fmRow, fmSwitch } from "../kit/form.js";
import { lsBar, lsEmpty, lsFind, lsLong, lsRow, lsTabs } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { isOwner, PERM_INFO } from "./governance.js";
import { rpDraft, rpEditSave, rpRolePart } from "./role-picker.js";
import { memberAvatar, refreshServerSettings, renderServerSettings, SD, srvGo, uidTag } from "./settings-dialog.js";
import {
  canEditRole, deleteRoleFlow, giveRole, peopleN, ROLE_COLORS, roleGiveWhy, roleHolders, roleLockWhy, roleMenu, rolePic,
  setMemberRole,
} from "./roles.js";
import { memberRoleWhy } from "./members.js";
import { roleEnd, roleForDialog } from "./ends.js";
import { openProfile } from "../people/profile-card.js";
import { srvName } from "../people/profiles.js";

// ---------- one role (Server settings → Roles → a role) ----------
// How it looks, what it may do, who has it, and whether people can pick it themselves. What is changed about the role
// itself waits in SD.draft, over all four tabs, until it is saved; giving it to someone and taking it away happens at once.
let roleTab = "look"; // (stays when another role is opened: to compare what two of them may do)
export const roleTabGo = (t) => { roleTab = t; };
let permFind = "";

// ---- the draft. was: the role as it was when the draft was last held against it. What someone else changed meanwhile
// comes in, what I changed stays
const ROLE_KEYS = ["name", "color", "hoist", "mentionable", "nickSame", "nickHigher"];
const alike = (a, b) => canon(a || null) === canon(b || null);
const pkAlike = (a, b) => a.on === b.on && (!a.on || ((clean(a.group, 40) || "Roles") === (clean(b.group, 40) || "Roles") && !!a.one === !!b.one));
function roleDraft(s, rid) {
  const r = s.g.roles.get(rid), now = { ...r, pk: rpDraft(s.g, rid) }, d = SD.draft;
  if (!d || d.id !== rid) return (SD.draft = { ...now, pk: { ...now.pk }, was: now });
  for (const k of ROLE_KEYS) if (alike(d[k], d.was[k])) d[k] = now[k];
  const mine = d.perms ^ d.was.perms;
  d.perms = (now.perms & ~mine) | (d.perms & mine);
  if (pkAlike(d.pk, d.was.pk)) d.pk = { ...now.pk };
  d.was = now;
  return d;
}
const roleEdited = (d) => d.perms !== d.was.perms || ROLE_KEYS.some((k) => !alike(d[k], d.was[k]));
// "✓ Saved" only once the replay accepted it; refused (hierarchy, a permission I don't have): the reason next to the
// button, and the draft stays
async function saveRole(s, btn) {
  const rid = SD.draft && SD.draft.id;
  if (!rid) return;
  if (!s.g.roles.has(rid)) { srvGo("roles", "", { sure: true }); toast("The role was deleted meanwhile"); return; } // (saving would make it again)
  const d = roleDraft(s, rid), sent = { ...d, pk: { ...d.pk } }; // (the page isn't drawn again while something in it isn't saved: what someone else changed comes in here)
  const nk = { pn: 1, nickSame: !!d.nickSame, nickHigher: !!d.nickHigher }; // pn: 1 = this app knows Change nickname and the nickname scopes (normRole)
  const ev = d.id === "everyone" ? { k: "role", rid: "everyone", perms: d.perms, pv: 1, ...nk }
    : { k: "role", rid: d.id, name: clean(d.name, 40) || d.was.name, color: d.color || null, perms: d.perms, pv: 1, ...nk, hoist: !!d.hoist, mentionable: !!d.mentionable };
  if (await withFeedback(btn, async () => { if (roleEdited(d)) await sendGov(s, ev); await rpEditSave(s, sent); }, { done: "Saved", fail: "Not saved" }) && SD.draft === d) { d.was = sent; refreshServerSettings(); } // (role picker: rpEditSave; what was changed while it was on its way waits for the next Save)
}

// ---- the page: srvRoles draws it for srvGo("roles", rid); its name and buttons are roleHead's
export function roleHead(s, rid) {
  const r = s.g.secured && s.g.roles.get(rid);
  if (!r) return null;
  if (rid === "everyone") return { label: "Everyone", icon: "users", lead: "What everybody may do, whatever their roles." };
  return { label: r.name, pic: () => rolePic(SD.draft && SD.draft.id === rid ? SD.draft : r), lead: "How it looks, what it may do and who has it.",
    tools: () => [mkEl("button", { type: "button", class: "icon-btn role-more", ico: "more", title: "More", "aria-label": `More: ${r.name}`, "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => openMenu(e.currentTarget, () => roleMenu(s, rid), { label: r.name, align: "end" }) })] };
}
export function rolePage(s, el, rid) {
  const every = rid === "everyone", may = canEditRole(s, rid), d = roleDraft(s, rid);
  const key = `role-save:${s.id}:${rid}`, bar = may && saveBar(mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": key, onclick: (e) => saveRole(s, e.currentTarget) }), {
    dirty: () => roleEdited(d) || !pkAlike(d.pk, d.was.pk), discard: () => { SD.draft = null; fbReset(key); renderServerSettings(); } });
  const tabs = every ? [] : [
    { id: "look", label: "Look", draw: roleLook }, { id: "perms", label: "Permissions", draw: rolePerms }, { id: "people", label: "People", n: roleHolders(s, rid).length, draw: rolePeople },
    !s.dm && { id: "pick", label: "Pick it yourself", draw: rpRolePart }].filter(Boolean);
  if (!every && !tabs.some((t) => t.id === roleTab)) roleTab = "look";
  let again = null;
  const part = fmLive((a) => { again = a; const t = tabs.find((x) => x.id === roleTab), x = mkEl("div", { class: "role-part", role: every ? null : "tabpanel", "aria-label": t && t.label }, (t ? t.draw : rolePerms)(s, d, may, a)); emojify(x); return x; });
  if (!every) el.append(lsTabs({ tabs, on: roleTab, set: (id) => { roleTab = id; again(); }, label: "Parts of this role", cls: "role-tabs" }));
  if (!may) el.append(fmNote({ icon: "lock", text: roleLockWhy(s, rid) + "." }));
  el.append(...[part, bar].filter(Boolean));
}

// ---- Look
// a message by someone with this role, in the light or the dark theme
function roleSample(s, d, key) {
  const t = HiveTheme.presetTokens(key), el = mkEl("div", { class: "role-msg" }), who = S.name || "You", hard = d.color && HiveTheme.contrast(d.color, t.bg) < 3;
  HiveTheme.setVars(el, t);
  el.append(memberAvatar(who, s.me, "avatar", s), mkEl("div", {}, mkEl("b", { style: d.color ? `color:${d.color}` : null, text: who }), mkEl("p", { text: hard ? "Hard to read here" : key === "dark" ? "In a dark theme" : "In a light theme" })));
  return el;
}
function roleLook(s, d, may) {
  const n = roleHolders(s, d.id).length, off = !may, box = mkEl("div", { class: "role-try" });
  const paint = () => {
    box.replaceChildren(roleSample(s, d, "dark"), roleSample(s, d, "light"));
    const top = document.querySelector("#dlgServer .us-head-p"); if (top) top.replaceChildren(rolePic(d)); // (the one beside the page's title)
  };
  paint();
  return [
    fmGroup({}, fmField({ label: "Name", value: d.name, max: 40, off, input: (v) => { d.name = v; }, check: (v) => (clean(v, 40) ? "" : "Give it a name") }),
      fmColor({ title: "Colour", desc: "A name has the colour of the highest role that has one.", value: d.color, palette: ROLE_COLORS, def: "No colour", off, live: (v) => { d.color = v; paint(); }, set: (v) => { d.color = v; paint(); } }), box),
    fmGroup({}, fmSwitch({ title: "Show separately in the member list", desc: "People who are online get a group of their own there.", on: d.hoist, off, set: (on) => { d.hoist = on; } }),
      fmSwitch({ title: "Anyone can @mention it", desc: "Everyone who has it gets a ping.", more: "People with Mention @everyone can ping any role, also with this off.", on: d.mentionable, off, set: (on) => { d.mentionable = on; } })),
    may && fmGroup({}, fmRow({ icon: "trash", tone: "danger", title: "Delete role…", desc: n ? `${peopleN(n)} ${n === 1 ? "loses" : "lose"} it, and what it lets them do.` : "Nobody has it.", go: () => { deleteRoleFlow(s, d.id); } })),
  ].filter(Boolean);
}

// ---- Permissions
const PERM_CARDS = [
  ["General", ["VIEW_CHANNEL", "CREATE_INVITE", "CHANGE_NICKNAME"]],
  ["Messages", ["SEND", "LONG_MESSAGES", "ATTACH", "REACT", "MENTION_EVERYONE", "MANAGE_MESSAGES", "MANAGE_THREADS"]],
  ["People", ["TIMEOUT", "KICK", "BAN", "MANAGE_NICKNAMES"]],
  ["The server", ["VIEW_AUDIT_LOG", "MANAGE_EMOJI", "MANAGE_CHANNELS", "MANAGE_ROLES", "MANAGE_PLUGINS", "MANAGE_SERVER"]],
];
const PERM_STRONG = P.ADMIN | P.MANAGE_SERVER | P.MANAGE_ROLES | P.MANAGE_CHANNELS | P.MANAGE_PLUGINS | P.BAN; // (these can do real damage in the wrong hands)
const LACK = "You can't give what you don't have yourself";
function rolePerms(s, d, may, again) {
  const g = s.g, owner = isOwner(s), mine = permsIn(g, s.me), scope = nickScope(g, s.me), every = d.id === "everyone", all = g.roles.get("everyone").perms;
  const rows = []; // [row, words] for the search box
  // Manage nicknames' reach (nickSame, nickHigher): part of that permission, and of Administrator. Both on: it stands under that one alone
  const reach = () => [["nickSame", scope.same, "Also rename people with the same top role"], ["nickHigher", scope.higher, "Also rename people with a higher role"]]
    .map(([k, ok, title]) => fmSwitch({ title, on: d[k], off: may && !ok && !d.was[k] ? LACK : !may, set: (on) => { d[k] = on; } }));
  const perm = (key) => {
    const [, title, desc, more] = PERM_INFO.find((x) => x[0] === key), bit = P[key], on = !!(d.perms & bit), wide = key === "ADMIN" || key === "MANAGE_NICKNAMES";
    const row = fmSwitch({ title, desc, more, badge: bit & PERM_STRONG ? { text: "Powerful", tone: "warn" } : null, value: !every && all & bit ? "Everyone can" : "", on, off: may && !owner && !(mine & bit) && !(d.was.perms & bit) ? LACK : !may,
      set: (x) => { d.perms = x ? d.perms | bit : d.perms & ~bit; if (wide) again(); }, sub: wide && on && (key === "ADMIN" || !(d.perms & P.ADMIN)) ? reach() : undefined });
    rows.push([row, `${title} ${desc}`.toLowerCase()]);
    return row;
  };
  const top = fmGroup({}, perm("ADMIN")), admin = !!(d.perms & P.ADMIN), cards = PERM_CARDS.map(([title, keys]) => fmGroup({ title }, keys.map(perm)));
  const rest = admin ? fmMore({ label: "One by one", desc: "Administrator already includes all of these.", open: !!permFind }, cards) : null;
  const none = lsEmpty({ small: true, icon: "search", title: "Nothing found", text: "Try another word." });
  const show = () => {
    const q = permFind.trim().toLowerCase();
    for (const [row, words] of rows) row.hidden = !!q && !words.includes(q);
    for (const c of [top, ...cards]) c.hidden = !rows.some(([row]) => c.contains(row) && !row.hidden);
    if (rest && q) rest.open = true;
    none.hidden = rows.some(([row]) => !row.hidden);
  };
  show();
  const strong = every ? PERM_INFO.filter(([k]) => d.was.perms & P[k] & PERM_STRONG).map(([, n]) => n) : [];
  return [strong.length > 0 && fmNote({ tone: "warn", title: "Everyone who joins can do this", text: strong.join(", ") + "." }),
    lsFind({ label: "Search permissions", value: permFind, cls: "role-find", input: (v) => { permFind = v; show(); } }), top, ...(rest ? [rest] : cards), none].filter(Boolean);
}

// ---- People
function rolePeople(s, d) {
  const g = s.g, rid = d.id, r = g.roles.get(rid), all = roleHolders(s, rid), no = roleGiveWhy(s, rid);
  if (!SD.people || SD.people.rid !== rid) SD.people = { rid, q: "", n: 0 }; // (n: how many rows there were, kit/list.js lsLong)
  const at = SD.people;
  const row = (m) => {
    const end = roleEnd(g, m.uid, rid), can = !memberRoleWhy(s, m.uid, rid), name = srvName(s, m.uid, m.name);
    const x = lsRow({ id: m.uid, title: name, pic: memberAvatar(m.name, m.uid, "avatar", s), run: () => openProfile(s, m.uid, m.name, x.querySelector(".ls-pic")), when: end ? `until ${whenText(end)}` : "",
      sub: [name !== m.name && m.name, uidTag(m.uid)].filter(Boolean).join(" · "),
      acts: can ? [!no && { icon: "hourglass", label: end ? "Change until when" : "Only for a while", run: () => roleForDialog(s, m.uid, rid) }, { icon: "x", label: "Take the role away", danger: true, run: () => setMemberRole(s, m.uid, rid, false) }] : [] });
    return x;
  };
  const give = { label: "Give it to…", icon: "user-plus", off: no, run: () => { giveRole(s, rid); } };
  const shown = () => { const q = at.q.trim().toLowerCase(); return all.filter((m) => !q || `${m.name} ${srvName(s, m.uid, m.name)}`.toLowerCase().includes(q)); };
  const list = lsLong({ label: `People with the role ${r.name}`, items: shown(), seen: at, cls: "mem-list", row, empty: () => (at.q.trim() ? { small: true, icon: "search", title: "Nobody found", text: "Try another name." } : { icon: "users", title: "Nobody has this role yet", text: no || "Give it to the people it is for.", act: no ? null : { ...give, primary: true } }) });
  return [(all.length > 0 || no) && lsBar(all.length > 10 || at.q ? lsFind({ label: "Search these people", value: at.q, input: (v) => { at.q = v; list.items(shown()); } }) : mkEl("span", { class: "role-n", text: peopleN(all.length) }), all.length > 0 && !roleLockWhy(s, rid) && fmBtn(give)), list].filter(Boolean);
}
