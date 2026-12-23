import { channelSlug } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { ckCur } from "../shared/keys.js";
import { $ } from "../core/constants.js";
import { isTouch, rand, store, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmFacts, fmMore } from "../kit/form.js";
import { lsEmpty, lsStats } from "../kit/list.js";
import { closePanel, panelOf, sidePanel } from "../kit/panel.js";
import { muted } from "../features/gifs.js";
import { catOf, sideGroups } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { rosterAll } from "../server/settings-dialog.js";
import { CS, openChannelSettings } from "./settings.js";
import { chanNameSays } from "./new-channel.js";
import { canSee, chanPrivate } from "./private.js";
import { accEveryone } from "./access.js";
import { typeInfo } from "./options-tab.js";
import { CH_TYPES, isPostChan, isVoiceChan } from "./forums.js";
import { aiInfoLines } from "../server/ai-modes.js";
import { dispName } from "../people/profiles.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { pinsMenu, pinsOf } from "../chat/read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { shutDrawers } from "../render/panes.js";
import { renderHead, renderLog } from "../render/log.js";
import { fillText } from "../render/highlight.js";
import { fmtWhen } from "../render/message.js";
import { openChannel } from "../ui/navigation.js";
import { ask } from "../ui/dialogs.js";
import { channelMode, MODE_INFO } from "./notify-types.js";
import { threadLastAt, threadsIn } from "../threads/rules.js";
import { threadsMenu } from "../threads/panel.js";
import { levelItems } from "../settings/notify-levels.js";
import { chanTtl, fmtTtl } from "../features/disappearing.js";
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
  const other = s.dm ? null : sideGroups(s).flatMap((g) => g.chs).find((x) => x !== c.id && !nsfwBlocked(s, s.channels.get(x)));
  log.append(lsEmpty({ icon: "age", title: s.dm ? "Age-restricted group" : "Age-restricted channel", text: `${s.dm ? "This group" : "#" + c.name} may contain content that isn't suitable for everyone. You must be 18 or older to continue.`,
    act: [other && { label: "Go back", run: () => { openChannel(s, other); } },
      { label: "Continue", primary: true, run: () => { store.set(nsfwKey(s, c.id), "1"); renderHead(); renderLog(); if (!isTouch) $("text").focus(); loadChannel(s, c.id).then(() => { if (curChannel() === c) renderLog(); }); } }] }));
  emojify(log);
}
// a channel's default notification level (the person's own choice for the channel wins; a muted server stays muted)
export function chanDefaultLevel(s, chId) {
  const n = s && s.g ? (chanOf(s.g, chId) || {}).notif : null;
  return n && !muted.server(s.id) ? n : null;
}
const guideKey = (chId) => "hive-guide-closed-" + chId, guideSig = (t) => String(t.length) + t.slice(0, 40);
export const guideRead = (chId, t) => store.get(guideKey(chId)) === guideSig(t); // this person folded these away: they know them
// the guidelines, pinned above the channel's messages (folded away per channel until they change)
// a channel's description or guidelines, formatted as a message is. s: where #channels in it can be opened from it (not in a window)
export function chSaid(t, cls = "", s = null) { const e = mkEl("div", { class: "text ch-says " + cls }); fillText(e, t, { s }); return e; }
function chanGuideEl(s, c, banner = false) {
  const t = s && s.g ? (chanOf(s.g, c.id) || {}).guide : "";
  if (!t) return null;
  const k = guideKey(c.id), sig = guideSig(t);
  const d = fmMore({ label: s.dm ? "Guidelines" : "Channel guidelines", icon: "rules", open: !banner || store.get(k) !== sig, toggle: banner && ((on) => { if (on) store.del(k); else store.set(k, sig); }) }, chSaid(t, "", s));
  d.classList.add("chan-guide"); d.classList.toggle("banner", banner);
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
    // (the name is the button for the keyboard, in a heading that reaches further for a finger: top-bar.css; the other two only make the target bigger)
    (id === "chanName" ? x.parentElement : x).onclick = c ? () => openChanInfo() : null;
    if (id === "chanName") x.tabIndex = c ? 0 : -1;
    if (c) x.title = id === "chanTopic" && c.topic ? c.topic + " · click for channel info" : "Channel info";
  }
  const p = panelOf("info");
  if (p) { if (c) p.set(chanInfoHead(s, c)).draw(); else closePanel(); }
  const q = panelOf("pins");
  if (q) { if (!c) closePanel(); else { if (q._ch !== c.id) q.set({ sub: pinsOf(s, c) }); q._ch = c.id; q.draw(); } }
}
// click its name: everything about the channel in one place
const chanInfoHead = (s, c) => ({ title: s.dm ? dmTitle(s) : (["#", "🔓"].includes((CH_TYPES[(chanOf(s.g, c.id) || {}).type] || CH_TYPES.text).icon) ? "#" : "") + c.name, sub: s.dm ? "" : s.name,
  tools: [{ icon: "bell", label: s.dm ? "Notifications for this chat" : "Notifications for this channel", run: (e) => openMenu(e.currentTarget, () => levelItems({ s, chId: c.id }), { label: "Notify me", align: "end" }) }, { icon: "gear", label: s.dm ? "Chat settings" : "Channel settings", run: () => openChannelSettings(s, c.id) }] });
