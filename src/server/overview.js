import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { initials, toast } from "../core/helpers.js";
import { fbReset } from "../ui/feedback.js";
import { saveBar, saveHolds, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmCopy, fmField, fmGroup, fmLive, fmMore, fmPicture, fmPoints, fmRow, fmText } from "../kit/form.js";
import { iCan, isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { claimable, claimFlow, claimOpensAt, isCreator, mayClaim } from "./legacy-claim.js";
import { locked, PROT, protAvailable } from "../protected/keys.js";
import { keyless, keyMembers, protectServer, rotateKey } from "../protected/wraps.js";
import {
  closeServerSettings, fmtDate, memberAvatar, refreshServerSettings, renderServerSettings, rosterAll, safetyNumber, SD,
  uidTag,
} from "./settings-dialog.js";
import { deleteServerFlow, transferFlow } from "./members.js";
import { createFlow } from "./new-server.js";
import { dispName } from "../people/profiles.js";
import { paintImg, uploadImage } from "../people/pictures.js";
import { cropImage, pickImage } from "../people/crop.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { confirmBox } from "../ui/dialogs.js";
import { leaveFlow } from "../chat/flows.js";

// ---------- Server settings → Overview ----------
// The server's card as people see it, live while its name and description are typed, and its pictures, which are changed by
// clicking them. Then who owns it, whether it is protected, how I look in it, and last what can't be taken back. Name,
// description and pictures are saved together by the save bar; without Manage server there is the card and nothing to fill in.
const OV_NAME = 60, OV_DESC = 1000, OV_PICS = ["icon", "banner"];
const OV_CROP = { icon: { w: 256, h: 256, title: "Crop the server icon" }, banner: { w: 600, h: 240, title: "Crop the server banner" } };

// what I changed and haven't saved: {s, name, desc, icon, banner}, only the ones I touched. It outlives redraws and a refused
// save. A picture is an image ref, a blob: url (picked just now; its bytes in iconBlob, bannerBlob) or null for none
const ovDraft = (s) => (SD.pic && SD.pic.s === s ? SD.pic : (SD.pic = { s }));
const ovPic = (s, d, k) => (k in d ? d[k] : s.g.profile[k] || null);
const ovDirty = (s, d) => (d.name !== undefined && clean(d.name, OV_NAME) !== s.name) || (d.desc !== undefined && d.desc.trim() !== (s.g.profile.desc || ""))
  || OV_PICS.some((k) => k in d && (typeof d[k] === "string" || canon(d[k]) !== canon(s.g.profile[k] || null)));
async function ovSave(s, d) {
  const now = { ...d }, name = now.name === undefined ? s.name : clean(now.name, OV_NAME), ev = {}; // (what is changed while this is on its way waits for the next Save)
  if (name && name !== s.name) await sendGov(s, { k: "rename-server", name });
  if (now.desc !== undefined && now.desc.trim() !== (s.g.profile.desc || "")) ev.desc = now.desc.trim().slice(0, OV_DESC);
  for (const k of OV_PICS) {
    if (!(k in now)) continue;
    // (uploaded, encrypted with the server's key, only now; when what comes after it is refused it isn't uploaded again)
    if (typeof now[k] === "string") { const url = now[k]; now[k] = await uploadImage(s, new Uint8Array(await now[k + "Blob"].arrayBuffer()), false); if (d[k] === url) d[k] = now[k]; }
    if (canon(now[k]) !== canon(s.g.profile[k] || null)) ev[k] = now[k];
  }
  if (Object.keys(ev).length) await sendGov(s, { k: "server-profile", ...ev });
  for (const k of Object.keys(now)) if (k !== "s" && d[k] === now[k]) delete d[k];
}

export const srvPeople = (s, made = true) => {
  const n = rosterAll(s).length, on = s.members.filter((m) => m.st !== "invisible").length;
  return [n === 1 ? "1 member" : `${n} members`, on > 1 && `${on} online`, made && s.g.createdAt && `made on ${fmtDate(s.g.createdAt)}`].filter(Boolean).map((x) => x.replace(/ /g, "\u00a0")).join(" · "); // (a line breaks between them, not in a date)
};
// the card. d, edit: Overview's: what was changed, and its pictures can be clicked; changed(): one was. over: a line above the
// name, for the welcome screen, where the description comes further down. → .say() after something was typed
export function srvHero(s, { d = {}, edit = false, changed, over = "" } = {}) {
  const name = mkEl("b", { class: "srv-hero-n" }), about = mkEl("p", { class: "srv-hero-d" }), top = mkEl("div", { class: "srv-hero-top" }), face = mkEl("div", { class: "srv-hero-i" });
  const picture = (k, label) => {
    const now = ovPic(s, d, k), icons = k === "icon";
    const make = () => { const el = mkEl("span", { class: icons || now ? "" : "srv-hero-none" }, icons ? initials(clean(d.name, OV_NAME) || s.name) : now ? "" : [icon("image"), " Add a banner"]); paintImg(el, s, now); return el; };
    return edit ? fmPicture({ label, shape: icons ? "square" : "wide", bare: true, on: !!now, make, pick: () => pick(k), clear: () => { d[k] = null; draw(k); changed(); } }) : now || icons ? make() : null;
  };
  const draw = (k) => { const box = k === "icon" ? face : top, el = picture(k, k === "icon" ? "Icon" : "Banner"), had = box.contains(document.activeElement); box.replaceChildren(...(el ? [el] : [])); if (k === "banner") hero.classList.toggle("flat", !el); if (had && edit) el.focus(); };
  const pick = async (k) => {
    const f = await pickImage(), blob = f && await cropImage(f, OV_CROP[k]);
    if (!blob) return;
    d[k] = URL.createObjectURL(blob); d[k + "Blob"] = blob;
    if (hero.isConnected) { draw(k); changed(); } else if (SD.s === s && SD.tab === "overview") renderServerSettings(); // (drawn again while the picture was being cropped)
  };
  const hero = mkEl("div", { class: "srv-hero" }, top, mkEl("div", { class: "srv-hero-in" }, face, mkEl("div", { class: "srv-hero-t" }, over && mkEl("span", {}, over), name, mkEl("span", {}, srvPeople(s, !over))), !over && about));
  hero.say = () => {
    name.textContent = clean(d.name === undefined ? s.name : d.name, OV_NAME) || s.name;
    about.textContent = (d.desc === undefined ? s.g.profile.desc || "" : d.desc).trim();
    about.hidden = !about.textContent;
    if (!ovPic(s, d, "icon")) draw("icon"); // (its letters come from the name)
    emojify(hero);
  };
  for (const k of OV_PICS) draw(k);
  hero.say();
  return hero;
}

export function srvOverview(s, el) {
  const g = s.g, edit = iCan(s, P.MANAGE_SERVER), d = ovDraft(s);
  let bar = null;
  const changed = () => { if (bar) bar.saveCheck(); };
  const card = srvHero(s, { d, edit, changed });
  if (!edit) el.append(fmGroup({}, card));
  else {
    const name = fmField({ label: "Name", value: d.name === undefined ? s.name : d.name, max: OV_NAME, count: true, check: (v) => (clean(v, OV_NAME) ? "" : "A server needs a name"), input: (v) => { d.name = v; card.say(); } });
    const about = fmField({ label: "Description", optional: true, value: d.desc === undefined ? g.profile.desc || "" : d.desc, rows: 3, max: OV_DESC, count: true, placeholder: "What is this server about?", hint: "People see it on the welcome screen, and on an invite link in a chat.", input: (v) => { d.desc = v; card.say(); } });
    el.append(fmGroup({}, card, name, about));
    const key = "srv-overview-save:" + s.id, save = fmBtn({ label: "Save", primary: true, fbKey: key, fb: { done: "Saved", fail: "Not saved" }, run: () => {
      if (!name.ok()) return null;
      return ovSave(s, d).then(() => { if (SD.s === s) setTimeout(refreshServerSettings, 0); });
    } });
    bar = saveBar(save, { dirty: () => ovDirty(s, d), discard: () => { SD.pic = null; fbReset(key); renderServerSettings(); } });
  }
  el.append(...[ovOwner(s), ovProtection(s), ovMe(s), ovCopy(s), ovEnd(s), bar].filter(Boolean));
}

const ovFace = (s, name, uid) => { const a = memberAvatar(name, uid, "avatar", s); a.setAttribute("aria-hidden", "true"); return a; }; // (its letter isn't read out as part of the row)

// ---- who owns it
function ovOwner(s) {
  const g = s.g;
  if (!g.secured) {
    const now = mayClaim(s), who = claimable(s) && (now ? (isCreator(s) ? "You made it, so you can claim it. " : "Its creator didn't claim it within 14 days, so anyone in it may now. ") : `The person who made it can claim it now, anyone else from ${fmtDate(claimOpensAt(s))}. `);
    return fmGroup({ title: "Ownership" }, fmRow({ icon: "crown", title: "Nobody owns this server yet", desc: `${who || ""}${who ? "Until then" : "Until someone claims it,"} anyone with the invite link can change anything.`, more: "It was made with an older Hive. Once it has an owner, only signed changes from people with the right permissions count.", ctl: now && fmBtn({ label: "Claim it…", primary: true, run: () => { claimFlow(s); } }) }));
  }
  const name = nameOf(s, g.owner), mine = isOwner(s);
  return fmGroup({ title: "Ownership" },
    fmRow({ pic: ovFace(s, name, g.owner), title: [name, " ", mkEl("span", { class: "uid", text: uidTag(g.owner) })], desc: mine ? "You own this server" : "Owner of this server",
      more: `The owner can do everything here, and only the owner can protect, transfer or delete the server. ${g.v2 ? "It was made with an owner" : "It has an owner since someone claimed it"}: only signed changes from people with the right permissions count.` }),
    mine && fmRow({ icon: "crown", title: "Transfer ownership…", desc: "Someone else gets full control. You can't take it back yourself.", off: rosterAll(s).length < 2 && "Nobody else is in this server yet", go: (e) => { transferFlow(s, e.currentTarget); } }));
}

// ---- protected or not, and the way there
const OV_PROT = [
  { icon: "user-x", title: "Kicks and bans are real", text: "The server gets a new key that the removed person doesn't get. They can't read anything new, and the database refuses what they post." },
  { icon: "link", title: "Invites that end", text: "People join with invites that expire, have a limit and can be revoked." },
  { icon: "eye", title: "What was read stays read", text: "What someone already read before they were removed, they keep." },
];
const ovProtection = (s) => fmLive((again) => {
  const g = s.g, group = (...rows) => fmGroup({ title: "Protection" }, ...rows), names = (l) => l.slice(0, 20).join(", ") + (l.length > 20 ? ` and ${l.length - 20} more` : "");
  const old = keyless(s).map((r) => r.name), older = old.length > 0 && fmRow({ icon: "download", title: "On an older Hive", desc: `${names(old)}. They get the key once they update.` });
  if (g.prot) {
    const ownerKey = isOwner(s) && !!s.ks.o, mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER), stuck = locked(s);
    const waiting = [...keyMembers(s).keys()].filter((u) => u !== s.me && (g.access.get(u) ?? -1) < g.epoch).map((u) => nameOf(s, u));
    return group(
      fmRow({ icon: "shield", title: "This server is protected", badge: { text: `Key version ${g.epoch}`, tone: "ok" }, desc: "Kicks and bans are real, and invites can end or be revoked." }),
      stuck && fmRow({ icon: "lock", title: "This device doesn't have the current key", desc: `Someone in the server gives it to you as soon as they are online.${ownerKey ? " If nobody does, you can still reset it." : ""}` }),
      waiting.length > 0 && fmRow({ icon: "hourglass", title: "Waiting for the current key", desc: `${names(waiting)}. Anyone online gives it to them.` }), older,
      (stuck ? ownerKey : mod) && ovReset(s, stuck),
      fmMore({ label: "What that means", icon: "info" }, fmPoints(OV_PROT)));
  }
  if (PROT.sql === false) return group(fmRow({ icon: "database", title: "Server setup needed", desc: "Protected servers (invites that expire, real kicks and bans) need setup-servers.sql in this Hive's database." }));
  // (asked when the page opens; when that fails, only once more when someone says so: SD.own.lost)
  const mine = g.secured && isOwner(s), own = SD.own && SD.own.page === "overview" ? SD.own : (SD.own = { page: "overview", lost: false });
  const ask = () => protAvailable().then(() => { own.lost = PROT.sql == null; if (SD.own === own) again(); return false; }); // (else another page is open by now)
  if (PROT.sql == null && !own.lost) ask();
  return group(
    fmRow({ icon: "shield", title: "Not protected", desc: `The invite link is the key: anyone who ever had it can read everything.${!g.secured ? " Claim the server first, then its owner can protect it." : mine ? "" : " Only the owner can protect the server."}`,
      more: "Kicks and bans only work on honest apps, and the link can't expire or be revoked.",
      ctl: mine && fmBtn({ label: "Protect it…", primary: true, off: PROT.sql !== true && (own.lost ? "Hive can't reach its database" : "One moment: asking this Hive's database"), run: () => { protectServer(s); } }) }),
    mine && own.lost && fmRow({ icon: "alert", tone: "warn", title: "Hive can't reach its database", desc: "Check your connection, then try again.", ctl: fmBtn({ label: "Try again", fb: { busy: "Trying…" }, run: ask }) }),
    mine && older,
    fmMore({ label: "What protecting it changes", icon: "info" }, fmPoints([{ icon: "key", title: "A new key", text: "Only people who are in the server now get it. Old links stop letting new people in." }, ...OV_PROT])));
});
// a new key for everyone in it. force: the owner without the current one (nobody gives it to them; a moderator may have
// changed it and kept it to themselves): the owner's token still lets them make a new one
const ovReset = (s, force) => fmRow({ icon: "key", title: force ? "Reset server key anyway…" : "Reset server key…", desc: force ? "Everyone gets a new one from you." : "Everyone in the server gets a new one. Useful after a lost device, or after taking a moderator role away.", go: async () => {
  let n = 0;
  if (await confirmBox({ title: "Reset the server key?", ok: "Reset key", text: force
    ? "Only if nobody gives you the current key: a moderator may have changed it and kept it to themselves. Everyone in the server gets a new key from you. What was posted with the key you don't have stays unreadable to you, and people who join later can't read back past this point. Then check who has moderator roles."
    : "Everyone in the server gets a new key; anyone who still has the old one (someone you removed, a device you lost) can't read or post anything new. Useful after taking moderator roles away, too.",
    run: async () => { n = await rotateKey(s, force); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } })) toast(`New server key (version ${s.g.epoch}) for ${n} ${n === 1 ? "person" : "people"}`);
  if (SD.s === s) renderServerSettings();
} });

