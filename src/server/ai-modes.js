import { $, DEMO } from "../core/constants.js";
import { rand, store } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { UID_RE } from "../core/identity.js";
import { ICON_EMOJI } from "../ui/icons.js";
import { iCan, P, permsIn, topPos } from "./governance.js";
import { chanOf } from "./gov-apply.js";
import { nameOf } from "./rekey.js";
import { mkEl, srvCard } from "./settings-dialog.js";
import { CH_TABS, chanIcon, renderChannelSettings } from "../channels/settings.js";
import { canSee } from "../channels/private.js";
import { ckAllowed, ckCur, ckDue, ckOf, ckRotate, ckSoon, ckTick } from "../channels/keys.js";
import { dispName } from "../people/profiles.js";
import { cur, curChannel } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { cfDialog } from "../settings/prefs.js";
import { encCard } from "../channels/encrypt.js";
import { aiHelperWhyAt } from "../plugins/ai-provider.js";

// ---------- AI modes: user-only channels, AI + users, open ----------
// Every channel says who may read it (README "AI modes"):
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
  none: { icon: "shield", label: "User only", line: "End-to-end encrypted. No AI can read it.", tip: "User only: end-to-end encrypted, no AI can read it" },
  members: { icon: "bot", label: "AI + users", line: "Encrypted against the database and outsiders, but this server's AI members (like Claude) can read and post here.", tip: "AI + users: encrypted, but this server's AI members (like Claude) can read and post here" },
  open: { icon: "globe", label: "Open (not encrypted)", line: "Not encrypted: anyone with the app's public key can read and post here, Claude included.", tip: "Open: not encrypted, anyone with the app's public key can read this" },
  legacy: { icon: "unlock", label: "Unprotected server", line: "Encrypted, but anyone with the server's invite link can read it, AI included. Protect the server to choose.", tip: "Unprotected server: anyone with the invite link can read this channel, AI included" },
};
export function isBotIn(a, uid) { return !!a && !!uid && !!((a.botSelf && a.botSelf.has(uid)) || (a.botMark && a.botMark.has(uid))); }
// the mode of a channel in a governance state (s.g or an authAt snapshot)
export function aiModeOf(a, ch) {
  const c = a && a.chans ? a.chans.get(ch) : null;
  if (c && c.plain) return "open";
  if (!a || a.dm) return a ? "dm" : "legacy";
  if (!a.prot) return "legacy";
  return c && c.ai === "members" ? "members" : "none";
}
// an AI member in a user-only channel: no permissions, no key
export function aiShut(a, uid, ch) { return !!ch && isBotIn(a, uid) && aiModeOf(a, ch) === "none"; }
// the current channel key version was made while the channel was user only, and it isn't anymore: a new version
// without prev is due before AI members get anything
export function aiNewVer(g, ch, cur) { return !!cur && cur.ai === "none" && aiModeOf(g, ch) !== "none"; }
// a channel-settings event with only the AI helper (servers nobody owns may change that, like the timer)
export const helperOnly = (m) => "aiHelper" in m && !("ttl" in m) && !("slow" in m) && !("ann" in m) && !("ai" in m);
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
export function botMarkWhy(g, actor, m) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || typeof m.on !== "boolean") return "bad member";
  if (m.on && m.uid === actor) return null; // anyone may say they're an AI
  const mine = permsIn(g, actor);
  if (m.on ? !(mine & (P.ADMIN | P.MANAGE_SERVER | P.KICK)) : !(mine & P.ADMIN)) return m.on ? "missing Kick members, Manage server or Administrator" : "only the owner or an Administrator can take an AI mark away";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  return null;
}
export const chanAi = (s, chId) => (s && s.g ? aiModeOf(s.g, chId) : "legacy");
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
  if (mode === "open") return "This channel is NOT encrypted. Anyone with the app's public key can read it, Claude included.";
  if (mode === "none") return "This is the start of the channel. User only: end-to-end encrypted, and no AI can read it.";
  if (mode === "members") return "This is the start of the channel. AI + users: encrypted, but this server's AI members (like Claude) can read and post here.";
  return "This is the start of the channel. Anyone with the server's invite link can read it.";
}
// "AI can read this channel": once per channel (and again after its mode changed), until "I understand"
const aiOkKey = (s) => "hive-ai-ok-" + s.id;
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
    const dlg = cfDialog("dlgAiNote");
    dlg.classList.add("ai-note-dlg");
    const bots = aiBots(s).map((r) => dispName(s, r.uid, r.name));
    const done = (ok) => {
      AIN.open = false;
      if (ok) {
        const l = (store.json(aiOkKey(s), []) || []).filter((t) => typeof t === "string" && !t.startsWith(c.id + "@"));
        l.push(tag); store.set(aiOkKey(s), JSON.stringify(l.slice(-500)));
      } else AIN.later.add(s.id + tag); // Esc: again after a reload
      if (dlg.open) dlg.close();
    };
    dlg.oncancel = () => done(false);
    dlg.append(mkEl("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); done(true); } },
      mkEl("h3", { ico: "bot", text: "AI can read this channel" }),
      mkEl("p", { text: `#${c.name} is an AI + users channel. It's encrypted against the database and outsiders, but this server's AI members can read and post here, and messages here are sent to Claude (Anthropic) or the other AI members' providers to be answered.` }),
      mkEl("p", { class: "muted small", text: bots.length ? "AI members now: " + bots.join(", ") + "." : "There are no AI members in the server right now, but any that join can read everything here." }),
      mkEl("p", { class: "muted small", itext: "🛡 Channels marked User only are the ones no AI can read." }),
      mkEl("div", { class: "row end" }, mkEl("button", { type: "submit", class: "primary", text: "I understand" }))));
    dlg.showModal();
  }, 60);
}
// Channel info's lines
export function aiInfoLines(s, c, line) {
  if (s.dm) return [];
  const mode = chanAi(s, c.id), i = AI_INFO[mode], x = chanOf(s.g, c.id) || {};
  return [line("Who can read it", `${ICON_EMOJI[i.icon]} ${i.label}: ${i.line}`), line("AI helper", x.aiHelper ? "✨ Allowed" + (mode === "none" ? " (never with messages as context)" : "") : "Off")];
}
// the BOT tag: member list and profile card (messages: isBot). Self-declared bots and marked ones alike
export const isBotUid = (s, uid) => !!(s && s.g && uid) && (isBotIn(s.g, uid) || !!(s.g.roster.get(uid) || {}).bot);
export function aiMemberTag(s, uid) { return isBotUid(s, uid) ? mkEl("span", { class: "tag bot-tag", text: "BOT", title: aiBotTip(s, uid) }) : null; }
// right-click a member, or the profile card's ⋯: Mark as bot / Remove bot tag. A bot that says it's one itself
// (roster bot: true) stays one: an admin can add a mark on top (it then stays a bot whatever its roster says
// later), and "Remove bot tag" only takes that mark away
export function aiMemberItems(s, uid) {
  const g = s.g;
  if (!g || !g.secured || s.dm || !UID_RE.test(uid || "")) return [];
  const marked = g.botMark.has(uid), self = g.botSelf.has(uid), name = dispName(s, uid, nameOf(s, uid));
  if (!marked && !botMarkWhy(g, s.me, { uid, on: true })) return [{ label: self ? "Mark as bot (it says it's one too)…" : "Mark as bot…", icon: "bot", run: () => aiMarkFlow(s, uid, name, true, self) }];
  if (marked && !botMarkWhy(g, s.me, { uid, on: false })) return [{ label: self ? "Remove my bot mark (it stays a bot)…" : "Remove bot tag…", icon: "bot", run: () => aiMarkFlow(s, uid, name, false, self) }];
  return [];
}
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
  const prot = !!(s.g && s.g.prot), name = "aimode" + rand(4);
  const opts = [
    ["none", "🛡 User only", prot ? "End-to-end encrypted. No AI can read it. (recommended)" : "Needs a protected server.", !prot],
    ["members", prot ? "🤖 AI + users" : "🔐 Encrypted", prot ? "Encrypted, but this server's AI members (like Claude) can read and post." : "Unprotected server: anyone with the invite link can read it, AI included.", false],
    open && ["open", "🌐 Open (not encrypted)", "Anyone with the app's public key can read and post, Claude included.", false],
  ].filter(Boolean);
  const box = mkEl("fieldset", { class: "ai-pick" }, mkEl("legend", { text: "Who can read it" }),
    opts.map(([v, l, d, off]) => mkEl("label", { class: "check" + (off ? " off" : "") },
      mkEl("input", { type: "radio", name, value: v, disabled: off, checked: v === (prot ? "none" : "members") }),
      mkEl("span", {}, mkEl("b", { itext: l }), mkEl("br"), mkEl("small", { class: "muted", text: d })))));
  box.value = () => (box.querySelector("input:checked") || {}).value || (prot ? "none" : "members");
  return box;
}
// Channel settings → AI
CH_TABS.push({ id: "ai", label: "AI", render: (s, el, c) => chAiTab(s, el, c), show: (s) => !s.dm, grp: "AI" });
function chAiTab(s, el, c) {
  const g = s.g, mode = chanAi(s, c.id), x = chanOf(g, c.id) || {};
  const manage = g.secured ? iCan(s, P.MANAGE_CHANNELS, c.id) : true;
  const bots = aiBots(s), name = "chai" + c.id;
  const radio = (v, l, d, off) => mkEl("label", { class: "check" + (off ? " off" : "") },
    mkEl("input", { type: "radio", name, value: v, checked: mode === v, disabled: off || !manage }),
    mkEl("span", {}, mkEl("b", { itext: l }), mkEl("br"), mkEl("small", { class: "muted", text: d })));
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-ai-save:" + c.id, onclick: async () => {
    const want = (el.querySelector(`input[name="${name}"]:checked`) || {}).value;
    if (!want || want === mode) return;
    const sure = await confirmBox(want === "members"
      ? { title: `Let AI read #${c.name}?`, text: "From now on this server's AI members (like Claude) can read and post here, and messages are sent to their AI provider to be answered. Everyone sees a warning. Messages sent while it was user only stay out of their reach: the channel gets a new key and the old one isn't passed on (so people who join later read from now on too).", ok: "Let AI read it" }
      : { title: `Make #${c.name} user only?`, text: "AI members lose access: the channel gets a new key they don't get. What they already read, they keep.", ok: "Make it user only" });
    if (!sure) return;
    await withFeedback(save, async () => { await sendGov(s, { k: "channel-settings", id: c.id, ai: want }); ckSoon(s, 300); }, { done: "Saved", fail: "Not saved" });
    renderChannelSettings();
  } });
  const i = AI_INFO[mode];
  el.append(srvCard("Who can read #" + c.name,
    mkEl("p", { class: "ai-now ai-now-" + mode, itext: `${ICON_EMOJI[i.icon]} ${i.label}: ${i.line}` }),
    c.plain ? encCard(s, c)
      : mkEl("div", { class: "ai-pick" },
        radio("none", "🛡 User only", g.prot ? "End-to-end encrypted. AI members never get this channel's key: they can't read it, post in it or see it, whatever their roles." : "Needs a protected server: in this one, anyone with the invite link can read every channel.", !g.prot),
        radio(g.prot ? "members" : "legacy", g.prot ? "🤖 AI + users" : "🔐 Encrypted", g.prot ? "Encrypted against the database and outsiders, but AI members can read and post. Everyone sees a warning in the channel." : "Unprotected server: anyone with the invite link can read it, AI included.", !g.prot)),
    !c.plain && manage && g.prot ? saveBar(save, { discard: () => renderChannelSettings() }) : null,
    !c.plain && g.prot && !manage ? mkEl("p", { class: "muted", text: "You need Manage channels to change this." }) : null,
    mkEl("details", {}, mkEl("summary", { text: `AI members in this server: ${bots.length}` }),
      mkEl("p", { class: "muted small", text: bots.map((r) => dispName(s, r.uid, r.name)).join(", ") || "none" }),
      mkEl("p", { class: "muted small", text: "Bots like Claude's MCP server say they're AI themselves. Someone who doesn't can be marked: right-click them → Mark as AI member." }))));
  // the AI helper: separate from who reads the channel
  const sw = mkEl("input", { type: "checkbox", checked: !!x.aiHelper, disabled: !manage });
  sw.onchange = () => withFeedback(null, () => sendGov(s, { k: "channel-settings", id: c.id, aiHelper: sw.checked }), { done: sw.checked ? "AI helper allowed here" : "AI helper off here", fail: "Not changed" }).then(() => renderChannelSettings());
  el.append(srvCard("✨ AI helper",
    mkEl("label", { class: "check" }, sw, mkEl("span", {}, mkEl("b", { text: "Allow the AI helper" }), mkEl("br"),
      mkEl("small", { class: "muted", text: "Lets people use their own AI key here through a plugin (the AI helper: drafts with /ai, Catch up), and in its threads. Off by default." }))),
    mkEl("p", { class: "muted small", text: mode === "none"
      ? "Never in a user-only channel: Hive refuses every AI request there, whatever this switch says."
      : "With it on, such a plugin can also send messages from here to the person's AI provider, if they let it read the channel." }),
    mkEl("p", { class: "muted small", text: "Kept by every Hive app of this version, not by encryption: older Hive apps don't know this setting and still offer the helper, and a modified app could copy messages anyway." }),
    !manage ? mkEl("p", { class: "muted", text: "You need Manage channels to change this." }) : null));
}
if (DEMO) window.hiveAiModes = { aiModeOf, isBotIn, aiShut, chanAi, aiBots, ckDue, ckCur, ckOf, ckAllowed, permsIn, canSee, P, sendGov: (...a) => sendGov(...a), ckRotate: (...a) => ckRotate(...a), ckTick: (...a) => ckTick(...a), aiHelperWhyAt: (...a) => aiHelperWhyAt(...a), AIN };
