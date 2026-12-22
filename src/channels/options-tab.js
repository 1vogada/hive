import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { chanOf, SLOW_STEPS } from "../shared/gov-rules.js";
import { rand, toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { oneEmoji } from "../ui/emoji-packs.js";
import { iconGlyph, iconName } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { iCan } from "../server/governance.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { srvCard, srvSwitch } from "../server/settings-dialog.js";
import { CH_TABS, CS, renderChannelSettings } from "./settings.js";
import { CH_TYPES } from "./forums.js";
import { ARCH_STEPS, archLabel } from "./options.js";

// --- Channel settings → Options: the channel features' channel-settings fields, one Save for all
CH_TABS.push({ id: "options", label: "Type & options", icon: "sliders", lead: "What kind of channel this is, and how people write in it.", render: (s, el, c) => chOptionsTab(s, el, c), show: (s) => s.g.secured, grp: "Channel" });
// what an Options field is when the channel doesn't set it (to compare a kept draft with)
const OPT_DEF = { tslow: 0, sx: [], type: "text", fsort: "latest", tags: [], icon: null, nsfw: false, arch: 0, notif: null, desc: "", guide: "" };
function chOptionsTab(s, el, c) {
  const g = s.g, real = chanOf(g, c.id) || {}, manage = iCan(s, P.MANAGE_CHANNELS, c.id);
  // a refused Save keeps the draft (CS.opt): the cards show it, Save still compares with the real settings
  const draft = CS.opt && CS.opt.id === c.id ? CS.opt.patch : null;
  const cs = draft ? { ...real, ...draft } : real;
  const fields = []; // {key, cur, get}: what Save compares and sends
  const field = (key, cur, get) => fields.push({ key, cur: draft && key in draft ? (key === "sx" ? (real.sx || []).filter((r) => g.roles.has(r)).sort() : real[key] ?? OPT_DEF[key] ?? null) : cur, get });
  const sel = (label, opts, value) => { const x = mkEl("select", { disabled: !manage, "aria-label": label }, opts.map(([v, t]) => mkEl("option", { value: String(v), text: t }))); x.value = String(value); return x; };
  const cards = [];
  // slowmode extras
  const slowOpts = SLOW_STEPS.map((v) => [v, v ? fmtSlow(v) : "Off"]);
  const tslow = sel("Thread slowmode", slowOpts, cs.tslow || 0);
  field("tslow", cs.tslow || 0, () => Number(tslow.value));
  const sxBoxes = mkEl("div", { class: "perm-list" });
  const sxNow = new Set(cs.sx || []);
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), cb = mkEl("input", { type: "checkbox", checked: sxNow.has(rid), disabled: !manage, "data-rid": rid, "aria-label": r.name });
    sxBoxes.append(mkEl("label", { class: "perm" }, mkEl("span", { class: "role-line" }, mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), mkEl("b", { text: r.name })), cb));
  }
  field("sx", [...sxNow].filter((r) => g.roles.has(r)).sort(), () => [...sxBoxes.querySelectorAll("input:checked")].map((x) => x.dataset.rid).sort());
  cards.push(srvCard("🐢 Slowmode",
    mkEl("p", { class: "muted small", text: `This channel: ${cs.slow ? fmtSlow(cs.slow) : "off"} (Overview). Every Hive drops messages sent faster than the slowmode from people who aren't exempt.` }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Slowmode in its threads" }), tslow),
    mkEl("h4", { text: "Roles that are exempt" }), g.roleOrder.length ? sxBoxes : mkEl("p", { class: "muted small", text: "No roles yet." }),
    mkEl("p", { class: "muted small", text: "People with Manage messages or Manage channels are always exempt." })));
  chOptionCards(s, c, cs, manage, field, sel, cards); // the other options (types, NSFW, archive, …)
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-options-save:" + c.id, onclick: async () => {
    const patch = {};
    for (const f of fields) { const v = f.get(); if (canon(v) !== canon(f.cur)) patch[f.key] = v; }
    if (!Object.keys(patch).length) { CS.opt = null; return toast("Nothing changed"); }
    CS.opt = { id: c.id, patch };
    if (await withFeedback(save, () => sendGov(s, { k: "channel-settings", id: c.id, ...patch }), { done: "Saved", fail: "Not saved" })) CS.opt = null;
    renderChannelSettings();
  } });
  el.append(...cards, manage ? saveBar(save, { dirty: () => fields.some((f) => canon(f.get()) !== canon(f.cur)), discard: () => { CS.opt = null; fbReset(save.dataset.fb); renderChannelSettings(); } })
    : mkEl("p", { class: "muted", text: "You need Manage channels to change these." }));
}
// more Options cards: the channel's type and tags
function chOptionCards(s, c, cs, manage, field, sel, cards) {
  const type = sel("Channel type", Object.entries(CH_TYPES).map(([k, x]) => [k, iconGlyph(iconName(x.icon)) + x.label]), CH_TYPES[cs.type] ? cs.type : "text");
  field("type", CH_TYPES[cs.type] ? cs.type : "text", () => type.value);
  const fsort = sel("Default sort", [["latest", "Latest activity"], ["created", "Newest posts"]], cs.fsort || "latest");
  field("fsort", cs.fsort || "latest", () => fsort.value);
  const rows = mkEl("div", { class: "tag-rows" });
  const tagRow = (x = { id: "", n: "", e: null }) => {
    const e = mkEl("input", { value: x.e || "", maxLength: 16, placeholder: "🏷", disabled: !manage, class: "tag-emoji", "aria-label": "Tag emoji" });
    const n = mkEl("input", { value: x.n, maxLength: 24, placeholder: "Tag name", disabled: !manage, class: "tag-name", "aria-label": "Tag name" });
    const row = mkEl("div", { class: "tag-row", "data-id": x.id || rand(6) }, e, n, manage && mkEl("button", { type: "button", class: "icon-btn", ico: "x", title: "Remove tag", onclick: () => row.remove() }));
    rows.append(row);
  };
  for (const x of cs.tags || []) tagRow(x);
  field("tags", cs.tags || [], () => [...rows.querySelectorAll(".tag-row")].map((r) => ({ id: r.dataset.id, n: clean(r.querySelector(".tag-name").value, 24), e: oneEmoji(r.querySelector(".tag-emoji").value.trim()) || null })).filter((x) => x.n).slice(0, 20));
  cards.push(srvCard("💬 Type: text, forum, media or voice",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Channel type" }), type),
    mkEl("p", { class: "muted small", text: "Forum: every post is a thread with a title and tags, shown as a list. Media: every post needs a picture or video, shown as a gallery. Voice: people join it to talk. Messages already here stay; older Hives show a normal channel." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Posts sorted by (default)" }), fsort),
    mkEl("h4", { text: "Tags for posts" }), rows,
    manage && mkEl("button", { type: "button", text: "+ Add tag", onclick: () => { if (rows.children.length < 20) tagRow(); } })));
  chOptionCards2(s, c, cs, manage, field, sel, cards);
}
// (and the channel options)
function chOptionCards2(s, c, cs, manage, field, sel, cards) {
  const icon = mkEl("input", { value: cs.icon || "", maxLength: 16, placeholder: "#", disabled: !manage, class: "tag-emoji", "aria-label": "Channel icon" });
  field("icon", cs.icon || null, () => oneEmoji(icon.value.trim()) || null);
  const nsfw = mkEl("input", { type: "checkbox", checked: !!cs.nsfw, disabled: !manage });
  field("nsfw", !!cs.nsfw, () => nsfw.checked);
  const arch = sel("Auto-archive", ARCH_STEPS.map((v) => [v, v ? archLabel(v) : "Never"]), cs.arch || 0);
  field("arch", cs.arch || 0, () => Number(arch.value));
  const notif = sel("Default notifications", [["", "The server's default"], ["all", "All messages"], ["mentions", "Only @mentions"], ["none", "Nothing"]], cs.notif || "");
  field("notif", cs.notif || null, () => notif.value || null);
  const desc = mkEl("textarea", { value: cs.desc || "", maxLength: 1000, rows: 3, disabled: !manage, placeholder: "Longer than the topic: what goes here, links, who to ask (Channel info: click the channel's name)", "aria-label": "Description" });
  desc.value = cs.desc || "";
  field("desc", cs.desc || "", () => desc.value.replace(/\r/g, "").trim());
  const guide = mkEl("textarea", { value: cs.guide || "", maxLength: 2000, rows: 4, disabled: !manage, placeholder: "Pinned above the messages (and the new-post form). Formatting works.", "aria-label": "Guidelines" });
  guide.value = cs.guide || "";
  field("guide", cs.guide || "", () => guide.value.replace(/\r/g, "").trim());
  cards.push(srvCard("⚙ Channel options",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Icon (an emoji instead of #)" }), icon),
    srvSwitch(nsfw, "🔞 Age-restricted channel", "Everyone clicks through a warning the first time they open it."),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Archive threads after no messages for" }), arch),
    mkEl("p", { class: "muted small", text: "Archived threads are closed (Manage threads or whoever started one can reopen it) and listed at the bottom." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Default notifications" }), notif),
    mkEl("p", { class: "muted small", text: "For people who haven't picked a level for this channel themselves." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Guidelines" }), guide)));
}
