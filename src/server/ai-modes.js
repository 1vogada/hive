import { aiModeOf, aiShut, botMarkWhy, isBotIn, P, permsIn } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { ckAllowed, ckCur, ckDue, ckOf } from "../shared/keys.js";
import { $, DEMO } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { ICON_EMOJI } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmGroup, fmMore, fmNote, fmPick, fmPoints, fmRow, fmSwitch } from "../kit/form.js";
import { lsEmpty, lsList } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { memberAvatar } from "./settings-dialog.js";
import { CH_TABS, chanIcon, chShow } from "../channels/settings.js";
import { canSee } from "../channels/private.js";
import { CK_MISSING, ckMissing, ckRotate, ckSoon, ckTick } from "../channels/keys.js";
import { ACC_NAME } from "../channels/access.js";
import { dispName } from "../people/profiles.js";
import { cur, curChannel } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { setOpenSrv } from "../settings/search.js";
import { encCard } from "../channels/encrypt.js";
import { aiHelperWhyAt } from "../plugins/ai-provider.js";

// ---------- AI modes: user-only channels, AI + users, open ----------
// Every channel says who may read it (docs/ai-modes.md):
//   "none"     User only: end-to-end encrypted, and no AI member can read it. Protected servers only.
//   "members"  AI + users: encrypted against the database and outsiders, but the server's AI members read and post.
//   "open"     a plain (Claude) channel: not encrypted at all (c.plain), readable with the public key.
//   ("legacy": an encrypted channel of an unprotected server, which anyone with the invite link reads, AI included;
//   "dm": DMs and groups, which have no AI modes.)
// Settings (signed, in the settings log):
//   {k:"channel-settings", id, ai: "none" | "members"}   Manage channels. "none" only in a protected server, never on a
//     plain channel. Without it a protected server's encrypted channel is "none": privacy first, for new AND existing
//     channels. {k:"channel", ..., ai: "members"} makes one AI + users from the start.
//   {k:"channel-settings", id, aiHelper: true | false}   the AI helper (see "AI helper") in this channel and its
//     threads; without it: off. Manage channels; in a server nobody owns (a 1-on-1 DM) any member, like the timer.
//   {k:"bot-mark", uid, on: true | false}   marks someone as an AI member (or takes the mark away). On: the owner,
//     Administrators, Manage server or Kick members (someone below them, never the owner), or anyone for
//     themselves. Off: only the owner or an Administrator.
// AI members (isBotIn): everyone whose roster entry ever said bot: true (the MCP server and claude-channel post that;
//   it sticks: a later profile without it doesn't undo it, g.botSelf) and everyone marked (g.botMark).
// How "none" is enforced (protected servers): the channel always has its own key (chan-keys, see "channel features":
//   version 1 is due at once, before its first message), wrapped only to members who aren't AI members (ckAllowed).
//   An AI member has no permissions at all in a user-only channel (permsIn), owner or Administrator or not: what it
//   posts there is dropped, it doesn't see the channel, it can't hand out or change its key, and key events that wrap
//   the key to it are refused (an older app's). Someone who held the key and becomes an AI member: a new version
//   (ckDue). Switching a user-only channel to AI + users makes a new version WITHOUT prev (aiNewVer): AI members read
//   from the switch on, never the user-only history (and people let in later read from the switch on too).
// Limits: messages from before a channel's first own key (an existing channel, from before this version) stay sealed
//   with the server key, which AI members have. An older Hive doesn't know AI modes: it can wrap the key to an AI
//   member (refused by every app of this version and the MCP server, but a dishonest bot program keeps it).
const AI_INFO = {
  none: { icon: "shield", label: "User only", line: "End-to-end encrypted. No AI can read it.", card: "End-to-end encrypted. No AI can read it.", tip: "User only: end-to-end encrypted, no AI can read it" },
  members: { icon: "bot", label: "AI + users", line: "Encrypted against the database and outsiders, but this server's AI members (like Claude) can read and post here.", card: "Encrypted, and this server's AI members, like Claude, read and write here too.", tip: "AI + users: encrypted, but this server's AI members (like Claude) can read and post here" },
  open: { icon: "globe", label: "Open (not encrypted)", line: "Not encrypted: anyone with the app's public key can read and post here, Claude included.", card: "Anyone with the app's public key can read and write here, Claude included.", tip: "Open: not encrypted, anyone with the app's public key can read this" },
  legacy: { icon: "unlock", label: "Unprotected server", line: "Encrypted, but anyone with the server's invite link can read it, AI included. Protect the server to choose.", tip: "Unprotected server: anyone with the invite link can read this channel, AI included" },
};
// chanExtraWhy's part
export function aiSettingWhy(s, g, m) {
  if ("ai" in m) {
    if (m.ai !== "none" && m.ai !== "members") return "bad AI mode";
    const c = s.channels.get(m.id);
    if (!c || c.plain) return "a channel that isn't encrypted is open to everyone";
    if (g.dm) return "no AI modes in direct messages";
    if (m.ai === "none" && !g.prot) return "user-only channels need a protected server";
  }
  if ("aiHelper" in m && typeof m.aiHelper !== "boolean") return "bad AI helper setting";
  return null;
}
export const chanAi = (s, chId) => (s && s.g ? aiModeOf(s.g, chId) : "legacy");
export const aiModeLabel = (s, chId) => (AI_INFO[chanAi(s, chId)] || AI_INFO.legacy).label;
export const aiBots = (s) => [...s.g.roster.values()].filter((r) => !r.left && !s.g.bans.has(r.uid) && isBotIn(s.g, r.uid));
export const aiBotTip = (s, uid) => (s.g.botMark.has(uid) && !s.g.botSelf.has(uid) ? "Bot (marked by " + nameOf(s, s.g.botMark.get(uid)) + "): it can't read user-only channels" : "Bot: it says it's an AI itself and can't read user-only channels");

