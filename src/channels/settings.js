import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { channelSlug, toast } from "../core/helpers.js";
import { fbReset } from "../ui/feedback.js";
import { saveBar, saveHolds, sendGov, unsaved } from "../ui/save-bar.js";
import { oneEmoji } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { closeMenu, menuEl } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmField, fmGroup, fmLive, fmNote, fmRow } from "../kit/form.js";
import { fmChoose, fmEmoji } from "../kit/choose.js";
import { catOf } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { openServerSettings, rosterAll } from "../server/settings-dialog.js";
import { addCategoryFlow, chanNameSays, chanNameWhy } from "./new-channel.js";
import { canSee, chanPrivate } from "./private.js";
import { accEveryone } from "./access.js";
import { chTtlRow, typeInfo } from "./options-tab.js";
import { CH_TYPES, isPostChan } from "./forums.js";
import { chSaid, cloneChannelFlow } from "./options.js";
import { aiModeLabel } from "../server/ai-modes.js";
import { placeChannel } from "../render/sidebar.js";
import { phoneLayout } from "../render/panes.js";
import { exportChannelFlow } from "../chat/export.js";
import { deleteChannel } from "../chat/flows.js";
import { drawFrame, frameFocus, frameNews, frameSection, settingsDialog } from "../settings/frame.js";
import { chFindEntries } from "../settings/search.js";
import { fmtTtl } from "../features/disappearing.js";
import { dmTitle, groupAvatarEl, peerAvatarEl } from "../dm/names.js";
import { clearChannelFlow, mayClear } from "./clear.js";

