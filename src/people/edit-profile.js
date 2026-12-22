import { clean } from "../shared/basics.js";
import { store } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { refusalText, saveBar, sendGov } from "../ui/save-bar.js";
import { canon, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { rosterSync } from "../server/rekey.js";
import { mkEl } from "../server/settings-dialog.js";
import { badgesOf } from "../server/badges.js";
import {
  ABOUT_MAX, normAbout, normColor, normImg, normProf, PROFILE_KEY, profileLocal, PRONOUNS_MAX, rosterOf,
} from "./profiles.js";
import { normBd, normTz, timeRows } from "./local-time.js";
import { normNs, nsRow } from "./name-style.js";
import { mayNick, NICK_MAX, nickOf, nickWhyMe } from "./nicknames.js";
import { cropImage, pickImage, profileCardEl, uploadImage } from "./pictures.js";
import { cur } from "../render/render.js";
import { renderMe } from "../render/members.js";
import { closeMenu } from "../ui/menus.js";
import { setName } from "../chat/flows.js";
import { cfDialog, prefs } from "../settings/prefs.js";
import { myStatus } from "../settings/status.js";
import { railOrder } from "../ui/server-folders.js";

// --- Edit profile: name, pronouns, about me, picture, banner or accent color, with a live preview.
// Saving posts a profile event to every server you're in (rosterSync).
// The form itself is profileEditor, shared by this dialog and Settings → Profile (inline).
export function editProfileDialog(here = null) { // here: a server, to open at its "only in this server" part
  closeMenu();
  const dlg = cfDialog("dlgProfileEdit");
  dlg.classList.add("pe-dlg");
  const ed = profileEditor({ ...(here && here.g ? { srv: here } : {}), onCancel: () => dlg.close(), onSaved: () => dlg.close() });
  dlg.append(mkEl("h3", { text: "Edit profile" }), mkEl("p", { class: "muted", text: "Everyone in your servers sees this (encrypted like your messages)." }), ed.el);
  dlg.showModal();
  const part = here && here.g && dlg.querySelector(".pe-server");
  if (part) { part.scrollIntoView({ block: "center" }); const f = part.querySelector("input:not([disabled]), button"); if (f) f.focus({ preventScroll: true }); } else ed.focus();
}
// opts: srv (the server for the "only in this server" part; default the open one), pickServer (a
// drop-down to switch that server, for the settings page), onSaved, onCancel, cancelText.
// Returns {el, focus}.
export function profileEditor({ srv, pickServer = false, onSaved = null, onCancel = null, cancelText = "Cancel" } = {}) {
  // start from what the server shows (another device of mine may have changed it), else this device's copy
  // ...but right after I saved, the server's copy lags until my profile event comes back: use what I just saved
  const s0 = srv !== undefined ? srv : cur(), r0 = s0 && rosterOf(s0, s0.me);
  const p = justSavedProfile && Date.now() - justSavedProfile.at < 5 * 60e3 ? profileLocal() : r0 && !r0.left ? normProf(r0, {}) : profileLocal();
  const d = { name: S.name, pr: p.pr, about: p.about, av: p.av, bn: p.bn, ac: p.ac, tz: p.tz, bd: p.bd, ns: p.ns };
  const preview = mkEl("div", { class: "pe-preview" });
  // (save bar) what was there when the form opened; the server part again when the settings page switches server
  const PK = ["name", "pr", "about", "av", "bn", "ac", "tz", "bd", "ns", "nick", "sav"], base = {};
  const rebase = (keys) => { for (const k of keys) base[k] = canon(d[k] == null ? null : d[k]); };
  let bar = null;
  const draw = () => {
    const sv = d.srv || s0;
    if (bar) bar.saveCheck();
    preview.textContent = "";
    preview.append(mkEl("div", { class: "pe-label", text: "Preview" }), profileCardEl(sv, { uid: sv ? sv.me : ID.uid, name: d.name || "you", nick: d.nick && d.nick !== d.name ? d.nick : "", pr: d.pr, about: d.about, tz: d.tz, bd: d.bd, ns: d.ns, badges: sv ? badgesOf(sv, sv.me) : [], av: d.sav || d.av, bn: d.bn, ac: d.ac, cs: prefs.custom, you: true, st: myStatus() }));
  };
  const name = mkEl("input", { value: d.name, maxLength: 30, placeholder: "Your name", "aria-label": "Display name", oninput: () => { d.name = clean(name.value, 30); draw(); } });
  const pr = mkEl("input", { value: d.pr, maxLength: PRONOUNS_MAX, placeholder: "they/them", "aria-label": "Pronouns", oninput: () => { d.pr = clean(pr.value, PRONOUNS_MAX); draw(); } });
  const count = mkEl("span", { class: "pe-count" });
  const about = mkEl("textarea", { rows: 4, maxLength: ABOUT_MAX, placeholder: "A little about you", "aria-label": "About me", oninput: () => { d.about = normAbout(about.value); count.textContent = `${about.value.length}/${ABOUT_MAX}`; draw(); } });
  about.value = d.about; count.textContent = `${d.about.length}/${ABOUT_MAX}`;
  const imgRow = (label, key, crop) => imgPicker(d, key, label, crop, draw);
  const col = mkEl("input", { type: "color", value: d.ac || "#b7791f", disabled: !d.ac, "aria-label": "Accent color", oninput: () => { d.ac = col.value; draw(); } });
  const noCol = mkEl("input", { type: "checkbox", checked: !d.ac, onchange: () => { d.ac = noCol.checked ? null : col.value; col.disabled = noCol.checked; draw(); } });
  const err = mkEl("p", { class: "acc-err", hidden: true });
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save", "data-fb": "profile-save" });
  // the "only in this server" part; the settings page can switch the server it is for
  const extrasBox = mkEl("div", { class: "pe-extras" });
  const fillExtras = (s) => {
    for (const k of ["srv", "sav", "savBlob"]) delete d[k];
    d.nick = "";
    extrasBox.textContent = "";
    const x = editProfileExtras(s, d, draw);
    if (x) extrasBox.append(x);
    rebase(["nick", "sav"]);
  };
  fillExtras(s0);
  rebase(PK);
  let pickRow = null;
  if (pickServer && s0 && S.servers.size > 1) {
    const sel = mkEl("select", { onchange: () => { fillExtras(S.servers.get(sel.value)); draw(); } });
    for (const id of railOrder()) { const sv = S.servers.get(id); if (sv && sv.g) sel.append(mkEl("option", { value: id, text: sv.name })); }
    sel.value = s0.id;
    pickRow = mkEl("label", { class: "srv-field pe-pick" }, mkEl("span", { text: "Server nickname and picture: which server" }), sel);
  }
  const form = mkEl("form", { class: "pe-form", noValidate: true },
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Display name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Pronouns" }), pr),
    imgRow("Profile picture", "av", { w: 256, h: 256, round: true, title: "Crop your profile picture" }),
    imgRow("Banner", "bn", { w: 600, h: 240, title: "Crop your banner" }),
    mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Banner color (without a banner image)" }), mkEl("div", { class: "row" }, col, mkEl("label", { class: "check" }, noCol, " Default"))),
    mkEl("label", { class: "srv-field" }, mkEl("span", {}, "About me ", count), about),
    nsRow(d, draw),
    ...timeRows(d, draw),
    pickRow,
    extrasBox,
    err,
    bar = saveBar(save, { before: onCancel && mkEl("button", { type: "button", class: "ghost", text: cancelText, onclick: onCancel }),
      dirty: () => PK.some((k) => canon(d[k] == null ? null : d[k]) !== base[k]) }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!d.name) { err.textContent = "Your name can't be empty."; err.hidden = false; return; }
    err.hidden = true;
    if (!(await withFeedback(save, () => saveProfile(d), { done: S.servers.size > 1 ? "Saved in all your servers" : "Saved", fail: "Not saved" }))) return;
    if (onSaved) setTimeout(onSaved, 700); // the check shows first (the settings page redraws, the dialog closes)
  };
  draw();
  return { el: mkEl("div", { class: "pe-grid" }, form, preview), focus: () => name.focus() };
}
// Upload… / Remove for one picture of a draft: d[key] becomes a blob: url (new), null (removed) or stays a ref
export function imgPicker(d, key, label, crop, draw) {
  const rm = mkEl("button", { type: "button", class: "ghost", text: "Remove", hidden: !d[key], onclick: () => { d[key] = null; rm.hidden = true; draw(); } });
  const up = mkEl("button", { type: "button", text: "Upload…", onclick: async () => {
    const f = await pickImage();
    if (!f) return;
    up.disabled = true;
    const blob = await cropImage(f, crop);
    up.disabled = false;
    if (!blob) return;
    d[key] = URL.createObjectURL(blob); d[key + "Blob"] = blob; rm.hidden = false; draw();
  } });
  return mkEl("div", { class: "srv-field" }, mkEl("span", { text: label }), mkEl("div", { class: "row" }, up, rm));
}
// the "only in this server" part of Edit profile: a picture of its own and a nickname
function editProfileExtras(s, d, draw) {
  if (!s || !s.g) return null;
  d.srv = s; d.sav = normImg(store.json("hive-sav-" + s.id, null)); d.nick = nickOf(s, s.me);
  const nw = nickWhyMe(s, s.me); // Change nickname off for my roles: the field stays, greyed, with the reason
  const nick = mkEl("input", { value: d.nick, maxLength: NICK_MAX, placeholder: d.name || "nickname", "aria-label": "Nickname in " + s.name, disabled: !!nw, title: nw ? refusalText(nw) : "", oninput: () => { d.nick = clean(nick.value, NICK_MAX); draw(); } });
  return mkEl("div", { class: "pe-server" },
    mkEl("h4", { text: "Only in " + s.name }),
    mkEl("p", { class: "muted small", text: "Shown instead of your name and picture in this server." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Nickname" }), nick),
    nw && mkEl("p", { class: "muted small", "data-nick-why": "", text: refusalText(nw).replace(/^./, (c) => c.toUpperCase()) + "." }),
    imgPicker(d, "sav", "Server picture", { w: 256, h: 256, round: true, title: "Crop your picture for " + s.name }, draw));
}
let justSavedProfile = null; // {at}: the editor shows this device's saved copy for a while after Save
// uploads new pictures (a blob: url in d means "new"), stores the profile and syncs every server
export async function saveProfile(d) {
  const s = cur() || [...S.servers.values()][0] || null;
  const up = async (key) => {
    if (typeof d[key] !== "string") return d[key] || null;
    if (!s) throw new Error("Join or create a server first: pictures are stored with your servers.");
    return uploadImage(s, new Uint8Array(await d[key + "Blob"].arrayBuffer()), true);
  };
  const av = await up("av"), bn = await up("bn");
  store.set(PROFILE_KEY, JSON.stringify({ about: normAbout(d.about), pr: clean(d.pr, PRONOUNS_MAX), av, bn, ac: normColor(d.ac), tz: normTz(d.tz), bd: normBd(d.bd), ns: normNs(d.ns) }));
  justSavedProfile = { at: Date.now() };
  await saveProfileExtras(d);
  if (d.name && d.name !== S.name) setName(d.name); // re-syncs every server too
  else for (const sv of S.servers.values()) { sv.rosterTry = null; rosterSync(sv); }
  renderMe();
}
async function saveProfileExtras(d) {
  const s = d.srv;
  if (!s || !S.servers.has(s.id)) return;
  let sav = d.sav || null;
  if (typeof sav === "string") sav = await uploadImage(s, new Uint8Array(await d.savBlob.arrayBuffer()), true);
  if (sav) store.set("hive-sav-" + s.id, JSON.stringify(sav)); else store.del("hive-sav-" + s.id);
  if ((d.nick || "") !== nickOf(s, s.me) && mayNick(s, s.me)) await sendGov(s, { k: "nick", uid: s.me, nick: d.nick || "" });
}
