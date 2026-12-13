import { clean, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { colorFor, initials, secretFrom, unb64u } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon, iconText } from "../ui/icons.js";
import { iCan, isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { claimable, claimFlow, claimOpensAt, isCreator, mayClaim } from "./legacy-claim.js";
import { inviteFrom } from "../protected/invites.js";
import { inviteAsk } from "../protected/joins.js";
import { protCard, srvInvites } from "../protected/server-settings.js";
import { srvWelcome } from "./welcome.js";
import { srvRoles } from "./roles.js";
import { deleteServerFlow, srvAudit, srvBans, srvMembers, transferFlow } from "./members.js";
import { srvBots } from "../bots/settings-page.js";
import { baCount, baShow, srvApprovals } from "../bots/approvals.js";
import { avatarRef } from "../people/profiles.js";
import { paintImg, uploadImage } from "../people/pictures.js";
import { imgPicker } from "../people/edit-profile.js";
import { cur } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { closeMenu } from "../ui/menus.js";
import { srvReceipts } from "../chat/delivery.js";
import { setSearchBox, srvFindEntries } from "../settings/search.js";
import { srvViewOnce } from "../features/view-once.js";
import { srvEditHist } from "../features/edit-history.js";
import { pageBase } from "../chat/message-links.js";
import { srvEmoji } from "./emoji.js";
import { srvPlugins } from "../plugins/server-plugins.js";

// ---------- server settings dialog, member list, profiles ----------
// A full-screen dialog with tabs. Tabs are a list, so later ones (bans, channels, welcome screen)
// only need an entry here and a render function.
export const SD = { s: null, tab: "overview", role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", dirty: false, q: "" };
// (settings regroup) the nav shows the tabs in groups (grp, in this order); ids are unchanged, so every
// openServerSettings(s, "<id>") from elsewhere still lands on its tab
export const SRV_TABS = [
  { id: "overview", label: "Overview", render: srvOverview, grp: "Server" },
  { id: "emoji", label: "Emoji", render: (s, el) => srvEmoji(s, el), show: (s) => !s.dm, grp: "Server" }, // (custom server emoji)
  { id: "welcome", label: "Welcome", render: srvWelcome, show: (s) => s.g.secured && iCan(s, P.MANAGE_SERVER), grp: "Server" },
  { id: "roles", label: "Roles", render: srvRoles, grp: "People" },
  { id: "members", label: "Members", render: srvMembers, grp: "People" },
  { id: "invites", label: "Invites", render: srvInvites, grp: "People" },
  { id: "bans", label: "Bans", render: srvBans, show: (s) => s.g.secured && iCan(s, P.BAN), grp: "Moderation" },
  { id: "audit", label: "Audit log", render: srvAudit, show: (s) => iCan(s, P.VIEW_AUDIT_LOG), grp: "Moderation" },
  { id: "receipts", label: "Read receipts", render: (s, el) => srvReceipts(s, el), grp: "Privacy" }, // the server menu's "Message receipts", as a page too
  { id: "viewonce", label: "View-once mode", render: (s, el) => srvViewOnce(s, el), grp: "Privacy" }, // everyone sees the rules; Manage server changes them
  { id: "edithist", label: "Edit history", render: (s, el) => srvEditHist(s, el), show: (s) => !s.dm, grp: "Privacy" }, // off by default; everyone sees it, Manage server changes it
  { id: "plugins", label: "Plugins", render: (s, el) => srvPlugins(s, el), show: (s) => !s.dm && s.g.secured, grp: "Bots & plugins" }, // (plugins)
  { id: "bots", label: "Bots", render: (s, el) => srvBots(s, el), show: (s) => !s.dm && s.g.secured, grp: "Bots & plugins" }, // everyone sees them; Manage server changes them (bot settings)
  { id: "approvals", label: "Bot approvals", render: (s, el) => srvApprovals(s, el), show: (s) => baShow(s), badge: (s) => baCount(s), grp: "Bots & plugins" }, // what bots ask to change (bot approvals)
];
export function mkEl(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "itext") n.append(...iconText(v)); // "🔒 Locked": the glyph becomes a UI icon
    else if (k === "ico") continue; // a UI icon first (below)
    else if (k === "style") n.style.cssText = v;
    else if (k.startsWith("on")) n[k] = v;
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  if (props.ico) n.prepend(icon(props.ico), ...(n.textContent ? [" "] : []));
  return n;
}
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
export function roleChip(r, onRemove) {
  const c = mkEl("span", { class: "role-chip" }, mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), r.name);
  if (onRemove) c.append(mkEl("button", { type: "button", class: "x", title: "Remove role", "aria-label": "Remove " + r.name, ico: "x", onclick: onRemove }));
  return c;
}
export function rosterAll(s) { // everyone known: the roster plus whoever is online with a user id
  const out = new Map();
  for (const r of s.g.roster.values()) if (!r.left) out.set(r.uid, { ...r });
  for (const m of s.members) if (UID_RE.test(m.s) && !out.has(m.s)) out.set(m.s, { uid: m.s, name: m.n, joined: null });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function openServerSettings(s, tab = "overview") {
  if (!s || !s.g) return;
  closeMenu();
  let dlg = $("dlgServer");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgServer", class: "srv-dlg", "aria-label": "Server settings" });
    dlg.addEventListener("close", () => { SD.s = null; });
    dlg.addEventListener("focusout", () => setTimeout(() => { if (SD.dirty && !dlg.contains(document.activeElement)) refreshServerSettings(); }, 0));
    document.body.append(dlg);
  }
  if (!dlg.open || SD.s !== s) SD.q = ""; // the search box starts empty
  Object.assign(SD, { s, tab, role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", dirty: false, pic: null });
  renderServerSettings();
  if (!dlg.open) dlg.showModal();
}
export function closeServerSettings() { const d = $("dlgServer"); SD.s = null; if (d && d.open) d.close(); }
// redraw on news, but not under someone's fingers: a focused text box waits until it loses focus
export function refreshServerSettings() {
  const d = $("dlgServer");
  if (!d || !SD.s) return;
  const a = document.activeElement;
  if (a && d.contains(a) && (a.matches("input:not([type=checkbox]):not([type=color]), textarea, select"))) { SD.dirty = true; return; }
  renderServerSettings();
}
export function renderServerSettings() {
  const d = $("dlgServer"), s = SD.s;
  if (!d || !s) return;
  SD.dirty = false;
  const tabs = SRV_TABS.filter((t) => !t.show || t.show(s));
  if (!tabs.some((t) => t.id === SD.tab)) SD.tab = "overview";
  const tab = tabs.find((t) => t.id === SD.tab);
  const keep = d.querySelector(".srv-content");
  const scroll = keep ? keep.scrollTop : 0;
  d.textContent = "";
  const nav = mkEl("nav", { class: "srv-nav", "aria-label": "Server settings sections" },
    mkEl("div", { class: "srv-nav-title", text: s.name }),
    ...setNavTabs(tabs, SD.tab, (t) => { SD.tab = t.id; renderServerSettings(); }, (t) => { const n = t.badge ? t.badge(s) : 0; return n > 0 && mkEl("span", { class: "ba-badge", text: n > 9 ? "9+" : String(n), title: n + " waiting for you" }); },
      { q: SD.q, entries: () => srvFindEntries(s), onQuery: (q) => { SD.q = q; } }));
  const body = mkEl("section", { class: "srv-body" },
    mkEl("header", {}, mkEl("h2", { text: tab.label }), mkEl("button", { type: "button", class: "icon-btn", title: "Close (Esc)", "aria-label": "Close", ico: "x", onclick: closeServerSettings })),
  );
  const content = mkEl("div", { class: "srv-content" });
  tab.render(s, content);
  body.append(content);
  d.append(mkEl("div", { class: "srv-wrap" }, nav, body));
  emojify(d);
  content.scrollTop = scroll;
  stickyWatch(content);
}
// (settings regroup) a settings dialog's nav: the search box, then the tabs under their group headings; while the box
// has text its matches replace the tabs. extra(t): a node after a tab's label (a badge)
export function setNavTabs(tabs, on, go, extra, search) {
  const box = mkEl("div", { class: "srv-tabs" });
  let grp = null;
  for (const t of tabs) {
    if (t.grp && t.grp !== grp) { grp = t.grp; box.append(mkEl("div", { class: "srv-nav-grp", text: grp })); }
    box.append(mkEl("button", { type: "button", class: t.id === on ? "on" : "", "aria-current": t.id === on ? "page" : null, text: t.label, onclick: () => go(t) }, extra(t)));
  }
  const sb = setSearchBox({ q: search.q, entries: search.entries, label: "Search these settings", onQuery: (q) => { search.onQuery(q); box.hidden = !!q.trim(); } });
  sb.draw();
  return [sb.el, box];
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
export function srvCard(title, ...kids) { return mkEl("div", { class: "srv-card" }, title && mkEl("h3", { itext: title }), ...kids); }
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

  const own = srvCard("Ownership", mkEl("p", { class: "muted", text: modeText(s) }));
  if (g.secured) {
    own.append(mkEl("div", { class: "srv-owner" }, memberAvatar(nameOf(s, g.owner), g.owner), mkEl("b", { text: nameOf(s, g.owner) }), mkEl("span", { class: "uid", text: uidTag(g.owner) }), g.owner === s.me && mkEl("span", { class: "muted", text: "(you)" })));
  } else if (claimable(s)) {
    if (mayClaim(s)) own.append(mkEl("p", { text: isCreator(s) ? "You made this server, so you can claim it now." : "Its creator didn't claim it within 14 days, so anyone in it may now." }), mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Claim ownership", onclick: () => claimFlow(s) })));
    else own.append(mkEl("p", { class: "muted", text: `The person who made it can claim it now. Anyone else can from ${fmtDate(claimOpensAt(s))}.` }));
  }
  if (isOwner(s)) {
    own.append(mkEl("div", { class: "row" },
      mkEl("button", { type: "button", text: "Transfer ownership…", onclick: () => transferFlow(s) }),
      mkEl("button", { type: "button", class: "danger-fill", text: "Delete server…", onclick: () => deleteServerFlow(s) })));
  }
  el.append(own);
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
