import { P, rolePos, topPos } from "../shared/governance.js";
import { rpSafe, SELF_SAFE } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { fbReset } from "../ui/feedback.js";
import { saveBar, saveHolds, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmField, fmGroup, fmMore, fmNote, fmRow, fmSwitch, fmTicks } from "../kit/form.js";
import { lsEmpty } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner } from "./governance.js";
import { rpChips, rpHeld, rpLive, rpOffered, rpSeenKey, rpSend } from "./role-picker.js";
import { refreshServerSettings, renderServerSettings, roleChip, SD, srvGo } from "./settings-dialog.js";
import { srvHero, srvPeople } from "./overview.js";
import { cur, serverPic } from "../render/render.js";
import { renderHead } from "../render/log.js";
import { fillText } from "../render/highlight.js";

// ---------- welcome screen, rules, self-assignable roles ----------
const rulesOkKey = (s) => "hive-rules-ok-" + s.id;
const WEL_RULES = 2000;
const WEL_EXAMPLE = "1. Be kind. No insults and no hate.\n2. No spam and no advertising.\n3. Keep to what a channel is about.\n4. Nothing that isn't fit for everyone here.\n5. When a moderator asks you something, listen.";
export function needsWelcome(s) {
  const g = s && s.g;
  if (!g || !g.secured || !g.welcome.on || isOwner(s) || iCan(s, P.MANAGE_SERVER) || store.get(rulesOkKey(s))) return false;
  const r = g.roster.get(s.me);
  return !r || r.left || !(r.joinedId < g.welcome.since); // joined after it was turned on (or not yet)
}
// what new people see: the server's card, its rules, roles to pick. Agreeing is the button itself. look: {rules}, a look at it
// from Server settings with the rules as they are typed there: the same window, and nothing in it is kept or sent
export function openWelcome(s, look = null) {
  if (!s || !s.g) return null;
  const g = s.g, gated = !look && needsWelcome(s), rules = look ? look.rules : g.welcome.rules, about = (g.profile.desc || "").trim();
  const roles = rpOffered(s) ? rpLive(g) : []; // (a newcomer may not be in the roster yet: their join row is on its way)
  const was = rpHeld(s), pick = new Set(was); // the role picker's groups (the older welcome list is one of them)
  const text = mkEl("div", { class: "text wel-rules" });
  fillText(text, rules);
  const start = async () => {
    if (gated) {
      store.set(rulesOkKey(s), "1");
      store.set(rpSeenKey(s), "1"); // the roles were on this screen: no separate step after it (role picker)
      if (cur() === s) renderHead(); // (the rules count as accepted, also when the roles don't get through)
    }
    const sent = roles.length > 0 && await rpSend(s, pick, was);
    if (gated) toast("Welcome. You can chat now");
    return sent ? "Saved" : gated ? "Welcome" : "Saved";
  };
  const go = { label: rules ? "Agree and start" : "Start chatting", primary: true };
  return dialogBox({
    id: "dlgWelcome", size: "md", title: `Welcome to ${s.name}`, focus: "ok",
    ...(g.profile.banner ? { head: srvHero(s, { over: "Welcome to" }) } : { pic: serverPic(s, "avatar wel-pic"), sub: srvPeople(s, false) }),
    body: [
      look && fmNote({ icon: "eye", text: "This is what new people see. Nothing you do here is kept." }),
      about && mkEl("p", { class: "wel-about" }, about),
      rules && fmGroup({ title: "Rules" }, text),
      roles.length > 0 && fmGroup({ title: "Pick your roles", desc: "Optional. You can change them later from the server menu.", bare: true }, rpChips(s, pick, roles)),
    ],
    acts: gated || look ? [{ label: "Later", close: true }, look ? go : { ...go, run: start, fb: { fail: "Roles not changed" } }]
      : roles.length ? [{ label: "Cancel", close: true }, { label: "Save", primary: true, run: start, fb: { fail: "Roles not changed" } }] : [], // (only to read: ✕ is the way out)
  });
}