// ---- how I look here, and what others can check me by
const ovMe = (s) => fmGroup({ title: "You in this server" },
  fmRow({ pic: ovFace(s, dispName(s, s.me, S.name || "you"), s.me), title: "Nickname and picture…", desc: [dispName(s, s.me, S.name || "you"), " ", mkEl("span", { class: "uid", text: uidTag(s.me) })], go: () => { editProfileDialog(s); } }),
  fmMore({ label: "Your safety number", icon: "shield" }, fmText("Everything you send is signed with a key that lives in this browser. Whoever compares this number with the one on your profile, in person or on a call, knows that it is you.", "muted"), fmCopy({ value: safetyNumber(s.me), say: "Safety number copied" })));

// ---- another one like it (copy-layout.js)
const ovCopy = (s) => (s.g.secured && !locked(s) ? fmGroup({}, fmRow({ icon: "copy", title: "New server like this one…", desc: "The same channels, roles and settings. No messages and no members.", go: async () => { if (saveHolds($("dlgServer"))) return; const at = S.current; await createFlow(s); if (S.current !== at) closeServerSettings(); } })) : null);

// ---- what can't be taken back
const ovEnd = (s) => fmGroup({ title: "Leave or delete" },
  fmRow({ icon: "logout", tone: "danger", title: "Leave server…", desc: isOwner(s) ? "You stay its owner. Make someone else the owner first if they should run it." : `You can only come back with ${s.g.prot ? "an invite" : "the invite link"}.`, go: async () => { await leaveFlow(s); if (SD.s === s && !S.servers.has(s.id)) closeServerSettings(); } }),
  isOwner(s) && fmRow({ icon: "trash", tone: "danger", title: "Delete server…", desc: "It disappears for everyone in it.", go: () => { deleteServerFlow(s); } }));
