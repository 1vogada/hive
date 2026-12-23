import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { chanOf, SLOW_STEPS } from "../shared/gov-rules.js";
import { CH_MODES } from "../shared/messages.js";
import { rand } from "../core/helpers.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { oneEmoji } from "../ui/emoji-packs.js";
import {
  fmBtn, fmBtns, fmField, fmGroup, fmLabel, fmLive, fmNote, fmPick, fmPill, fmRow, fmSelect, fmSlider, fmSwitch,
} from "../kit/form.js";
import { fmChoose, fmEmoji } from "../kit/choose.js";
import { iCan } from "../server/governance.js";
import { CH_TABS, chDraft, chDrop, chSet, chShow, renderChannelSettings } from "./settings.js";
import { CH_TYPES, isPostChan } from "./forums.js";
import { ARCH_STEPS, archLabel } from "./options.js";
import { channelMode, MODE_INFO } from "./notify-types.js";
import { roleItems } from "../ui/choosers.js";
import { chanTtl, DIS, fmtTtl, ttlMenuSteps } from "../features/disappearing.js";
import { callsUrl } from "../calls/core.js";

// ---------- channel settings: Type & options ----------
// What kind of channel it is, how people write in it and what it does for notifications. A choice works at once (chSet).
// A forum's tags and the roles that don't wait are several things at a time: those wait for the save bar (chDraft)
CH_TABS.push({ id: "options", label: "Type & options", icon: "sliders", lead: "What kind of channel this is, and how people write in it.", dm: { label: "Options", lead: "How people write here, and what notifies them.", grp: "Chat" }, render: (s, el, c) => chOptions(s, el, c), show: (s) => s.g.secured, grp: "Channel" });
function chOptions(s, el, c) {
  const x = chanOf(s.g, c.id) || {}, type = CH_TYPES[x.type] ? x.type : "text", post = isPostChan(s, c.id);
  if (!iCan(s, P.MANAGE_CHANNELS, c.id)) { el.append(chOptFacts(s, c, x, type)); return; }
  const d = chDraft("options"), key = "ch-options:" + c.id, real = { tags: x.tags || [], sx: rolesLeft(s, x.sx) };
  const patch = () => Object.fromEntries(Object.entries({ tags: d.tags && tidyTags(d.tags), sx: d.sx && [...d.sx].sort() }).filter(([k, v]) => v && canon(v) !== canon(real[k])));
  const save = fmBtn({ label: "Save", primary: true, fbKey: key, fb: { fail: "Not saved" }, run: async () => { await sendGov(s, { k: "channel-settings", id: c.id, ...patch() }); chDrop("options"); renderChannelSettings(); } });
  el.append(...[!s.dm || type !== "text" ? chTypePick(s, c, x, type) : null, post && chPosts(s, c, x, d), chWriting(s, c, x, type, d, real), ...chNotify(s, c, x), chMore(s, c, x, post),
    saveBar(save, { dirty: () => Object.keys(patch()).length > 0, discard: () => { chDrop("options", key); renderChannelSettings(); } })].filter(Boolean));
}
const rolesLeft = (s, list) => (list || []).filter((r) => s.g.roles.has(r)).sort();
const tidyTags = (l) => l.map((t) => ({ id: t.id, n: clean(t.n, 24), e: oneEmoji(t.e || "") || null })).filter((t) => t.n).slice(0, 20);

// announcements: a text channel that only its managers write in. To whoever sets it up that is a type of its own
const TYPE_ANN = { icon: "megaphone", label: "Announcements", line: "Only people who manage it write. Everyone reads and reacts." };
export const typeInfo = (x) => (x.ann && !["forum", "media", "voice", "stage"].includes(x.type) ? TYPE_ANN : CH_TYPES[x.type] || CH_TYPES.text);
function chTypePick(s, c, x, type) {
  const now = type === "text" && x.ann ? "ann" : type;
  const list = [["text", CH_TYPES.text], ["ann", TYPE_ANN], ...["forum", "media"].map((k) => [k, CH_TYPES[k]]), ...["voice", "stage"].filter((k) => callsUrl() || k === type).map((k) => [k, CH_TYPES[k]])];
  return fmPick({ title: "Type", look: "cards", value: now, more: "Messages that are here now stay when you change it. A forum or a media channel only shows posts, so pick Text again to see them. An older Hive shows every type as a normal channel.",
    options: list.map(([k, t]) => ({ value: k, label: t.label, desc: t.line, icon: t.icon, off: k === "ann" && c.plain ? "Not for a channel that isn't encrypted" : "" })),
    set: (k) => { const to = k === "ann" ? { type: "text", ann: true } : k === "text" ? { type: "text", ann: false } : { type: k }; if (to.type === type) delete to.type; if (to.ann === !!x.ann) delete to.ann; return chSet(s, c, to); } });
}