// ---- Server settings → Welcome: on or off, the rules, and which roles there are to pick. The switch works at once, with the
// rules that are saved; SD.own: {page, rules, old}, the rules as they are typed, and whether the older list is unfolded
const welDraft = () => (SD.own && SD.own.page === "welcome" ? SD.own : (SD.own = { page: "welcome", rules: null, old: false }));
// (a role of the older list that was deleted, or that may do too much by now, stays behind: nobody can pick it, and the event would be refused with it)
const welSend = (s, p) => { const w = { ...s.g.welcome, ...p }; return sendGov(s, { k: "welcome", on: w.on, rules: w.rules, roles: s.g.roleOrder.filter((rid) => w.roles.includes(rid) && rpSafe(s.g, rid)) }); };
export const welcomeTools = (s) => [fmBtn({ label: "Preview", icon: "eye", run: () => { const d = welDraft(); openWelcome(s, { rules: (d.rules === null ? s.g.welcome.rules : d.rules).trim() }); } })];
export function srvWelcome(s, el) {
  const g = s.g, w = g.welcome, d = welDraft(), groups = rpLive(g).filter((x) => x.id !== "welcome");
  const rules = fmField({ aria: "Rules", cls: "wel-in", rows: 8, max: WEL_RULES, count: true, value: d.rules === null ? w.rules : d.rules, placeholder: "1. Be kind.\n2. No spam.", hint: "Written like a message: lists, **bold** and links work.", input: (v) => { d.rules = v; example.hidden = !!v.trim(); } });
  const example = fmBtn({ label: "Start from an example", small: true, run: () => { rules.put(WEL_EXAMPLE); rules.input.focus(); } });
  example.hidden = !!rules.value.trim();
  const key = "welcome-save:" + s.id, save = fmBtn({ label: "Save", primary: true, fbKey: key, fb: { done: "Saved", fail: "Not saved" }, run: async () => {
    const was = rules.value;
    await welSend(s, { rules: was.trim().slice(0, WEL_RULES) });
    if (rules.value === was) d.rules = null; // (not what was typed since)
    setTimeout(refreshServerSettings, 0);
  } });
  el.append(...[
    fmGroup({}, fmSwitch({ title: "Show it to new people", desc: w.rules ? "They read the rules and agree to them before they can chat." : "They see what this server is about before they can chat. There are no rules yet.",
      more: "It comes up for everyone who joins while this is on, not for people who were here before, nor for those with Manage server. Hive's own apps keep to it: someone with an old or a changed version can still write without agreeing.",
      on: w.on, set: (on) => welSend(s, { on }).then(() => { refreshServerSettings(); }) })),
    fmGroup({ title: "Rules", act: example }, rules),
    fmGroup({ title: "Roles they can pick", more: "People pick them on this screen, in the server menu and on a role picker message.", act: groups.length > 0 && { label: "Open Roles", run: welRoles } },
      groups.length ? groups.map((x) => fmRow({ title: mkEl("span", { text: x.name }), desc: x.one ? "Pick one" : "Pick any", stack: true, ctl: mkEl("div", { class: "chips" }, x.roles.map((rid) => roleChip(g.roles.get(rid)))) }))
        : lsEmpty({ small: true, icon: "tag", title: "No roles to pick yet", text: "Open a role and let people pick it themselves. It then shows here too.", act: { label: "Open Roles", primary: true, run: welRoles } })),
    welOld(s),
    saveBar(save, { dirty: () => rules.value.trim() !== s.g.welcome.rules, discard: () => { d.rules = null; fbReset(key); renderServerSettings(); } })].filter(Boolean));
}
const welRoles = () => { if (!saveHolds($("dlgServer"))) srvGo("roles"); };
// the list from before there were role groups: only while it has something in it
function welOld(s) {
  const g = s.g, w = g.welcome, owner = isOwner(s), top = topPos(g, s.me), d = welDraft();
  if (!w.roles.some((rid) => g.roles.has(rid))) return null;
  return fmGroup({}, fmMore({ label: "Older list of roles", desc: "One more group, “Roles”, while this screen is on", open: d.old, toggle: (on) => { d.old = on; } }, fmTicks({
    label: "Older list of roles", on: new Set(w.roles),
    options: g.roleOrder.map((rid) => { const r = g.roles.get(rid); return { value: rid, label: r.name, color: r.color || "var(--muted)", off: r.perms & ~SELF_SAFE ? "It may do more than send, react, attach and invite, so nobody can give it to themselves" : !owner && rolePos(g, rid) >= top ? "It is not below your own highest role" : "" }; }),
    set: (rid, on) => welSend(s, { roles: on ? [...s.g.welcome.roles, rid] : s.g.welcome.roles.filter((x) => x !== rid) }),
  })));
}
