import { clean, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { rand, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { emojify, oneEmoji } from "../ui/emoji-packs.js";
import { iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { mkEl, renderServerSettings, rosterAll, SD, srvCard } from "./settings-dialog.js";
import { dispName } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";

// ---------- badges ----------
// Small marks a server gives to people: "🏆 Winner 2026", "🌱 New here". They show after the name in messages and in the
// member list (the first BADGE_SHOW), and with their names on the profile card. Only a picture: a badge gives no rights.
// Server settings → Badges, or a member's menu → Badges…; Manage server. In the signed settings log:
//   {k:"server-setting", key:"badge", value:{id, e: emoji, n: name}}        makes or changes one; n "" deletes it
//   {k:"server-setting", key:"badge-give", value:{id, u: uid, on: bool}}    gives it to someone, or takes it back
// g.badges: id -> {id, e, n}; g.badgeOf: uid -> [ids] (made on first use: replays start fresh). Older apps ignore both.
const BADGE_MAX = 40, BADGE_NAME = 30, BADGE_SHOW = 3, BADGE_ID = /^[A-Za-z0-9_-]{8,24}$/;
const badgeList = (s) => (s && !s.dm && s.g && s.g.badges ? [...s.g.badges.values()] : []);
export const badgesOf = (s, uid) => (s && s.g && s.g.badgeOf && s.g.badges ? (s.g.badgeOf.get(uid) || []).map((id) => s.g.badges.get(id)).filter(Boolean) : []);
// applyServerSetting's part
export function badgeApply(s, key, v) {
  const g = s.g;
  if (s.dm || !v || typeof v !== "object" || typeof v.id !== "string" || !BADGE_ID.test(v.id)) return;
  const all = g.badges || (g.badges = new Map()), of = g.badgeOf || (g.badgeOf = new Map());
  if (key === "badge") {
    const n = clean(v.n, BADGE_NAME);
    if (!n) { all.delete(v.id); for (const [u, l] of of) if (l.includes(v.id)) of.set(u, l.filter((x) => x !== v.id)); return; }
    if (typeof v.e !== "string" || oneEmoji(v.e) !== v.e || (!all.has(v.id) && all.size >= BADGE_MAX)) return;
    all.set(v.id, { id: v.id, e: v.e, n });
  } else if (all.has(v.id) && UID_RE.test(v.u || "")) {
    const l = (of.get(v.u) || []).filter((x) => x !== v.id);
    of.set(v.u, v.on === true ? [...l, v.id] : l);
  }
}
// describeMeta's line (as it was before the event)
export function badgeText(s, key, v) {
  const x = v && typeof v === "object" ? v : {}, old = s.g.badges && s.g.badges.get(x.id), n = clean(x.n, BADGE_NAME);
  if (key === "badge") return n ? `${old ? "changed" : "made"} the badge ${n}` : `deleted the badge ${old ? old.n : ""}`.trim();
  return `${x.on === true ? "gave" : "took"} the badge ${old ? old.n : "?"} ${x.on === true ? "to" : "from"} ${nameOf(s, String(x.u || ""))}`;
}
// after a name; null when they have none
export function badgeMarks(s, uid) {
  const l = badgesOf(s, uid);
  if (!l.length) return null;
  const el = mkEl("span", { class: "bdg-marks", title: l.map((b) => b.n).join(", ") }, l.slice(0, BADGE_SHOW).map((b) => mkEl("span", { class: "bdg", text: b.e })));
  emojify(el);
  return el;
}
export const badgeChip = (b) => mkEl("span", { class: "chip bdg-chip" }, mkEl("span", { class: "bdg", text: b.e }), " " + b.n);
const badgeSend = (s, key, value) => sendGov(s, { k: "server-setting", key, value });

// a member's menu
export function badgeItems(s, uid) {
  return s && s.g && s.g.secured && UID_RE.test(uid || "") && iCan(s, P.MANAGE_SERVER) && badgeList(s).length ? [{ label: "Badges…", icon: "tag", run: () => badgeGive(s, uid) }] : [];
}
const badgeDlg = (title, ...kids) => {
  const dlg = mkEl("dialog", { class: "mf-dlg bdg-dlg", "aria-label": title }), close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  dlg.append(mkEl("form", { novalidate: true }, mkEl("h3", { text: title }), ...kids));
  document.body.append(dlg);
  dlg.showModal();
  return { form: dlg.firstChild, close };
};
// which badges someone has: each tick is sent right away
function badgeGive(s, uid) {
  const { form, close } = badgeDlg(`Badges of ${nameOf(s, uid)}`, badgeList(s).map((b) => mkEl("label", { class: "check" },
    mkEl("input", { type: "checkbox", checked: badgesOf(s, uid).includes(b), onchange: async (e) => {
      const box = e.target, on = box.checked;
      if (!(await withFeedback(null, () => badgeSend(s, "badge-give", { id: b.id, u: uid, on }), { done: on ? `Gave ${b.n}` : `Took ${b.n} back`, fail: "Not saved" }))) box.checked = !on;
    } }), badgeChip(b))));
  form.onsubmit = (e) => { e.preventDefault(); close(); if (SD.s === s) renderServerSettings(); };
  form.append(mkEl("div", { class: "row end" }, mkEl("button", { type: "submit", class: "primary", text: "Done" })));
  emojify(form);
}
// who has a badge
function badgePeople(s, b) {
  const list = mkEl("div", { class: "bdg-people" }), q = mkEl("input", { type: "search", placeholder: "Search members", "aria-label": "Search members", oninput: () => draw() });
  const { form, close } = badgeDlg(`Who gets ${b.n}`, q, list);
  const draw = () => {
    const want = q.value.trim().toLowerCase(), all = rosterAll(s).filter((m) => UID_RE.test(m.uid) && (!want || dispName(s, m.uid, m.name).toLowerCase().includes(want)));
    const has = (m) => badgesOf(s, m.uid).some((x) => x.id === b.id);
    list.replaceChildren(...all.sort((x, y) => has(y) - has(x)).slice(0, 100).map((m) => mkEl("label", { class: "check" }, mkEl("input", { type: "checkbox", checked: has(m), onchange: async (e) => {
      const box = e.target, on = box.checked;
      if (!(await withFeedback(null, () => badgeSend(s, "badge-give", { id: b.id, u: m.uid, on }), { done: `${on ? "Given to" : "Taken from"} ${dispName(s, m.uid, m.name)}`, fail: "Not saved" }))) box.checked = !on;
    } }), mkEl("span", { text: dispName(s, m.uid, m.name) }))), ...(all.length > 100 ? [mkEl("p", { class: "muted small", text: "Search to find the others." })] : all.length ? [] : [mkEl("p", { class: "muted", text: "Nobody matches." })]));
  };
  draw();
  form.onsubmit = (e) => { e.preventDefault(); close(); if (SD.s === s) renderServerSettings(); };
  form.append(mkEl("div", { class: "row end" }, mkEl("button", { type: "submit", class: "primary", text: "Done" })));
}
function badgeEdit(s, old = null) {
  let e = old ? old.e : "🏆";
  const pic = mkEl("button", { type: "button", class: "bdg-pick", "aria-label": "Pick the emoji", title: "Pick the emoji", onclick: () => {
    const r = pic.getBoundingClientRect();
    openEmojiPicker(r.left, r.bottom + 4, { title: "Badge", pick: (x) => { const one = oneEmoji(x); if (!one) return toast("Pick a standard emoji for a badge"); e = one; show(); } });
  } });
  const show = () => { pic.textContent = e; emojify(pic); };
  show();
  const name = mkEl("input", { maxLength: BADGE_NAME, value: old ? old.n : "", placeholder: "Winner 2026", autocomplete: "off", "aria-label": "Name" }), err = mkEl("p", { class: "acc-err", hidden: true });
  const ok = mkEl("button", { type: "submit", class: "primary", text: old ? "Save" : "Make badge" });
  const { form, close } = badgeDlg(old ? "Change badge" : "New badge", mkEl("div", { class: "row bdg-new" }, pic, name), err,
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => close() }), ok));
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const n = clean(name.value, BADGE_NAME);
    if (!n) { err.textContent = "Give it a name."; err.hidden = false; return; }
    const b = { id: old ? old.id : rand(9), e, n };
    if (!(await withFeedback(ok, async () => { await badgeSend(s, "badge", b); return old ? "Saved" : "Made"; }, { busy: "Saving…", fail: "Not saved" }))) return;
    close(); renderServerSettings();
    if (!old) badgePeople(s, b);
  };
  name.focus();
}
// Server settings → Badges
export function srvBadges(s, el) {
  const list = badgeList(s), may = iCan(s, P.MANAGE_SERVER), n = (b) => [...(s.g.badgeOf || new Map()).values()].filter((l) => l.includes(b.id)).length;
  const rows = list.map((b) => mkEl("div", { class: "srv-row scmd-row" }, mkEl("div", { class: "scmd-txt" }, badgeChip(b), mkEl("span", { class: "muted small", text: ` ${n(b)} ${n(b) === 1 ? "person" : "people"}` })),
    may && mkEl("button", { type: "button", text: "Who gets it…", onclick: () => badgePeople(s, b) }), may && mkEl("button", { type: "button", text: "Edit", onclick: () => badgeEdit(s, b) }),
    may && mkEl("button", { type: "button", class: "danger", text: "Delete", "aria-label": "Delete " + b.n, onclick: async (e) => {
      const btn = e.currentTarget;
      if (!(await confirmBox({ title: `Delete ${b.n}?`, text: "Everyone who has it loses it.", ok: "Delete" }))) return;
      if (await withFeedback(btn, async () => { await badgeSend(s, "badge", { id: b.id, n: "" }); return "Deleted"; }, { busy: "Deleting…", fail: "Not deleted" })) renderServerSettings();
    } })));
  el.append(srvCard(null, mkEl("p", { class: "muted", text: "A small mark after someone's name, such as 🏆 for a winner. It's only a picture and gives no rights." }),
    may ? mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "New badge…", disabled: list.length >= BADGE_MAX, onclick: () => badgeEdit(s) })) : mkEl("p", { class: "muted small", text: "Making and giving them needs Manage server." })),
  srvCard(`Badges (${list.length} of ${BADGE_MAX})`, rows.length ? rows : mkEl("p", { class: "muted", text: "None yet." })));
  emojify(el);
}