// ---- a forum's and a media channel's posts: their order and the tags to choose from
function chPosts(s, c, x, d) {
  const tags = d.tags || (x.tags || []).map((t) => ({ ...t })), keep = () => { d.tags = tags; };
  return fmGroup({ title: "Posts" },
    fmSelect({ title: "Sorted by", desc: "How the list starts. Everyone can sort it their own way.", options: SORTS, value: x.fsort || "latest", set: (v) => chSet(s, c, { fsort: v }) }),
    fmLive((again) => {
      const boxes = tags.map((t, i) => {
        const f = fmField({ aria: `Tag ${i + 1}`, value: t.n, max: 24, placeholder: "Question, bug, idea…", enter: "next", input: (v) => { t.n = v; keep(); },
          front: fmEmoji({ label: `Emoji of tag ${i + 1}`, title: "Emoji of the tag", value: t.e || "", hold: "tag", none: "No emoji", set: (e) => { t.e = e || null; keep(); } }),
          back: fmBtn({ icon: "x", ghost: true, cls: "icon-btn", tip: "Take it away", aria: `Take away tag ${i + 1}`, run: () => drop(i) }) });
        f.input.onkeydown = (e) => {
          if (e.isComposing) return;
          if (e.key === "Enter") { e.preventDefault(); if (i + 1 < tags.length) boxes[i + 1].input.focus(); else if (f.value.trim()) add(); } else if (e.key === "Backspace" && !f.value) { e.preventDefault(); drop(i); }
        };
        return f;
      });
      const at = (i) => { const l = again().querySelectorAll(".fm-in"), to = l[Math.max(0, Math.min(i, l.length - 1))]; if (to) to.focus(); };
      const add = () => { if (tags.length >= 20) return; tags.push({ id: rand(6), n: "", e: null }); keep(); at(tags.length - 1); };
      const drop = (i) => { tags.splice(i, 1); keep(); at(i - 1); };
      return fmLabel({ label: "Tags", cls: "ch-tags", hint: tags.length < 20 ? "People give a post up to five, and can show only the posts with one of them." : "That's all 20. Take one away first." }, boxes, tags.length < 20 && fmBtns(fmBtn({ label: tags.length ? "Add another" : "Add a tag", icon: "plus", small: true, run: add })));
    }));
}
const SORTS = [["latest", "Latest activity"], ["created", "Newest posts"]];

// ---- writing in it: who may, how often, and for how long it stays
const slowSays = (post) => `How long someone waits between two ${post ? "posts" : "messages"}.`;
const slowStops = SLOW_STEPS.map((v) => [v, v ? fmtTtl(v) : "Off"]);
function chWriting(s, c, x, type, d, real) {
  const sx = d.sx || real.sx, post = isPostChan(s, c.id), slow = (o, k) => fmSlider({ ...o, stops: slowStops, value: x[k] || 0, def: 0, rest: 600, set: (v) => chSet(s, c, { [k]: v }) });
  return fmGroup({ title: "Writing" },
    type !== "text" && !c.plain && fmSwitch({ title: "Only managers write", desc: "People with Manage server or Manage channels, and whoever Permissions lets write here. Everyone else reads and reacts.", on: !!x.ann, set: (on) => chSet(s, c, { ann: on }) }),
    slow({ title: "Slow mode", desc: slowSays(post), more: "People with Manage messages or Manage channels never wait. Every Hive leaves out a message that came too soon, so nobody gets around it." }, "slow"),
    slow({ title: post ? "Slow mode for replies" : "Slow mode in threads", desc: post ? "The same, inside a post." : `The same, in every thread of this ${s.dm ? "group" : "channel"}.` }, "tslow"),
    (x.slow > 0 || x.tslow > 0 || sx.length > 0) && fmRow({ title: "Roles that don't wait", desc: "Besides everyone with Manage messages or Manage channels.", ctl: fmChoose({ many: true, max: 25, value: sx, items: () => roleItems(s), add: "Add a role", empty: { icon: "medal", title: "No roles yet", text: "Make one in Server settings, Roles." }, set: (v) => { d.sx = v; } }) }),
    chTtlRow(s, c));
}
// disappearing messages, also for a direct message and for a server nobody owns, where it is on Overview
export function chTtlRow(s, c) {
  const ttl = chanTtl(s, c.id), may = s.dm && s.dm.kind === "dm" ? true : iCan(s, P.MANAGE_CHANNELS, c.id), desc = "New messages go after this long, for everyone and from the database.", more = "Messages from before stay. A line in the chat says who changed it.";
  if (!may) return fmRow({ title: "Disappearing messages", desc, value: ttl ? "After " + fmtTtl(ttl) : "Off" });
  return [fmSelect({ title: "Disappearing messages", desc, more, options: ttlMenuSteps(ttl).map((v) => [v, v ? "After " + fmtTtl(v) : "Off"]), value: ttl, set: (v) => chSet(s, c, { ttl: Number(v) }) }),
    DIS.sql === false && fmNote({ tone: "warn", title: "Only hidden so far", text: "Run setup-disappearing.sql so messages whose time is up are deleted from the database too." })];
}

