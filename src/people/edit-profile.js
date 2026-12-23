import { clean } from "../shared/basics.js";
import { colorFor, isTouch, store } from "../core/helpers.js";
import { refusalText, sendGov } from "../ui/save-bar.js";
import { canon, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { fmColor, fmField, fmGroup, fmLabel, fmLive, fmPicture } from "../kit/form.js";
import { lsTabs } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { dialogBox } from "../kit/dialog.js";
import { rosterToAll } from "../server/rekey.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { badgesOf } from "../server/badges.js";
import {
  ABOUT_MAX, myCopy, mySaid, normAbout, normImg, normProf, PROF_KEYS, profileKeep, profileLocal, PRONOUNS_MAX, sameProf,
} from "./profiles.js";
import { timePart } from "./local-time.js";
import { nsPart } from "./name-style.js";
import { mayNick, NICK_MAX, nickOf, nickWhyMe } from "./nicknames.js";
import { paintImg, profileCardEl, uploadImage } from "./pictures.js";
import { cropImage, pickImage } from "./crop.js";
import { cur, serverPic } from "../render/render.js";
import { renderMe } from "../render/members.js";
import { setName } from "../chat/flows.js";
import { prefs } from "../settings/prefs.js";
import { myStatus } from "../settings/status.js";
import { railOrder } from "../ui/server-folders.js";
import { dmTitle, groupAvatarEl, peerAvatarEl } from "../dm/names.js";

// ---------- Edit profile ----------
// One form in two places: the window (editProfileDialog) and Settings → Profile (settings/tab-account.js). In cards what can
// be changed, beside it (on a phone above it) the card as people will see it, live. Everything is a draft until Save; the
// nickname and picture for one server are a draft for each server that was looked at, and all saved together.
// Saving posts a profile event to every server you're in (rosterSync).
export const PF_COLORS = [["#d6455d", "Red"], ["#d9702b", "Orange"], ["#c99a1b", "Honey"], ["#3f9d57", "Green"], ["#3b7dd8", "Blue"], ["#8a5cd6", "Purple"], ["#c9479b", "Pink"]];
export function editProfileDialog(here = null) { // here: a server, to open at the part for that one
  closeMenu();
  let w = null;
  const ed = profileEditor({ srv: here && here.g ? here : null, changed: () => { if (w && !ed.dirty()) w.clean(); } });
  w = dialogBox({ id: "dlgProfileEdit", size: "lg", cls: "pf-box", title: "Edit profile", icon: "smile", sub: "How everyone in your servers sees you. Encrypted, like your messages.", guard: true, body: ed.el, focus: isTouch || (here && here.g) ? "none" : ed.name,
    acts: [{ label: "Cancel", close: true }, { label: "Save", primary: true, fb: ed.fb, run: () => (ed.ok() ? ed.save().then(() => true) : false) }] });
  if (here && here.g) ed.toServer();
}
// where I can have a name and a picture of its own: a server, or the group or direct messages that are open
const pfPlace = (s) => (s.dm && s.dm.kind === "dm" ? { name: dmTitle(s), at: "with " + dmTitle(s), kind: "conversation", pic: () => peerAvatarEl(s.dm.uid) }
  : { name: s.name, at: "in " + s.name, kind: s.dm ? "group" : "server", pic: () => (s.dm ? groupAvatarEl(s) : serverPic(s, "avatar sm")) });
// srv: the server whose part is open to begin with (else the open one). changed(): after every change
// → {el, name: the first field, ok(): can it be saved (it says why not), save(), dirty(), toServer(), fb: withFeedback's words}
export function profileEditor({ srv = null, changed = null } = {}) {
  const servers = railOrder().map((id) => S.servers.get(id)).filter((s) => s && s.g && !s.dm), here = srv || cur();
  if (here && here.dm && here.g) servers.unshift(here); // (groups and direct messages aren't among the servers: the open one is)
  let one = servers.includes(here) ? here : servers[0] || null, view = srv ? "one" : "all";
  // start from what the server shows (another device of mine may have changed it), else this device's copy
  // ...which is the same by now: this device's copy follows the newest that any server says (rosterLearn in server/rekey.js)
  const any = cur() || [...S.servers.values()][0] || null, p = profileLocal();
  const d = { name: S.name, pr: p.pr, about: p.about, av: p.av, bn: p.bn, ac: p.ac, tz: p.tz, bd: p.bd, ns: p.ns };
  const state = () => canon(["name", "pr", "about", "av", "bn", "ac", "tz", "bd", "ns"].map((k) => (d[k] == null ? null : d[k])));
  let base = state(); // what is saved
  const per = new Map(), sig = (x) => canon([x.nick, x.sav || null]); // server id → {srv, nick, sav, savBlob, was}
  const mine = (s) => { let x = per.get(s.id); if (!x) { x = { srv: s, nick: nickOf(s, s.me), sav: normImg(store.json("hive-sav-" + s.id, null)) }; x.was = sig(x); per.set(s.id, x); } return x; };
  const dirty = () => state() !== base || [...per.values()].some((x) => sig(x) !== x.was);

  // saved is what was there at Save: what is typed or picked meanwhile is a change again
  const save = async () => {
    const all = state(), own = [...per.values()].filter((x) => sig(x) !== x.was), sent = own.map((x) => ({ ...x }));
    await saveProfile({ ...d, per: sent });
    base = all; own.forEach((x, i) => { x.was = sig(sent[i]); });
  };

  // the card, for everyone or in that one server: it follows what is being changed
  const form = mkEl("div", { class: "pf-form" }), memo = mkEl("input", { type: "hidden" }), card = mkEl("div", { class: "pf-card", inert: true }), live = mkEl("div", { class: "pf-live", role: "group", "aria-label": "How people see you" }, card);
  const draw = () => {
    const x = view === "one" && one ? mine(one) : null, sv = x ? x.srv : any;
    card.replaceChildren(profileCardEl(sv, { uid: sv ? sv.me : ID.uid, name: shown(), nick: x && x.nick && x.nick !== d.name ? x.nick : "", pr: d.pr, about: d.about, tz: d.tz, bd: d.bd, ns: d.ns,
      badges: x ? badgesOf(sv, sv.me) : [], av: (x && x.sav) || d.av, bn: d.bn, ac: d.ac, cs: prefs.custom, you: true, st: myStatus() }));
    form.style.setProperty("--pf-bn", d.ac || colorFor(ID.uid || S.name || "?")); // (the banner's small picture)
    memo.value = dirty() ? "changed" : "";
    if (changed) changed();
  };
  let tabs = null, tabsOf = null; // (they stay what they are while the view changes: one of them has the focus then)
  const see = (v) => {
    view = v;
    if (one !== tabsOf) { tabsOf = one; tabs = lsTabs({ look: "seg", label: "How people see you", on: v, set: (id) => see(id), tabs: [{ id: "all", label: "Everywhere" }, { id: "one", label: pfPlace(one).name }] }); live.replaceChildren(tabs, card); }
    else if (tabs) tabs.pick(v);
    draw();
  };

  const noPic = !any && "Join or create a server first: pictures are stored with your servers.", shown = () => d.name || "you";
  const picture = (x, key, o) => fmLive((again) => (faces[key] = again, fmPicture({ ...o, on: !!x[key], off: noPic, make: () => { const el = o.empty(); paintImg(el, any, x[key]); return el; },
    pick: async () => { const f = await pickImage(), blob = f && (await cropImage(f, o.crop)); if (!blob) return; x[key] = URL.createObjectURL(blob); x[key + "Blob"] = blob; again(); if (key === "av") redrawFaces(); draw(); },
    clear: () => { x[key] = null; again(); if (key === "av") redrawFaces(); draw(); } })));
  // my initials, or my usual picture where a server has none of its own: drawn again with another name or picture
  const faces = {}, face = () => memberAvatar(shown(), ID.uid, "avatar", null), redrawFaces = () => { for (const k of ["av", "sav"]) if (faces[k]) faces[k](); };
  d.was = { ...d }; // what the form begins with: only what is touched from here on was changed here (saveProfile)
  const styled = nsPart(d, draw);
  const name = fmField({ label: "Display name", value: d.name, max: 30, input: (v) => { d.name = clean(v, 30); styled.named(); draw(); }, set: () => redrawFaces(), check: (v) => (clean(v, 30) ? "" : "Your name can't be empty.") });
  const pr = fmField({ label: "Pronouns", optional: true, value: d.pr, max: PRONOUNS_MAX, placeholder: "they/them", input: (v) => { d.pr = clean(v, PRONOUNS_MAX); draw(); } });
  const about = fmField({ label: "About me", rows: 4, value: d.about, max: ABOUT_MAX, count: true, placeholder: "A little about you", input: (v) => { d.about = normAbout(v); draw(); } });
  const bnCol = fmLive((again) => fmColor({ title: "Banner colour", desc: d.bn ? "Your picture covers it." : "For a banner without a picture.", palette: PF_COLORS, def: "The colour Hive gave you", value: d.ac, live: (c) => { d.ac = c; draw(); }, set: () => again() }));
  const banner = picture(d, "bn", { label: "Banner", hint: "The wide picture on top of your card.", shape: "wide", crop: { w: 600, h: 240, title: "Your banner" }, empty: () => mkEl("div", { class: "pf-banner" }) });
  const list = servers.map((s) => ({ value: s.id, label: pfPlace(s).name, pic: pfPlace(s).pic, sub: nickOf(s, s.me) ? `You are ${nickOf(s, s.me)} here` : store.get("hive-sav-" + s.id) ? "A picture of its own" : "" }));
  let nick = null;
  const onePart = one && fmLive((again) => {
    const x = mine(one), nw = nickWhyMe(one, one.me); // Change nickname off for my roles: the field stays, greyed, with the reason
    const why = nw && refusalText(nw).replace(/^./, (c) => c.toUpperCase()) + ".";
    nick = fmField({ label: "Nickname", optional: true, value: x.nick, max: NICK_MAX, placeholder: d.name || "nickname", off: why || "", hint: why || "", input: (v) => { x.nick = clean(v, NICK_MAX); draw(); } });
    if (why) nick.querySelector(".fm-hint").dataset.nickWhy = "";
    const many = servers.length > 1, which = servers[0].dm ? "Where" : "Server"; // (a conversation stands on top, if there is one)
    return fmGroup({ title: !many ? "Only " + pfPlace(one).at : servers[0].dm ? "Only in one place" : "Only in one server", desc: "Shown there instead of your name and picture.", cls: "pf-one" },
      many && fmLabel({ label: which }, fmChoose({ label: which, items: list, value: one.id, set: (id) => { one = S.servers.get(id) || one; again(); see("one"); } })),
      nick, picture(x, "sav", { label: "Picture", hint: `For this ${pfPlace(one).kind} only.`, crop: { w: 256, h: 256, round: true, title: "Your picture, only " + pfPlace(one).at }, empty: () => { const el = face(); paintImg(el, any, d.av); return el; } }));
  });
  form.append(
    fmGroup({ title: "Name" }, name, pr, styled),
    fmGroup({ title: "Pictures", desc: noPic || "" }, picture(d, "av", { label: "Profile picture", hint: "Shown beside everything you write.", crop: { w: 256, h: 256, round: true, title: "Your profile picture" }, empty: face }), banner, bnCol),
    fmGroup({ title: "About you", desc: "Only what you fill in is shown." }, about, ...timePart(d, draw)), ...[onePart].filter(Boolean), memo);
  // what is being changed is what the card shows
  form.addEventListener("focusin", (e) => { const v = onePart && e.target.closest(".pf-one") ? "one" : "all"; if (one && v !== view) see(v); });
  see(view);
  return {
    el: mkEl("div", { class: "pf" }, form, live), name: name.input, dirty, ok: () => name.ok(),
    save, fb: { done: S.servers.size > 1 ? "Saved in all your servers" : "Saved", fail: "Not saved" },
    toServer: () => { const g = form.querySelector(".pf-one"); if (!g) return; g.scrollIntoView({ block: "center" }); if (nick && !isTouch) (nick.input.disabled ? g.querySelector("button:not([disabled])") || g : nick.input).focus({ preventScroll: true }); },
  };
}
// Upload… / Remove for one picture of a draft: d[key] becomes a blob: url (new), null (removed) or stays a ref
function imgPicker(d, key, label, crop, draw) {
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
const picsUp = new WeakMap(); // a new picture (its blob) → where it is once it was sent: saving again doesn't send it again
// uploads new pictures (a blob: url in d means "new"), stores the profile and syncs every server. d.per: the nickname and
// picture of each server that has other ones now. d.was: what the form began with. What wasn't touched in it stays as it is by
// now: another device of mine may have changed that while the form was open.
export async function saveProfile(d) {
  const s = cur() || [...S.servers.values()][0] || null, per = (d.per || []).filter((x) => S.servers.has(x.srv.id));
  const up = async (x, key, srv) => {
    if (typeof x[key] !== "string") return x[key] || null;
    if (!srv) throw new Error("Join or create a server first: pictures are stored with your servers.");
    const b = x[key + "Blob"];
    if (!picsUp.has(b)) picsUp.set(b, await uploadImage(srv, new Uint8Array(await b.arrayBuffer()), true));
    return picsUp.get(b);
  };
  const av = await up(d, "av", s), bn = await up(d, "bn", s), own = [];
  for (const x of per) own.push(await up(x, "sav", x.srv));
  const now = { ...profileLocal(), name: S.name }, next = { ...normProf({ ...d, av, bn }, {}), name: d.name || S.name }, me = myCopy();
  if (d.was) for (const k of ["name", ...PROF_KEYS]) if (canon(d[k] ?? null) === canon(d.was[k] ?? null)) next[k] = now[k];
  // Save says it all again, to every server. Only not what nobody typed and no server has told this device yet: a new device
  // would put the account's username and an empty profile over mine
  const say = (x, same) => !same || x.at || x.own, name = say(me.n, next.name === now.name), prof = say(me.p, sameProf(next, now));
  const pics = per.filter((x, i) => canon(own[i]) !== canon(normImg(store.json("hive-sav-" + x.srv.id, null)))).map((x) => x.srv.id);
  if (prof) profileKeep(next);
  per.forEach((x, i) => { if (own[i]) store.set("hive-sav-" + x.srv.id, JSON.stringify(own[i])); else store.del("hive-sav-" + x.srv.id); });
  mySaid(prof ? ["p"] : [], pics);
  if (d.was) for (const k of ["name", ...PROF_KEYS]) d.was[k] = d[k]; // (the form may stay open: from here on it began with this)
  if (name && next.name) setName(next.name); else rosterToAll();
  renderMe();
  for (const { srv, nick } of per) if ((nick || "") !== nickOf(srv, srv.me) && mayNick(srv, srv.me)) await sendGov(srv, { k: "nick", uid: srv.me, nick: nick || "" });
}