// ---------- channel settings: the frame, and Overview ----------
// drafts: what was changed on a page and waits for its save bar (chDraft); find: the search box over a long list of permissions
export const CS = { s: null, chId: null, tab: "overview", q: "", inSection: true, sub: "", drafts: {} };
// (settings regroup) grp: the nav's groups; Access, Options and AI are pushed further down (their sections), and the
// nav sorts by CH_ORDER so they land in their group. Ids unchanged (chanAccLink's "perms" / "access" / "ai" links)
const CH_ORDER = ["overview", "options", "access", "perms", "ai"];
// (a page: as in server/settings-dialog.js SRV_TABS, with the channel after the server: render(s, el, c, sub), tools(s, c),
// sub(s, id, c); dm: its words in a group or a direct message, where they differ)
export const CH_TABS = [
  { id: "overview", label: "Overview", icon: "hash", lead: "What this channel is called and what it is for.", dm: { icon: "chat", lead: "This conversation, for everyone in it.", grp: "Chat" }, render: chOverview, grp: "Channel" },
];
// the pages this channel or conversation has, in the nav's order (a tab added later goes last)
function chTabs(s) {
  const ord = (t) => (CH_ORDER.includes(t.id) ? CH_ORDER.indexOf(t.id) : CH_ORDER.length);
  return CH_TABS.filter((t) => !t.show || t.show(s)).map((t, i) => [t, i]).sort((a, b) => ord(a[0]) - ord(b[0]) || a[1] - b[1]).map((x) => x[0]);
}
// tab: open that page; without it the first one (on a phone: the list of pages, when there is more than one). sub: a page inside it
export function openChannelSettings(s, chId, tab = "", sub = "") {
  if (!s || !s.g || !s.channels.has(chId)) return;
  closeMenu();
  const dlg = settingsDialog("dlgChannel", "Channel settings", (d) => d.addEventListener("close", () => { if (!d.open) CS.s = null; })); // (the event comes late: it may be open again)
  if (!dlg.open || CS.s !== s || CS.chId !== chId) Object.assign(CS, { q: "", find: null }); // the search boxes start empty
  Object.assign(CS, { s, chId, tab: tab || "overview", drafts: {}, sub, inSection: !!tab || !phoneLayout() || chTabs(s).length < 2 });
  renderChannelSettings({ nav: !dlg.open });
  if (!dlg.open) dlg.showModal();
  frameFocus(dlg);
}
// (a group's are in its menu; everything a direct message has to set is a line of that menu already)
menuAdd("dm", "edit", { id: "settings", name: "Chat settings", short: "Settings", icon: "gear", at: 5, make: ({ s, ch, one }) => ch && !one && { hint: "What it is about, who may do what", run: () => openChannelSettings(s, ch) } });
// another page of the open Channel settings, or a page inside one. Not while something on this one isn't saved: asked for once
// more, it goes (a row of the page, a button in a note; the nav and the way back ask by themselves, kit: saveHolds)
export function chGo(id, sub = "") {
  if (saveHolds($("dlgChannel"))) return;
  Object.assign(CS, { tab: id, sub, inSection: true, drafts: {} });
  renderChannelSettings();
  if (phoneLayout()) frameFocus($("dlgChannel"));
}
function closeChannelSettings() { const d = $("dlgChannel"); CS.s = null; if (d && d.open) d.close(); }
export function renderChannelSettings({ nav = false } = {}) {
  const d = $("dlgChannel"), s = CS.s;
  if (!d || !s) return;
  const c = s.channels.get(CS.chId);
  if (!c) return closeChannelSettings();
  const tabs = chTabs(s);
  if (!tabs.some((t) => t.id === CS.tab)) Object.assign(CS, { tab: "overview", sub: "" });
  const on = tabs.find((t) => t.id === CS.tab);
  if (CS.sub && !(on.sub && on.sub(s, CS.sub, c))) CS.sub = "";
  const dm = s.dm, title = dm ? "Chat settings" : "Channel settings", name = dm ? dmTitle(s) : c.name;
  drawFrame(d, {
    key: s.id + ":" + c.id, title, label: title + " sections",
    card: { key: name + "|" + chanIcon(s, c), pic: () => (!dm ? mkEl("span", { class: "us-who-sym" }, chanIconEl(s, c)) : dm.kind === "dm" ? peerAvatarEl(dm.uid, "avatar") : groupAvatarEl(s, "avatar")), title: name, sub: !dm ? s.name : dm.kind === "dm" ? "Direct message" : "Group" }, cls: "srv-content", emoji: true, keepScroll: true, nav,
    tabs: tabs.map((t) => ({ ...t, ...(dm && t.dm), tools: t.tools && (() => t.tools(s, c)), sub: t.sub && ((id) => t.sub(s, id, c)) })), on: CS.tab, sub: CS.sub, up: () => chGo(CS.tab), inSection: CS.inSection,
    go: (id) => chGo(id), back: () => { if (tabs.length < 2) return closeChannelSettings(); CS.inSection = false; frameSection(d, false); return null; }, close: closeChannelSettings,
    render: (el) => on.render(s, el, c, CS.sub),
    search: { q: CS.q, entries: () => (s.channels.has(c.id) ? chFindEntries(s, s.channels.get(c.id)) : []), onQuery: (q) => { CS.q = q; }, label: "Search these settings" },
  });
}
// on news. When someone deleted the channel, what was typed about it has nowhere to go: the window goes too
export function refreshChannelSettings() {
  if (!CS.s) return;
  if (CS.s.channels.has(CS.chId)) return frameNews($("dlgChannel"), renderChannelSettings);
  if (unsaved($("dlgChannel"))) toast("This channel was deleted just now");
  closeChannelSettings();
}
// what was changed on the open page and waits for its save bar: {what: value}. It outlives a redraw (a Save that was
// refused); going to another page asks first (chGo) and starts over
export const chDraft = (page) => (CS.drafts[page] ||= {});
export function chDrop(page, key = "") { delete CS.drafts[page]; if (key) fbReset(key); }
// a setting that works at once: sent, and the page drawn again when it counts (what hangs on it comes or goes)
export const chSet = async (s, c, patch) => { if (Object.keys(patch).length) await sendGov(s, { k: "channel-settings", id: c.id, ...patch }); chShow(s, c); };
export function chShow(s, c) { if (CS.s === s && CS.chId === c.id) { if (menuEl) refreshChannelSettings(); else renderChannelSettings(); } } // (not under an open list)
// (channel features: an icon emoji of its own, forum 💬 and media 🖼 channels)
const kindIcon = (x) => (x.ann ? "📢" : (CH_TYPES[x.type] || CH_TYPES.text).icon);
export const chanIcon = (s, c) => { const x = chanOf(s.g, c.id) || {}; return c.plain ? "🔓" : x.icon || kindIcon(x); };
// the same as an element: a UI icon for the types, the channel's own emoji as text (UI icons)
export const chanIconEl = (s, c) => { const x = chanOf(s.g, c.id) || {}; return !c.plain && x.icon ? document.createTextNode(x.icon) : icon(chanIcon(s, c)); };
// what is set for a channel; the standard when nothing is
export const chanSet = (g, chId) => chanOf(g, chId) || { slow: 0, ann: false, ttl: 0, ow: { r: new Map(), m: new Map() } };
// what a member without any role may do in a channel
const chanAnyone = (g, chId) => permsIn({ ...g, memberRoles: new Map(), timeouts: null }, "?", chId);