// ---- notifications: what a message here does (channels/notify-types.js), and how much people get until they choose
const BEGIN_LEVELS = [["all", "All messages"], ["mentions", "Only @mentions"], ["none", "Nothing"]];
const chNotify = (s, c, x) => [
  fmPick({ title: "Notifications", value: channelMode(s, c.id), options: CH_MODES.map((k) => ({ value: k, label: MODE_INFO[k].label, desc: MODE_INFO[k].line, icon: MODE_INFO[k].icon || "bell" })), set: (mode) => sendGov(s, { k: "channel-mode", id: c.id, mode }).then(() => chShow(s, c)) }),
  fmGroup({}, fmSelect({ title: "To begin with", desc: `For everyone who hasn't picked a level for this ${s.dm ? "group" : "channel"}.`, off: channelMode(s, c.id) !== "normal" && "Only counts while notifications are Normal", options: [["", s.dm ? "As in other chats" : "The server's default"], ...BEGIN_LEVELS], value: x.notif || "", set: (v) => chSet(s, c, { notif: v || null }) }))];

// ---- the rest: threads that went quiet, issue mode (features/issues.js), age-restricted
const TRIAGE = [["", "Who wrote it, and Manage messages"], ["everyone", "Everyone"]];
const chMore = (s, c, x, post) => fmGroup({ title: "More" },
  fmSelect({ title: post ? "Close quiet posts" : "Close quiet threads", desc: "After this long without a message. Whoever started one opens it again, or someone with Manage threads.", options: ARCH_STEPS.map((v) => [v, v ? "After " + archLabel(v) : "Never"]), value: x.arch || 0, set: (v) => chSet(s, c, { arch: Number(v) }) }),
  !s.dm && fmSwitch({ title: "Issue mode", desc: "Every new message becomes an issue: open, in progress, done or won't fix.", more: "Replies don't count. Whoever wrote it and people with Manage messages change what it is; /archive done puts away the finished ones.", off: post && "Not in a forum or a media channel", on: !!x.issues && !post, set: (on) => chSet(s, c, { issues: on }),
    sub: x.issues && !post ? fmSelect({ title: "Who changes an issue", options: TRIAGE, value: x.issueTriage || "", set: (v) => chSet(s, c, { issueTriage: v || null }) }) : [] }),
  fmSwitch({ title: "Age-restricted", desc: "Everyone clicks through a warning the first time they open it.", on: !!x.nsfw, set: (on) => chSet(s, c, { nsfw: on }) }));

// ---- the same for someone who can't change it: to read
function chOptFacts(s, c, x, type) {
  const t = typeInfo(x), post = isPostChan(s, c.id), said = (list, v) => (list.find((o) => o[0] === v) || list[0])[1], sx = rolesLeft(s, x.sx), wait = (v) => (v ? fmtTtl(v) : "Off");
  return fmGroup({ title: "How it is set up", foot: s.dm ? "Only the group's owner can change this." : "You need Manage channels to change this." },
    !s.dm && fmRow({ icon: t.icon, title: "Type", desc: t.line, value: t.label }),
    post && fmRow({ icon: "sliders", title: "Posts are sorted by", value: said(SORTS, x.fsort || "latest") }),
    post && (x.tags || []).length > 0 && fmRow({ icon: "tag", title: "Tags", ctl: x.tags.map((g) => fmPill((g.e ? g.e + " " : "") + g.n)) }),
    type !== "text" && x.ann && fmRow({ icon: "megaphone", title: "Only managers write", desc: "Everyone else reads and reacts.", value: "On" }),
    fmRow({ icon: "slow", title: "Slow mode", desc: slowSays(post), value: wait(x.slow) }),
    (x.tslow > 0 || x.slow > 0) && fmRow({ icon: "thread", title: post ? "Slow mode for replies" : "Slow mode in threads", value: wait(x.tslow) }),
    sx.length > 0 && fmRow({ icon: "medal", title: "Roles that don't wait", ctl: sx.map((r) => fmPill(s.g.roles.get(r).name)) }),
    fmRow({ icon: "timer", title: "Disappearing messages", desc: "How long new messages stay, for everyone.", value: x.ttl ? "After " + fmtTtl(x.ttl) : "Off" }),
    fmRow({ icon: "bell", title: "Notifications", desc: MODE_INFO[channelMode(s, c.id)].line, value: MODE_INFO[channelMode(s, c.id)].label }),
    x.arch > 0 && fmRow({ icon: "archive", title: post ? "Quiet posts close" : "Quiet threads close", value: "After " + archLabel(x.arch) }),
    x.issues && !post && fmRow({ icon: "issue", title: "Issue mode", desc: "Every new message is an issue. Changed by: " + said(TRIAGE, x.issueTriage || "").toLowerCase() + ".", value: "On" }),
    x.nsfw && fmRow({ icon: "age", title: "Age-restricted", value: "Yes" }));
}
