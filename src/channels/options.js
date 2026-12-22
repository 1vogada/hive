import { clean } from "../shared/basics.js";
import { P, rolePos, topPos } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { ckCur } from "../shared/keys.js";
import { $ } from "../core/constants.js";
import { channelSlug, rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmFacts } from "../kit/form.js";
import { lsStats } from "../kit/list.js";
import { closePanel, panelOf, sidePanel } from "../kit/panel.js";
import { muted } from "../features/gifs.js";
import { catOf, sideGroups } from "../server/lifecycle.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { quietError } from "../server/role-picker.js";
import { rosterAll, srvCard } from "../server/settings-dialog.js";
import { openChannelSettings, renderChannelSettings } from "./settings.js";
import { canSee, chanPrivate } from "./private.js";
import { CH_TYPES, isVoiceChan } from "./forums.js";
import { aiInfoLines } from "../server/ai-modes.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { pinsMenu, pinsOf } from "../chat/read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { renderHead, renderLog } from "../render/log.js";
import { fillText } from "../render/highlight.js";
import { fmtWhen } from "../render/message.js";
import { openChannel } from "../ui/navigation.js";
import { ask } from "../ui/dialogs.js";
import { threadLastAt, threadsIn } from "../threads/rules.js";
import { threadsMenu } from "../threads/panel.js";
import { levelItems } from "../settings/notify-levels.js";
import { dmTitle } from "../dm/names.js";

// --- channel options: NSFW, icon, auto-archive, default notifications, description, guidelines
// channel-settings {nsfw: bool, icon: one emoji | null, arch: seconds (ARCH_STEPS, 0 = never),
//   notif: "all"|"mentions"|"none"|null, desc: text (1000), guide: text (2000)}
export const ARCH_STEPS = [0, 3600, 86400, 259200, 604800];
export const archLabel = (sec) => ({ 3600: "1 hour", 86400: "24 hours", 259200: "3 days", 604800: "1 week" })[sec] || "never";
// a thread with no message (or reopen) for longer than its channel's auto-archive: archived, i.e. closed
// (Manage threads or its starter reopen it; reopening counts as activity)
export function threadArchived(s, t) {
  const c = s && s.g ? chanOf(s.g, t.chId) : null;
  if (!c || !c.arch || t.closed) return false;
  const last = [threadLastAt(t), t.reopenAt || ""].sort().pop();
  return !!last && Date.now() + CLOCK.off - Date.parse(last) > c.arch * 1000;
}
// age-restricted: a click-through once per channel (this browser)
const nsfwKey = (s, chId) => "hive-nsfw-ok-" + s.id + "-" + chId;
export const nsfwBlocked = (s, c) => !!(s && s.g && c && (chanOf(s.g, c.id) || {}).nsfw && !store.get(nsfwKey(s, c.id)));
export function renderNsfwGate(s, c, log) {
  log.append(mkEl("div", { class: "nsfw-gate" },
    mkEl("div", { class: "nsfw-ico", ico: "age" }),
    mkEl("h2", { text: "Age-restricted channel" }),
    mkEl("p", { text: `#${c.name} may contain content that isn't suitable for everyone. You must be 18 or older to continue.` }),
    mkEl("div", { class: "row" },
      mkEl("button", { type: "button", class: "ghost", text: "Go back", onclick: () => { const o = sideGroups(s).flatMap((g) => g.chs).find((x) => x !== c.id && !nsfwBlocked(s, s.channels.get(x))); if (o) openChannel(s, o); } }),
      mkEl("button", { type: "button", class: "primary", text: "Continue", onclick: () => { store.set(nsfwKey(s, c.id), "1"); renderHead(); renderLog(); loadChannel(s, c.id).then(() => { if (curChannel() === c) renderLog(); }); } }))));
  emojify(log);
}
// a channel's default notification level (the person's own choice for the channel wins; a muted server stays muted)
export function chanDefaultLevel(s, chId) {
  const n = s && s.g ? (chanOf(s.g, chId) || {}).notif : null;
  return n && !muted.server(s.id) ? n : null;
}
// the guidelines, pinned above the channel's messages (folded away per channel until they change)
export function chanGuideEl(s, c, banner = false) {
  const t = s && s.g ? (chanOf(s.g, c.id) || {}).guide : "";
  if (!t) return null;
  const k = "hive-guide-closed-" + c.id, sig = String(t.length) + t.slice(0, 40);
  const d = mkEl("details", { class: "chan-guide" + (banner ? " banner" : "") }, mkEl("summary", { itext: "📜 Channel guidelines" }));
  const body = mkEl("div", { class: "guide-body" });
  fillText(body, t);
  d.append(body);
  d.open = !banner || store.get(k) !== sig;
  if (banner) d.ontoggle = () => { if (d.open) store.del(k); else store.set(k, sig); };
  emojify(d);
  return d;
}
// renderHeadExtras' hook: the guidelines banner, the ℹ button
export function chanHeadExtras(s, c) {
  let g = $("chanGuide");
  const wrap = $("log").parentElement;
  const el = c && s && !nsfwBlocked(s, c) ? chanGuideEl(s, c, true) : null;
  if (g && (!el || g.dataset.key !== c.id + "|" + el.textContent)) { g.remove(); g = null; }
  if (el && !g) { el.id = "chanGuide"; el.dataset.key = c.id + "|" + el.textContent; wrap.before(el); }
  for (const id of ["chanName", "chanTopic", "chanIcon"]) { // click the channel's name or topic: Channel info (the header has no room for one more button)
    const x = $(id);
    x.classList.toggle("info-link", !!c);
    x.onclick = c ? () => openChanInfo() : null;
    if (c) x.title = id === "chanTopic" && c.topic ? c.topic + " · click for channel info" : "Channel info";
  }
  const p = panelOf("info");
  if (p) { if (c) p.set(chanInfoHead(s, c)).draw(); else closePanel(); }
  const q = panelOf("pins");
  if (q) { if (!c) closePanel(); else { if (q._ch !== c.id) q.set({ sub: pinsOf(s, c) }); q._ch = c.id; q.draw(); } }
}
// click its name: everything about the channel in one place
const chanInfoHead = (s, c) => ({ title: s.dm ? dmTitle(s) : (["#", "🔓"].includes((CH_TYPES[(chanOf(s.g, c.id) || {}).type] || CH_TYPES.text).icon) ? "#" : "") + c.name, sub: s.dm ? "" : s.name,
  tools: [{ icon: "bell", label: "Notifications for this channel", run: (e) => openMenu(e.currentTarget, () => levelItems({ s, chId: c.id }), { label: "Notify me", align: "end" }) }, { icon: "gear", label: "Channel settings", run: () => openChannelSettings(s, c.id) }] });