// ---- Overview: what it is called and what it is for (saved together), where it is in the list, how it is set up (each
// line opens its page), and what can be done to all of it. A conversation has no name, category or kind of its own
function chOverview(s, el, c) {
  const g = s.g, own = g.secured, dm = s.dm, x = chanOf(g, c.id) || {}, manage = dm && dm.kind === "dm" ? false : !own || iCan(s, P.MANAGE_CHANNELS);
  if (!own && !dm) el.append(fmNote({ icon: "crown", title: "Nobody owns this server yet", text: "Until someone does, everyone in it can change its channels, and a channel's kind, who can open it and what people may do in it can't be set.", act: { label: "Claim it", run: () => openServerSettings(s, "overview") } }));
  const bar = manage ? chAbout(s, el, c, x) : chRead(s, el, c, x);
  if (manage && !dm) el.append(chPlace(s, c));
  if (own && !dm) el.append(chGlance(s, c, x));
  if (!own) el.append(fmGroup({ title: "Messages" }, chTtlRow(s, c))); // (elsewhere it is on Type & options)
  const all = [
    manage && !dm && fmRow({ icon: "copy", title: "Make a copy", desc: "A new channel with the same settings and permissions, without the messages.", ctl: fmBtn({ label: "Clone…", run: () => { if (!saveHolds($("dlgChannel"))) cloneChannelFlow(s, c.id).then((id) => { if (id && CS.s === s) closeChannelSettings(); }); } }) }), // (the copy opens, and this page goes)
    !isPostChan(s, c.id) && fmRow({ icon: "download", title: "Export the messages", desc: "The whole history as a file on this device. Whoever has the file can read it.", ctl: fmBtn({ label: "Export…", run: () => { exportChannelFlow(s, c.id); } }) }),
  ].filter(Boolean);
  if (all.length) el.append(fmGroup({ title: dm ? "Keep it" : "Copy and keep" }, all));
  const clear = mayClear(s, c.id), drop = manage && !dm;
  if (clear || drop) el.append(fmGroup({ title: !drop ? "Clear" : clear ? "Clear or delete" : "Delete", desc: clear && drop ? "Neither can be undone." : "This can't be undone." },
    clear && fmRow({ icon: "broom", tone: "danger", title: "Clear channel…", desc: "Every message goes, for everyone, with its threads, pins, reactions and files. New ones show as usual.", go: () => { clearChannelFlow(s, c.id); } }), // (clearing a channel)
    drop && fmRow({ icon: "trash", tone: "danger", title: "Delete channel…", desc: clear ? "The channel itself goes too, for everyone in the server." : "It goes for everyone in the server, with everything in it.", go: () => { deleteChannel(s, c.id); } })));
  if (bar) el.append(bar);
}
// name, topic, icon, description and guidelines: typed, then saved together
const tidy = (v) => String(v).replace(/\r/g, "").trim();
const ABOUT = { name: channelSlug, topic: (v) => clean(v, 200), icon: (v) => v, desc: tidy, guide: tidy }; // as each is kept
function chAbout(s, el, c, x) {
  const own = s.g.secured, d = chDraft("about"), key = "ch-about:" + c.id;
  const is = (k) => (k === "name" ? c.name : k === "topic" ? c.topic || "" : (chanOf(s.g, c.id) || {})[k] || ""), other = (k) => k in d && ABOUT[k](d[k]) !== is(k);
  const put = (k, v) => { d[k] = v; if (!other(k)) delete d[k]; }; // (typed back to what it is: not mine to save, should someone else change it meanwhile)
  const box = (k, o) => fmField({ value: k in d ? d[k] : is(k), input: (v) => put(k, v), ...o });
  const name = !s.dm && box("name", { label: "Name", max: 40, hint: "Small letters and numbers. A space becomes a dash.", check: chanNameWhy, live: (v) => chanNameSays(s, v, c.id),
    front: own && fmEmoji({ label: "Icon", title: "Channel icon", value: "icon" in d ? d.icon : is("icon"), hold: kindIcon(x), none: "Take the icon away", off: c.plain && "A channel that isn't encrypted always shows an open lock", set: (e) => put("icon", oneEmoji(e) || "") }) });
  const topic = box("topic", { label: "Topic", optional: true, max: 200, hint: s.dm ? "Beside the group's name, at the top." : "Beside the name, at the top of the channel.", placeholder: `What is this ${s.dm ? "group" : "channel"} for?` });
  if (name) el.append(fmGroup({ title: "Name and topic" }, name, topic));
  if (own) el.append(fmGroup({ title: s.dm ? "About this group" : "More to read" },
    s.dm && (c.topic || "topic" in d) && topic, // (a group's comes from an older Hive: only there to be changed or taken away)
    box("desc", { label: "Description", optional: true, max: 1000, rows: 2, emoji: true, hint: s.dm ? "In the panel that opens when someone clicks the group's name." : "In Channel info, which opens when someone clicks the channel's name.", placeholder: s.dm ? "What this group is for, links" : "What goes here, links, who to ask" }),
    box("guide", { label: "Guidelines", optional: true, max: 2000, rows: 2, emoji: true, hint: isPostChan(s, c.id) ? "Above the posts, and in the window for a new one. Formatting works." : "Above the messages until someone folds them away. Formatting works.", placeholder: "How to write here" })));
  const save = fmBtn({ label: "Save", primary: true, fbKey: key, fb: { fail: "Not saved" }, run: async () => {
    if (name && !name.ok()) return false;
    if (other("name")) await sendGov(s, { k: "rename-channel", id: c.id, name: channelSlug(d.name) });
    if (other("topic")) await sendGov(s, { k: "topic", id: c.id, topic: ABOUT.topic(d.topic) });
    const patch = {};
    for (const k of ["icon", "desc", "guide"]) if (other(k)) patch[k] = k === "icon" ? d.icon || null : tidy(d[k]);
    if (Object.keys(patch).length) await sendGov(s, { k: "channel-settings", id: c.id, ...patch });
    chDrop("about"); renderChannelSettings();
    return true;
  } });
  return saveBar(save, { dirty: () => Object.keys(ABOUT).some(other), discard: () => { chDrop("about", key); renderChannelSettings(); } });
}
// the same for someone who can't change it: to read
function chRead(s, el, c, x) {
  if (s.dm && !x.desc && !x.guide && !c.topic) return;
  el.append(fmGroup({ title: s.dm ? "About this group" : "About this channel", foot: s.dm ? "Only the group's owner can change this." : "You need Manage channels to change this." },
    !s.dm && fmRow({ title: "Name", value: c.name }), (!s.dm || c.topic) && fmRow({ title: "Topic", desc: c.topic || "None yet" }),
    x.desc && fmRow({ title: "Description", desc: chSaid(x.desc) }), x.guide && fmRow({ title: "Guidelines", desc: chSaid(x.guide) })));
}
// its category: moved at once, to the end of it (dragging it in the list puts it in between)
function chPlace(s, c) {
  return fmLive((again) => fmGroup({ title: "In the channel list" }, fmRow({ icon: "folder", title: "Category", desc: "Or drag the channel in the list.", ctl: [
    fmChoose({ value: catOf(s, c.id) || "", none: "No category", items: () => s.catOrder.map((id) => ({ value: id, label: s.cats.get(id).name, icon: "folder" })), set: async (v) => { await placeChannel(s, c.id, { cat: v || null, end: true }); return (catOf(s, c.id) || "") === v; } }),
    fmBtn({ icon: "plus", tip: "New category", aria: "New category", run: () => { addCategoryFlow(s, c.id).then(again); } })] })));
}
// the rest of its settings in a word each
function chGlance(s, c, x) {
  const g = s.g, priv = chanPrivate(g, c.id), here = rosterAll(s).filter((m) => canSee(s, c.id, m.uid)), n = here.length;
  const all = here.every((m) => permsIn({ ...g, timeouts: null }, m.uid, c.id) & P.SEND) && (priv || chanAnyone(g, c.id) & P.SEND); // (and whoever joins later)
  const extra = [x.slow && "slowmode of " + fmtTtl(x.slow), x.ttl && "messages disappear after " + fmtTtl(x.ttl), x.issues && "issue mode", x.nsfw && "age-restricted"].filter(Boolean).join(", ");
  const row = (o) => fmRow({ ...o, go: () => chGo(o.to) });
  return fmGroup({ title: "How it is set up" },
    row({ to: "options", icon: kindIcon(x), title: "Type & options", desc: extra && extra[0].toUpperCase() + extra.slice(1), value: typeInfo(x).label }),
    row({ to: "access", icon: priv ? "lock" : "eye", title: "Who can open it", value: priv ? `Private, ${n} ${n === 1 ? "person" : "people"}` : accEveryone(s, c) }),
    row({ to: "perms", icon: "edit", title: "Who can write", value: !all ? "Only some" : priv ? "Everyone in it" : "Everyone" }),
    row({ to: "ai", icon: "bot", title: "AI", badge: c.plain && { text: "Not encrypted", tone: "warn" }, value: c.plain ? "Open" : aiModeLabel(s, c.id) }));
}