export function openChanInfo() {
  const s = cur(), c = curChannel();
  if (s && c) sidePanel("info", { ...chanInfoHead(s, c), icon: "info", btn: $("chanName"), draw: drawChanInfo });
}
function drawChanInfo() {
  const s = cur(), c = curChannel();
  if (!s || !c) return null;
  const g = s.g, x = chanOf(g, c.id) || {}, made = (s.metaLog || []).find((e) => e.m.k === "channel" && e.m.id === c.id), priv = g.secured && chanPrivate(g, c.id), post = isPostChan(s, c.id), mode = channelMode(s, c.id), ttl = chanTtl(s, c.id);
  const seeing = rosterAll(s).filter((m) => canSee(s, c.id, m.uid)).length, pins = boxFor(s, c.id).pins.size, threads = threadsIn(s, c.id).length;
  const about = x.desc ? chSaid(x.desc, "info-desc", s) : null;
  // a fact: its name and what it is; nothing when it isn't set
  const line = (label, value, icon) => (value ? { label, value: mkEl("span", { itext: value }), icon } : null);
  return mkEl("div", { class: "info" },
    (c.topic || about) && mkEl("div", { class: "info-about" }, c.topic && mkEl("p", { class: "info-topic" }, c.topic), about),
    lsStats([{ icon: "users", value: String(seeing), label: s.dm ? "In it" : "Can open it", run: g.secured && !s.dm ? () => { CS.accOpen = c.id; openChannelSettings(s, c.id, "access"); } : null }, { icon: "pin", value: String(pins), label: "Pinned", run: () => pinsMenu() },
      !isVoiceChan(s, c.id) && { icon: "thread", value: String(threads), label: threads === 1 ? "Thread" : "Threads", run: () => { closePanel(); threadsMenu(); } }]),
    chanGuideEl(s, c),
    fmFacts([
      !s.dm && line("Type", typeInfo(x).label),
      !s.dm && line("Who can open it", priv ? `Private, ${seeing} ${seeing === 1 ? "person" : "people"}${g.prot && !c.plain ? (ckCur(g, c.id) ? ", with its own key" : "") : ", hidden but not secret"}` : accEveryone(s, c)),
      ...aiInfoLines(s, c, line), // who can read it, the AI helper (AI modes)
      line("Disappearing messages", ttl ? "After " + fmtTtl(ttl) : ""),
      line("Slowmode", [x.slow && fmtTtl(x.slow), x.tslow && `${fmtTtl(x.tslow)} in ${post ? "a post" : "threads"}`].filter(Boolean).join(", ")),
      line("Issue mode", x.issues && !post ? "Every new message is an issue" : ""),
      line("Age-restricted", x.nsfw ? "Yes" : ""),
      line(post ? "Posts close after" : "Threads close after", x.arch ? `${archLabel(x.arch)} without a message` : ""),
      line("Notifications", mode === "normal" ? "" : MODE_INFO[mode].choice),
      line("Default notifications", x.notif ? { all: "All messages", mentions: "Only @mentions", none: "Nothing" }[x.notif] : ""),
      line("Made", made ? `${fmtWhen(made.at)}${made.ver && made.ver.ok ? " by " + nameOf(s, made.ver.uid) : ""}` : ""),
    ]));
}
// Clone channel (Manage channels): a new channel with the same type, category, settings and
// permission overrides; no messages, threads, pins or keys. Overrides first (roles and members, then
// @everyone), so whoever clones a private channel keeps seeing the clone. → its id ("": not made)
export async function cloneChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !iCan(s, P.MANAGE_CHANNELS, chId)) return "";
  const id = rand(12), x = chanOf(s.g, chId) || { ow: { r: new Map(), m: new Map() } };
  let skipped = 0;
  // whom the copy doesn't keep out, though the original does: "" when it is as private
  const open = () => {
    const l = rosterAll(s).filter((m) => canSee(s, id, m.uid) && !canSee(s, chId, m.uid));
    return chanPrivate(s.g, chId) && !chanPrivate(s.g, id) ? "everyone can open it" : l.length === 1 ? `${dispName(s, l[0].uid, l[0].name)} can open it, and can't open #${c.name}` : l.length ? `${l.length} people can open it who can't open #${c.name}` : "";
  };
  // the dialog stays open (busy) until the clone is made with everything it may have; a refused
  // channel says why there, a refused override or setting is counted and said afterwards
  const make = async (name) => {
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
    // (one that has something I may not set myself is refused as a whole: then at least who can open it is copied)
    const V = P.VIEW_CHANNEL, put = (t, tid, a, d) => sendGov(s, { k: "channel-perms", id, t, tid, a, d });
    for (const [t, tid, [a, d]] of ows) await soft(put(t, tid, a, d).catch((e) => { if (!e.refusal || !((a | d) & V) || !((a | d) & ~V)) throw e; skipped++; return put(t, tid, a & V, d & V); }));
    const patch = {}; // every setting the channel has (also ones added later), minus the overrides
    for (const [k, v] of Object.entries(x)) if (k !== "ow" && v != null && v !== false && !(Array.isArray(v) && !v.length) && v !== 0) patch[k] = v;
    delete patch.ann; delete patch.type; // came with the channel
    delete patch.plain; delete patch.aiAt; delete patch.aiBy; delete patch.encAt; // (AI modes: not settings; ai and aiHelper are copied)
    delete patch.spk; // (who was let speak on the stage: with them in it all of this would be refused)
    if (patch.sx && !(patch.sx = patch.sx.filter((r) => s.g.roles.has(r))).length) delete patch.sx; // (with a role that is gone all of them would be refused)
    if (patch.minRole && !s.g.roles.has(patch.minRole)) { delete patch.minRole; skipped++; }
    if (Object.keys(patch).length) await soft(sendGov(s, { k: "channel-settings", id, ...patch }));
  };
  const name = await ask({ title: `Clone #${c.name}`, icon: "copy", hint: "Same settings and permissions, no messages.", label: "Name", value: (c.name + "-copy").slice(0, 40), ok: "Clone", max: 40, need: true, live: (v) => chanNameSays(s, v, id),
    run: (name) => make(name).catch((e) => { // (made, and stopped halfway: another press goes on from there. Until then it says what the copy is)
      const said = s.channels.has(id) ? `#${s.channels.get(id).name} is made, but ${open() || "not everything is copied"} so far: ${fbText(e, "").replace(/^./, (x) => x.toLowerCase())}` : fbText(e, "Not cloned");
      throw Object.assign(new Error(said), { plain: true, quiet: e.quiet, cause: e });
    }), fb: { busy: "Cloning…", done: "Cloned", fail: "" } });
  if (name === null || !s.channels.has(id)) return "";
  const slug = "#" + s.channels.get(id).name, more = open();
  if (more) toast(`${slug} made, but ${more}`, { ms: 10000, action: "Access", run: () => openChannelSettings(s, id, "access") });
  else toast(skipped ? `${slug} made, but some settings weren't allowed` : `${slug} made`);
  if (S.current === s.id) { shutDrawers(); openChannel(s, id); }
  return id;
}
// channel invites (protected servers): an invite whose link opens that channel after joining (the invite
// dialog, with that channel picked)
export function channelInvite(s, chId) { openInviteDialog(s, { ch: chId }); }
