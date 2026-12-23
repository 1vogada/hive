import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuKinds } from "../kit/menu-parts.js";
import { lsEmpty, lsFind } from "../kit/list.js";
import { ACCF } from "../account/trusted.js";
import { iCan } from "../server/governance.js";
import { locked } from "../protected/keys.js";
import { openJoins } from "../protected/invite-dialog.js";
import { rpLive } from "../server/role-picker.js";
import { openServerSettings, SD, SRV_TABS, srvGo } from "../server/settings-dialog.js";
import { CH_TABS, chGo, CS, openChannelSettings } from "../channels/settings.js";
import { isPostChan } from "../channels/forums.js";
import { SOUNDS } from "./sound-theme.js";
import { cur, curChannel } from "../render/render.js";
import { KEY_ACTS } from "./keys.js";
import { prefs } from "./prefs.js";
import { keysFixed } from "./shortcuts.js";
import { closeUserSettings, US_TABS, usGo, usId, usTabOf } from "./page.js";
import { mayClear } from "../channels/clear.js";

// ---- settings search (settings regroup): one box at the top of the nav in User, Server and Channel settings.
// Entries {label, path, words, run}: every word typed has to be in the label, the path or the words (any case). Enter
// or a click runs it: open that page and setFlash its heading or row (the titles below are the texts on the page, so a
// renamed row needs its entry renamed too; a title that isn't on the page, e.g. a row shown only when signed in, just
// opens the page). The index is hand-written so it can carry other words people search for ("dark mode", "mute").
// [page id, title on the page ("" = the page itself; "Dim|Background": Dim, or where that is while it doesn't show), more words
//  (also what can be picked there: "friends only", "ctrl + enter sends"),
//  what it is called here when that isn't its title, when() → is it on this person's page at all]
export const US_FIND = [
  ["calls", "Devices", "microphone mic camera webcam speakers headset voice video call"],
  ["calls", "Show device names|Devices", "microphone camera speakers unknown labels allow permission"],
  ["calls", "Calls", "call"],
  ["calls", "Push to talk|Calls", "ptt hold a key microphone mute talk button"],
  ["calls", "Noise suppression|Calls", "background noise fan krisp microphone"],
  ["calls", "Ring when someone calls|Calls", "ringing ringtone incoming call sound"],
  ["calls", "Soundboard|Calls", "sounds in a call hear mute"],
  ["calls", "Soundboard volume|Soundboard|Calls", "sounds in a call louder quieter"],
  ["calls", "Privacy", "call encryption encrypted every call is end-to-end encrypted always"],
  ["account", "Hive account", "sign in sign up log in login create account register trusted limits"],
  ["account", "Username|Hive account", "login name copy my username"],
  ["account", "Password|Hive account", "change password"],
  ["account", "Recovery code|Hive account", "forgot password recover reset"],
  ["account", "Identity and server sync|Hive account", "sync devices"],
  ["account", "Sign out of this device|Hive account", "log out logout leave shared computer"],
  ["account", "Where you're signed in|Hive account", "devices sessions sign out other devices log out everywhere lost phone stolen new sign-in"],
  ["account", "Trusted accounts|Hive account", "manager limits bigger files trust", "", () => ACCF.manager],
  ["account", "Your identity", "key signing signature"],
  ["account", "User ID", "uid id"],
  ["account", "Safety number", "verify fingerprint"],
  ["account", "Setup wizard", "first run onboarding start again setup and signing out"],
  ["account", "Delete my account|Hive account", "delete account remove close account erase"],
  ["profile", "", "how others see me card"],
  ["profile", "Display name", "change my name rename"],
  ["profile", "Pronouns", "pronouns she he they"],
  ["profile", "Name style", "name colour color gradient font glow shimmer"],
  ["profile", "Profile picture", "avatar photo picture pictures"],
  ["profile", "Banner", "cover picture header"],
  ["profile", "Banner colour", "card colour color accent"],
  ["profile", "About me", "bio description text about you"],
  ["profile", "Local time", "time zone timezone clock"],
  ["profile", "Birthday", "birth date"],
  ["profile", "Only in one server|Nickname", "nickname per server name picture"],
  ["status", "", "online idle away do not disturb dnd invisible offline"],
  ["status", "Custom status", "status message emoji what's up clear after in a meeting lunch holiday don't clear 30 minutes 1 hour 4 hours today pick a day and time"],
  ["privacy", "Who can send you direct messages", "dm direct messages pm private messages friends and people in your servers friends only nobody"],
  ["privacy", "Who can send you friend requests", "friends friend request directory findable username everyone friends of friends people in your servers nobody"],
  ["privacy", "Appear offline (Invisible)", "invisible hide my online status"],
  ["privacy", "Show when you're typing", "typing indicator is typing"],
  ["privacy", "Hide the chat when I look away", "blur blurred hide messages window focus screen shoulder privacy"],
  ["privacy", "Blocked people", "block blocked unblock nobody is blocked"],
  ["privacy", "Read receipts", "seen read receipts"],
  ["privacy", "Channels that aren't encrypted", "plain unencrypted open lock claude"],
  ["privacy", "What is encrypted, and what isn't", "encryption end-to-end database sees"],
  ["data", "This device", "storage space used identity servers"],
  ["data", "Install Hive as an app", "install pwa app shortcut"],
  ["data", "Back up your keys and chats|Encrypted backup", "backup export save keys chats messages file archive download make"],
  ["data", "Open a backup|Encrypted backup", "restore backup import keys read old chats"],
  ["data", "Export settings|Export and import settings", "backup export json file"],
  ["data", "Import settings|Export and import settings", "import json file"],
  ["data", "Clear local data", "reset wipe delete everything clear storage cache cookies danger"],
  ["appearance", "Theme", "dark mode light mode colours colors theme night my system automatic cards effects"],
  ["appearance", "Make your own from this theme|Edit this theme|Theme", "custom theme new theme editor make my own theme share theme code colours colors accent scrollbar", "Your own theme"],
  ["appearance", "Make your own from this theme|Edit this theme|Theme", "channel cards smash knock chips hover animation slide left right direction see-through transparent channel list sidebar background glass card tilt lean 3d floating rounded intensity strength blur opacity tint corners radius margin rim padding spacing distance speed",
    "Channel cards, see-through or glass channel list (your own theme › Effects)"],
  ["appearance", "Make your own from this theme|Edit this theme|Theme", "member cards member list members right panel see-through transparent glass card tilt lean knock chips slide",
    "Member cards, see-through or glass member list (your own theme › Effects)"],
  ["appearance", "Add a theme someone shared", "theme code import paste hive-theme"],
  ["appearance", "Background", "wallpaper picture image gradient background colour none one colour dusk ember mist your own picture"],
  ["appearance", "Dim|Background", "background dim darker readability"],
  ["appearance", "Blur|Background", "background blur"],
  ["appearance", "Behind the whole app|Background", "background everywhere whole app channel list see-through panels opacity"],
  ["menus", "Group long menus", "right-click menus context menu sections grouped fold look"],
  ["menus", "Smaller menus", "right-click menus context menu compact dense tight rows"],
  ["menus", "Sections you left open|Group long menus", "reset open the usual sections again"],
  ["menus", "Your menus", "right-click menus context menu customise customize hide entries order reorder quick buttons row favourite favorite message channel server person"],
  ["appearance", "UI icons", "icons line icons emoji icons buttons hive icons your device's"],
  ["appearance", "Emoji style", "emoji apple twitter twemoji native ios discord twemoji your device's"],
  ["appearance", "Use my emoji style for everyone's messages", "emoji others sender"],
  ["appearance", "More about how Hive looks", "compact mode text size menus contrast"],
  ["accessibility", "Animations", "reduced motion reduce motion animation motion sickness my system"],
  ["accessibility", "Theme effects", "effects glow gradients calm fx sparkle"],
  ["accessibility", "Lighter effects", "slow computer weak laptop performance lag blur glass gpu graphics faster lite"],
  ["accessibility", "Message text size", "font size chat font bigger smaller text letters zoom larger"],
  ["accessibility", "The theme's message font and colours", "font typeface message text style weight line height shadow colours colors ignore theme readability"],
  ["accessibility", "Text size in the message box", "font size typing box composer"],
  ["accessibility", "Contrast", "high contrast theme readable electric drone"],
  ["accessibility", "How readable your theme is|Contrast", "contrast ratio readability check wcag"],
  ["accessibility", "Keyboard", "keyboard shortcuts screen reader see them all change the shortcuts"],
  ["messages", "Compact|Layout", "dense density avatars cozy cosy layout", "Compact mode"],
  ["messages", "Message bubbles", "bubbles chat bubbles use bubbles messenger whatsapp imessage speech bubbles and cards"],
  ["messages", "My messages on the right", "bubbles right side mine own messages align"],
  ["messages", "Message cards", "cards card frosted glass blur panels boxes rounded messages groups translucent"],
  ["messages", "Space between message groups", "spacing gap padding"],
  ["messages", "Formatting", "markdown bold italic code"],
  ["messages", "Big emoji", "jumbo emoji large"],
  ["messages", "Name styles", "name color colour gradient glow shimmer badges"],
  ["messages", "Video embeds", "youtube video player embed links link preview files and effects"],
  ["messages", "File previews", "files attachments pdf audio text preview"],
  ["messages", "Message effects", "confetti fireworks hearts effect animation"],
  ["messages", "Greentext", "quote > lines 4chan"],
  ["messages", "Other people's > lines", "greentext quotes 4chan"],
  ["messages", "Quick reactions", "reactions react emoji right-click menu long-press favourite favorite most used frequent my own picks custom change reorder reacting and replying hive's right now"],
  ["messages", "Start counting again|Quick reactions", "forget reaction counts most used"],
  ["messages", "Swipe to reply", "swipe gesture touch phone reply"],
  ["messages", "Reset layout and text size", "reset message display default"],
  ["chatbox", "Sending", "enter key ctrl enter new line send shift enter sends ctrl + enter sends"],
  ["chatbox", "Ask before sending long messages", "long message confirm"],
  ["chatbox", "Show when you're typing", "typing indicator is typing"],
  ["chatbox", "Preview before sending", "preview confirm before send"],
  ["chatbox", "@name and #channel suggestions", "mention autocomplete names people channels hashtag while you type"],
  ["chatbox", ":emoji: suggestions", "emoji autocomplete"],
  ["chatbox", "Turn :name: into emoji", "shortcodes emoji"],
  ["chatbox", "Turn :) into emoji", "emoticons smileys"],
  ["chatbox", "Slash command hints", "commands slash /"],
  ["chatbox", "Spellcheck", "spelling spell check autocorrect typos"],
  ["chatbox", "Keep drafts per channel", "drafts unsent"],
  ["chatbox", "Formatting preview under the box", "markdown preview"],
  ["chatbox", "Message box buttons", "buttons drawer bar toolbar move drag layout ^"],
  ["chatbox", "Buttons to show", "hide button gif emoji poll checklist attach files formatting send add files"],
  ["chatbox", "Box height before it scrolls", "height size message box"],
  ["notifications", "Popups for new messages|On this device", "desktop notifications popups browser push permission blocked test popups are on off show me one your browser blocks popups"],
  ["notifications", "Notifications when Hive is closed", "push phone background closed app web push mobile notification"],
  ["notifications", "Number on the app icon", "badge unread count taskbar dock icon"],
  ["notifications", "Sounds", "sound ding ping audio mute notification sound"],
  ["notifications", "Play a sound with a notification|Sounds", "sound on off silent mute"],
  ["notifications", "Which one|Sounds", "which sound pick another one play listen"],
  ["notifications", "Volume|Sounds", "loud quiet sound volume"],
  ["notifications", "A sound of your own|Sounds", "custom sound upload mp3"],
  ["notifications", "Words that alert you", "keyword alerts keywords highlight words what notifies you"],
  ["notifications", "Servers you join", "default level all mentions nothing new servers"],
  ["notifications", "Let /important through Do not disturb", "dnd important"],
  ["notifications", "Quiet hours", "quiet hours schedule night sleep do not disturb dnd automatic time"],
  ["notifications", "Do not disturb every day|Quiet hours", "from until night"],
  ["notifications", "When a friend comes online", "friend online alert ping comes online"],
  ["notifications", "Tell me when a friend comes online|When a friend comes online", "which friends all of them only some"],
  ["notifications", "Every server and chat", "mute server channel direct message level per server notifications"],
  ["language", "Time format", "clock 24-hour 12-hour am pm automatic"],
  ["language", "Language", "english locale dates hive is in english"],
  ["language", "Your local time", "time zone timezone clock on your profile"],
  ["keybinds", "", "shortcuts hotkeys keyboard keys change rebind moving around windows and lists"],
  ["plugins", "Browse plugins|Your plugins", "store gallery find new install add plugins add-ons games"],
  ["plugins", "Your plugins", "installed added plugins add-ons turn on off stop remove"],
  ["plugins", "Plugin permissions|Permissions", "permission manager what plugins may do allow deny ask every time recent use"],
  ["plugins", "From your servers|Your plugins", "server plugins turn off for me"],
  ["plugins", "Install updates automatically|Your plugins", "plugin updates check for updates look for new versions"],
  ["plugins", "Developer mode", "plugins from a link file outside write your own"],
  ["plugins", "Allow plugins from outside Hive|Developer mode", "unknown sources sideload third party link file risk"],
  ["ai", "Provider", "ai anthropic claude openai openrouter gpt whose ai"],
  ["ai", "API key", "ai key anthropic claude openai save remove test"],
  ["ai", "Model|API key", "ai model claude haiku sonnet opus fable gpt"],
  ["ai", "Plugins that may use it", "ai key plugins ai helper usage"],
  ["ai", "What leaves this device, and where it works", "ai key privacy data sent stays on this device"],
];
// every theme and every shortcut by its name
US_FIND.push(...HiveTheme.PRESET_ORDER.filter((k) => k !== "system").map((k) => ["appearance", HiveTheme.PRESETS[k].name + "|Theme", "theme colours colors " + (HiveTheme.PRESETS[k].desc || "")]),
  ...KEY_ACTS.map(([, , text]) => ["keybinds", text.split(": ")[0], "shortcut hotkey key " + text]),
  ...Object.entries(SOUNDS).filter(([k]) => k !== "custom").map(([, x]) => ["notifications", x.label + "|Which one|Sounds", "notification sound ding"]));
