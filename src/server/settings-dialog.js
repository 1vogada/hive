import { clean, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { colorFor, initials, secretFrom, unb64u } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { iCan, isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { claimable, claimFlow, claimOpensAt, isCreator, mayClaim } from "./legacy-claim.js";
import { inviteFrom } from "../protected/invites.js";
import { inviteAsk } from "../protected/joins.js";
import { inviteTools, joinsWaiting, protCard, srvInvites } from "../protected/server-settings.js";
import { srvWelcome } from "./welcome.js";
import { roleTools, srvRoles } from "./roles.js";
import { roleHead } from "./role-page.js";
import { deleteServerFlow, memberTools, srvMembers, transferFlow } from "./members.js";
import { banTools, srvBans } from "./moderation.js";
import { srvAudit } from "./audit.js";
import { fmtEnd } from "./ends.js";
import { srvCommands } from "./commands.js";
import { srvBadges } from "./badges.js";
import { mayPanic, srvPanic } from "./panic.js";
import { srvBots } from "../bots/settings-page.js";
import { baCount, baShow, srvApprovals } from "../bots/approvals.js";
import { avatarRef } from "../people/profiles.js";
import { paintImg, uploadImage } from "../people/pictures.js";
import { imgPicker } from "../people/edit-profile.js";
import { cur, serverPic } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { openServer } from "../ui/navigation.js";
import { srvReceipts } from "../chat/delivery.js";
import { drawFrame, frameFocus, frameNews, frameSection, settingsDialog } from "../settings/frame.js";
import { usId, usRow } from "../settings/page.js";
import { srvFindEntries } from "../settings/search.js";
import { srvViewOnce } from "../features/view-once.js";
import { srvEditHist } from "../features/edit-history.js";
import { pageBase } from "../chat/message-links.js";
import { callsUrl } from "../calls/core.js";
import { srvEmoji } from "./emoji.js";
import { srvSounds } from "./sounds.js";
import { srvPlugins } from "../plugins/server-plugins.js";
import { srvStats } from "../features/stats.js";

// ---------- server settings dialog, member list, profiles ----------
// A full-screen dialog with tabs. Tabs are a list, so later ones (bans, channels, welcome screen)
// only need an entry here and a render function.
export const SD = { s: null, tab: "overview", role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", q: "", inSection: true, sub: "" };
// (settings regroup) the nav shows the tabs in groups (grp, in this order); ids are unchanged, so every
// openServerSettings(s, "<id>") from elsewhere still lands on its tab
// A page: {id, label, icon, lead: the line under its title, render(s, el, sub), show(s), badge(s), grp}. tools(s) → buttons
// beside the title ("New role"); sub(s, id) → {label, lead, icon, pic, tools} for a page inside the page (one role, one bot):
// srvGo("roles", rid) opens it, and render gets its id. Null when there is no such thing any more.
export const SRV_TABS = [
  { id: "overview", label: "Overview", icon: "home", lead: "What this server is called, how it looks, and who owns it.", render: srvOverview, grp: "Server" },
  { id: "emoji", label: "Emoji", icon: "smile", lead: "Pictures of your own, for messages and reactions.", render: (s, el) => srvEmoji(s, el), show: (s) => !s.dm, grp: "Server" }, // (custom server emoji)
  { id: "sounds", label: "Sounds", icon: "music", lead: "Short sounds people can play in a call.", render: (s, el) => srvSounds(s, el), show: (s) => !s.dm && !!callsUrl(), grp: "Server" }, // (the soundboard)
  { id: "welcome", label: "Welcome", icon: "hand", lead: "What new people see first: the rules, and roles to pick.", render: srvWelcome, show: (s) => s.g.secured && iCan(s, P.MANAGE_SERVER), grp: "Server" },
  { id: "commands", label: "Commands", icon: "terminal", lead: "Answers of your own, such as /wifi or /rules. Anyone here can use them.", render: (s, el) => srvCommands(s, el), show: (s) => !s.dm, grp: "Server" }, // (custom commands)
  { id: "badges", label: "Badges", icon: "medal", lead: "Small marks after someone's name, such as a trophy for a winner. They give no rights.", render: (s, el) => srvBadges(s, el), show: (s) => !s.dm, grp: "Server" }, // (badges)
  { id: "stats", label: "Statistics", icon: "poll", lead: "Counted on your device, from the messages you can read. Nobody else gets these numbers.", render: (s, el) => srvStats(s, el), show: (s) => !s.dm, grp: "Server" }, // (server statistics)
  { id: "roles", label: "Roles", icon: "tag", lead: "Who may do what here.", render: srvRoles, tools: (s) => roleTools(s), sub: (s, rid) => roleHead(s, rid), grp: "People" },
  { id: "members", label: "Members", icon: "users", lead: "The people in this server.", render: srvMembers, tools: (s) => memberTools(s), grp: "People" },
  { id: "invites", label: "Invites", icon: "link", lead: "The links that let people in.", render: srvInvites, tools: (s) => inviteTools(s), badge: (s) => joinsWaiting(s), grp: "People" },
  { id: "panic", label: "Panic button", icon: "alert", lead: "For when the server is raided or spammed. It holds until someone lifts it.", render: (s, el) => srvPanic(s, el), show: (s) => mayPanic(s), badge: (s) => (s.g.panic ? 1 : 0), grp: "Moderation" },
  { id: "bans", label: "Bans", icon: "hammer", lead: "Who can't come back.", render: srvBans, tools: (s) => banTools(s), show: (s) => s.g.secured && iCan(s, P.BAN), grp: "Moderation" },
  { id: "audit", label: "Audit log", icon: "history", lead: "Who changed what in this server.", render: srvAudit, show: (s) => iCan(s, P.VIEW_AUDIT_LOG), grp: "Moderation" },
  { id: "receipts", label: "Read receipts", icon: "checks", lead: "What the sender of a message sees about who got it.", render: (s, el) => srvReceipts(s, el), grp: "Privacy" }, // the server menu's "Message receipts", as a page too
  { id: "viewonce", label: "View-once mode", icon: "hourglass", lead: "Messages that go away once everyone has seen them.", render: (s, el) => srvViewOnce(s, el), grp: "Privacy" }, // everyone sees the rules; Manage server changes them
  { id: "edithist", label: "Edit history", icon: "edit", lead: "Whether people can see what a message said before it was edited.", render: (s, el) => srvEditHist(s, el), show: (s) => !s.dm, grp: "Privacy" }, // off by default; everyone sees it, Manage server changes it
  { id: "plugins", label: "Plugins", icon: "puzzle", lead: "More features for everyone in this server, each walled off in a sandbox.", render: (s, el) => srvPlugins(s, el), show: (s) => !s.dm && s.g.secured, grp: "Bots & plugins" }, // (plugins)
  { id: "bots", label: "Bots", icon: "bot", lead: "Members that are programs, and what each of them may do here.", render: (s, el) => srvBots(s, el), show: (s) => !s.dm && s.g.secured, grp: "Bots & plugins" }, // everyone sees them; Manage server changes them (bot settings)
  { id: "approvals", label: "Bot approvals", icon: "shield", lead: "What a bot asks to change waits here until someone says yes.", render: (s, el) => srvApprovals(s, el), show: (s) => baShow(s), badge: (s) => baCount(s), grp: "Bots & plugins" }, // what bots ask to change (bot approvals)
];
export const uidTag = (uid) => (uid ? "#" + uid.slice(0, 6) : "");
export const fmtDate = (at) => (at ? new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "");
// a safety number to compare in person: 8 groups of 5 digits from the uid (which is a hash of the key)
export function safetyNumber(uid) {
  let b;
  try { b = unb64u(uid); } catch { return ""; }
  const out = [];
  for (let i = 0; i + 1 < b.length && out.length < 8; i += 2) out.push(String(((b[i] << 8) | b[i + 1]) % 100000).padStart(5, "0"));
  return out.join(" ");
}
// initials on the uid's color, then the member's picture in that server once it's decrypted
export function memberAvatar(name, uid, cls = "avatar sm", s = SD.s || cur()) {
  const av = mkEl("div", { class: cls, text: initials(name) });
  av.style.background = colorFor(uid);
  if (s && UID_RE.test(uid || "")) paintImg(av, s, avatarRef(s, uid));
  return av;
}
export function roleChip(r, onRemove, end = 0) {
  const c = mkEl("span", { class: "role-chip" }, mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), r.name);
  if (end) { c.title = `Until ${fmtEnd(end)}`; c.append(icon("hourglass")); }
  if (onRemove) c.append(mkEl("button", { type: "button", class: "x", title: "Remove role", "aria-label": "Remove " + r.name, ico: "x", onclick: onRemove }));
  return c;
}
export function rosterAll(s) { // everyone known: the roster plus whoever is online with a user id
  const out = new Map();
  for (const r of s.g.roster.values()) if (!r.left) out.set(r.uid, { ...r });
  for (const m of s.members) if (UID_RE.test(m.s) && !out.has(m.s)) out.set(m.s, { uid: m.s, name: m.n, joined: null });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// tab: open that page; without it the first one (on a phone: the list of pages). sub: a page inside it
export function openServerSettings(s, tab = "", sub = "") {
  if (!s || !s.g) return;
  closeMenu();
  const dlg = settingsDialog("dlgServer", "Server settings", (d) => {
    d.addEventListener("close", () => { SD.s = null; });
  });
  if (!dlg.open || SD.s !== s) SD.q = ""; // the search box starts empty
  Object.assign(SD, { s, tab: tab || "overview", role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", pic: null, sub, inSection: !!tab || !phoneLayout() });
  renderServerSettings({ nav: !dlg.open });
  if (!dlg.open) dlg.showModal();
  frameFocus(dlg);
}
// another page of the open Server settings, or a page inside one
export function srvGo(id, sub = "") {
  Object.assign(SD, { tab: id, sub, inSection: true });
  renderServerSettings();
  if (phoneLayout()) frameFocus($("dlgServer"));
}
export function closeServerSettings() { const d = $("dlgServer"); SD.s = null; if (d && d.open) d.close(); }
export function refreshServerSettings() { if (SD.s) frameNews($("dlgServer"), renderServerSettings); } // (on news)
export function renderServerSettings({ nav = false } = {}) {
  const d = $("dlgServer"), s = SD.s;
  if (!d || !s) return;
  const tabs = SRV_TABS.filter((t) => !t.show || t.show(s));
  if (!tabs.some((t) => t.id === SD.tab)) Object.assign(SD, { tab: "overview", sub: "" });
  const on = tabs.find((t) => t.id === SD.tab);
  if (SD.sub && !(on.sub && on.sub(s, SD.sub))) SD.sub = ""; // (that role is gone)
  drawFrame(d, {
    key: s.id, title: "Server settings", label: "Server settings sections",
    card: { key: s.name + "|" + canon(s.g.profile.icon || null) + s.g.roster.size, pic: () => serverPic(s), title: s.name, sub: `${[...s.g.roster.values()].filter((r) => !r.left).length} members`, }, cls: "srv-content", emoji: true, keepScroll: true, nav,
    tabs: tabs.map((t) => ({ ...t, badge: t.badge ? t.badge(s) : 0, tools: t.tools && (() => t.tools(s)), sub: t.sub && ((id) => t.sub(s, id)) })), on: SD.tab, sub: SD.sub, up: () => srvGo(SD.tab), inSection: SD.inSection,
    go: (id) => srvGo(id), back: () => { SD.inSection = false; frameSection(d, false); }, close: closeServerSettings,
    render: (el) => on.render(s, el, SD.sub),
    search: { q: SD.q, entries: () => srvFindEntries(s), onQuery: (q) => { SD.q = q; }, label: "Search these settings" },
  });
  stickyWatch(d.querySelector(".us-scroll"));
}
// a sticky Save bar only casts its "more below" shadow while there really is more to scroll to
// (save bars, .save-bar, do this themselves: saveBarFloat.) Once a frame at most; the watch ends with the page.
export function stickyWatch(content) {
  if (content.swOn) return;
  content.swOn = true;
  let q = 0;
  const upd = () => {
    q = 0;
    const more = content.scrollTop + content.clientHeight < content.scrollHeight - 2;
    for (const b of content.querySelectorAll(".sticky:not(.save-bar)")) b.classList.toggle("floating", more && b.getBoundingClientRect().bottom >= content.getBoundingClientRect().bottom - 2);
  };
  const soon = () => { if (!q) q = requestAnimationFrame(upd); };
  content.addEventListener("scroll", soon, { passive: true });
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => (content.isConnected ? soon() : ro.disconnect())); ro.observe(content); }
  soon();
}
// a section of a settings page: its heading, then its panel (User settings' look: usH and a group of rows). No heading
// when it would only repeat the page's title
export function srvCard(title, ...kids) { return srvSection(title, mkEl("div", { class: "srv-card" }, ...kids)); }
export function srvSection(title, card) { return title ? mkEl("section", { class: "srv-sec" }, mkEl("h3", { itext: title }), card) : card; }
// an on/off setting in a panel, the same row and switch as User settings' (usRow, usSwitch)
export function srvSwitch(input, title, desc = "") {
  input.id = input.id || usId();
  input.classList.add("us-switch");
  input.setAttribute("role", "switch");
  return usRow({ id: input.id, title, desc, ctl: input });
}
function modeText(s) {
  const g = s.g;
  if (g.v2) return "Signed server: it was made with an owner, and only signed changes from people with the right permissions count.";
  if (g.secured) return "Claimed server: it has an owner since the claim. Only signed changes from people with the right permissions count.";
  return "Nobody owns this server yet (it was made with an older Hive). Until someone claims it, anyone with the invite link can change anything.";
}

function srvOverview(s, el) {
  const g = s.g, manage = iCan(s, P.MANAGE_SERVER);
  const name = mkEl("input", { value: s.name, maxLength: 60, disabled: !manage, "aria-label": "Server name" });
  const desc = mkEl("textarea", { rows: 3, maxLength: 1000, disabled: !manage, placeholder: manage ? "What's this server about?" : "", "aria-label": "Description" });
  desc.value = g.profile.desc || "";
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, "data-fb": "srv-overview-save", onclick: async () => {
    const n = clean(name.value, 60), dsc = desc.value.trim().slice(0, 1000);
    const ok = await withFeedback(save, async () => {
      if (n && n !== s.name) await sendGov(s, { k: "rename-server", name: n });
      const ev = {};
      if (dsc !== (g.profile.desc || "")) ev.desc = dsc;
      for (const k of ["icon", "banner"]) {
        let v = pic[k];
        if (typeof v === "string") v = await uploadImage(s, new Uint8Array(await pic[k + "Blob"].arrayBuffer()), false);
        if (canon(v || null) !== canon(g.profile[k] || null)) ev[k] = v || null;
      }
      if (Object.keys(ev).length) await sendGov(s, { k: "server-profile", ...ev });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) { SD.pic = null; renderServerSettings(); }
  } });
  // icon / banner: picked and cropped right away, uploaded (encrypted with the server key) on Save
  const pic = SD.pic && SD.pic.s === s ? SD.pic : (SD.pic = { s, icon: g.profile.icon || null, banner: g.profile.banner || null });
  // what was typed survives redraws (and a refused Save) until it's saved
  if (pic.name != null) name.value = pic.name;
  if (pic.desc != null) desc.value = pic.desc;
  name.oninput = () => { pic.name = name.value; };
  desc.oninput = () => { pic.desc = desc.value; };
  const look = mkEl("div", { class: "srv-look" });
  let bar = null;
  const drawLook = () => {
    look.textContent = "";
    const ban = mkEl("div", { class: "srv-look-banner" }); paintImg(ban, s, pic.banner);
    const ic = mkEl("div", { class: "srv-look-icon", text: initials(name.value || s.name) }); paintImg(ic, s, pic.icon);
    look.append(ban, ic);
    if (bar) bar.saveCheck(); // a picture picked or removed
  };
  // (save bar) what differs from the server: the typed draft and the pictures
  const changed = () => (pic.name != null && clean(pic.name, 60) !== s.name) || (pic.desc != null && pic.desc.trim() !== (g.profile.desc || ""))
    || ["icon", "banner"].some((k) => typeof pic[k] === "string" || canon(pic[k] || null) !== canon(g.profile[k] || null));
  if (manage) bar = saveBar(save, { dirty: changed, discard: () => { SD.pic = null; renderServerSettings(); } });
  drawLook();
  const pickers = manage ? mkEl("div", { class: "row" }, imgPicker(pic, "icon", "Icon", { w: 256, h: 256, title: "Crop the server icon" }, drawLook), imgPicker(pic, "banner", "Banner", { w: 600, h: 240, title: "Crop the server banner" }, drawLook)) : null;
  el.append(srvCard("Server", look, pickers, mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    manage ? bar : mkEl("p", { class: "muted", text: "You need Manage server to change these." })));

  const own = mkEl("div", { class: "srv-card" }, mkEl("p", { class: "muted", text: modeText(s) }));
  if (g.secured) {
    own.append(mkEl("div", { class: "srv-owner" }, memberAvatar(nameOf(s, g.owner), g.owner), mkEl("b", { text: nameOf(s, g.owner) }), mkEl("span", { class: "uid", text: uidTag(g.owner) }), g.owner === s.me && mkEl("span", { class: "muted", text: "(you)" })));
  } else if (claimable(s)) {
    if (mayClaim(s)) own.append(mkEl("p", { text: isCreator(s) ? "You made this server, so you can claim it now." : "Its creator didn't claim it within 14 days, so anyone in it may now." }), mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Claim ownership", onclick: () => claimFlow(s) })));
    else own.append(mkEl("p", { class: "muted", text: `The person who made it can claim it now. Anyone else can from ${fmtDate(claimOpensAt(s))}.` }));
  }
  if (isOwner(s)) {
    own.append(mkEl("div", { class: "row" },
      mkEl("button", { type: "button", text: "Transfer ownership…", onclick: (e) => transferFlow(s, e.currentTarget) }),
      mkEl("button", { type: "button", class: "danger-fill", text: "Delete server…", onclick: () => deleteServerFlow(s) })));
  }
  el.append(srvSection("Ownership", own));
  el.append(protCard(s));
  el.append(srvCard("Your identity", mkEl("p", { class: "muted", text: "Everything you send is signed with a key that lives in this browser. Others see you as:" }),
    mkEl("div", { class: "srv-owner" }, memberAvatar(S.name || "?", s.me), mkEl("b", { text: S.name || "you" }), mkEl("span", { class: "uid", text: uidTag(s.me) })),
    mkEl("p", { class: "muted", text: "Safety number: " + safetyNumber(s.me) })));
}

// the server's banner over the channel list (Discord-style), when it has one
export function renderServerBanner(s) {
  let el = $("serverBanner");
  if (!el) { el = mkEl("div", { id: "serverBanner", class: "server-banner", hidden: true }); document.querySelector(".side-head").before(el); }
  const ref = s && s.g && s.g.profile.banner;
  if (!ref) { el.hidden = true; el.textContent = ""; el.dataset.p = ""; return; }
  el.hidden = false;
  if (el.dataset.p === ref.p) return;
  el.dataset.p = ref.p; el.textContent = "";
  paintImg(el, s, ref);
}
// an invite link to this Hive in a message: a card with the server's icon, name and description when
// I'm in it (Open), else a Join button (what's inside a server can only be read after joining)
export function inviteCard(href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.origin + u.pathname !== pageBase()) return null;
  const inv = inviteFrom(u.hash); // a protected server's invite: what's behind it shows after joining
  if (inv) {
    return mkEl("span", { class: "invite-card", title: "An invite to a protected Hive server" },
      mkEl("span", { class: "inv-row" }, mkEl("div", { class: "inv-icon", ico: "shield" }), mkEl("span", { class: "inv-text" },
        mkEl("small", { text: "You've been invited to a Hive server" }), mkEl("b", { text: "Protected server" }),
        mkEl("small", { class: "muted", text: "Someone in it lets you in once you ask." })),
        mkEl("button", { type: "button", class: "primary", text: "Join", onclick: (e) => { e.preventDefault(); e.stopPropagation(); inviteAsk("#i." + inv); } })));
  }
  const secret = u.hash.length > 1 ? secretFrom(u.hash) : null;
  if (!secret) return null;
  const s = [...S.servers.values()].find((x) => x.secret === secret);
  const ic = mkEl("div", { class: "inv-icon", text: s ? initials(s.name) : "🐝" });
  if (s && s.g.profile.icon) paintImg(ic, s, s.g.profile.icon);
  const n = s ? rosterAll(s).length : 0;
  const card = mkEl("span", { class: "invite-card", title: s ? "" : "An invite to a Hive server" },
    s && s.g.profile.banner ? (() => { const b = mkEl("span", { class: "inv-banner" }); paintImg(b, s, s.g.profile.banner); return b; })() : null,
    mkEl("span", { class: "inv-row" }, ic, mkEl("span", { class: "inv-text" },
      mkEl("small", { text: s ? "Hive server" : "You've been invited to a Hive server" }),
      mkEl("b", { text: s ? s.name : "Encrypted server" }),
      mkEl("small", { class: "muted", text: s ? (s.g.profile.desc ? clean(s.g.profile.desc, 100) + " · " : "") + `${n} member${n === 1 ? "" : "s"}` : "Its name and members show once you join." })),
      mkEl("button", { type: "button", class: s ? "" : "primary", text: s ? (S.current === s.id ? "Joined" : "Open") : "Join",
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (s) openServer(s.id); else inviteAsk("#" + secret); } })));
  return card;
}
