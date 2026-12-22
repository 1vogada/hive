import { clean } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { chanOf, SLOW_STEPS } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { channelSlug } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, saveHolds, sendGov } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { iCan, isOwner } from "../server/governance.js";
import { OW_INFO } from "../server/gov-apply.js";
import { nameOf } from "../server/rekey.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { memberAvatar, rosterAll, srvCard, srvSwitch, stickyWatch, uidTag } from "../server/settings-dialog.js";
import { CH_TYPES } from "./forums.js";
import { dispName } from "../people/profiles.js";
import { phoneLayout } from "../render/panes.js";
import { drawFrame, frameFocus, frameNews, frameSection, settingsDialog } from "../settings/frame.js";
import { chFindEntries } from "../settings/search.js";
import { DIS, fmtTtl, ttlMenuSteps } from "../features/disappearing.js";
import { clearChannelFlow, mayClear } from "./clear.js";
import { chOverviewIssues } from "../features/issues.js";

// ---------- channel settings: overview (name, topic, slowmode, type) and permissions ----------
export const CS = { s: null, chId: null, tab: "overview", target: null, draft: null, q: "", inSection: true, sub: "" };
// (settings regroup) grp: the nav's groups; Access, Options and AI are pushed further down (their sections), and the
// nav sorts by CH_ORDER so they land in their group. Ids unchanged (chanAccLink's "perms" / "access" / "ai" links)
const CH_ORDER = ["overview", "options", "access", "perms", "ai"];
// (a page: as in server/settings-dialog.js SRV_TABS, with the channel after the server: render(s, el, c, sub), tools(s, c), sub(s, id, c))
export const CH_TABS = [
  { id: "overview", label: "Overview", icon: "hash", lead: "What this channel is called and what it is for.", render: chOverview, grp: "Channel" },
  { id: "perms", label: "Permissions", icon: "shield", lead: "What people may do in this channel, where that isn't the same as in the rest of the server.", render: (s, el, c) => chPermsTab(s, el, c), show: (s) => s.g.secured, grp: "Who can see and post" },
];
// tab: open that page; without it the first one (on a phone: the list of pages). sub: a page inside it
export function openChannelSettings(s, chId, tab = "", sub = "") {
  if (!s || !s.g || !s.channels.has(chId)) return;
  closeMenu();
  const dlg = settingsDialog("dlgChannel", "Channel settings", (d) => d.addEventListener("close", () => { CS.s = null; }));
  if (!dlg.open || CS.s !== s || CS.chId !== chId) CS.q = ""; // the search box starts empty
  Object.assign(CS, { s, chId, tab: tab || "overview", target: null, draft: null, ov: null, acc: null, opt: null, sub, inSection: !!tab || !phoneLayout() });
  renderChannelSettings({ nav: !dlg.open });
  if (!dlg.open) dlg.showModal();
  frameFocus(dlg);
}
// another page of the open Channel settings, or a page inside one
export function chGo(id, sub = "") {
  Object.assign(CS, { tab: id, sub, inSection: true });
  renderChannelSettings();
  if (phoneLayout()) frameFocus($("dlgChannel"));
}
function closeChannelSettings() { const d = $("dlgChannel"); CS.s = null; if (d && d.open) d.close(); }
export function renderChannelSettings({ nav = false } = {}) {
  const d = $("dlgChannel"), s = CS.s;
  if (!d || !s) return;
  const c = s.channels.get(CS.chId);
  if (!c) return closeChannelSettings();
  const ord = (t) => (CH_ORDER.includes(t.id) ? CH_ORDER.indexOf(t.id) : CH_ORDER.length); // a tab added later goes last
  const tabs = CH_TABS.filter((t) => !t.show || t.show(s)).map((t, i) => [t, i]).sort((a, b) => ord(a[0]) - ord(b[0]) || a[1] - b[1]).map((x) => x[0]);
  if (!tabs.some((t) => t.id === CS.tab)) Object.assign(CS, { tab: "overview", sub: "" });
  const on = tabs.find((t) => t.id === CS.tab);
  if (CS.sub && !(on.sub && on.sub(s, CS.sub, c))) CS.sub = "";
  drawFrame(d, {
    key: s.id + ":" + c.id, title: "Channel settings", label: "Channel settings sections",
    card: { key: c.name + "|" + chanIcon(s, c), pic: () => mkEl("span", { class: "us-who-sym" }, chanIconEl(s, c)), title: c.name, sub: s.name }, cls: "srv-content", emoji: true, keepScroll: true, nav,
    tabs: tabs.map((t) => ({ ...t, tools: t.tools && (() => t.tools(s, c)), sub: t.sub && ((id) => t.sub(s, id, c)) })), on: CS.tab, sub: CS.sub, up: () => chGo(CS.tab), inSection: CS.inSection,
    go: (id) => chGo(id), back: () => { CS.inSection = false; frameSection(d, false); }, close: closeChannelSettings,
    render: (el) => on.render(s, el, c, CS.sub),
    search: { q: CS.q, entries: () => (s.channels.has(c.id) ? chFindEntries(s, s.channels.get(c.id)) : []), onQuery: (q) => { CS.q = q; }, label: "Search these settings" },
  });
  stickyWatch(d.querySelector(".us-scroll"));
}
export function refreshChannelSettings() { if (CS.s) frameNews($("dlgChannel"), renderChannelSettings); } // (on news)
// (channel features: an icon emoji of its own, forum 💬 and media 🖼 channels)
export const chanIcon = (s, c) => { const x = chanOf(s.g, c.id) || {}; return c.plain ? "🔓" : x.icon || (x.ann ? "📢" : (CH_TYPES[x.type] || CH_TYPES.text).icon); };
// the same as an element: a UI icon for the types, the channel's own emoji as text (UI icons)
export const chanIconEl = (s, c) => { const x = chanOf(s.g, c.id) || {}; return !c.plain && x.icon ? document.createTextNode(x.icon) : icon(chanIcon(s, c)); };
function chOverview(s, el, c) {
  const g = s.g, manage = g.secured ? iCan(s, P.MANAGE_CHANNELS) : true, cs = chanOf(g, c.id) || { slow: 0, ann: false };
  const name = mkEl("input", { value: c.name, maxLength: 40, disabled: !manage, "aria-label": "Channel name" });
  const topic = mkEl("input", { value: c.topic || "", maxLength: 200, disabled: !manage, placeholder: manage ? "What's this channel for?" : "", "aria-label": "Topic" });
  const slow = mkEl("select", { disabled: !manage || !g.secured, "aria-label": "Slowmode" }, SLOW_STEPS.map((v) => mkEl("option", { value: String(v), text: v ? fmtSlow(v) : "Off" })));
  slow.value = String(cs.slow || 0);
  const ann = mkEl("input", { type: "checkbox", checked: !!cs.ann, disabled: !manage || !g.secured });
  // disappearing messages: also in a server nobody owns (anyone may set it there, like the rest)
  const ttl = mkEl("select", { disabled: !manage, "aria-label": "Disappearing messages" }, ttlMenuSteps(cs.ttl).map((v) => mkEl("option", { value: String(v), text: v ? fmtTtl(v) : "Off" })));
  ttl.value = String(cs.ttl || 0);
  const iss = mkEl("input", { type: "checkbox", checked: !!cs.issues, disabled: !manage || !g.secured }); // (issue mode; like every channel setting but the timer, it needs an owner)
  const tri = mkEl("select", { disabled: !manage || !g.secured, "aria-label": "Who can change an issue's status" },
    mkEl("option", { value: "", text: "The author and people with Manage messages" }), mkEl("option", { value: "everyone", text: "Everyone in the channel" }));
  tri.value = cs.issueTriage === "everyone" ? "everyone" : "";
  // what was typed comes back after the redraws a refused Save causes
  const ov = CS.ov && CS.ov.id === c.id ? CS.ov : null;
  if (ov) { name.value = ov.name; topic.value = ov.topic; slow.value = ov.slow; ann.checked = ov.ann; if ([...ttl.options].some((o) => o.value === ov.ttl)) ttl.value = ov.ttl; iss.checked = ov.iss; tri.value = ov.tri; }
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-overview-save:" + c.id, onclick: async () => {
    CS.ov = { id: c.id, name: name.value, topic: topic.value, slow: slow.value, ann: ann.checked, ttl: ttl.value, iss: iss.checked, tri: tri.value };
    const ok = await withFeedback(save, async () => {
      const n = channelSlug(name.value), t = clean(topic.value, 200);
      if (n !== c.name) await sendGov(s, { k: "rename-channel", id: c.id, name: n });
      if (t !== (c.topic || "")) await sendGov(s, { k: "topic", id: c.id, topic: t });
      const patch = {};
      if (Number(slow.value) !== (cs.slow || 0)) patch.slow = Number(slow.value);
      if (ann.checked !== !!cs.ann) patch.ann = ann.checked;
      if (Number(ttl.value) !== (cs.ttl || 0)) patch.ttl = Number(ttl.value);
      if (iss.checked !== !!cs.issues) patch.issues = iss.checked; // (issue mode)
      if ((tri.value || null) !== (cs.issueTriage || null)) patch.issueTriage = tri.value || null;
      if (Object.keys(patch).length) await sendGov(s, { k: "channel-settings", id: c.id, ...patch });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) CS.ov = null;
    renderChannelSettings();
  } });
  el.append(srvCard("Channel",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Topic" }), topic),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Slowmode" }), slow),
    mkEl("p", { class: "muted small", text: "How long people wait between their messages. People with Manage messages or Manage channels are exempt. Slowmode in threads and exempt roles: Type & options." }),
    chOverviewType(s, c, ann),
    mkEl("label", { class: "srv-field" }, mkEl("span", { itext: "⏱ Disappearing messages" }), ttl),
    mkEl("p", { class: "muted small", text: "New messages in this channel disappear for everyone after this time, and are deleted from the database. Messages sent before you turn it on stay." }),
    chOverviewIssues(s, c, iss, tri), // (issue mode)
    manage && DIS.sql === false ? mkEl("p", { class: "muted small warn-text", text: "Run setup-disappearing.sql so expired messages are also deleted from the database. Until then they are only hidden." }) : null,
    !g.secured ? mkEl("p", { class: "muted", text: "Slowmode, announcement channels, issue mode and permissions need a server owner: claim the server first." }) : null,
    manage ? saveBar(save, { discard: () => { CS.ov = null; fbReset(save.dataset.fb); renderChannelSettings(); },
      dirty: () => channelSlug(name.value) !== c.name || clean(topic.value, 200) !== (c.topic || "") || Number(slow.value) !== (cs.slow || 0) || ann.checked !== !!cs.ann
        || Number(ttl.value) !== (cs.ttl || 0) || iss.checked !== !!cs.issues || (tri.value || null) !== (cs.issueTriage || null) })
      : mkEl("p", { class: "muted", text: "You need Manage channels to change these." })));
  if (mayClear(s, c.id)) el.append(srvCard("Clear channel", // (clearing a channel)
    mkEl("p", { class: "muted small", text: `Removes every message in #${c.name} for everyone, with its threads, pins, reactions and files. New messages show as usual. It can't be undone.` }),
    mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "danger-fill", text: "Clear channel…", onclick: () => clearChannelFlow(s, c.id) }))));
}
function chOverviewType(s, c, ann) {
  if (c.plain) return null;
  return srvSwitch(ann, "📢 Announcement channel", "Only people with Manage server or Manage channels (or a channel override that allows Send messages) can post. Everyone can still read and react.");
}
function chPermsTab(s, el, c) {
  const g = s.g, cs = chanOf(g, c.id), ow = cs ? cs.ow : { r: new Map(), m: new Map() };
  const manage = iCan(s, P.MANAGE_CHANNELS), owner = isOwner(s), mine = permsIn(g, s.me), top = topPos(g, s.me);
  const canTarget = (t, tid) => manage && (owner || (t === "r" ? tid === "everyone" || rolePos(g, tid) < top : tid === s.me || (tid !== g.owner && topPos(g, tid) < top)));
  if (!CS.target) CS.target = { t: "r", tid: "everyone" };
  const T = CS.target;
  const label = (t, tid) => (t === "r" ? (tid === "everyone" ? "@everyone" : (g.roles.get(tid) || {}).name || "role") : dispName(s, tid, nameOf(s, tid)));
  // left: @everyone, then roles and members that have an override
  const list = mkEl("ul", { class: "role-list" });
  const item = (t, tid) => {
    const on = T.t === t && T.tid === tid, r = t === "r" ? g.roles.get(tid) : null;
    list.append(mkEl("li", { class: on ? "on" : "", tabindex: 0, onclick: () => { if (saveHolds($("dlgChannel"))) return; CS.target = { t, tid }; CS.draft = null; renderChannelSettings(); }, onkeydown: (e) => { if (e.key === "Enter") e.currentTarget.click(); } },
      t === "r" ? mkEl("i", { class: "dot", style: `background:${(r && r.color) || "var(--muted)"}` }) : memberAvatar(label(t, tid), tid, "avatar xs", s), mkEl("span", { class: "nm", text: label(t, tid) })));
  };
  item("r", "everyone");
  for (const rid of g.roleOrder) if (ow.r.has(rid) || (T.t === "r" && T.tid === rid)) item("r", rid);
  for (const uid of new Set([...ow.m.keys(), ...(T.t === "m" ? [T.tid] : [])])) item("m", uid);
  const add = mkEl("select", { "aria-label": "Add a role or member", disabled: !manage },
    mkEl("option", { value: "", text: "+ Add a role or member…" }),
    mkEl("optgroup", { label: "Roles" }, g.roleOrder.filter((rid) => !ow.r.has(rid) && canTarget("r", rid)).map((rid) => mkEl("option", { value: "r:" + rid, text: g.roles.get(rid).name }))),
    mkEl("optgroup", { label: "Members" }, rosterAll(s).filter((m) => !ow.m.has(m.uid) && canTarget("m", m.uid)).map((m) => mkEl("option", { value: "m:" + m.uid, text: `${dispName(s, m.uid, m.name)} ${uidTag(m.uid)}` }))));
  add.onchange = () => { if (!add.value) return; if (saveHolds($("dlgChannel"))) { add.value = ""; return; } const [t, tid] = [add.value.slice(0, 1), add.value.slice(2)]; CS.target = { t, tid }; CS.draft = null; renderChannelSettings(); };
  const left = mkEl("div", { class: "role-col" }, list, add,
    mkEl("button", { type: "button", itext: "🔒 Make read-only", disabled: !manage, title: "@everyone: deny Send messages", "data-fb": "ch-readonly:" + c.id,
      onclick: (e) => setOverride(s, c, "r", "everyone", ((ow.r.get("everyone") || [0, 0])[0]) & ~P.SEND, ((ow.r.get("everyone") || [0, 0])[1]) | P.SEND, e.currentTarget, "Read-only now") }));
  // right: the target's override, three states per permission
  const cur0 = (T.t === "r" ? ow.r : ow.m).get(T.tid) || [0, 0];
  if (!CS.draft || CS.draft.key !== T.t + T.tid) CS.draft = { key: T.t + T.tid, a: cur0[0], d: cur0[1] };
  const d = CS.draft, editable = canTarget(T.t, T.tid);
  const rows = mkEl("div", { class: "perm-list" });
  for (const [bit, name, hint] of OW_INFO) {
    const state = d.a & bit ? "allow" : d.d & bit ? "deny" : "inherit";
    const settable = editable && (owner || (mine & bit));
    const btn = (st, txt, title) => mkEl("button", { type: "button", class: "tri " + st + (state === st ? " on" : ""), text: txt, title, "aria-label": title + ": " + name, "aria-pressed": String(state === st), disabled: !settable,
      onclick: () => { d.a &= ~bit; d.d &= ~bit; if (st === "allow") d.a |= bit; if (st === "deny") d.d |= bit; renderChannelSettings(); } });
    rows.append(mkEl("div", { class: "perm" }, mkEl("span", {}, mkEl("b", { text: name }), hint ? mkEl("small", { class: "muted", text: hint }) : null),
      mkEl("span", { class: "tri-group", role: "group" }, btn("deny", "✕", "Deny"), btn("inherit", "/", "Default"), btn("allow", "✓", "Allow"))));
  }
  const box = mkEl("div", { class: "role-edit" },
    mkEl("h3", { text: label(T.t, T.tid) + " in #" + c.name }),
    mkEl("p", { class: "muted", text: T.t === "r" && T.tid === "everyone" ? "Changes everybody's permissions in this channel. Role and member overrides below win over this." : "Wins over @everyone here. A member's own override wins over their roles'." }),
    !editable ? mkEl("p", { class: "muted", text: manage ? "That role or member isn't below your top role." : "You need Manage channels to change permissions." }) : null,
    rows,
    editable && saveBar(mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": "ch-perm-save:" + c.id + T.t + T.tid, onclick: (e) => setOverride(s, c, T.t, T.tid, d.a, d.d, e.currentTarget) }), {
      before: !(T.t === "r" && T.tid === "everyone") && !!(cur0[0] || cur0[1]) && mkEl("button", { type: "button", class: "ghost danger-text", text: "Remove override", "data-fb": "ch-perm-rm:" + c.id + T.t + T.tid, onclick: (e) => setOverride(s, c, T.t, T.tid, 0, 0, e.currentTarget, "Removed") }),
      dirty: () => d.a !== cur0[0] || d.d !== cur0[1],
      discard: () => { CS.draft = null; fbReset("ch-perm-save:" + c.id + T.t + T.tid); renderChannelSettings(); } }));
  el.append(mkEl("p", { class: "muted", text: "Per-channel exceptions to the server's roles. Owners and Administrators aren't affected." }), mkEl("div", { class: "roles-grid" }, left, box));
}
// a refused change keeps the draft (CS.draft) and says why next to the button
async function setOverride(s, c, t, tid, a, d, btn = null, done = "Saved") {
  if (await withFeedback(btn, () => sendGov(s, { k: "channel-perms", id: c.id, t, tid, a, d }), { done, fail: "Not saved" })) CS.draft = null;
  renderChannelSettings();
}