// --- what people see
// the sidebar's badge
export function aiBadge(s, chId) {
  const mode = s.dm ? "dm" : chanAi(s, chId), i = AI_INFO[mode];
  if (!i || mode === "legacy") return null;
  return mkEl("span", { class: "ch-ai ch-ai-" + mode, ico: i.icon, title: i.tip, role: "img", "aria-label": i.tip });
}
// renderHead's hook: the banner, the message box's placeholder, the one-time notice, the ✨ buttons
export function aiHead(s, c) {
  const mode = c && s && !s.dm ? chanAi(s, c.id) : null, b = $("aiBanner");
  if (b) b.hidden = mode !== "members";
  if (mode === "members") { $("text").placeholder = `Message ${chanIcon(s, c)}${c.name} · AI can read this`; aiNoticeMaybe(s, c); }
}
// the thread panel's (threads follow their channel)
export function aiThreadHead(s, c) {
  const on = !!(c && s && !s.dm && chanAi(s, c.id) === "members"), b = $("threadAi");
  if (b) b.hidden = !on;
  if (on) $("tText").placeholder += " · AI can read this";
}
// the intro line at the top of a channel
export function aiIntro(s, c) {
  const mode = chanAi(s, c.id);
  if (ckMissing(s, c.id)) return CK_MISSING;
  if (mode === "open") return "This channel is NOT encrypted. Anyone with the app's public key can read it, Claude included.";
  if (mode === "none") return "This is the start of the channel. User only: end-to-end encrypted, and no AI can read it.";
  if (mode === "members") return "This is the start of the channel. AI + users: encrypted, but this server's AI members (like Claude) can read and post here.";
  return "This is the start of the channel. Anyone with the server's invite link can read it.";
}
// "AI can read this channel": once per channel (and again after its mode changed), until "I understand"
const aiOkKey = (s) => "hive-ai-ok-" + s.id;
const aiNames = (s) => { const l = aiBots(s).map((r) => dispName(s, r.uid, r.name)); return l.slice(0, 6).join(", ") + (l.length > 6 ? ` and ${l.length - 6} more` : ""); };
const AIN = { open: false, later: new Set() };
function aiNoticeMaybe(s, c) {
  const x = chanOf(s.g, c.id) || {}, tag = c.id + "@" + (x.aiAt || 0);
  if (AIN.open || !s.ready || x.aiBy === s.me || AIN.later.has(s.id + tag)) return; // I switched it myself: I know
  const seen = store.json(aiOkKey(s), []);
  if (Array.isArray(seen) && seen.includes(tag)) return;
  AIN.open = true;
  setTimeout(() => {
    const still = () => cur() === s && curChannel() && curChannel().id === c.id && chanAi(s, c.id) === "members";
    if (!still() || document.querySelector("dialog[open]")) { AIN.open = false; return; }
    dialogBox({ id: "dlgAiNote", title: "AI can read this channel", sub: "#" + c.name, icon: "bot", body: fmPoints([
      { icon: "bot", title: "AI members read and write here", text: aiNames(s) ? `Now: ${aiNames(s)}.` : "There are none at the moment. Any that join can read everything here." },
      { icon: "send", title: "What is written here goes to their provider", text: "To Anthropic for Claude, for example, so that it can answer. The database and people outside the server still can't read it." },
      { icon: "shield", title: "User only channels have no AI", text: "They are the ones with this shield in the channel list." }]),
    acts: [{ label: "I understand", primary: true }] }).done.then((ok) => {
      AIN.open = false;
      if (!ok) { AIN.later.add(s.id + tag); return; } // (closed without it: again after a reload)
      const l = (store.json(aiOkKey(s), []) || []).filter((t) => typeof t === "string" && !t.startsWith(c.id + "@"));
      l.push(tag); store.set(aiOkKey(s), JSON.stringify(l.slice(-500)));
    });
  }, 60);
}
// Channel info's lines
export function aiInfoLines(s, c, line) {
  if (s.dm) return [];
  const mode = chanAi(s, c.id), i = AI_INFO[mode], x = chanOf(s.g, c.id) || {};
  return [line("Who can read it", `${ICON_EMOJI[i.icon]} ${i.label}: ${i.line}`), line("AI helper", mode === "none" ? "Not in a user only channel" : x.aiHelper ? "✨ Allowed" : "Off")];
}
// the BOT tag: member list and profile card (messages: isBot). Self-declared bots and marked ones alike
export const isBotUid = (s, uid) => !!(s && s.g && uid) && (isBotIn(s.g, uid) || !!(s.g.roster.get(uid) || {}).bot);
export function aiMemberTag(s, uid) { return isBotUid(s, uid) ? mkEl("span", { class: "tag bot-tag", text: "BOT", title: aiBotTip(s, uid) }) : null; }
// In a member's menu: Mark as bot / Remove bot tag. A bot that says it's one itself
// (roster bot: true) stays one: an admin can add a mark on top (it then stays a bot whatever its roster says
// later), and "Remove bot tag" only takes that mark away
menuAdd("member", "edit", { id: "bot", name: "Mark as bot", short: "Bot", icon: "bot", at: 60, make: ({ s, uid, signed, shown }) => {
  const g = s.g;
  if (!g || !g.secured || s.dm || !signed) return null;
  const on = g.botMark.has(uid), self = g.botSelf.has(uid);
  if (botMarkWhy(g, s.me, { uid, on: !on })) return null;
  return { label: on ? (self ? "Remove my bot mark" : "Remove bot tag") : "Mark as bot", hint: self ? (on ? "It stays a bot" : "It says it's one too") : "", run: () => aiMarkFlow(s, uid, shown, !on, self) };
} });
async function aiMarkFlow(s, uid, name, on, self = false) {
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  await confirmBox({
    title: on ? `Mark ${name} as a bot?` : `Remove ${name}'s bot tag?`,
    text: on ? (self ? `${name} already says it's a bot. Your mark keeps it one even if it stops saying so.` : `For a bot or AI that didn't say it is one. ${name} gets a BOT tag, loses access to every user-only channel (they get new keys without ${name}) and can't read them anymore. What ${name} already read, it keeps.`)
      : self ? `Only your mark goes: ${name} says it's a bot itself, so it keeps its BOT tag and still can't read user-only channels.`
        : `${name} gets access to user-only channels again: the next Hive online shares their keys, with their history.`,
    ok: on ? "Mark as bot" : "Remove the mark",
    run: () => sendGov(s, { k: "bot-mark", uid, on }), fb: { busy: "Saving…", done: "Saved", fail: "Not saved" },
  });
}
// the create-channel dialog's choice: an element with .value() ("none" | "members" | "open")
export function aiPicker(s, { open = true } = {}) {
  const prot = !!(s.g && s.g.prot), card = (k, more = {}) => ({ value: k, label: AI_INFO[k].label, icon: AI_INFO[k].icon, desc: AI_INFO[k].card, ...more });
  let v = prot ? "none" : "members";
  const box = fmPick({ title: "Who can read it", look: "cards", value: v, set: (x) => { v = x; }, options: [
    card("none", prot ? { badge: "Recommended" } : { off: "Needs a protected server" }),
    prot ? card("members") : card("members", { label: "Encrypted", icon: "key", desc: "Anyone with the server's invite link can read it, AI included." }),
    open && card("open")].filter(Boolean) });
  box.value = () => v;
  return box;
}
// ---- Channel settings → AI: who can read the channel (a change asks first: the channel gets a new key, and a warning),
// who is an AI here, and the AI helper, which is something else: people's own keys in a plugin
CH_TABS.push({ id: "ai", label: "AI", icon: "bot", lead: "Whether AI members can read and write in this channel.", render: (s, el, c) => chAi(s, el, c), show: (s) => !s.dm, grp: "AI" });
function chAi(s, el, c) {
  const g = s.g, mode = chanAi(s, c.id), x = chanOf(g, c.id) || {}, may = g.secured ? iCan(s, P.MANAGE_CHANNELS, c.id) : true, bots = aiBots(s), i = AI_INFO[mode];
  const foot = "You need Manage channels to change this.";
  el.append(...[
    mode === "open" ? encCard(s, c)
      : mode === "legacy" ? fmNote({ icon: "unlock", tone: "warn", title: "Anyone with the invite link can read it", text: "AI included. Channels that no AI can read need a protected server.", act: isOwner(s) && { label: "Go to Protection", run: () => setOpenSrv(s, "overview", "Protection") } })
        : may ? fmPick({ title: "Who can read it", look: "cards", value: mode, options: ["none", "members"].map((k) => ({ value: k, label: AI_INFO[k].label, icon: AI_INFO[k].icon, desc: AI_INFO[k].card })), set: (v) => aiSwitch(s, c, v) })
          : fmGroup({ title: "Who can read it", foot }, fmRow({ icon: i.icon, title: i.label, desc: i.line })),
    g.prot && !c.plain && fmMore({ label: "What that means", icon: "info" }, fmPoints([
      { icon: "shield", title: "User only", text: "The channel has a key of its own, and AI members never get it, whatever their roles. They can't read the channel or write in it. " + ACC_NAME },
      { icon: "bot", title: "AI + users", text: "AI members get the key too. What is written here is sent to their provider to be answered, and everyone sees a warning in the channel." },
      { icon: "history", title: "Changing it", text: "AI that is let in reads from then on, not what was written before. AI that is taken out keeps what it has read. What is older than the channel's own key stays readable with the server's key, which AI members have." },
      { icon: "database", title: "The database", text: "It can't read either of them. It sees when something is posted and how much." }])),
    fmGroup({ title: "AI helper" }, may
      ? fmSwitch({ icon: "sparkle", title: "Allow the AI helper", desc: "People use an AI key of their own here, through a plugin: drafts with /ai, Catch up. In its threads too.", off: mode === "none" && "Not in a user only channel: nothing from here goes to an AI", on: mode !== "none" && !!x.aiHelper,
        more: "Such a plugin can also send messages from here to that person's AI provider, when they let it read the channel. Every Hive of this version holds to this setting, but it isn't encryption: an older Hive doesn't know it, and a changed one could copy messages anyway.", set: (on) => sendGov(s, { k: "channel-settings", id: c.id, aiHelper: on }).then(() => chShow(s, c)) })
      : fmRow({ icon: "sparkle", title: "Allow the AI helper", desc: "People use an AI key of their own here, through a plugin.", value: mode !== "none" && x.aiHelper ? "Allowed" : "Off" })),
    fmGroup({ title: "AI members in this server", more: bots.length > 0 && "A bot like Claude's says that it is an AI. Anyone else can be marked: Mark as bot, in the menu on their name or ⋯ on their profile." },
      bots.length ? lsList({ plain: true, label: "AI members", rows: bots.map((r) => ({ pic: memberAvatar(dispName(s, r.uid, r.name), r.uid, "avatar sm", s), title: dispName(s, r.uid, r.name), sub: g.botSelf.has(r.uid) ? "Says that it is an AI" : "Marked by " + nameOf(s, g.botMark.get(r.uid)) })) })
        : lsEmpty({ small: true, icon: "bot", title: "None yet", text: "A bot like Claude's says that it is an AI. Anyone else can be marked: Mark as bot, in the menu on their name." })),
  ].filter(Boolean));
}
async function aiSwitch(s, c, to) {
  const into = to === "members";
  const sure = await confirmBox({ title: into ? `Let AI read #${c.name}?` : `Make #${c.name} user only?`, icon: into ? "bot" : "shield", ok: into ? "Let AI read it" : "Make it user only",
    extra: () => fmPoints(into ? [
      { icon: "send", title: "What people write goes to an AI's provider", text: "The server's AI members, like Claude, read and write here from now on." },
      { icon: "warn", title: "Everyone is told", text: "A warning stands in the channel, and each person gets one that they have to close." },
      { icon: "history", title: "Only from now on", text: "The channel gets a new key and the old one isn't passed on. So what was written before stays out of their reach, and people who join later read from now on too." }]
      : [{ icon: "key", title: "AI members lose access", text: "The channel gets a new key that they don't get." }, { icon: "eye", title: "What they have read, they keep", text: "Nobody can take that back." }]),
    run: () => sendGov(s, { k: "channel-settings", id: c.id, ai: to }).then(() => ckSoon(s, 300)), fb: { busy: "Saving…", done: "Saved", fail: "Not saved" } });
  if (sure) chShow(s, c);
  return sure;
}
if (DEMO) window.hiveAiModes = { aiModeOf, isBotIn, aiShut, chanAi, aiBots, ckDue, ckCur, ckOf, ckAllowed, permsIn, canSee, P, sendGov: (...a) => sendGov(...a), ckRotate: (...a) => ckRotate(...a), ckTick: (...a) => ckTick(...a), aiHelperWhyAt: (...a) => aiHelperWhyAt(...a), AIN };
