import { clean, fitsRe, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { oneEmoji } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmField, fmGroup, fmLabel, fmPreview, fmProgress, fmRow } from "../kit/form.js";
import { lsFind, lsLong, lsRow, nameOrder } from "../kit/list.js";
import { fmChoose, fmEmoji, pickBox } from "../kit/choose.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { memberAvatar, renderServerSettings, SD, srvGo } from "./settings-dialog.js";
import { sendManyIn } from "./send-many.js";
import { openProfile } from "../people/profile-card.js";
import { dispName } from "../people/profiles.js";
import { personItems } from "../ui/choosers.js";
import { ownDelete, ownFull, ownHere, ownPage, ownState, ownTools } from "./own-list.js";
import { sampleMsg } from "./sample.js";

// ---------- badges ----------
// Small marks a server gives to people: "🏆 Winner 2026", "🌱 New here". They show after the name in messages and in the
// member list (the first BADGE_SHOW), and with their names on the profile card. Only a picture: a badge gives no rights.
// Server settings → Badges, or a member's menu → Badges ▸; Manage server. In the signed settings log:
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
  } else if (all.has(v.id) && fitsRe(UID_RE, v.u)) {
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
export const badgeChip = (b) => mkEl("span", { class: "chip bdg-chip" }, mkEl("span", { class: "bdg", text: b.e }), b.n);
const badgeSend = (s, key, value) => sendGov(s, { k: "server-setting", key, value });

// a member's menu: a tick box per badge, sent right away
menuAdd("member", "edit", { id: "badges", name: "Badges", icon: "medal", at: 40, make: ({ s, uid, signed }) => signed && s.g && s.g.secured && iCan(s, P.MANAGE_SERVER) && badgeList(s).length > 0 && {
  value: String(badgesOf(s, uid).length || ""), search: badgeList(s).length > 9 && "Search badges",
  sub: () => badgeList(s).map((b) => ({ id: b.id, label: b.n, pic: () => mkEl("span", { class: "mn-emo", text: b.e }), check: badgesOf(s, uid).includes(b), keep: true, run: () => {
    const on = !badgesOf(s, uid).includes(b);
    return withFeedback(null, () => badgeSend(s, "badge-give", { id: b.id, u: uid, on }), { done: on ? `Gave ${b.n}` : `Took ${b.n} back`, fail: "Not saved" });
  } })),
} });
// ---- Server settings → Badges: the list (own-list.js), and a page inside it for each: how it looks, who has it
// everyone who has a badge, those who are here first, by name; gone: they left the server
const badgeHas = (s, id) => [...(s.g.badgeOf || [])].filter(([, l]) => l.includes(id)).map(([uid]) => { const r = s.g.roster.get(uid); return { uid, name: dispName(s, uid, r && r.name), gone: !r || !!r.left }; }).sort((x, y) => x.gone - y.gone || nameOrder(x.name, y.name));
const badgeN = (n) => (!n ? "Nobody has it yet" : n === 1 ? "1 person has it" : `${n} people have it`);
const badgeStd = (e) => { if (oneEmoji(e)) return true; toast("Pick a standard emoji for a badge"); return false; }; // (one of the server's own would be a word on older apps)
const BADGE_PAGE = {
  id: "badges", many: "badges", icon: "medal", max: BADGE_MAX, add: "New badge", foot: "To make them and give them out you need Manage server.",
  none: "Make one for a winner, a helper, or everyone who was here from the start.", none2: "Nobody has made one for this server yet.",
  about: `They stand behind a name in messages and in the member list, the first ${BADGE_SHOW} of them; the profile card shows all, with their names. A badge is only a picture and gives no rights. Everyone here can see who has which.`,
  list: badgeList, may: (s) => iCan(s, P.MANAGE_SERVER), title: (b) => b.n, words: (s, b) => [b.n, b.e, ...badgeHas(s, b.id).map((x) => x.name)].join(" "), run: (s) => badgeEdit(s),
  row: (s, b) => {
    const may = BADGE_PAGE.may(s), has = badgeHas(s, b.id), open = () => srvGo("badges", b.id);
    const row = lsRow({ id: b.id, pic: mkEl("span", { class: "bdg-pic" }, b.e), title: b.n, badges: [ownState(s, BADGE_PAGE).fresh.has(b.id) && { text: "New", tone: "ok" }], sub: badgeN(has.length), acts: [badgeFaces(s, has)], run: open, go: true,
      menu: may ? () => [{ label: "Give it to…", icon: "user-plus", run: () => badgeGive(s, b) }, { label: "Edit", icon: "edit", run: open }, "-", { label: "Delete…", icon: "trash", danger: true, run: () => ownDelete(s, BADGE_PAGE, b) }] : null });
    row.querySelector(".ls-main").dataset.sub = b.id; // (the way back puts the focus on it again)
    return row;
  },
  remove: (s, b) => badgeSend(s, "badge", { id: b.id, n: "" }), gone: (s, b) => { const n = badgeHas(s, b.id).length; return !n ? "Nobody has it." : n === 1 ? "One person has it and loses it." : `${n} people have it and lose it.`; },
};
export const srvBadges = (s, el, id) => { const b = id && s.g.badges.get(id); if (b) badgePage(s, el, b); else ownPage(s, el, BADGE_PAGE); };
export const badgeTools = (s) => ownTools(s, BADGE_PAGE);
export function badgeSub(s, id) {
  const b = s.g.badges && s.g.badges.get(id);
  return b ? { label: b.n, icon: "medal", pic: () => { const e = mkEl("span", { class: "bdg-pic big" }, b.e); emojify(e); return e; }, lead: badgeN(badgeHas(s, id).length), tools: () => (BADGE_PAGE.may(s) && badgeHas(s, id).length ? [fmBtn({ label: "Give it to…", icon: "user-plus", primary: true, off: badgeFree(s, b).length ? "" : "Everyone here has it", run: () => { badgeGive(s, b); } })] : null) } : null;
}
// a few of the faces, and how many more
const badgeFaces = (s, has, max = 3) => has.length > 0 && mkEl("span", { class: "bdg-faces", "aria-hidden": "true" }, has.slice(0, max).map((x) => memberAvatar(x.name, x.uid, "avatar", s)), has.length > max && mkEl("span", { class: "bdg-n", text: "+" + (has.length - max) }));
// the page of one: its emoji and name are saved together, giving and taking back work at once. st.edit: {id, e, n}, only what I
// changed and didn't save yet; the rest is as it is now, also after someone else changed it
function badgePage(s, el, b) {
  const may = BADGE_PAGE.may(s), st = ownState(s, BADGE_PAGE), has = badgeHas(s, b.id), look = mkEl("div", { class: "own-look" });
  const d = st.edit && st.edit.id === b.id ? st.edit : (st.edit = { id: b.id }), now = () => s.g.badges.get(b.id) || b, face = () => d.e || now().e, word = () => (d.n === undefined ? now().n : clean(d.n, BADGE_NAME));
  const draw = () => { const marks = mkEl("span", { class: "bdg-marks" }, mkEl("span", { class: "bdg", text: face() })); look.replaceChildren(fmPreview(sampleMsg(s, has.length ? has[0].uid : s.me, (text) => text.append("Thank you, everyone."), marks), mkEl("span", { class: "bdg-card" }, "On their profile", badgeChip({ e: face(), n: word() || "Name" })))); };
  draw();
  const pic = may && fmEmoji({ label: "Emoji of the badge", title: "Badge", value: face(), set: (e) => { if (!badgeStd(e)) return false; d.e = oneEmoji(e); draw(); return true; } });
  const name = may && fmField({ aria: "Name of the badge", front: pic, value: d.n === undefined ? b.n : d.n, max: BADGE_NAME, placeholder: "Winner 2026", check: (v) => (clean(v, BADGE_NAME) ? "" : "Give it a name"), input: (v) => { d.n = v; draw(); } });
  const key = "badge-save:" + b.id, save = may && fmBtn({ label: "Save", primary: true, fbKey: key, fb: { busy: "Saving…", done: "Saved", fail: "Not saved" }, run: async () => {
    if (!name.ok()) return false;
    if (!s.g.badges.has(b.id)) { srvGo("badges", "", { sure: true }); toast("The badge was deleted meanwhile"); return false; } // (saving would make it again)
    const was = { ...d };
    await badgeSend(s, "badge", { id: b.id, e: face(), n: word() });
    for (const k of ["e", "n"]) if (d[k] === was[k]) delete d[k]; // (not what was typed since)
    setTimeout(() => { if (ownHere(s, BADGE_PAGE) && SD.sub === b.id) renderServerSettings(); }, 0);
    return true;
  } });
  // who has it
  const box = lsLong({ items: has, label: "Who has it", row: (x) => ({
    id: x.uid, pic: memberAvatar(x.name, x.uid, "avatar", s), title: x.name, sub: x.gone ? "Left the server" : "", tone: x.gone ? "dim" : "", run: x.gone ? null : (e) => openProfile(s, x.uid, x.name, e.currentTarget.closest(".ls-row")),
    acts: [may && { icon: "x", label: "Take it back", run: (e) => badgeTake(s, b, x, e.currentTarget) }],
  }), empty: () => (st.q.trim() ? { icon: "search", title: "Nobody found", text: "Try another name.", small: true } : { icon: "users", title: "Nobody has it yet", small: true, text: may ? "Give it to one person or to many at once." : "", act: may && { label: "Give it to…", icon: "user-plus", primary: true, run: () => { badgeGive(s, b); } } }) });
  const find = (v) => { st.q = v; const q = v.trim().toLowerCase(); box.items(q ? has.filter((x) => x.name.toLowerCase().includes(q)) : has); };
  if (st.q) find(st.q);
  el.append(...[
    fmGroup({ title: "How it looks", bare: !may }, name, look),
    fmGroup({ title: "Who has it", bare: true, foot: may ? "" : BADGE_PAGE.foot }, (has.length > 9 || st.q) && lsFind({ label: "Search who has it", value: st.q, input: find }), mkEl("div", { class: "bdg-who" }, box)),
    may && fmGroup({}, fmRow({ icon: "trash", tone: "danger", title: "Delete badge…", desc: BADGE_PAGE.gone(s, b), go: () => { ownDelete(s, BADGE_PAGE, b); } })),
    may && saveBar(save, { dirty: () => face() !== now().e || word() !== now().n, discard: () => { st.edit = null; fbReset(key); renderServerSettings(); } })].filter(Boolean));
}
async function badgeTake(s, b, x, btn) {
  const row = btn.closest(".ls-row"), at = [...row.parentNode.children].indexOf(row);
  row.classList.add("own-wait");
  if (!(await withFeedback(null, () => badgeSend(s, "badge-give", { id: b.id, u: x.uid, on: false }), { done: `Took it back from ${x.name}`, fail: "Not saved" }))) { row.classList.remove("own-wait"); return; }
  if (!ownHere(s, BADGE_PAGE)) return;
  renderServerSettings();
  const all = $("dlgServer").querySelectorAll(".bdg-who .ls-row"), next = all[Math.min(at, all.length - 1)], to = (next && next.querySelector(".ls-act")) || $("dlgServer").querySelector(".bdg-who .ls-empty button"); // (the keyboard goes on where it was)
  if (to) to.focus({ preventScroll: true });
}
// who could still get it
const badgeFree = (s, b) => personItems(s, { only: (r) => UID_RE.test(r.uid) && !badgesOf(s, r.uid).some((x) => x.id === b.id) });
const badgeGiveAll = (s, b, uids, bar) => sendManyIn(bar, s, uids, (u) => {
  if (!s.g.badges || !s.g.badges.has(b.id)) throw quietError("The badge was deleted meanwhile");
  return !badgesOf(s, u).some((x) => x.id === b.id) && badgeSend(s, "badge-give", { id: b.id, u, on: true });
}, { say: "Given to", fail: "Not given" });
async function badgeGive(s, b) {
  const bar = fmProgress({ label: "Giving it" });
  bar.hidden = true;
  const got = await pickBox({ id: "dlgBadgeGive", title: `Give ${b.n} to`, sub: "One person, or many at once.", pic: mkEl("span", { class: "bdg-pic" }, b.e), items: badgeFree(s, b), many: true, ok: "Give it", search: "Search members", empty: { icon: "search", title: "Nobody found", text: "Try another name.", small: true }, extra: bar,
    fb: { busy: "Giving it…", fail: "" }, run: async (uids) => (await badgeGiveAll(s, b, uids, bar)) && (uids.length === 1 ? `Given to ${dispName(s, uids[0])}` : `Given to ${uids.length} people`) });
  if (got && ownHere(s, BADGE_PAGE)) renderServerSettings();
}
// a new one: its emoji, its name, and who gets it straight away
function badgeEdit(s) {
  const bar = fmProgress({ label: "Giving it" }), id = rand(9);
  bar.hidden = true;
  const fb = { busy: "Creating…", fail: "Not created" };
  let made = "";
  const pic = fmEmoji({ label: "Emoji of the badge", title: "Badge", value: "🏆", set: badgeStd });
  const name = fmField({ label: "Emoji and name", front: pic, max: BADGE_NAME, placeholder: "Winner 2026", check: (v) => (clean(v, BADGE_NAME) ? "" : "Give it a name") });
  const who = fmChoose({ label: "Who gets it", many: true, value: [], add: "Add people", items: () => personItems(s, { only: (r) => UID_RE.test(r.uid) }) });
  const w = dialogBox({ id: "dlgBadge", title: "New badge", sub: "A small mark behind someone's name. It gives no rights.", icon: "medal", size: "md", focus: name.input,
    body: [name, fmLabel({ label: "Who gets it", optional: true }, who), bar],
    acts: [{ label: "Cancel", close: true }, { label: "Create badge", primary: true, fb, run: async () => {
      if (!name.ok()) return false;
      if (!made && ownFull(s, BADGE_PAGE)) throw Object.assign(quietError(ownFull(s, BADGE_PAGE)), { plain: true }); // (someone took the last place meanwhile)
      const b = { id, e: oneEmoji(pic.value), n: clean(name.value, BADGE_NAME) }, now = JSON.stringify(b);
      if (made !== now) await badgeSend(s, "badge", b); // (it is there already when giving it stopped half-way and this is the second try)
      made = now; fb.fail = ""; // (sendManyIn has words of its own)
      return (await badgeGiveAll(s, b, who.value, bar)) && "Created";
    } }] });
  w.done.then(() => { if (made && ownHere(s, BADGE_PAGE)) srvGo("badges", id); });
}