// all of them that are there for whoever looks, with the keys that can't be changed and the themes they made themselves
export const usFinds = () => [...US_FIND.filter((x) => !x[4] || x[4]()), ...keysFixed().flatMap(([title, rows]) => rows.map(([keys, what]) => ["keybinds", what, `shortcut key ${title} ${keys.join(" ")}`])),
  ...prefs.themes.map((th) => ["appearance", th.name + "|Theme", "theme colours colors my own"])];
// the server's and the channel's pages (SRV_TABS / CH_TABS ids): also found from User settings while one is open. The fourth:
// when it is on the page of whoever looks (they may change it, or there is something to read); without one it always is
const srvRuns = (s) => iCan(s, P.MANAGE_SERVER), srvProt = (s) => !!s.g.prot && !locked(s), srvOnce = (s) => srvRuns(s) || !!s.vo;
export const SRV_FIND = [
  ["overview", "", "server icon banner picture look members online"],
  ["overview", "Name", "server name rename", srvRuns],
  ["overview", "Description", "server description what it is about", srvRuns],
  ["overview", "Ownership", "owner transfer claim"],
  ["overview", "Protection", "protect protected secure kicks reset server key encryption not protected what protecting it changes"],
  ["overview", "Nickname and picture…", "nickname picture bio per server profile you in this server"],
  ["overview", "Your safety number", "safety number identity compare verify"],
  ["overview", "New server like this one…", "copy layout template clone duplicate server", (s) => s.g.secured && !locked(s)],
  ["overview", "Leave or delete", "leave server delete server"],
  ["roles", "", "role roles new create give take permissions rights may can rank order outrank colour color admin administrator moderator everyone duplicate"],
  ["roles", "Roles people pick themselves", "role picker pick groups interests post self-assignable reaction roles", (s) => s.g.secured && s.g.roleOrder.length > 0 && (iCan(s, P.MANAGE_ROLES) || rpLive(s.g).length > 0)],
  ["members", "", "members people remove someone kick give role roles nickname timeout timed out warn warned joined newest"],
  ["invites", "Invites", "invite link qr code expire share one link for everyone"],
  ["invites", "Asking to join", "join requests waiting let in turn down", (s) => srvProt(s) && (s.g.approval === "manual" || openJoins(s).length > 0)],
  ["invites", "Links that work", "invites list revoke", srvProt],
  ["invites", "Links that stopped working|Links that work", "expired used up revoked invites", (s) => srvProt(s) && [...s.g.invites.values()].some((i) => i.revoked || (i.exp && i.exp <= Date.now()) || (i.max && (s.g.admits.get(i.id) || new Set()).size >= i.max))],
  ["invites", "Who lets people in", "join approval approve manual automatic moderator", (s) => srvProt(s) && srvRuns(s)],
  ["emoji", "", "custom emoji upload add picture rename server emoji sticker"],
  ["sounds", "", "sound sounds soundboard upload add call voice"],
  ["welcome", "Show it to new people", "welcome screen message new members onboarding"],
  ["welcome", "Rules", "server rules accept agree"],
  ["welcome", "Roles they can pick", "self-assignable roles role picker pick roles"],
  ["panic", "", "panic button raid spam lockdown lock links slowmode stop joins emergency what it does"],
  ["commands", "Commands", "custom commands slash fixed answer wifi rules autoreply new command how commands work"],
  ["badges", "Badges", "badge award medal emoji mark after behind name winner trophy give take back who has it people new"],
  ["stats", "Statistics", "statistics stats analytics insights numbers count charts table busy hours weekdays active quiet channels messages per day week month year growth joined 7 days 30 days 90 days when people write"],
  ["bans", "", "ban unban banned lift blocked what a ban does"],
  ["audit", "", "audit log history who changed deleted moderation actions ignored forged"],
  ["receipts", "Read receipts", "receipts read seen delivered ticks received only received + read all your servers"],
  ["receipts", "What is told to whom", "who sees that i read it stored"],
  ["viewonce", "View-once mode", "view once disappear after seen ephemeral what it means how it works"],
  ["viewonce", "Goes away", "view-once disappear seconds after everyone saw it", srvOnce],
  ["viewonce", "At the latest", "view-once longest days", srvOnce],
  ["edithist", "Edit history", "edits edited old earlier versions history show edit history what it does"],
  ["plugins", "Plugins", "server plugins add-ons turn on for everyone what plugins may do required games dice on in this server what a plugin can and can't do here"],
  ["bots", "Bots", "bot claude mcp commands what bots may do abilities pause command word messages a minute rate limit how a bot gets here"],
  ["approvals", "Bot approvals", "approve reject refuse bot proposals requests approvals waiting history waiting for approval how this works what bots may ask for"],
];
const inPosts = (s, c) => isPostChan(s, c.id), inTalk = (s, c) => !inPosts(s, c), inServer = (s) => !s.dm, chNow = (s, c) => chanOf(s.g, c.id) || {};
const chEdits = (s) => (s.dm && s.dm.kind === "dm" ? false : !s.g.secured || iCan(s, P.MANAGE_CHANNELS)), chRuns = (s, c) => iCan(s, P.MANAGE_CHANNELS, c.id); // (the page Overview, the others)
export const CH_FIND = [
  ["overview", "Name", "channel name rename icon emoji", inServer],
  ["overview", "Topic", "channel topic name and topic", inServer],
  ["overview", "Description", "channel description info more to read", (s, c) => (s.g.secured && chEdits(s)) || !!chNow(s, c).desc],
  ["overview", "Guidelines", "rules guidelines read first", (s, c) => (s.g.secured && chEdits(s)) || !!chNow(s, c).guide],
  ["overview", "Category", "move in the channel list group", (s) => inServer(s) && chEdits(s)],
  ["overview", "Disappearing messages", "disappear timer expire ephemeral self-destruct ttl", (s) => !s.g.secured],
  ["overview", "How it is set up", "type access permissions who can open it who can write at a glance"],
  ["overview", "Make a copy", "duplicate clone channel copy and keep", (s) => inServer(s) && chEdits(s)],
  ["overview", "Export the messages", "save download transcript archive", inTalk],
  ["overview", "Clear channel", "clear or delete all messages wipe purge", (s, c) => mayClear(s, c.id)],
  ["overview", "Delete channel", "remove channel", (s) => inServer(s) && chEdits(s)],
  ["options", "Type", "text announcements forum media gallery posts channel type", inServer],
  ["options", "Sorted by|Posts are sorted by", "sort order of posts", inPosts],
  ["options", "Tags", "post tags", (s, c) => inPosts(s, c) && (chRuns(s, c) || (chNow(s, c).tags || []).length > 0)],
  ["options", "Slowmode", "writing slow mode rate limit wait exempt roles that don't wait"],
  ["options", "Slowmode in threads", "slow mode thread", (s, c) => inTalk(s, c) && (chRuns(s, c) || chNow(s, c).slow > 0 || chNow(s, c).tslow > 0)],
  ["options", "Slowmode for replies", "slow mode post", (s, c) => inPosts(s, c) && (chRuns(s, c) || chNow(s, c).slow > 0 || chNow(s, c).tslow > 0)],
  ["options", "Disappearing messages", "disappear timer expire ephemeral self-destruct ttl"],
  ["options", "Notifications", "silent important mute channel"],
  ["options", "To begin with", "default notifications mentions everything", chRuns],
  ["options", "Close quiet threads|Quiet threads close", "auto-archive threads archive", (s, c) => inTalk(s, c) && (chRuns(s, c) || chNow(s, c).arch > 0)],
  ["options", "Close quiet posts|Quiet posts close", "auto-archive posts archive", (s, c) => inPosts(s, c) && (chRuns(s, c) || chNow(s, c).arch > 0)],
  ["options", "Issue mode", "issues bugs ideas tracker triage", (s, c) => inServer(s) && (chRuns(s, c) || (!!chNow(s, c).issues && inTalk(s, c)))],
  ["options", "Age-restricted", "nsfw age 18+ adult", (s, c) => chRuns(s, c) || !!chNow(s, c).nsfw],
  ["access", "Private channel", "who can see hide hidden lock visibility truly private its own key encryption who can open it only you everyone here"],
  ["access", "Limit it further", "minimum lowest role keep out", chRuns],
  ["perms", "Permissions", "permissions overrides role permissions member override allow deny what is different here"],
  ["perms", "Read only|Only managers write", "lock who can write post announcement writing", inTalk],
  ["ai", "AI", "who can read it claude bots user only"],
  ["ai", "AI helper", "allow the ai helper plugin"],
  ["ai", "AI members in this server", "bots claude"],
];
const partOf = (title) => title.split("|").slice(1).join(" "); // the part of the page it is in: found by that too
export const setNorm = (t) => String(t || "").toLowerCase().replace(/[\s ]+/g, " ").replace(/^[^\p{L}\p{N}@:>/]+/u, "").trim();
// words: the typed words; entries: [{label, path, words, run}] → the matches, best first (a label that starts with
// the first word, then labels holding every word, then the entry's own words; only when none of those match, what
// just its page's name matches). A typed word matches the start of a word: "ban" finds Bans, not Banner.
const setWords = (t) => " " + setNorm(t).replace(/[^\p{L}\p{N}@>/+]+/gu, " ") + " "; // ":emoji:" is the word emoji
// When nothing has them all, the words that only say what somebody wants to do with it are left out: "turn off notifications".
const FILL = new Set("a an the my me i in on off of to do does how can turn switch disable enable change set make with for is stop".split(" "));
export function setFind(entries, words, whole = false) {
  words = words.map((w) => setWords(w).trim()).join(" ").split(" ").filter(Boolean);
  const hits = findAll(entries, words), main = words.filter((w) => !FILL.has(w));
  return whole || hits.length || main.length === words.length ? hits : findAll(entries, main);
}
function findAll(entries, words) {
  const out = [], has = (hay, w) => hay.includes(" " + w);
  if (!words.length) return [];
  for (const e of entries) {
    const lab = setWords(e.label), own = lab + setWords(e.words), hay = own + setWords(e.path);
    if (!words.every((w) => has(hay, w))) continue;
    out.push([e, lab.startsWith(" " + words[0]) ? 0 : words.every((w) => has(lab, w)) ? 1 : words.every((w) => has(own, w)) ? 2 : 3]);
  }
  const best = out.some((x) => x[1] < 3);
  return out.filter((x) => !best || x[1] < 3).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}