export function openChanInfo() {
  const s = cur(), c = curChannel();
  if (s && c) sidePanel("info", { ...chanInfoHead(s, c), icon: "info", btn: $("chanName"), draw: drawChanInfo });
}
function drawChanInfo() {
  const s = cur(), c = curChannel();
  if (!s || !c) return null;
  const g = s.g, x = chanOf(g, c.id) || {}, made = (s.metaLog || []).find((e) => e.m.k === "channel" && e.m.id === c.id), priv = g.secured && chanPrivate(g, c.id), type = CH_TYPES[x.type] || CH_TYPES.text;
  const seeing = rosterAll(s).filter((m) => canSee(s, c.id, m.uid)).length, pins = boxFor(s, c.id).pins.size, threads = threadsIn(s, c.id).length;
  const about = x.desc ? mkEl("div", { class: "info-desc" }) : null;
  if (about) fillText(about, x.desc);
  // a fact: its name and what it is; nothing when it isn't set
  const line = (label, value, icon) => (value ? { label, value: mkEl("span", { itext: value }), icon } : null);
  return mkEl("div", { class: "info" },
    (c.topic || about) && mkEl("div", { class: "info-about" }, c.topic && mkEl("p", { class: "info-topic" }, c.topic), about),
    lsStats([{ icon: "users", value: String(seeing), label: seeing === 1 ? "Can see it" : "Can see it" }, { icon: "pin", value: String(pins), label: "Pinned", run: () => pinsMenu() },
      !isVoiceChan(s, c.id) && { icon: "thread", value: String(threads), label: threads === 1 ? "Thread" : "Threads", run: () => { closePanel(); threadsMenu(); } }]),
    chanGuideEl(s, c),
    fmFacts([
      line("Type", c.plain ? "Not encrypted, Claude can read it" : x.ann ? "Announcements" : type.label),
      line("Who can see it", priv ? `Private, ${seeing} member${seeing === 1 ? "" : "s"}${g.prot && !c.plain ? (ckCur(g, c.id) ? ", with its own key" : "") : ", hidden but not secret"}` : "Everyone here"),
      ...aiInfoLines(s, c, line), // who can read it, the AI helper (AI modes)
      line("Slowmode", x.slow ? fmtSlow(x.slow) + (x.tslow ? `, in threads ${fmtSlow(x.tslow)}` : "") : x.tslow ? `In threads ${fmtSlow(x.tslow)}` : ""),
      line("Age-restricted", x.nsfw ? "Yes" : ""),
      line("Threads close after", x.arch ? `${archLabel(x.arch)} without a message` : ""),
      line("Default notifications", x.notif ? { all: "All messages", mentions: "Only @mentions", none: "Nothing" }[x.notif] : ""),
      line("Made", made ? `${fmtWhen(made.at)}${made.ver && made.ver.ok ? " by " + nameOf(s, made.ver.uid) : ""}` : ""),
    ]));
}
// Clone channel (Manage channels): a new channel with the same type, category, settings and
// permission overrides; no messages, threads, pins or keys. Overrides first (roles and members, then
// @everyone), so whoever clones a private channel keeps seeing the clone.
export async function cloneChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !iCan(s, P.MANAGE_CHANNELS, chId)) return;
  const id = rand(12), x = chanOf(s.g, chId) || { ow: { r: new Map(), m: new Map() } };
  let skipped = 0;
  // the dialog stays open (busy) until the clone is made with everything it may have; a refused
  // channel says why there, a refused override or setting is counted and said afterwards
  const name = await ask({ title: `Clone #${c.name}`, hint: "Same settings and permissions, no messages.", value: (c.name + "-copy").slice(0, 40), ok: "Clone", max: 40,
    run: async (name) => {
      if (!clean(name, 40)) throw quietError("give it a name");
      const soft = (p) => p.catch((e) => { if (!e.refusal) throw e; skipped++; });
      if (!s.channels.has(id)) {
        const meta = { k: "channel", id, name: channelSlug(name) };
        if (c.plain) meta.plain = true;
        if (x.ann) meta.ann = true;
        if (x.type && x.type !== "text") meta.type = x.type;
        if (c.mode && c.mode !== "normal") meta.mode = c.mode;
        if (catOf(s, chId)) meta.cat = catOf(s, chId);
        await sendGov(s, meta);
      }
      skipped = 0;
      if (c.topic) await soft(sendGov(s, { k: "topic", id, topic: c.topic }));
      const ows = [...[...x.ow.m].map(([tid, o]) => ["m", tid, o]), ...[...x.ow.r].filter(([tid]) => tid !== "everyone").map(([tid, o]) => ["r", tid, o]), ...(x.ow.r.has("everyone") ? [["r", "everyone", x.ow.r.get("everyone")]] : [])];
      for (const [t, tid, o] of ows) await soft(sendGov(s, { k: "channel-perms", id, t, tid, a: o[0], d: o[1] }));
      const patch = {}; // every setting the channel has (also ones added later), minus the overrides
      for (const [k, v] of Object.entries(x)) if (k !== "ow" && v != null && v !== false && !(Array.isArray(v) && !v.length) && v !== 0) patch[k] = v;
      delete patch.ann; delete patch.type; // came with the channel
      delete patch.plain; delete patch.aiAt; delete patch.aiBy; // (AI modes: not settings; ai and aiHelper are copied)
      if (Object.keys(patch).length) await soft(sendGov(s, { k: "channel-settings", id, ...patch }));
    }, fb: { busy: "Cloning…", done: "Cloned", fail: "Not cloned" } });
  if (name === null || !s.channels.has(id)) return;
  toast(skipped ? `#${channelSlug(name)} made, but some settings weren't allowed` : `#${channelSlug(name)} made`);
  if (S.current === s.id) openChannel(s, id);
}
// Access tab: "posting requires a role", a shortcut for two overrides (@everyone: no Send messages;
// that role: Send messages)
export function postRoleCard(s, c) {
  const g = s.g, manage = iCan(s, P.MANAGE_CHANNELS, c.id), owner = isOwner(s), top = topPos(g, s.me), SEND = P.SEND;
  const ow = (chanOf(g, c.id) || { ow: { r: new Map() } }).ow, ev = ow.r.get("everyone") || [0, 0];
  const locked0 = !!(ev[1] & SEND), allowed = g.roleOrder.filter((rid) => ((ow.r.get(rid) || [0, 0])[0] & SEND));
  const pick = mkEl("select", { disabled: !manage, "aria-label": "Role that can post" }, g.roleOrder.filter((rid) => owner || rolePos(g, rid) < top).map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name })));
  const set = async (rid, btn) => {
    const ok = await withFeedback(btn, async () => {
      if (rid) { const o = ow.r.get(rid) || [0, 0]; await sendGov(s, { k: "channel-perms", id: c.id, t: "r", tid: rid, a: o[0] | SEND, d: o[1] & ~SEND }); }
      await sendGov(s, { k: "channel-perms", id: c.id, t: "r", tid: "everyone", a: ev[0] & ~SEND, d: rid ? ev[1] | SEND : ev[1] & ~SEND });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) toast(rid ? `Only ${g.roles.get(rid).name} (and whoever else is allowed) can post now` : "Everyone can post again");
    renderChannelSettings();
  };
  return srvCard("✍ Who can post",
    mkEl("p", { class: "muted small", text: locked0 ? `Posting needs a role here${allowed.length ? ": " + allowed.map((r) => g.roles.get(r).name).join(", ") : ""}.` : "Everyone who can see the channel can post (unless their roles say otherwise)." }),
    g.roleOrder.length ? mkEl("div", { class: "row" }, pick, mkEl("button", { type: "button", disabled: !manage, text: "Posting requires this role", "data-fb": "ch-postrole:" + c.id, onclick: (e) => set(pick.value, e.currentTarget) })) : mkEl("p", { class: "muted small", text: "Make a role first (Server settings → Roles)." }),
    locked0 && mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "ghost", disabled: !manage, text: "Let everyone post again", "data-fb": "ch-postall:" + c.id, onclick: (e) => set(null, e.currentTarget) })));
}
// channel invites (protected servers): an invite whose link opens that channel after joining (the invite
// dialog, with that channel picked)
export function channelInvite(s, chId) { openInviteDialog(s, { ch: chId }); }
