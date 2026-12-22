import { clean } from "../shared/basics.js";
import { P, rolePos, topPos } from "../shared/governance.js";
import { SELF_SAFE } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { initials, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, saveHolds, sendGov } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { iCan, isOwner } from "./governance.js";
import { rpChips, rpHeld, rpLive, rpOffered, rpSeenKey, rpSend } from "./role-picker.js";
import { renderServerSettings, SD, srvCard, srvSwitch } from "./settings-dialog.js";
import { paintImg } from "../people/pictures.js";
import { cur } from "../render/render.js";
import { renderHead } from "../render/log.js";
import { cfDialog } from "../settings/prefs.js";

// ---------- welcome screen, rules, self-assignable roles ----------
const rulesOkKey = (s) => "hive-rules-ok-" + s.id;
export function needsWelcome(s) {
  const g = s && s.g;
  if (!g || !g.secured || !g.welcome.on || isOwner(s) || iCan(s, P.MANAGE_SERVER) || store.get(rulesOkKey(s))) return false;
  const r = g.roster.get(s.me);
  return !r || r.left || !(r.joinedId < g.welcome.since); // joined after it was turned on (or not yet)
}
export function openWelcome(s) {
  if (!s || !s.g) return;
  const g = s.g, w = g.welcome, gated = needsWelcome(s);
  const dlg = cfDialog("dlgWelcome");
  dlg.classList.add("welcome-dlg");
  const pick = rpHeld(s); // the role picker's groups (the older welcome list is one of them)
  const head = mkEl("div", { class: "wel-head" });
  if (g.profile.banner) { const b = mkEl("div", { class: "wel-banner" }); paintImg(b, s, g.profile.banner); head.append(b); }
  const ic = mkEl("div", { class: "inv-icon", text: initials(s.name) }); paintImg(ic, s, g.profile.icon);
  head.append(mkEl("div", { class: "inv-row" }, ic, mkEl("span", { class: "inv-text" }, mkEl("small", { text: "Welcome to" }), mkEl("b", { text: s.name }), g.profile.desc ? mkEl("small", { class: "muted", text: clean(g.profile.desc, 200) }) : null)));
  const roles = rpOffered(s) ? rpLive(g) : []; // (a newcomer may not be in the roster yet: their join row is on its way)
  const chips = roles.length ? rpChips(s, pick, roles) : null;
  const agree = mkEl("input", { type: "checkbox", checked: !gated });
  const go = mkEl("button", { type: "submit", class: "primary", text: gated ? "Accept and start chatting" : "Save" });
  const sync = () => { go.disabled = !agree.checked; };
  agree.onchange = sync; sync();
  const form = mkEl("form", { noValidate: true },
    head,
    w.rules ? mkEl("section", { class: "pc-sec" }, mkEl("h4", { text: "Rules" }), mkEl("div", { class: "wel-rules", text: w.rules })) : null,
    roles.length ? mkEl("section", { class: "pc-sec" }, mkEl("h4", { text: "Pick your roles" }), mkEl("p", { class: "muted small", text: "Optional. You can change them later from the server menu." }), chips) : null,
    w.rules ? mkEl("label", { class: "check" }, agree, mkEl("span", { text: "I've read the rules and agree to them" })) : null,
    saveBar(go, { before: mkEl("button", { type: "button", class: "ghost", text: gated ? "Later" : "Cancel", onclick: () => dlg.close() }), track: false }));
  if (!w.rules) agree.checked = true, sync();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!agree.checked) return;
    store.set(rulesOkKey(s), "1");
    store.set(rpSeenKey(s), "1"); // the roles were on this screen: no separate step after it (role picker)
    if (roles.length) {
      if (cur() === s) renderHead(); // the rules count as accepted either way
      let sent = false;
      if (!(await withFeedback(go, async () => { sent = await rpSend(s, pick); return sent ? "Saved" : "OK"; }, { done: "Saved", fail: "Roles not changed" }))) return;
      if (sent) await new Promise((r) => setTimeout(r, 600));
    }
    dlg.close();
    if (cur() === s) renderHead();
    if (gated) toast("Welcome! You can chat now");
  };
  dlg.append(form);
  emojify(dlg);
  dlg.showModal();
  go.focus();
}
// Settings → Welcome: on/off, the rules, which roles people can pick themselves
export function srvWelcome(s, el) {
  const g = s.g, w = g.welcome, manage = iCan(s, P.MANAGE_SERVER), owner = isOwner(s), top = topPos(g, s.me);
  const on = mkEl("input", { type: "checkbox", checked: w.on, disabled: !manage });
  const rules = mkEl("textarea", { rows: 8, maxLength: 2000, disabled: !manage, placeholder: "1. Be kind.\n2. No spam.", "aria-label": "Rules" });
  rules.value = w.rules;
  const picked = new Set(w.roles);
  const list = mkEl("div", { class: "perm-list" });
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), safe = !(r.perms & ~SELF_SAFE), mayPick = manage && safe && (owner || rolePos(g, rid) < top);
    const cb = mkEl("input", { type: "checkbox", checked: picked.has(rid), disabled: !mayPick, onchange: () => { if (cb.checked) picked.add(rid); else picked.delete(rid); } });
    list.append(mkEl("label", { class: "perm" }, mkEl("span", {}, mkEl("b", {}, mkEl("i", { class: "dot", style: `display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;background:${r.color || "var(--muted)"}` }), r.name),
      mkEl("small", { class: "muted", text: safe ? "" : "Has permissions beyond sending, reacting, attaching and inviting, so it can't be self-assignable." })), cb));
  }
  if (!g.roleOrder.length) list.append(mkEl("p", { class: "muted", text: "No roles yet. Make some in Roles first." }));
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, "data-fb": "welcome-save", onclick: async () => {
    const ev = { k: "welcome", on: on.checked, rules: rules.value.trim().slice(0, 2000), roles: g.roleOrder.filter((rid) => picked.has(rid)) };
    if (await withFeedback(save, () => sendGov(s, ev), { done: "Saved", fail: "Not saved" })) renderServerSettings();
  } });
  el.append(
    srvCard("Welcome screen", srvSwitch(on, "Show it to new members", "They see the rules and accept them before they can chat."),
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Rules" }), rules),
      mkEl("p", { class: "muted small", text: "Kept by up-to-date Hive apps: someone on an old version, or a modified one, can still post without accepting." })),
    srvCard("Self-assignable roles", mkEl("p", { class: "muted", text: "Set them up in Roles: open a role and tick “Members can pick this role themselves”, in a group (pick any or pick one). Members pick them on this welcome screen, from the server menu and on role picker messages." }),
      mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: "Open Roles", onclick: () => { if (saveHolds($("dlgServer"))) return; SD.tab = "roles"; renderServerSettings(); } })),
      w.roles.length ? mkEl("details", {}, mkEl("summary", { text: "Older list (welcome screen only)" }), mkEl("p", { class: "muted small", text: "Roles ticked here count as one more group, “Roles”, while the welcome screen is on." }), list) : null), // (role picker)
    manage ? saveBar(save, { before: mkEl("button", { type: "button", class: "ghost", text: "Preview", onclick: () => openWelcome(s) }), discard: () => renderServerSettings() })
      : mkEl("p", { class: "muted", text: "You need Manage server to change these." }));
}