// the search box with its list of matches. onQuery(text) on every change (the nav hides its pages while there is text)
export function setSearchBox({ entries, onQuery = () => {}, q = "" }) {
  const id = usId(), find = lsFind({ label: "Search settings", value: q, id, input: () => draw() }), input = find.input;
  input.classList.add("set-q");
  for (const [k, v] of [["aria-controls", id + "-r"], ["aria-describedby", id + "-n"], ["enterkeyhint", "go"]]) input.setAttribute(k, v);
  const list = mkEl("div", { id: id + "-r", class: "set-hits", role: "group", "aria-label": "Matching settings", hidden: true });
  const live = mkEl("p", { id: id + "-n", class: "set-live", "aria-live": "polite" });
  const draw = () => {
    const words = setNorm(input.value).split(" ").filter(Boolean);
    list.textContent = "";
    list.hidden = !words.length;
    onQuery(input.value);
    if (!words.length) { live.textContent = ""; return; }
    const hits = setFind(entries(), words).slice(0, 40);
    live.textContent = hits.length ? `${hits.length} setting${hits.length === 1 ? "" : "s"} found` : "Nothing found";
    if (!hits.length) list.append(lsEmpty({ small: true, icon: "search", title: "Nothing found", text: "Try another word, like dark, sound, emoji or invite." }));
    for (const e of hits) list.append(mkEl("button", { type: "button", class: "set-hit", onclick: () => e.run() }, e.icon && icon(e.icon),
      mkEl("span", {}, mkEl("span", { class: "set-hit-t", text: e.label }), mkEl("span", { class: "set-hit-p", text: e.path }))));
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) { const b = list.querySelector(".set-hit"); if (b) { e.preventDefault(); b.click(); } }
    else if (e.key === "ArrowDown") { const b = list.querySelector(".set-hit"); if (b) { e.preventDefault(); b.focus(); } }
  });
  list.onkeydown = (e) => {
    const all = [...list.querySelectorAll(".set-hit")], i = all.indexOf(document.activeElement);
    if (i < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); const j = i + (e.key === "ArrowDown" ? 1 : -1); (j < 0 ? input : all[Math.min(j, all.length - 1)]).focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); input.focus(); }
  };
  return { el: mkEl("div", { class: "set-search" }, find, live, list), input, draw };
}
// scroll to the heading / setting called title inside root and flash it; the focus goes to the control itself: its box, its
// choice, its switch, else its button (on a touch screen not into a text box, which would open the keyboard), else to the
// heading. false: not on the page
const FLASH_SEL = ".fm-h, .fm-t, .fm-lab, legend";
// title: "Dim|Background" tries Dim, then its section (a row that only shows sometimes)
export function setFlash(root, title) {
  // (one that is folded away counts too: its fold is opened)
  const folds = (n) => { const out = [], own = n.closest("summary"); for (let d = n.closest("details"); d; d = d.parentElement.closest("details")) if (!d.open && !(own && own.parentElement === d)) out.push(d); return out; };
  const all = [...root.querySelectorAll(FLASH_SEL)], open = all.filter((n) => n.getClientRects().length && !folds(n).length), shut = all.filter((n) => folds(n).length);
  let hit = null;
  for (const t of String(title || "").split("|")) {
    const want = setNorm(t), find = (l) => l.find((n) => setNorm(n.textContent) === want) || l.find((n) => setNorm(n.textContent).startsWith(want));
    hit = want && (find(open) || find(shut));
    if (hit) break;
  }
  if (!hit) return false;
  for (const d of folds(hit)) d.open = true;
  // (a heading over one thing alone is the name of that)
  const under = hit.matches("h3.fm-h") && hit.closest(".fm-group"), alone = under && under.querySelectorAll(".fm-field, .fm-row, .fm-pick, .fm-note, .ls-row, .ls-empty").length === 1 ? under.querySelector(".fm-field, .fm-row, .fm-pick") : null;
  const box = alone || (hit.matches("h3.fm-h") ? hit : hit.closest(".fm-item, .fm-row, .fm-opt, .fm-field, .fm-tick, .fm-picture, fieldset") || hit);
  box.scrollIntoView({ block: "center" });
  hit.scrollIntoView({ block: "nearest" }); // (a group higher than the screen: its name is what was looked for)
  box.classList.remove("set-flash");
  void box.offsetWidth; // restart the flash on a second jump
  box.classList.add("set-flash");
  setTimeout(() => box.classList.remove("set-flash"), 2200);
  // (what only explains, puts back, takes out or adds an emoji is not the control)
  const first = (sel) => [...box.querySelectorAll(sel)].find((c) => !c.disabled && c.getClientRects().length);
  const own = box.matches("button:not(:disabled)") ? box : first("input[type=radio]:checked") || first("input:not([type=file]), select, textarea") || first("button:not(.fm-q, .fm-undo, .fm-chip-x, .fm-in-b, .fm-dots, .ls-act)");
  const ctl = own && !(isTouch && own.matches("textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color])")) ? own : null;
  if (ctl) ctl.focus({ preventScroll: true });
  else { if (!hit.hasAttribute("tabindex")) hit.tabIndex = -1; hit.focus({ preventScroll: true }); }
  return true;
}
// a server's / channel's entries for the search (only the pages this person sees there)
export function srvFindEntries(s, prefix = "") {
  if (!s || !s.g) return [];
  const tabs = SRV_TABS.filter((t) => !t.show || t.show(s));
  const out = [];
  for (const t of tabs) out.push({ label: t.label, icon: t.icon, path: prefix + (t.grp || ""), words: "", run: () => setOpenSrv(s, t.id, "") });
  for (const [id, title, words, when] of SRV_FIND) {
    const t = tabs.find((x) => x.id === id);
    if (when && !when(s)) continue;
    if (t && title && title !== t.label) out.push({ label: title.split("|")[0], icon: t.icon, path: prefix + (t.grp ? t.grp + " › " : "") + t.label, words: words + " " + partOf(title), run: () => setOpenSrv(s, id, title) });
    else if (t) out[tabs.indexOf(t)].words += " " + words;
  }
  return out;
}
export function chFindEntries(s, c, prefix = "") {
  if (!s || !s.g || !c) return [];
  const tabs = CH_TABS.filter((t) => !t.show || t.show(s)).map((t) => (s.dm && t.dm ? { ...t, ...t.dm } : t)); // (a conversation calls some of them something else)
  const out = [];
  for (const t of tabs) out.push({ label: t.label, icon: t.icon, path: prefix + (t.grp || ""), words: "", run: () => setOpenCh(s, c.id, t.id, "") });
  for (const [id, title, words, when] of CH_FIND) {
    const t = tabs.find((x) => x.id === id);
    if (when && !when(s, c)) continue;
    if (t && title && title !== t.label) out.push({ label: title.split("|")[0], icon: t.icon, path: prefix + (t.grp ? t.grp + " › " : "") + t.label, words: words + " " + partOf(title), run: () => setOpenCh(s, c.id, id, title) });
    else if (t) out[tabs.indexOf(t)].words += " " + words;
  }
  return out;
}
export function setOpenSrv(s, tab, title) {
  closeUserSettings();
  const d = $("dlgServer");
  if (d && d.open && SD.s === s) srvGo(tab); else openServerSettings(s, tab);
  const body = $("dlgServer") && $("dlgServer").querySelector(".srv-content");
  if (body && title) setFlash(body, title);
}
function setOpenCh(s, chId, tab, title) {
  closeUserSettings();
  const d = $("dlgChannel");
  if (d && d.open && CS.s === s && CS.chId === chId) chGo(tab); else openChannelSettings(s, chId, tab);
  const body = $("dlgChannel") && $("dlgChannel").querySelector(".srv-content");
  if (body && title) setFlash(body, title);
}
// User settings' entries: its pages and settings, then the open server's and channel's settings
export function usFindEntries() {
  const out = [], tabs = US_TABS.filter((t) => t.id);
  let grp = "";
  const grpOf = {};
  for (const t of US_TABS) { if (t.group) grp = t.group; else grpOf[t.id] = grp; }
  for (const t of tabs) out.push({ label: t.label, icon: t.icon, path: grpOf[t.id], words: t.lead || "", run: () => usGo(t.id) });
  for (const [id, title, words, label] of usFinds()) {
    const t = usTabOf(id);
    if (!t) continue;
    if (!title) { out[tabs.indexOf(t)].words += " " + words; continue; }
    out.push({ label: label || title.split("|")[0], icon: t.icon, path: t.label, words: words + " " + (label ? title.replaceAll("|", " ") : partOf(title)), run: () => usGo(id, title) });
  }
  // each kind of menu, and the buttons on top of a channel, by its name: its own page (settings/tab-menus.js)
  for (const k of menuKinds()) out.push({ label: k.title, icon: k.icon, path: usTabOf("menus").label, words: "customise customize change order hide " + (k.edit.words || ""), run: () => usGo("menus", "", k.kind) });
  const s = cur();
  if (s && s.g && !s.dm && !S.home) {
    out.push(...srvFindEntries(s, "Server settings (" + s.name + ") › "));
    const c = curChannel();
    if (c && s.channels.has(c.id)) out.push(...chFindEntries(s, c, "Channel settings (#" + c.name + ") › "));
  }
  return out;
}
