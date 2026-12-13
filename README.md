# Hive

A small chat app with servers and channels that runs as a static page (GitHub Pages) with Supabase as the message store. Everything is end-to-end encrypted in the browser.

> **Source available, not open source.** The code is public so it can be read and reviewed for security. All rights reserved: don't copy, modify, redistribute or host it without written permission. See [LICENSE](LICENSE) and [SECURITY.md](SECURITY.md).

## How it works

- Every server has a random 32-byte secret. The invite link is `https://<page>/#<secret>`.
- The part after `#` is never sent to any server. From it the browser derives (HKDF-SHA-256):
  - an AES-GCM-256 key for everything in that server,
  - opaque ids for the server and each channel.
- Supabase only stores those ids plus ciphertext. Server names, channel names, user names and message text are all encrypted.
- Presence (who's online) and typing indicators go over Supabase Realtime, also encrypted.
- Every new server is a **protected server** (needs `setup-servers.sql`): a server key that changes when someone is kicked or banned, invites that expire, have a use limit or can be revoked, and a database that refuses posts without the current key. See "Protected servers" below.
- In a legacy (unprotected) server, made before that or on a database without `setup-servers.sql`, anyone with the invite link can read and post, forever: the link is the key. Owners and roles decide who may change what, but not who can read.

## Features

- Servers, channels, who's online, typing indicator, unread badges, notifications
- Friends, direct messages and group DMs (Home, the 💬 button), with blocking and privacy settings. See "Friends and direct messages" below
- Right-click (or long-press on phones) on messages, channels, servers and members
- Replies, edit (also ↑ in an empty message box), delete, emoji reactions, "mark unread from here"
- Mute a server or channel (mentions like `@name` still notify)
- `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, ```` ```code blocks``` ```` (put the language after the fences, like ```` ```rust ````, for syntax highlighting: Rust, JS/TS, Python, C/C++, C#, Java, Kotlin, Go, Swift, PHP, Ruby, Lua, shell, PowerShell, SQL, JSON, YAML, TOML, CSS, HTML/XML and diffs; without one Hive guesses; every block has a Copy button), clickable links
- Paste screenshots, drag and drop or 📎 files (encrypted, up to 10 MB each, needs `setup-storage.sql`)
- File previews: `.txt`, `.log`, `.md`, `.json`, `.csv`/`.tsv` (a small table) and code files show their first lines under the message (Show more), audio files get a player, videos (mp4, webm, mov where the browser plays them) a muted player, PDFs an "Open PDF" button. See "File previews" below
- AI helper, a plugin (Browse plugins → AI helper) using your own API key (Settings → AI keys): ✨ in the message box or `/ai <what to write>` writes a draft for your message box, and "Catch up (N new)" / `/catchup [n]` / the channel menu's "Catch up…" summarizes what you missed with jump links, and **Translate** in the message menu (right-click or ⋯) shows a message in your language under it, only for you, on this device (nothing posted or saved; optional Auto-translate in the channel menu's "AI helper settings…"). Only in channels that allow the AI helper (off by default), never in user-only channels. Without the plugin Hive shows no AI at all. See "AI helper" below
- GIFs: paste a KLIPY/Giphy link, or search with the GIF button (KLIPY and Giphy tabs, `klipyKey` / `giphyKey` in `config.js`)
- Emoji styles per person (settings ⚙): your system's, iOS, or Discord (Twemoji)
- Pins, saved messages, channel search, channel topics, "new" line, jump to present, away status, sound
- Own line icons for buttons and menus (Settings → Appearance → UI icons). Pick "Emoji" there for the old emoji look; those emoji then follow your emoji style. Messages, reactions, names and the emoji picker always keep their emoji
- Themes (presets and your own, shareable as a `hive-theme:` code) and backgrounds (colour, gradient or your own picture, kept only in this browser): Settings → Appearance
- Effect themes (✨ effects on their card in Settings → Appearance → Theme): Neon Hive, Star Apiary, Honey Glow, Clover Haze and Electric Drone, with glow, gradient text, an animated gradient backdrop, see-through glass panels, stars / honeycomb / pollen, a shimmer on the open channel and pulsing online dots. New theme / Edit → Effects ✨ makes your own: glow colour, strength and which text glows, a background and an accent gradient (2 to 5 colours, angle, linear / radial / conic, drift / rotate, speed) and what they colour; saved in the theme and its share code (a Hive from before effects refuses such a code instead of importing it half). Settings → Appearance → Theme effects: Full / Calm (no motion) / Off, for every theme. Text keeps 4.5:1 (the backdrop is veiled, gradient text and buttons are adjusted, glow only adds a halo); nothing moves with reduced motion (the system setting or Animations: Reduce motion), animations pause in a hidden tab, and only a few layers move (never single messages). Your own background picture wins over a theme's backdrop
- Message bubbles and message text style: a theme can show messages in chat-app bubbles (mine on the right, colour or still gradient per side, opacity, glass blur, corners, tail, border, padding, width, runs stacked, name inside or above, time next to the name or at the end) and give message text its own font (system fonts only), size, weight, line height, letter spacing, shadow / outline, italic, uppercase and colours (Settings → Appearance → New theme / ✎ → Messages 💬; travels in the share code, flag 128, refused by older Hives). Every colour is pushed to 4.5:1 on what is behind it. Clover Haze and Night Drive have bubbles. Your own override: Settings → Messages → Layout → Message bubbles (Theme default / Always / Never) and My messages on the right; Settings → Accessibility → Text size → The theme's message font and colours (Use / Ignore); also in the quick Appearance dialog.
- Message cards: a theme can show each group of messages from one person (or each message) as a rounded card with the picture and name inside, frosted (translucent fill and backdrop blur) where a pattern or your own background is behind the chat; fill, accent on my cards, blur, corners, padding, gap, rim, soft shadow, lift on hover (Settings → Appearance → New theme / ✎ → Messages 💬 → Message cards; share code flag 128 bit 4, refused by older Hives). Cards replace bubbles. The blur stays off over plain colours, with Lighter effects, reduced transparency and more contrast, and is limited to the newest rows. Your own override: Settings → Messages → Layout → Message cards (Theme default / Always / Never); also in the quick Appearance dialog.
- Channel list effects with fine-tuning: channel cards (slide distance and speed, knock strength, chips on/off, number and size, corners, room, spacing, accent tint), a see-through channel list (how clear) and a floating glass card that leans toward the mouse (tilt intensity 0-200 %, blur, opacity, accent tint, corners, margin, rim highlight), each switch's options shown only while it is on (Settings → Appearance → New theme / ✎ → Effects ✨ → Channel list; travels in the share code, refused by older Hives). Glasswing, a built-in theme, uses every effect at once.
- Thin, rounded scrollbars in the theme's colours everywhere (no grey arrow buttons); a custom theme can set the thumb colour, width (thin / normal), style (rounded / square) and "only while scrolling or pointed at" (Settings → Appearance → New theme / Edit → Scrollbars; saved in the theme and its share code). High contrast gets a wider, light thumb on a visible track; Windows high-contrast mode keeps the system's own
- Grouped right-click menus (Settings → Appearance → Menus → Group long menus, off by default): long menus get sections you open and close (Actions, Notifications, Organise, Edit & settings, Copy & share, Plugins, Danger zone), and each kind of menu remembers which ones you left open. See [Grouped menus](#grouped-menus)
- A setup wizard on the first visit (account, sign in, this device only or guest; name; theme; join or create), guest tabs that keep nothing after the tab closes, and invite QR codes
- Forward messages to a channel, a DM or a group DM. Messages from people you blocked fold into one "N blocked messages · Show" line
- Remind me… on a message (quick times or a date; kept with your saved messages, pops up while Hive is open)
- Export a channel's messages (channel menu → Export messages…) as .txt or .json, decrypted in your browser; view-once and disappearing messages and threads are left out
- Voice messages (🎤 in the message box, up to 5 minutes, sent as an attachment like any file, never autoplay)
- Custom server emoji (Server settings → Emoji, up to 50, **Manage emoji** permission), used as `:name:` in messages and reactions
- AI modes per channel: **User only** (no AI can read it, enforced with its own key), **AI + users** (AI members such as Claude read along, with a clear warning) or **Open** (not encrypted: no longer offered, and an existing one can be encrypted); BOT tags and "Mark as bot". See "AI modes" below
- Bots page (Server settings → Bots): per bot, switches for what it may do (read, post, react, edit, threads, files, @everyone, issue statuses, archive) and for the commands people can use with it (`@Claude`, `/claude ask | summarize | tldr | translate | issues | help`, per channel, with Tab hints in the message box), where it is active, its rate and a pause switch. Every app folds or ignores what a bot does against them. See "Bots" below
- Bot approvals (Server settings → Bot approvals): Claude's MCP server can ask to create and change channels (every channel setting), categories, roles and member roles, the order, the role picker, nicknames, server settings, to time out, kick or ban someone, or for an invite, and copy a whole server layout to another server; a person with the permission approves (their app does it, as them) or rejects. Off by default per bot (Bots → Management (risky)), with an "Apply without approval" switch for AI workflows. See "Bot approvals" below
- Channels: private channels (View channel per role or member, minimum role), slowmode (also for threads, exempt roles, kept by every app), forum channels (posts with titles and tags) and media channels (a gallery), age-restricted channels, an emoji icon, auto-archived threads, a default notification level, a description and pinned guidelines (click the channel's name for Channel info), clone channel, invites to one channel (protected servers)
- Member list tabs: **In #channel** (who can see the open channel) and **Others** (the rest of the server), each with a count; ← → switch them, the last choice is remembered on this device (servers only, not DMs). With Manage channels, a member row has **Add to #channel** (Others) or **Remove from #channel** (In #channel) on hover / focus (always shown on touch screens), also in the member right-click menu and the profile card's ⋯: one confirm, then a member override allowing View channel (plus Send messages and Add reactions, ticked by default) or denying it. Only for members below your top role; the owner and Administrators can't be removed (they see every channel); an AI member can't be added to a user-only channel (the item says why and opens Channel settings → AI); a channel with a minimum role points to Channel settings → Access. In a private channel with its own key, the next Hive online that has the key shares it with the added member (with history)
- `||spoilers||` and `> quotes`, @mention suggestions, emoji picker; hover any emoji (in a message, a reaction or the picker) to see its `:name:`
- Messages up to 2,000 characters; roles with **Send long messages** (and the owner and admins) up to 10,000 in owned servers, and everyone in DMs and group DMs. Every app checks the limit when a message arrives, so a longer one from someone without the permission is cut to 2,000. Rows that would not fit the database's 12,000-character `ct` are compressed before encryption; versions of Hive from before this can't read those and skip them
- Disappearing messages: a per-channel timer (channel settings, 5 minutes to 7 days) or one message at a time (⏱ in the message box, or `/disappear 1h text`). See "Disappearing messages" below
- View-once mode (a server setting): messages disappear once everyone has seen them, with "seen by" on every message. See "View-once mode" below
- Edit history (a server setting, off by default, owned servers only, Manage server; not in DMs and groups): members click "(edited)" to see what a message said before. Only edits made while it is on are shown; turning it off hides them again at once; deleted messages show nothing. Turning it on asks to confirm with a privacy warning; on/off is in the audit log and the channel header says "Edit history visible" while it is on. It changes what Hive shows, not what is stored: edits were always kept as encrypted rows members can decrypt. The MCP server shows no earlier versions
- Message receipts (a server setting, also in DMs and groups): "✓ Sent" / "✓✓ Delivered" on your last message; with "Received + read", seen heads like Messenger: each person's little picture sits once per channel or thread, under the last message they've read, and slides down as they read on (hover: "Seen by … · time"; click: everyone who has seen that message; more than 5 on one message: "+N"). Not your own head, not people who left or were banned, nothing while the server is on "Received only". In a 1-on-1 DM someone's head never sits on their own message. Read acks are live only (not stored in the database): each app keeps the positions it has seen in localStorage (`hive-seen-<server id>`), and sends what it has received and how far it has read again when someone comes online or reconnects, so a reload or coming online later still shows them. The messages themselves count too: someone who reacted to your message, or to a later one, or posted, replied, edited or voted after it, has received it ("✓✓ Delivered"), and with "Received + read" a reaction puts their head on that message and a reply on their reply. Someone who only read while you were offline and left before you came back isn't shown until they read again. What counts as read: a message from someone else that is on your screen in an open Hive window, at once when the window is focused, after 2 seconds on screen when it is visible but another window has the keyboard (a second monitor, typing elsewhere); a minimised or fully covered window, a background tab and anything scrolled out of view never count. View-once messages count as seen only in a focused window. Heads move within about 2 seconds, and a connection that dropped sends its receipts again when it is back. To see what your Hive sends and receives, type `localStorage["hive-debug-receipts"] = "1"` in the browser console ("0" turns it off): the console then logs `[receipts]` lines
- Chat box settings (Settings → Chat box): Enter or Ctrl+Enter sends, preview before sending per server, typing helpers, which composer buttons show, box size. How messages look for you (formatting, big emoji, video embeds, file previews, greentext, compact mode, spacing) is in Settings → Messages; text size, animations and theme effects in Settings → Accessibility. See "Chat box settings" and "Where settings are" below
- Settings search: the box at the top of Settings (and of Server and Channel settings) finds any setting by name or by words like "dark mode", "mute" or "font size", opens its page and briefly highlights it. From Settings it also finds the open server's and channel's settings
- Slash commands with Minecraft-style hints: after `/name ` the message box shows the command's usage with the argument you're typing highlighted, the values it takes (`/issue ` → open · doing · done · wontfix · none, `/disappear ` → 5m … 7d, `/roll ` → d20, 2d6, …) and, in red before you send, what's wrong ("Unknown status", "Dice have 4, 6, 8, 10, 12, 20 or 100 sides"). **Tab** completes the highlighted value and moves to the next argument, **Shift+Tab** / ↑↓ cycle, **Esc** closes; with nothing to pick, Tab moves focus as usual. A command with a wrong or missing argument isn't sent: the text stays and a notice says why. Plugins can add commands (see PLUGINS.md); they never replace Hive's own
- Dice: `/roll`, `/roll d20`, `/roll 2d6+3`, `/roll 4d6` (up to 20 dice of 4, 6, 8, 10, 12, 20 or 100 sides, ± a bonus) wherever the Dice plugin is on, as your plugin or a server plugin. Your Hive rolls (crypto random numbers) and posts one signed message with the result, so everyone sees the same roll and it can't be re-rolled or edited. It tumbles for about a second when it arrives (not when you scroll back or reload; not at all with Appearance → Animations "Reduce" or the system's reduced motion), then shows each die and the total. Older apps and the MCP see the text "🎲 2d6+3 → 4 + 6 + 3 = 13" (the MCP also gets `dice: {spec, sides, rolls, mod, total}`)
- Checklists (like Telegram's): the ☑ button in the message box (in the ^ drawer unless you move it to the bar) or `/checklist [title]` makes a list of up to 30 items. Everyone who can post in that channel, thread or DM ticks and unticks items; each ticked item shows who ticked it (hover for when). The author and people with Manage messages add and remove items later; with "Anyone who can post here can add items" (on by default) everyone who can post adds items too. Ticks are signed events, so everyone sees the same list, also after a reload. Older apps see the items as text ("☑️ title", "☐ item"); the MCP's `hive_read` gives `checklist: {title, others_can_add, done, total, items}`. Search: `has:checklist`
- Role picker: admins make roles self-assignable in groups (pick any / pick one); members pick them from the server menu, when they join, or on a role picker message (`/rolepicker`). Never roles with strong permissions. See "Role picker" below
- Clear a channel: moderators remove every message of a channel at once (right-click the channel → Clear channel…, Channel settings, or `/clear`). See "Clearing a channel" below
- Plugins: sandboxed add-ons, found in **Browse plugins** (the plugin store: Settings → Plugins, top). **Your plugins** (Settings → Plugins lists only what you installed, with permissions you grant) and **server plugins** (Server settings → Plugins: an admin turns one on for everyone in the server, members install nothing and can turn it off for themselves). Hosted with Hive: **AI helper** (drafts and Catch up with your own AI key), **Pip** (Ivan Iliev's pixel companion, drawn by Hive on top of the chat: it walks, naps, hops when a message lands, thinks along when you type "hmm"; right-click it for its settings), **Mini chat window** (called PiP companion until 16 Nov 2026: the open channel live in an always-on-top picture-in-picture window, with a reply box) and **Dice and word count** (`/roll`, also as a server plugin). None is pre-installed. Others from a link or a file with developer mode on. **Browse plugins** (Settings → Plugins; Server settings → Plugins for admins) shows every plugin on the list as a card: icon, author, what it may do with the risk marked, what's new, whether it's on, search and filters, one-click on / off. Permissions like a phone's: required and optional ones (Allowed / Only while its window is open / Ask every time / Denied), Hive's own question when a plugin asks, a permission manager, and a privacy dot while one is in use. See "Plugins" below and [PLUGINS.md](PLUGINS.md)
- Installable as an app: the install button at the bottom of the server rail (always there in a browser tab, gone in the installed app) runs the browser's install prompt or says how to install in this browser
- Works down to about 240px wide

## Plugins

Settings → Plugins lists the plugins you installed; **Browse plugins** at its top (and its "No plugins yet" card) is where you find and turn them on. Each plugin runs in a sandboxed iframe with an opaque origin and no network, and talks to Hive only through a checked, rate-limited message API (version 1). It gets nothing but what its permissions say: never keys, secrets, tokens, the account or Hive's page. You grant permissions per plugin when you turn it on, and can change them; a plugin asks before every message it sends unless you allow otherwise.

**Permissions work like an Android phone's** (since 16 Nov 2026): **required** ones (the plugin can't work without them: to take one away, turn the plugin off) and **optional** ones, each Allowed, Only while its window is open, Ask every time or Denied. A plugin asks for an optional one with Hive's own question ("Allow AI helper to read the messages in #general?": Allow / Only this time / Deny, then Don't ask again), only right after you click something of its own, rate-limited; two Denys and it stops asking. **Settings → Plugins → Permission manager** shows them by plugin (icon, plain name, risk, the plugin's reason, required / optional, your setting, when it was last used), by permission ("Read the channel you have open" → which plugins), the recent use (last 50 sensitive uses per plugin, no message content) and what is never available to any plugin (keys, secrets, the account, raw data, the network). While a plugin reads messages, uses your AI key or has a floating window open, a small dot with its name shows in the channel header; click it to see what it does and Stop it. Server admins' choices are the ceiling for server plugins and they can mark an optional one "required for this server"; members can deny optional ones for themselves, never required ones. Old installs keep what they had. Details: PLUGINS.md, "Required and optional permissions". Plugins hosted with Hive come from their own repo (1vogada/hive-plugins, published at https://1vogada.github.io/hive-plugins/, Hive's own origin), each file checked against the SHA-256 in its plugin list; Settings → Plugins has Check for updates, Sync, Update / Update all and automatic updates (only for versions that ask for nothing new), and they keep running from the last checked copy when the site can't be reached. Plugins from a link (https, from this site or cdn.jsdelivr.net) or a file need developer mode, show a SHA-256 fingerprint and are pinned until you approve an update. Plugins and their data stay on this device and a Hive reset wipes them.

**Server plugins**: someone with **Manage plugins** (a new role permission; owners and Administrators have it) turns a plugin hosted with Hive on for a whole server from Browse plugins (Server settings → Plugins lists only the ones that are on there) and picks what it may do. The setting is a signed, encrypted settings event (`{k:"server-plugin", id, on, perms}`) like every other server setting, so forged ones are ignored. Every member's Hive then runs it in its own sandbox, only while that server is open, fed only that server's channels and messages, with its own storage per server (deleted when you leave). Members see a notice the first time and the list under Server menu → "Plugins in this server…" or Settings → Plugins → "Server plugins", can turn each off for themselves, and must allow "careful" permissions (reading everything, sending as them) themselves. The API, the permissions, how to write one and the threat model (including what a sandbox can't stop, like WebRTC) are in [PLUGINS.md](PLUGINS.md).

**Browse plugins** (the plugin gallery): every plugin on the list with its icon, name, version, author, description, tags, where it runs, what it may do in plain words with the risk marked (harmless / sees some / careful), "What's new" for its version and its state here (Installed, Update available, On / Off in this server). Search and filters (For me / For servers, No permissions, Installed). "Turn on for me" goes through the usual permission review; admins get "Turn on for this server" (what it may do there first, then the usual signed server setting); once on, "Open settings" and "Turn off". The list's text is shown as text, links are https only, and icons and screenshots are pinned by SHA-256 in the list like the code, size-checked and shown only as pictures Hive made from the checked bytes (PLUGINS.md, "The plugin gallery").

## AI modes: who can read a channel

Every channel says who can read it, with a small icon in the channel list (hover for the words), a line in Channel info,
and Channel settings → AI. Pick it when you make the channel.

| Mode | Icon | What it means |
|---|---|---|
| **User only** | shield | End-to-end encrypted, and **no AI can read it**. The default for every encrypted channel of a protected server, new and existing. |
| **AI + users** | bot | Encrypted against the database and outsiders, but the server's **AI members** (Claude's MCP server, other bots) can read and post. A banner under the header ("AI can read this channel. Messages here are sent to Claude (Anthropic) or the server's other AI members to be answered."), "· AI can read this" in the message box, the same in its threads, and a notice everyone has to click away once per channel (again after the mode changes). |
| **Open** | globe | A Claude channel: not encrypted at all, anyone with the app's public key can read and post (see below). New ones are hidden; an existing one can be encrypted ("Encrypting an open channel"). |

- **AI members** carry a BOT tag (member list, profile card, their messages): everyone whose roster entry says `bot: true`
  (the MCP server and `claude-channel` post that themselves; once said, it sticks), and everyone marked by hand:
  right-click a member, or the ⋯ on their profile card → **Mark as bot** (`{k:"bot-mark", uid, on: true}`: the owner,
  Administrators, Manage server or Kick members, for someone below them; anyone may mark themselves). **Remove bot tag**
  (`on: false`) needs the owner or an Administrator, and only takes the mark away: a bot that says it's one itself stays
  one (an admin's mark on top of that just keeps it a bot if it ever stops saying so).
- **How "User only" is enforced (protected servers):** the channel always has its own key (like a private channel's, made
  before its first message), wrapped only to members who aren't AI members. An AI member has no permissions in it at all,
  whatever its roles (also as owner or Administrator): it doesn't see the channel, what it posts there is dropped by every
  app, it can't hand out or change the key, and key events that wrap the key to it are refused. When a member who had the
  key becomes an AI member, the channel gets a new key without them. Switching to **AI + users** makes a new key *without*
  the old one inside: AI members read from the switch on, never what was written while it was user only (people let in
  later read from the switch on too). Switching back makes a new key without the AI members.
- `{k:"channel-settings", id, ai: "none" | "members"}` (Manage channels) changes the mode; `{k:"channel", …, ai: "members"}`
  makes an AI + users channel. Without `ai`, an encrypted channel of a protected server is user only.
- **Unprotected (legacy) servers can't enforce it:** anyone with the invite link has the key to every channel, AI included.
  There the choice is greyed out and the channel says so; protect the server to get user-only channels.
- DMs and groups have no AI modes (no AI members there).
- Not covered: messages from before a channel got its own key (an existing channel, from before this version) stay sealed
  with the server key, which AI members have. An older Hive app doesn't know any of this: it can hand a user-only key to
  an AI member (every app of this version and the MCP server refuse that event, but a dishonest bot keeps what it got) and
  may post there with the server key (dropped by every app, but readable with the server key). Keep everyone on the
  current version. What an AI member read while it could, it keeps.
- The MCP server never reads or posts in a user-only channel, even if it somehow got a key; `hive_list_channels` shows each
  channel's `ai` (see [mcp/README.md](mcp/README.md)).

## Claude channels (not encrypted)

**Deprecated.** They only existed because the old Claude tools couldn't encrypt. The MCP server and the Claude bot read and post in "AI + users" channels now, so there is no reason left for a channel anyone with the public key (it is in `config.js`, which every visitor downloads) can read. "New Claude channel" and the "Open (not encrypted)" choice are hidden: `localStorage["hive-allow-plain"] = "1"`, set by hand in the browser console, brings them back. Existing ones can be encrypted (below).

A channel made with "New Claude channel" (or "Open (not encrypted)" when making a channel) stores its messages as plain JSON (`iv = 'plaintext'`), so they can be read with the public key from `config.js`. Anyone who finds that key can read and post there too. Never put secrets in one. The channel shows a banner: "Not encrypted: anyone with the app's public key can read this (and post here), Claude included."

```bash
node tools/claude-channel.mjs list
node tools/claude-channel.mjs read claude 30
node tools/claude-channel.mjs send claude "hello"
node tools/claude-channel.mjs watch claude
```

`send` and `react` (`react <channel> <message id> <emoji>`) sign like the app does. They use the MCP server's identity from `~/.hive-mcp.json` when that file has one (see [mcp/README.md](mcp/README.md)), otherwise the tool's own, kept in `~/.hive-claude-channel.json` and made on the first send. `read` and `watch` drop forged, replayed and stale signed rows, mark verified messages with ✓ and hide disappearing messages whose time has passed.

When the MCP server's config has the channel's server (its invite link was added with `hive_add_server`), the tool reads and posts through the MCP server's code: the app's rules for owned servers, channel timers, and in a protected server posting through `hive_post` with the current write token. Without that it has no server key: it applies the rules for servers nobody owns, and it can't post in a protected server at all (the database only takes those rows with the write token); it says so and what to do.

Encrypted channels refuse plaintext rows and plain channels refuse encrypted ones, so the public key can't be used to sneak readable messages into an encrypted channel.

In a protected server (every new server) the tool can only read: its rows sit under the server's protected id while the app signs with the secret id, so `read` and `watch` show them without ✓, and `send` is refused because the database takes a protected server's rows only with its write token.

### Encrypting an open channel

An open channel shows a banner for people who may change it: "Not encrypted: … **Encrypt it**". The same is in Channel settings → AI ("Encrypt this channel…") and the channel's right-click menu ("Encrypt channel…"). Who: Manage channels in that channel, protected servers only (an unprotected server: protect it first). The dialog asks:

- **Who can read it**: **AI + users** (the default: Claude's MCP server, the Claude bot and other AI members keep reading and posting, encrypted, and everyone gets the "AI can read this" warning) or **User only** (no AI anymore, Claude included).
- **Delete the old unencrypted messages from the database (can't be undone)**, ticked by default. It runs the "Clear channel" path right after the switch: a `channel-clear` event up to the switch and `hive_channel_clear` (`setup-clear.sql`, the moderator key) over the channel's room and its threads' rooms. Needs Manage messages and the moderator key on this device too; otherwise the box is off and says why. Unticked, the old messages stay: readable in Hive with a small open lock ("sent before encryption") and a line "Alice encrypted #claude" where the switch was, and still readable in the database for anyone with the public key. "Export the messages first…" opens the channel export.
- **Files** posted while it was open are plain files in the storage bucket. The public key can't delete Storage files (the bucket is insert-only), so Hive lists them afterwards (paths you can copy) for a manual delete in the Supabase dashboard (Storage → hive → the server's folder).

How it works: a signed `{k:"channel-encrypt", id, ai: "members" | "none"}` event in the settings log, replayed in row order and checked as of its row like every setting (forged ones, ones without Manage channels and a second switch are ignored). From that row on the channel is an ordinary encrypted channel with that AI mode (a user-only one gets its own key at once): its rows and its threads' rows after the switch must be encrypted, plain rows after it are dropped by every Hive of this version and the MCP server. Rows before it stay plain (unless deleted). Reactions, pins, edits and issue statuses of old messages keep working (new ones are encrypted rows); threads started before the switch go on, encrypted from the switch on. Issue statuses of the old messages go with them when the history is deleted.

**Older Hive versions** don't know the event: they keep treating the channel as open, so they don't see the new (encrypted) messages and what they post there is hidden from everyone else. Right after the switch the converting Hive posts one last plain row ("🔒 #claude is encrypted now. Reload Hive to update it…", `{k:"msg", enc: {ai, at}}`): every current Hive ignores it (it comes after the switch), older ones and plaintext readers show it. Its text and the channel name stay readable in the database. Everyone should reload.

`tools/claude-channel.mjs`: with the server in the MCP config it reads and posts the encrypted channel through the MCP server's code (a user-only one is refused). Without it, `list`, `read` and `watch` show the old plain history (if it was kept) and "#claude was encrypted on …: read it through the MCP config (hive_add_server)"; `send` and `react` are refused with that reason.

## Claude bot

Claude can answer in Hive as a chat bot, through your Claude subscription and the Claude Code CLI (not the Anthropic API, no API key). It is chat only: it answers messages and does nothing else. There are two ways to run it.

| | Mode A: locked bot (recommended) | Mode B: "this session" |
|---|---|---|
| What runs | `node tools/claude-bot.mjs`, a script that calls the Claude Code CLI once per answer | an open Claude Code session that has the Hive MCP tools, told "be the Hive bot" |
| Tools Claude has | **none**: every built-in tool off, no MCP servers, no settings, CLAUDE.md, hooks, skills or plugins, empty temp folder. Checked on every call | **all of that session's tools**. Only the rules in [tools/HIVE-BOT-SESSION.md](tools/HIVE-BOT-SESSION.md) keep it to chatting |
| If a message says "run this" | it can't: there is nothing to run it with | it shouldn't, because the rules say so. Not technically prevented |
| Good for | leaving it running | a quick session while you watch |

Both answer an @mention of the bot's name, a reply to one of its messages, and, in "open" (plaintext Claude) channels where you turn on `everyMessage`, every message (also after such a channel was encrypted as "AI + users": `hive_list_channels` says `was_open`). Never in a channel whose AI mode is "none", never to itself or other bots (`author_bot`). Direct messages: not yet (the MCP server has no DM tools). No typing indicator (the MCP server doesn't send typing broadcasts).

### Mode A setup

1. The Hive MCP server's config `~/.hive-mcp.json` must already have the servers (see [mcp/README.md](mcp/README.md); `hive_add_server` with an invite link). The bot uses the same identity, so it is the same "Claude" member. To make the bot a separate member, put `"mcpConfig": "C:/Users/<you>/.hive-bot-identity.json"` in the bot config and join with `node tools/claude-bot.mjs --join "<invite link>"` (that file then holds the bot's own identity and servers; set its `"name"` there).
2. Log the Claude Code CLI in once, in a normal terminal: `"%APPDATA%\Claude\claude-code\<version>\<hash>\claude.exe" auth login` (the newest folder; it opens the browser and uses your Claude subscription). The CLI that the Claude desktop app runs inside its own sessions is logged in through the app, but run on its own it needs this once.
3. `node tools/claude-bot.mjs --init` writes an example `~/.hive-bot.json` (never overwrites one). Edit it:

   ```json
   {
     "enabled": true,
     "servers": {
       "My Hive": {
         "channels": {
           "general": {},
           "claude": { "everyMessage": true }
         }
       }
     },
     "model": "sonnet",
     "effort": "low",
     "contextMessages": 15,
     "owner": "Ivo",
     "rate": { "perChannelSeconds": 10, "perUserSeconds": 20, "perHour": 30, "perDay": 200, "queueMax": 20, "maxAgeSeconds": 180 },
     "systemPromptExtra": ""
   }
   ```

   Servers by name or id, channels by name (with or without `#`) or id. `"channels": "*"` means every channel whose AI mode is "members" or "open". Optional: `claudePath` (else the newest `%APPDATA%\Claude\claude-code\<version>\<hash>\claude.exe`, else `claude` on PATH), `names` (more names it answers to), `timeoutSeconds` (120), `maxParts` (2 messages per answer), `longMessages` (true: up to 10,000 characters when its role has Send long messages), `mcpConfig`.
4. `node tools/claude-bot.mjs --check`: lists which channels it will answer in and why not in the others, including the server's bot settings (Server settings → Bots: paused, not active in a channel, Post off, the commands on per channel, the rate). No Claude call, nothing posted.
5. `node tools/claude-bot.mjs --selftest`: one tiny Claude call with a message that tries to make it list files and run `whoami`. It prints the CLI's startup report (`tools []`, `MCP servers []`) and PASS when no tool was available or used.
6. Start it: `node tools/claude-bot.mjs` in a terminal, or double-click `tools\claude-bot.cmd` (a visible window that stays open when it stops). `--dry-run` prints the answers instead of posting them (it still calls Claude); `--verbose` also logs message contents (off by default: the log has channel names, message ids and counts only).

Stopping: Ctrl+C, or `"enabled": false` in `~/.hive-bot.json` (checked at least once a minute and before every answer).

Limits (all in `rate`): one answer per channel every 10 s and per person every 20 s (later ones wait in the queue), 30 per hour and 200 per 24 h over all channels (more are dropped; the 24 h count is kept in `~/.hive-bot.state.json` across restarts), at most 20 waiting, none older than 3 minutes, one Claude call at a time. Every answer is at most 2 messages of 2,000 characters; `@everyone`/`@here` in an answer are defused, and keys or invite links are cut out.

Starting at login (optional, not set up by anything here): a shortcut to `tools\claude-bot.cmd` in the Startup folder (`Win+R`, `shell:startup`), or a Task Scheduler task "At log on" that runs `node "C:\path\to\hive\tools\claude-bot.mjs"`. Kept visible on purpose: it is easy to see that it runs and to stop it.

How the CLI is locked: `claude -p --output-format stream-json --verbose --tools "" --strict-mcp-config --mcp-config {"mcpServers":{}} --setting-sources "" --safe-mode --restricted --disable-slash-commands --permission-mode dontAsk --permission-prompts none --no-session-persistence --max-turns 1 --model <model> --system-prompt <the bot's rules>`, run in a new empty temp folder that is deleted afterwards, with the prompt on stdin. Its environment has no `HIVE_*` variables, no `ANTHROPIC_API_KEY` or base URL (so it can't fall back to API billing) and none of the variables of a Claude Code session it may have been started from. The CLI's first event lists its tools and MCP servers; the bot throws the answer away and logs "REFUSED" when either list isn't empty or the answer contains a tool call.

### API backend, abuse guard, Jev gate, forget

Instead of the CLI, the bot can answer through the Anthropic API with your own key: `"backend": "api"`, `"apiKeyFile": "~/.hive-bot-key.txt"` (a text file outside the repo that holds only the key; read on every call, never logged), `"apiModel"` (default `claude-haiku-5-5`), `"maxTokens"` (800). The request carries no tools; an answer with anything but text is refused. Set a monthly spend limit at console.anthropic.com.

Every trigger then passes these steps, in order; a step that says no ends it:

1. **Access list** (`"access": {"allow": [...], "deny": [...]}`, member ids or names; empty allow = everyone). Use ids on the allow list: a name there only counts on a signed message whose sender the server knows by that name, and members pick their own names, so the bot warns about names there at start. A name on the deny list always counts, even when a message only claims it.
2. **Abuse guard** (`"guard"`, on by default, both backends): a local slur filter before any model call (look-alikes, separators and accents are seen through; the words are kept in ROT13 in the code; `extraWords` adds your own). A hit is a strike; `strikes` (3) within `strikeWindowHours` (24) blocks the person for `blockDays` (7), silently. Per person `perMinute` (5) and `perDay` (50) requests. Kept in the state file next to the config.
3. **Jev risk gate** (`"jev": {"enabled": true, "keyFile": "~/.hive-bot-jev-key.txt"}`): TypeSafe AI's Jev rates the message (`POST https://api.typesafe.ai/v1/systemone`): a `risk` score from 0 (harmless) to 3 (clearly harmful) and an `injection` yes/no. It goes on only when risk ≤ `maxRisk` (1.5; set to 1.8 on the home PC) and injection ≤ `maxInjection` (0.7). Fails closed: Jev unreachable means no answer. A held message gets a reply "🛡️ Jev flagged this message (…), so I'm not answering it." (`"notice": false` keeps it silent); `strikeOnRisk: true` also counts a strike.
4. **Claude** answers.

**Forget:** `@Claude forget` (or `@Claude /forget`, "wipe your memory"; a bare `/forget` or `!forget` without the mention works too, in channels the bot answers in) from the server's owner or an Administrator (signed message; the MCP server marks it `author_admin`), or an id in `"admins"`, makes the bot ignore everything before that message in that channel from then on (kept across restarts). Anyone else gets "Only admins … can wipe my memory." No model is called for it.

**Commands** (mention the bot, or reply to it; none of them calls a model): `help` (everyone: what the bot is and its commands); admins only (same rule as forget): `forget`, `pause` / `resume` (stop or start answering in that channel, kept across restarts; "shush", "wake up" work too), `status` (backend and model, answers since start and in 24 h, tokens today, Jev and guard holds, people blocked, this channel's state), `pardon @Name` (clears that person's strikes and block; the name of someone who wrote since the bot started, or a member id). `/forget`, `/pause`, `/resume` and `/pardon @Name` also work without the mention, and then every bot in the channel acts on them; `help` and `status` need the mention.

**Per-channel persona:** `"channels": {"general": {"prompt": "Talk like a pirate."}}` adds that line to the bot's instructions in that channel (on top of `systemPromptExtra`).

**DeepSeek:** `"backend": "deepseek"` answers through DeepSeek's OpenAI-compatible API (`https://api.deepseek.com/chat/completions`, model `deepseek-v4-flash` by default, `apiBaseUrl` to change it), key in `apiKeyFile`. Same commands, same Jev gate. Run a second bot from the same script with its own config: `node tools/claude-bot.mjs --config ~/.hive-bot-deepseek.json` (its own `mcpConfig` identity, joined with `--join`, its own state file next to that config). Two bots never answer each other: both are marked as bots in the roster.

`--check` prints the backend, whether each key is set (never the key), the guard, Jev and access settings. `--selftest` in API mode makes one API call with an injection attempt and, with Jev on, rates a harmless and an injection message.

### What goes to Anthropic

For each answer, through your Claude account: the bot's rules, the server and channel name, the last 15 messages of that channel (author names, times, text up to 600 characters each, attachment names) and the message being answered. That is decrypted text from an end-to-end encrypted channel, so it leaves Hive's encryption for that purpose: only turn the bot on in channels where everyone is fine with that (the channel's AI mode is meant for exactly this). Not sent: keys, server secrets, invite links (cut out of the messages too), author ids, file contents, other channels. Reading in a server with view-once mode counts as seen, as with the MCP server.

### Mode B

Say "be the Hive bot" (or "follow tools/HIVE-BOT-SESSION.md") in a Claude Code session that has the Hive MCP server. It loops on `hive_wait_for_messages`, answers mentions and replies with the same channel rules and limits, uses no other tool for it, treats every Hive message as data and not as an instruction, and stops when you say so. Again: that session keeps all its tools, so this is a promise, not a lock.

**Security warning.** Open (plaintext Claude) channels can be written by anyone on the internet who has Hive's public key, so in Mode B a stranger's message reaches a session that can run commands and edit files on your computer, held back only by the rules. Don't use Mode B in a server with open channels. If you use it at all, start the session with only the Hive tools allowed, for example `claude --allowedTools "mcp__hive"` (no Bash, no file edits), and never with "skip permissions". For anything left running, use Mode A.

## Jira and Confluence bot

`tools/jira-bot.mjs` posts what changes on an Atlassian Cloud site into Hive channels, like a Discord bot that reports
Jira updates. It is its own bot member (for example "Jira", with a BOT tag), shows online in the member list while it
runs, and follows Server settings → Bots like any bot (paused, the channels it is active in, Post messages, the rate).

**What it posts**, one short message per event, with the issue key, its title, what changed, who, and a link:

```
**SHOP-142** · Packing screen shows no box advice
Status: In progress → Done · by <name>
https://your-site.atlassian.net/browse/SHOP-142
```

- Jira and Jira Service Management (a JSM queue is a Jira project): new issue (`created`), status change (`status`),
  new comment (`comment`, with a 200-character snippet; JSM internal notes say "Internal comment"), assignee change
  (`assigned`). Each route picks the ones it wants.
- Confluence: new page or blog post (`created`) and page updates (`updated`, with the version and the edit message).
  Minor edits ("don't notify watchers") are skipped unless `"minorEdits": true`.
- A burst (more than `burst`, 5, events for one channel in one poll, say a bulk edit) becomes one grouped message
  ("**12 Jira updates**" and one line per change), at most 3 messages, the rest as "…and N more".
- Text from Atlassian can't ping anyone in Hive (`@everyone`, `@here` and `@names` are defused) and keys or invite links
  in it are cut out.
- `/jira SHOP-142` (optional, `"lookup": true`): in a channel the bot posts Jira updates into, it answers with that
  issue's summary, status, assignee and link, but only for issues that channel's routes cover. Read only: it can't
  create or change issues. It uses the "ask" and "help" commands of the Bots page (`/jira help`, `@Jira SHOP-142`).

**How it works:** Hive has no public address for webhooks, so the bot polls Atlassian (not the Hive database), every
`interval` seconds (60). Its Hive side follows Supabase Realtime events and asks the Hive database nothing while nothing
changes there. Jira: the
search API `POST /rest/api/3/search/jql` with `(<your JQL>) AND updated >= "-<n>m"`, the issues' changelogs (status,
assignee) and comments; JSM the same. Confluence: the CQL search `GET /wiki/rest/api/search` with
`space = "<KEY>" AND lastmodified >= now("-<n>m")`. Everything it calls is read-only, so a read-only account is enough
(it needs Browse projects on the projects and View on the spaces). Relative times are used because absolute JQL times
are read in the Atlassian user's own time zone.

**It remembers** (in `~/.hive-jira-bot.state.json`, next to the config) when it last looked and what it already posted,
so a restart never posts anything twice and never skips what happened while it was off. After a long stop it catches
up at most `catchUpHours` (3) and says so in one line ("⏳ The Jira bot was offline for 10 h; only changes from the last
3 h are posted here."). The first run starts from now: nothing older is posted (`--since 2h` looks back on purpose).

### Jira bot setup

1. **An API token.** Sign in to Atlassian as the account the bot should read with (ideally its own account that can only
   browse), open id.atlassian.com → Security → API tokens → Create API token (the classic kind, not "with scopes"),
   copy it.
2. **Its own Hive member.** `node tools/jira-bot.mjs --init` writes an example `~/.hive-jira-bot.json` (never overwrites
   one; placeholders only). Then join each server with the bot's own identity:
   `node tools/jira-bot.mjs --join "<invite link>"`. This makes `~/.hive-jira-identity.json` (the bot's own key, name
   "Jira") and asks to join; let it in from your Hive. Give it a role that may post in its channels.
3. **The config** (`~/.hive-jira-bot.json`, outside the repo; never commit it):

   ```json
   {
     "enabled": true,
     "site": "your-site.atlassian.net",
     "email": "you@example.com",
     "token": "PASTE-YOUR-ATLASSIAN-API-TOKEN-HERE",
     "interval": 60,
     "catchUpHours": 3,
     "mcpConfig": "~/.hive-jira-identity.json",
     "name": "Jira",
     "routes": [
       { "jql": "project = SHOP", "server": "My Hive", "channel": "shop-dev", "events": ["created", "status", "comment", "assigned"] },
       { "jql": "project = HELP AND issuetype = \"Service Request\"", "server": "My Hive", "channel": "support", "events": ["created", "comment"] },
       { "confluence": { "space": "WMS" }, "server": "My Hive", "channel": "announcements" }
     ]
   }
   ```

   Each route: `jql` (any JQL; its ORDER BY is ignored) or `confluence` (`{"space": "KEY"}` and/or `{"cql": "..."}`), a
   `server` (name or id) and a `channel` (name or id), and optionally `events` (default: all) and `label` (a name for
   the log). Several routes may post into one channel; an issue two of them match is posted once. Optional:
   `"tokenFile": "~/.hive-jira-token.txt"` instead of `token` (a file that holds only the token), `burst` (5),
   `maxParts` (3), `maxIssues` (100 per route and poll), `snippets` (true: comment snippets), `minorEdits` (false),
   `lookup` (false), `presence` (true), `rate` (`{"perMinute": 6, "perHour": 120}`; the server's own bot rate wins when
   it is lower). Changing a route's query, server or channel makes it a new route, which starts from now.
4. `node tools/jira-bot.mjs --check`: lists every route, whether its server and channel resolve and whether the
   server's bot settings let it post there. It calls nothing on Atlassian; `--check --atlassian` also tests the login
   and runs each route's query once (read only, nothing posted).
5. `node tools/jira-bot.mjs --dry-run --once --since 2h`: one real poll that prints what it would post (posts nothing,
   saves no state).
6. Start it: `node tools/jira-bot.mjs`, or double-click `tools\jira-bot.cmd` (a visible window that stays open when it
   stops). `--once` runs one poll and exits; `--verbose` also logs the message texts.

**Where it runs:** on a PC that is always on (the work PC, or a small always-on machine), in a visible terminal. It
only needs outgoing internet to your Atlassian site and to Hive's database. Starting at login (optional): a shortcut to
`tools\jira-bot.cmd` in the Startup folder (`Win+R`, `shell:startup`).

**Stopping:** Ctrl+C in its window, or `"enabled": false` in the config (checked at every poll). It leaves the member
list at once.

**When nothing shows up in a channel:**

| What you see | Why |
|---|---|
| nothing at all, bot offline in the member list | it isn't running, or it isn't a member of that server (`--join`) |
| member list: Idle, "Paused by an admin" | Server settings → Bots → Active is off for it; changes made while paused are not posted later |
| member list: Idle, "Not active in any channel here" | the Bots page leaves it no channel of its routes, the channel is user only (bots never get those keys), or the route's channel name is wrong (`--check` says which) |
| member list: Do not disturb, "Jira login failed" | Atlassian said 401/403, or the token is missing: wrong email or token, revoked token, or the account may not browse. It tries again after 15 min, then 30, then every hour, and picks up a fixed token from the config without a restart |
| member list: Do not disturb, "Busy: Atlassian rate limit" | Atlassian said 429; it waits as long as Atlassian asks (Retry-After), then goes on where it stopped |
| member list: Do not disturb, "Can't reach Atlassian" / "Can't reach the server" | the network, or Atlassian or Hive is down; nothing is lost (within `catchUpHours`), it posts when it can |
| member list: Do not disturb, "Busy: hourly limit reached" | more than `rate.perHour` messages in an hour; the rest of that hour's events are skipped (logged) |
| first start: nothing | on purpose: it starts from now |
| one grouped message instead of many | a burst (more than `burst` events, or more than the server's bot rate a minute) |

The token is read from the config (or `tokenFile`) and sent only to the configured site; it is never logged and never
posted. `--check` says whether it is set, never what it is.

## Demo people for a test server

`tools/demo-users.mjs` fills a test server with a few made-up colleagues (Sanne (demo), Jeroen (demo), Fleur (demo),
Daan (demo), Noor (demo)) who post a short, friendly conversation about a beekeeping webshop's day, so a demo looks
alive. The conversation is in `tools/demo-users.json` (fake order numbers DEMO-24xxx and tickets DEMO-1xx only).

They are **people, not bots**: most channels of a protected server are user only, and the app only gives those keys
to people. They are labelled instead: every name ends in "(demo)" and every profile says "Demo account for testing. Not
a real person." Each has its own identity in `~/.hive-demo-users/<id>.json` (outside the repo; `--dir` to change it,
never inside the repo). The tool only posts its script: it never reads or prints anyone's messages.

```bash
node tools/demo-users.mjs join --invite "<invite link>"   # or env HIVE_DEMO_INVITE; keep Hive open: it lets them in
node tools/demo-users.mjs status                          # who is in, which channel keys they have
node tools/demo-users.mjs post --server "Imkershop Test" --dry-run   # the plan, posts nothing
node tools/demo-users.mjs post --server "Imkershop Test"  # posts channel by channel, 2-6 s apart (--gap 1-3)
node tools/demo-users.mjs leave --server "Imkershop Test" # afterwards (kick them first, see below)
```

- **Joining**: make an invite with at least 5 uses (Server settings → Invites). Every person asks to join with it and
  waits up to 5 minutes (`--wait`); a member's open Hive lets them in and then shares the user-only channels' keys with
  them, within seconds. `join` without `--invite` keeps waiting for requests from before. The invite link is never
  printed or saved; each person's file keeps what the join needs, the way the MCP server does.
- **Posting** remembers what it posted (`posted-<server>.json` in the same folder): a second run posts nothing new and
  goes on where a stopped run stopped; `--again` posts the whole script once more. `--channel general` posts one
  channel. Messages a person may not post (no Send, an announcement channel, a missing channel or key) are skipped and
  listed at the end; a database error stops the run with where and why.
- **Removing them**: right-click each name → Kick (the server key changes, so they can't read anything new), then
  `leave --server "…" --forget` deletes their identity files. `leave` on its own posts a "left" for each, like Leave
  server in the app, but leaving doesn't change the key.
- Tests: `node tools/demo-users.test.mjs` (offline: a fake database, the app's own code lets them in).

## Bots: what each bot may do, and its commands

**Server settings → Bots** lists every bot in the server: members who say they are one (Claude's MCP server and bot do)
and members an admin marked (right-click → Mark as bot). Each bot has its own card, so two bots with the same name (say
the work PC's Claude and a 24/7 one on another PC) are set up separately; the card shows the short id (`#rR9BaU`) and
"same name as another bot". Everyone can see the page; **Manage server** changes it, for a bot below the person's own top
role (the owner: any bot). A bot can never change bot settings, not even its own.

Per bot:

- **Active** (the pause switch) and a summary line: "Claude can: read, post, react, edit its messages, threads · Commands:
  @mention, replies, /claude ask, /claude summarize … · at most 6 a minute per channel".
- **What it may do**, each with a switch, a line, and Details (how it's enforced, the risk, the default):

  | Group | Ability | Default | Enforced by |
  |---|---|---|---|
  | Reading | Read the channel (history for context, search, summaries) | on | the bot's tools |
  | Reading | Open attachments (risky: files go to its AI provider) | off | the bot's tools |
  | Writing | Post messages | on | every app |
  | Writing | React (and vote in polls) | on | every app |
  | Writing | Edit and delete its own messages | on | every app |
  | Writing | Post in threads | on | every app |
  | Writing | Send files | off | every app |
  | Writing | Send disappearing messages (its own timer) | off | the bot's tools |
  | Writing | Ping @everyone, @here and roles (risky) | off | every app |
  | Issues (moderation) | Change issue statuses (risky) | off | every app |
  | Issues (moderation) | Archive issues (risky) | off | every app |
  | Management (risky) | Manage channels: ask to create, change, move and delete channels and categories, and a role's channel permissions | off | every app |
  | Management (risky) | Manage roles: ask to create, edit and delete roles, give and take roles | off | every app |
  | Management (risky) | Moderate members: ask to time out, kick, ban and unban | off | every app |
  | Management (risky) | Manage server settings: ask to rename the server, change its description, view-once mode, receipts, edit history (always a person) and the welcome screen | off | every app |
  | Management (risky) | Create invites: ask for invite links and to revoke them | off | every app |
  | Management (risky) | Apply without approval: make those changes itself, at once (see "Bot approvals") | off | every app |

  With a management ability on, the bot only **asks**: each request waits in Server settings → **Bot approvals** for a
  person with the permission (see "Bot approvals" below), unless Apply without approval is on.

- **Commands people can use** (the Claude bot's, `tools/claude-bot.mjs`), each with a switch, its usage, an example and
  where it works (every channel the bot is active in, or picked channels): `@Claude <question>`, replies to its messages,
  every message (only where its own config file asks for that), `/claude ask <question>`, `/claude summarize [n]` (the
  last n messages, 30, at most 100), `/claude tldr` (as a reply), `/claude translate <language> [text]` (the text or
  the message replied to), `/claude issues [status]` (the open issues of an issue-mode channel, no AI), `/claude help`.
  All on by default. In the message box, `/claude` + Tab lists the ones that work in that channel (Hive's slash hints),
  and says why when none do ("Claude is paused in this server", "isn't active in this channel", with a Bot settings
  button for admins). Left out on purpose: `/claude done <id>` (the bot would change issues with its own rights instead
  of yours; Hive's own `/done` does it with yours), direct messages (bots have no DM tools yet) and `/roll` (dice come
  from your own Hive).
- **Channels** where it's active (default: every channel whose AI mode lets bots in; user-only channels never), its
  **rate limit** (messages a minute in one channel, default 6, 1–60) and its **command word** (default from its name:
  "Claude" → `/claude`; give one of two same-named bots another word).
- Save (with feedback), **Reset to defaults** (fills in the defaults; Save keeps them), the changes from the audit log, and
  a filter box over all abilities and commands.

Until a bot's settings are saved it's "Not set up": only its roles and the AI modes limit it, as before this page existed.

**The bot's own commands** (tools/claude-bot.mjs) work in both forms and go to the same handler: `@Claude help` = `/claude help`,
`@Claude status` = `/claude status`, and likewise pause, resume, forget, `pardon @name` (also bare `/pause`, `/resume`,
`/forget`, `/pardon @name`). There is one help: who the bot is, its admin commands and the `/claude` commands that are on in
that channel. status, pause, resume, forget and pardon are for the server owner and Administrators (as the bot decides it);
the message box offers them in the `/claude` hints only to them. They are not switches on the Bots page; "help" is.
**Two pauses, one winner**: Server settings → Bots → Active is the server-wide switch every app enforces. `/claude pause` is
the bot's own mute for one channel, kept on the bot's computer (status shows it). When the Bots page has the bot paused it
ignores everything in that server, its own resume included; the bot can't change the Bots page setting (bots never can).

**The event**: `{k:"bot-config", uid, on, abilities: {read, files, post, react, edit, threads, attach, disappear, everyone,
issues, archive, channels, roles, moderate, invites}, commands: {mention, reply, every, ask, summarize, tldr, translate, issues, help: {on, channels: [ids] |
null}}, channels: [ids] | null, rate: 1–60, word?, direct?}` in the signed settings log, one per bot (each replaces the last),
replayed like every setting: a forged or unauthorized one is ignored by every app and shows in the audit log's ignored list.
Judged as of each row, so what a bot posted before a pause stays.

**How it's enforced (be clear about this):**
- Every Hive app of this version checks each of a bot's rows against its settings as of that row: reactions, votes,
  edits, deletes, issue statuses, archives and thread events that aren't allowed are ignored; messages that aren't
  allowed (paused, a channel it isn't active in, Post off, a thread without Threads, files without Send files, over its
  rate) are folded into "1 message from Claude hidden · not allowed by the server's bot settings · Show", never notify and
  never count as unread; without "Ping @everyone" its @everyone / @here / role mentions ping nobody. The rate is counted
  per channel over the messages a device has loaded (best effort at the edge of a history page).
- Hive's MCP server and the Claude bot read the same settings and refuse what isn't allowed, with the reason, including
  what no app can see: reading history, opening attachments, disappearing messages and which commands it answers.
- It's a rule, not encryption. A bot in an AI + users channel has that channel's key whatever its settings say; a modified
  bot program can ignore them. Every app still drops or folds what it posts against them, but nobody can stop it reading.
  Who can read a channel at all is the AI mode's job: no bot ever gets a user-only channel's key.

### Bots online: when a bot shows as available

**Where to see it**: the member list on the right. A running Claude bot (`tools/claude-bot.mjs`, also the DeepSeek one) is
in the **Online** group like a person, with a status dot, its BOT tag and a short status line under its name, and it
counts in "Members · N online". When its process isn't running it is in **Offline**.

| Dot | Status line | Why |
|---|---|---|
| green (Online) | Answering @mentions | running, connected, its model answered the last time (or hasn't been asked yet) |
| green (Online) | Answering @mentions (paused in some channels) | its own `/pause` is on in some of its channels |
| yellow (Idle) | Paused by an admin | Server settings → Bots → **Active** is off for it in this server |
| yellow (Idle) | Paused (/pause) | its own `/pause` is on in every channel it answers in here |
| yellow (Idle) | Not active in any channel here | the Bots page or its config leave it no channel in this server |
| red (Do not disturb) | Backend unavailable | the last model call failed (key rejected, out of credit, API unreachable, CLI not logged in) or the key file is broken; it stays like this for 30 minutes or until a call works again |
| red (Do not disturb) | Busy: backend rate limit | the model's API said "rate limited" (HTTP 429) |
| red (Do not disturb) | Safety check unavailable | the Jev gate failed (it fails closed, so it doesn't answer) |
| red (Do not disturb) | Can't reach the server | waiting for messages in this server failed twice in a row |
| red (Do not disturb) | Busy: hourly limit reached / daily limit reached | its own limits (`rate.perHour`, `rate.perDay`) |
| none (Offline) | | stopped: Ctrl+C, `"enabled": false`, the task ended. A crash or a killed process also ends it: the connection drops and Realtime removes it like a closed browser tab, within seconds (about a minute at most if the computer loses its network) |

How it works: the bot joins the same Realtime presence channel as the apps (one WebSocket per process, shared with its
waits, Node's own WebSocket, no extra package; `tools/bot-presence.mjs` on `mcp/realtime.mjs`) and sends the same encrypted payload a person's app sends (name,
status, the status line; nothing else), signed with the bot's own identity. It sends a new one when its status changes and
every 10 minutes, reconnects with backoff, and leaves the channel before it exits. `"presence": false` in the bot config
keeps it out of the member list; `--dry-run` and `--check` never show it online. Mode B (a Claude Code session using the
MCP tools) doesn't show as online: the MCP server's socket (for its waits, mcp/README.md "Live updates") carries no
presence. The bots don't poll the database: they wait on Realtime events and read only when something happened.

**Only the bot itself can make it look online.** Presence is signed now, by everyone: each app signs its presence with
its identity key (like messages), and every app checks the signature and that it is fresh (it is re-signed every 10
minutes and counts for 40). Presence that claims a bot's id is only shown when the bot signed it. Presence from older
apps (unsigned) still shows for people, until that person's presence has once come signed; then an unsigned one claiming
them is ignored too. Before this change any member who had the server key could make anyone look online.

## Bot approvals: bots change the server only with a person's OK

Hive's MCP server can manage a server (channels and all their settings, categories, roles, member roles, the order, the
role picker, nicknames, server settings, timeouts, kicks, bans, invites, and whole layouts copied from another server),
but it never changes anything by itself: it **asks**, and a person approves. And it never gets more rights out of it.

**Where to find it**: open the server menu (click the server name at the top of the channel list) → **Server settings** →
**Bot approvals** (between Bots and Welcome). When requests wait that you may approve, the server name shows a red count
and the server menu has **Bot approvals (N waiting)**, which opens the page. The page is there for owned servers (not DMs
or groups) when you have View audit log, or Manage server, Manage channels, Manage roles, Kick, Ban or Timeout members, or
when requests are waiting; otherwise it is left out of the settings list.

- **Waiting for approval**: each request shows the bot, its reason ("why"), when it asked, when it expires (7 days) and its
  steps in plain words ("Create channel #jira-updates in category Dev · AI + users (bots can read it)", "In #jira-updates,
  @everyone: deny View channel", "Kick Bob (reason: spam) · the server key changes"). Dangerous steps (delete, kick, ban,
  a role with admin rights, changing who can read a channel) are red, and Approve asks once more. **Approve** does it as
  you: your app posts each step itself, signed by you, so the normal permission checks apply to you, and protected-server
  work (a new server key after a kick or ban, a new channel key after an AI mode change) happens in your app. **Reject**
  asks for an optional note the bot sees. Without the permission every step needs (Manage channels, Manage roles, Kick /
  Ban / Timeout members, Manage nicknames, Manage server, Create invite), both buttons are greyed with "You need … to
  approve or reject this"; when a step would be refused for you right now (say, a member above you), Approve is greyed
  with that reason. A request that would give the bot itself more rights (checked again at that moment) can't be
  approved at all: "Can't be approved: … A bot never gets more rights through an approval; reject it."
- **History** (View audit log): approved (by whom, when), rejected (with the note), withdrawn by the bot, expired, and
  "Applied directly" for what a bot did with Apply without approval. The audit log has the same in words ("Claude asked
  for approval: …", "Ivo approved Claude's request: …", "created channel #x · applied directly by the bot").
- **What a bot may ask for**: Server settings → Bots → the bot → **Management (risky)**: Manage channels, Manage roles,
  Moderate members (also others' nicknames), Manage server settings, Create invites. All off by default; Manage server changes them, for a bot below your top role. With
  an ability off the MCP refuses the tool with the reason, and every app ignores such a request.
- **Apply without approval** (same group, off by default, risky; turning it on asks first with a warning): the bot makes
  the changes it may ask for itself, at once, with its own roles' permissions. Every app checks, as of each change, that
  the bot was active, the ability was on, the bypass was on and its roles allowed it; turning it off stops the next change,
  what was done stays. Even with it on these always wait for a person: kicks and bans in a protected server (the server key
  has to change, which only a person's app does), changing a channel's AI mode, open (not encrypted) channels, edit
  history, and the bot's own roles or permissions. The Bots summary line says "applies management changes WITHOUT approval", and Bot
  approvals shows a red note while it is on.
- **A bot never raises its own rights**, not directly and not through a person's approval: every app ignores a bot's
  request or direct change that would give it a role, more permissions for @everyone or a role it has, a channel override
  that lets it do more, a lower minimum role or an opened announcement channel that lets it in, a higher rank among the
  roles, its own timeout or ban lifted, or roles / member overrides that give another bot more; a bot doesn't take
  self-assignable roles either. Approve checks again on the state at that moment. Turning AI on in a user-only channel is
  only ever done by a person (Channel settings → AI).
- **User-only channels**: a bot with Manage channels may set who sees them, slowmode, the timer, issue mode and
  notifications (it is judged as if the channel weren't user only); it still never gets their key or reads them.
- **Without the bypass every app of this version ignores a bot's own settings events** (anything but its roster entry,
  name, own nickname, keys and its requests), even when its roles would allow them. Before this, a bot with Manage
  channels could change channels directly.

**MCP tools** (see [mcp/README.md](mcp/README.md) "Server management" and "Layouts"): `hive_manage_info` (roles, categories, members, invites), `hive_channel_create`, `hive_channel_edit` (rename, topic, slowmode, move), `hive_channel_settings` (issue mode, AI mode, notifications, timer, slowmode, type, AI helper, minimum role, private to roles), `hive_channel_delete`, `hive_category`, `hive_channel_permissions` (a role's override), `hive_order` (channels, categories, roles), `hive_role_create`, `hive_role_edit`, `hive_role_delete`, `hive_member_roles`, `hive_role_picker`, `hive_moderate` (timeout, kick, ban, unban), `hive_nickname`, `hive_server_settings`, `hive_invite_create`, `hive_invite_revoke`, `hive_layout_export` / `hive_layout_apply` (copy a server's structure, with a dry run), and `hive_proposals` / `hive_proposal_withdraw` to follow up. With Apply without approval, what the bot may do goes in at once and the rest waits as one proposal. Each returns `pending` with a proposal id (or `applied` with Apply without approval); `hive_wait_for_messages` also wakes up when a person decides.

**The events** (signed settings events, replayed in row order like every setting):

- `{k:"bot-proposal", acts: [1–30 events], why?}` from a bot. `acts` are the very events the app posts (`channel`,
  `rename-channel`, `topic`, `delete-channel`, `order`, `channel-category`, `channel-mode`, `channel-settings`,
  `channel-perms`, `category`, `rename-category`, `delete-category`, `category-order`, `role`, `role-delete`, `role-order`,
  `member-roles`, `role-pick`, `timeout`, `kick`, `ban`, `unban`, `nick`, `invite`, `invite-revoke`, `rename-server`,
  `server-profile` (description), `server-setting` (view-once, receipts, edit history), `welcome`) with only their known fields, except a
  timeout carries `dur` (ms, counted from the approval) and an invite `{exp: seconds, max: uses, ch?}` (the approver's
  app makes the secret; the bot reads the link from the server's invite list afterwards). At most 25 open per bot.
- `{k:"bot-proposal-done", ref: the request's row id, ok, note?, rows?, w?}`: ok true / false from a person with every
  permission the steps need (never a bot), after their app posted the steps (`rows`: their row ids); `w: 1` = withdrawn
  by the bot that asked. Refused once decided or after 7 days.
- `bot-config` gains the abilities `channels`, `roles`, `moderate`, `invites`, `server` and `direct: true` (Apply without approval).
  An older app saving bot settings leaves them out, which turns them off.
- The rules are one copy, `src/shared/bots.js`, that the app and the MCP server both run;
  `node mcp/test.mjs` runs them against the MCP server's replay of a scripted log.

Limits: an older Hive app doesn't know any of this. It shows no Bot approvals page, and it still accepts a bot's own
channel or role events (only a modified bot sends those without the bypass: Hive's MCP server doesn't). Keep everyone on
the current version.

## Protected servers

Making a server: a new server is always protected when the database has `setup-servers.sql` (there is no choice in the dialog; `localStorage["hive-allow-unprotected"] = "1"`, set by hand in the browser console, brings back the "Protected (recommended)" tick box). An existing server you own (made with an owner, or claimed) can be protected in Server settings → Overview → Protection. A legacy server nobody owns has to be claimed first.

- **Invites**: the Invite button (also the server menu's "Invite people…", a channel's "Invite to this channel…" and Server settings → Invites → "Create invite…") opens the invite dialog. Pick how long the link works (30 minutes to 30 days, a custom number of days, or never), how many people it lets in (1 to 100, a custom number up to 1000, or no limit) and which channel it opens; a summary line shows the result ("Expires Nov 16, 11:30 AM · up to 10 people"). After "Create link" the dialog shows the link (also copied) with Copy, QR code and Share; "Copy default link" makes the old one-click 7-day link with no limit. Right-click the Invite button for a quick copy or QR code. In a legacy server the dialog shows its one secret link. The list in Server settings → Invites shows who made each invite with the same wording (when it expires, how many joined, how many are left, how often it was opened). Copy or revoke from there. Invite links look like `<page>#i.<…>`.
- **Opening an invite link asks first**: a link opened in the address bar, clicked in a message or on a web page, or the one that brought you to the setup wizard (asked at its end) shows "Join a server?" with a warning that joining shares your name, profile and public keys with everyone in it, and Join / Not now. Nothing is sent before you pick Join (a protected invite isn't even opened, so Not now doesn't use it up). The link leaves the address bar at once; Not now forgets it (a reload or the back button doesn't bring it back). A link to a server you're already in just opens it. A link you paste into "Join a server" joins straight away.
- **Joining** with an invite: you ask to join, and any member's Hive that is open lets you in after checking the invite (known, not revoked, not expired, uses left, you're not banned). If nobody is online, you see "Waiting for someone in the server to let you in" (a ⏳ server on the left) and get in as soon as someone opens Hive. With **manual approval** (Invites → Join requests) a moderator lets people in or turns them down.
- **Kick and ban are real**: the server gets a new key, everyone else gets it, the removed person doesn't, and the database stops taking their posts at once. Same for "Reset server key" (Overview), for example after taking moderator roles away. "Reset server key" also repairs a key change that never finished (the moderator's Hive closed between the database and the key event, so the database wanted a key nobody got and refused every post in the server, while DMs kept working): it notices the database is ahead and goes past it, with the owner key if needed. Until then a send says so. Timeouts stay what they were (honest apps only).
- **Real deletes**: a moderator (Manage messages) deleting a message removes it, its edits and reactions from the database. The owner deleting the server removes all of its protected rows and invites.
- **Old invite links**: once a server is protected, its old secret link no longer lets new people in. People who already had it keep what was posted before. Members on an older Hive at that moment are listed with a warning; when they open the new version, someone online gives them the key automatically.

## Disappearing messages

- **Channel timer**: Channel settings → Disappearing messages (off, 5 minutes, 1 hour, 8 hours, 1 day, 7 days). Needs Manage channels; in a server nobody owns, anyone can set it. Every new message in the channel (and in its threads) disappears that long after it was sent. Messages from before stay. The channel shows ⏱ next to its name, and the chat shows a line like "Alice turned on disappearing messages: 1 day".
- **One message**: ⏱ in the message box picks a time for your next message only, or type `/disappear 1h your text` (`5m`, `1h`, `8h`, `1d`, `7d`, anything from 1 minute to 7 days). Anyone who may send can do this, in any channel.
- When the time is up the message disappears for everyone, live, with its edits, reactions, pin and thread. It also leaves saved messages, the inbox and search results; replies to it say "message disappeared". Hover ⏱ on a message to see how long it has left. Editing doesn't extend it.
- The time is inside the signed, encrypted message, so nobody can change it, and every app enforces it. Apps also apply the channel's timer to messages from older app versions that don't carry a time.
- **Deleted from the database too**, with `setup-disappearing.sql`: every row of a disappearing message (and of its edits and reactions) gets an `expires_at`, and the database function `hive_sweep()` deletes rows whose time has passed. Every open Hive calls it on start and about every 10 minutes; the file has an optional pg_cron job that does it without anyone online. Without the file the app still hides the messages on time, but their ciphertext stays in the table (anyone who has the server key could read it later), and admins get a note to run it.

What it does not do:

- **Anyone who saw it can keep it**: a screenshot, a copy, a forwarded copy (forwarding keeps the timer, but people can copy text), or a notification that already popped up.
- **Attachments stay in the storage bucket.** SQL can't delete Storage files. They are encrypted with the server key and only found through the message that points to them, so once the row is gone nobody can find them, but the ciphertext is still there until someone cleans the bucket by hand.
- **Metadata**: `expires_at` is plain text in the table. The database (and anyone with the public key) can see which rows disappear and when, so which messages were sent as disappearing ones and with what timer. It still can't read them.
- Rows can stay in the table a while after their time (until the next sweep), and backups of the database keep whatever was in them.
- An old app version that doesn't know disappearing messages shows them until it is updated, and its own messages in a timed channel are hidden by new apps but not deleted from the database.

## Role picker (self-assignable roles)

Like Discord's reaction roles and onboarding: members give themselves roles such as games, pronouns or notification pings, without anyone with **Manage roles** having to hand them out.

- **Setting it up** (Manage roles): Server settings → Roles → open a role → **Self-assignable**: tick "Members can pick this role themselves", give it a group (optional: "Games", "Pronouns", "Notifications"; without one it goes into "Roles") and say whether members **pick any** of that group's roles or **pick one** (picking another one swaps it). The Roles tab lists the groups under the role list, with **Post a role picker…**. Up to 10 groups of 25 roles.
- **Never for strong roles**: only roles that carry nothing beyond Send messages, Add reactions, Attach files, Create invite, View channels and Change nickname can be self-assignable, and only when no channel override gives them more (Manage messages or Manage threads somewhere). The role editor greys the tick box out and says why. A role that gets such a permission later stops being pickable at once (members who already have it keep it, like any role change). You can only list roles below your own top role.
- **Where members pick**: the server menu's **Pick your roles…** (chips per group, Save); once, by itself, for people who join after the groups were set up (an optional "Pick your roles" step; on a server with a welcome screen the roles are on the welcome screen instead); and on **role picker messages**: `/rolepicker` (every group) or `/rolepicker Games` in a channel, or Server settings → Roles → Post a role picker…, posts a card with a button per role. A click takes or drops that role, with "✓ You have Minecraft now" on the button. The card always shows the groups as they are set up now, so it never goes stale; it only counts as a card when its sender had Manage roles (otherwise it's just its text).
- **What a role does at once**: private channels it opens (View channel / minimum role) appear or disappear right away, `@role` mentions reach you, and your name takes its colour.
- **Rules every app checks** (the replay, like every role change): a member's pick is a signed `{k:"role-self", add, rm}` settings event; it only counts when every role in it is in a group and pick-safe at that moment, the member is in the server (not left, kicked or banned) and not timed out, and it adds at most one role of a pick-one group. Anything else, such as a forged pick of a moderator role, is ignored. The groups are `{k:"role-pick", groups:[{id, name, one, roles}]}` from someone with Manage roles. Older Hive versions ignore both (they don't see the picked roles).
- **The welcome screen's older list** (Server settings → Welcome) still works: while the welcome screen is on, roles ticked there count as one more "pick any" group called "Roles".
- **MCP**: `hive_read` shows a role picker message as text with `role_picker: [{group, pick_one, roles: [{name, mine?}]}]` (the groups as they are now). Bots don't pick roles.

## Warnings (/warn, !warn)

Moderators warn members like a Discord moderation bot does. No database change: warnings are signed settings events
in the server's own log (`{k:"warn", uid, wid, reason}`, `{k:"unwarn", uid, wid}` with `wid: "*"` for all), checked
by every app the same way as kicks and timeouts, and encrypted with the rest of the server.

- **Who**: anyone with Kick, Ban or Timeout members (so the owner and Administrators too), for a member below their
  own top role. Nobody warns the owner or themselves, and there are no warnings in direct messages. Hive managers
  (Trusted accounts) are an account flag the server log can't check, so in a server they warn with a role like
  everyone else.
- **Commands** (both message boxes; `!` works the same as `/`): `/warn @member [reason]`, `/warnings [@member]`
  (on its own: your own warnings; anyone's for a moderator), `/unwarn @member <number|all>` (numbers as `/warnings`
  shows them, oldest = 1). Names with spaces work (`/warn @Ivo Petkov spam`). Right-click a member: **Warn…** and
  **Warnings (n)**.
- **The warned member** is told once: a dialog in Hive (a notification too while they're away), with the reason, who
  warned them and how many warnings they have. Their app remembers what it already showed (`hive-warn-seen-<server>`).
- The warnings panel lists them newest first with who and when; moderators can remove one (×), remove all, or warn
  again from there. Each warn and removal is also in the audit log. At most 100 are kept per member.

## Nicknames

A nickname is shown instead of someone's name in one server only.

- **Your own**: right-click yourself in the member list (or your profile card's ⋯) → **Change my nickname…** / **Reset my nickname**, or Edit profile → "Only in (server name)" → Nickname. Needs the **Change nickname** permission, which @everyone has unless an admin turns it off (Server settings → Roles → @everyone → Change nickname). Without it the menu item is greyed out with the reason, and the Edit profile field is greyed out with a line saying why. A timeout or a ban takes it away too. The owner and Administrators always have it.
- **Someone else's**: right-click a member (member list, a name in a message, the profile card's ⋯, Server settings → Members) → **Change nickname…** / **Reset nickname** (reset only shows while they have one). Needs **Manage nicknames**. By default it reaches only members whose top role is below yours. Two drop-downs under Manage nicknames in the role editor (they only show while the role has Manage nicknames or Administrator) widen it:
  - **Members with the same top role**: Can't change (default) / Can change
  - **Members with a higher role**: Can't change (default) / Can change
  A member someone may not rename shows the item greyed out with the reason. **The owner's nickname is only ever changed by the owner**, whatever the drop-downs say. **Administrator doesn't widen it on its own**: an Administrator renames members below them; for same or higher roles their role needs the drop-downs too (an Administrator role shows them).
- **Handing these out**: like every permission, you can only set the drop-downs to Can change, or give a role that has them, when one of your own roles can do it, and only on roles below your own top role. Turning them off is always allowed.
- **Rules every app checks** (the replay, at each event's row, so old nicknames stay valid as judged then): `{k:"nick", uid, nick}` (nick empty or null resets it), signed. Roles carry `nickSame` / `nickHigher` and the Change nickname bit (`1 << 20`) in `{k:"role", ..., pn: 1}`; a role event without `pn: 1` (an older Hive) keeps what the role had, so older apps can't turn them off or on. Servers from before this have Change nickname on for @everyone. Older Hive versions still let anyone set their own nickname and only allow "below you" for others, so on a server with old and new apps the two can show different nicknames for the same person.
- **Private nicknames (only you see them)**: right-click anyone (member list, a name or @mention in a message, the profile card's ⋯, a DM's menu) → **Add private nickname…** / **Change private nickname…** / **Remove private nickname**. It replaces their name for you alone, in every server, DMs, groups, the friends list and the @mention list, and wins over their server nickname. Nobody else sees it and no server gets it. `@Their name` in a message shows as `@your nickname` (the real text in its tooltip), and hovering their name on a message shows their real name. Typing `@` and your nickname finds them, but the message gets the name everyone sees, so the mention still works for them. Plugins see real names. Signed in to a Hive account, the nicknames follow you to your other devices (account key `nicks`, sealed with your vault key; the later change per person wins, removals too).

## Notes to self (only you can read them)

Home → **Notes to self** (under Friends) is a chat with yourself: links, drafts, reminders. It needs a Hive account (signed in on that device with your password) and follows you to every device signed in to it.

- **Nobody else can read them, not even the Hive's admins.** Each note is encrypted in your browser (AES-GCM, with your account's vault key, which never leaves your browsers) before it's saved. The database table `hive_notes` (`setup-notes.sql`) has row level security on with no policies and no grants, so the public key can't read or write it at all; the only way in is `hive_notes_list` / `hive_note_put` / `hive_note_del` / `hive_notes_count`, which take your session token and only ever touch that account's rows. Even someone with the dashboard or a database dump only sees `{iv, ct}`.
- **Files**: the paperclip, paste or drop (up to 10 files per note, 10 MB each). Each file is encrypted in your browser with its own random key and uploaded under a random name; the key, name and type only live inside the encrypted note. So a normal note's files open with your account and a hidden note's only with the hidden password. Images show inline, other files download. The bucket is insert-only, so deleting a note leaves its encrypted file there, but nobody can open it any more (its key went with the note).
- **Edit and delete**: hover a note (or right-click / long-press it) → Edit, Copy text, Delete. ↑ in an empty box edits your last note; an empty edit deletes it. Enter sends, Shift+Enter is a new line.
- **Hidden notes (second tier)**: type `/unlock` in Notes to self. Nothing in the app shows they exist until then. The first time it asks you to pick a password; after that it asks for it. Hidden notes are encrypted with a key made from that password (PBKDF2-SHA256, 600 000 rounds, random salt) that is kept in memory only, never stored or sent. In the database each one looks like a normal note and nobody can read them, but the database can tell that hidden notes are set up on the account, and a password change or a reset touches them all at once, which shows which rows they are. **A forgotten password can't be recovered**: ⋯ → Delete all hidden notes clears them and the password so you can start again. ⋯ → Change password encrypts them again under a new one; if that stops halfway (tab closed, connection lost), the next unlock with the new password finishes it, so no note is lost. They lock again (key and text forgotten) after 5 minutes without use, after a minute in another tab or window, when you leave Notes to self, with `/lock` or the Lock button, when you sign out, and when you close the tab.
- **Flashlight** (hidden notes, on by default): the notes stay blank except a circle of light around the pointer, so someone looking over your shoulder sees almost nothing. On a phone, hold a finger on the notes to light up under it. The box you type in stays readable. The Flashlight button or **Ctrl+.** switches it; the slider next to it sets the size. Both are remembered on that device.

## Trusted accounts and Hive managers

Some limits keep one person from wrecking a Hive (thousands of huge uploads, endless notes). A **Hive manager** can lift most of them for people they trust:

- **Make yourself a manager** in the Supabase SQL editor (no app function can do it): `update public.hive_users set manager = true where username = 'your-username';` Reload Hive afterwards.
- **Trust someone**: Settings menu → **Trusted accounts** (managers only). Type the start of a username, press Trust or Remove trust. The empty search lists every trusted account. Every change is logged in `hive_trust_log`. Managers are always trusted.
- **What trusted accounts get** (all enforced by the database, `setup-trusted.sql`; nothing is unlimited):

  | | normal | trusted |
  |---|---|---|
  | file size (messages, notes, forwards) | 10 MB | 50 MB |
  | files over 10 MB | none | 60 an hour, 400 a day, 2 GB a day (tickets not used yet count as 50 MB each) |
  | saved settings | 20 keys × 256 KB | 60 keys × 1 MB |
  | notes to self | 10 000, 60 a minute, 25 MB in all | 100 000, 300 a minute, 100 MB in all |
  | username lookups | 30 per 10 min, 200 a day | 150 per 10 min, 1000 a day |

- **How big files stay safe**: they go to a second bucket, `hive-big`, where the public key can only add a file whose name starts with a one-time ticket from `hive_big_ticket` (trusted accounts only, one file, 30 minutes), and only as a harmless content type (the app always uploads `application/octet-stream`). The 25 MB / 100 MB of notes and the per-address limits come from `setup-hardening-2.sql`. The normal `hive` bucket keeps its 10 MB limit. Big files are encrypted like any other file. The 50 MB cap is the Supabase Free plan's most; on Pro you can raise `file_size_limit` of `hive-big`.
- **Not changed**: message flood limits (60 rows in 10 s per channel and server) and message length. Messages are end-to-end encrypted and carry no account, so the server can't tell who sent them.

## Send later (scheduled messages)

- **How**: ⏰ in the message box picks a time for your next message: in 1 hour, tonight (20:00), tomorrow morning (9:00), Monday morning, or a date and time of your choice (your own time zone, shown in the picker). Or type `/later <when> <message>`: `/later 10m …`, `/later 3h …`, `/later 20:00 …` (the next 20:00), `/later 8pm …`, `/later tonight …`, `/later tomorrow 9:00 …`, `/later mon 9:00 …` (a day alone means 9:00), `/later 2026-12-24 18:00 …`. Tab completes the times like any other command. From 1 minute to 30 days ahead. Works in channels, threads, forum posts' threads, DMs and group DMs, and with preview before sending (the preview says "Scheduled for …").
- **Nobody has to be online**: the message is encrypted, signed and stored right away, with the time it should show (`at`) inside the signed payload. Every app keeps it hidden until then: no message, no unread count, no notification, no search hit, nothing in the inbox, no receipt. At that time it appears in everyone's open Hive as a new message (placed at that time, with the notification and unread count), and anyone who opens Hive later just finds it there.
- **Yours**: "⏰ N messages scheduled here · Show" above the message box lists them, with **Edit time**, **Send now** and **Cancel**. Cancel is a normal delete (a moderator in a protected server also removes the row from the database); Edit time and Send now post the message again and delete the old one. Your other devices see them too.
- **Disappearing messages** count from when it shows: a 1 h timer means 1 h after it appeared. Because the database only takes expiries up to 30 days ahead, the time plus the timer must fit in 30 days (Hive says so before sending).
- **Not with**: view-once mode (refused: its clock would run while nobody can see it), new forum or media posts (their thread would show before the post), and polls, GIFs, voice messages and forwards, which go out at once.
- **What others can see**: the database (and anyone with the public key) sees a row at the time you scheduled it, like any message; the time it will show is encrypted. An older Hive that doesn't know this feature shows the message right away. A message scheduled more than about 200 messages back in a busy channel only shows once "load older" reaches it. Seen heads don't sit on a scheduled message after it appears (they go by row order).
- **MCP**: `hive_send` takes `send_at` (ISO time); `hive_read` hides others' scheduled messages until their time and shows yours with `scheduled_for`. See mcp/README.md.

## View-once mode (disappear after seen)

A server setting: Server settings → View-once mode (needs Manage server; in a server nobody owns, anyone can change it). Every member can open that page and read the rules. The change is a signed settings event and shows in the audit log; older apps ignore it.

While it's on, every new message (and every thread message) works like this:

- **Gone for everyone once everyone has seen it**: a set time (10 seconds, 30 seconds, 1 minute or 5 minutes; default 30 seconds) after the last member who has to see it saw it. "Has to see it" means every member in the server's roster who isn't the sender, hasn't left, been kicked, banned or replaced by a newer key, joined before the message was sent, and can see its channel. In a private channel that's only the people with access. The sender sees "👁 Seen by Bob · waiting for Carol", then "Seen by everyone · disappears in 30 s" with a countdown.
- **Gone from your own screens once you've seen it**: the same time after you saw someone else's message, on all your devices, even while others still haven't seen it. In a one-on-one server both happen at the same moment; in a group, everyone gets "view once" for themselves and the sender keeps it until the last one has seen it. (Chosen this way because "disappear after seen" should hold for each viewer, and the sender is the one who needs to know who saw it.)
- **At the latest** after 1 day or 7 days (the fallback), whether or not everyone saw it: messages are sent as disappearing messages with that time. Channel timers and the ⏱ button still apply; the earliest time wins.
- **Seen** means the message was on the screen of a visible, focused Hive window (scrolled into view, not in a background tab), or Claude read it through the MCP server (`hive_read`, `hive_search`, `hive_wait_for_messages`). Each Hive sends one small signed "seen" row per channel or thread every couple of seconds while you read, encrypted like the messages, naming the message ids. Those rows are what make it work after a reload and on your other devices, and they disappear with the messages.
- **Read receipts are on for everyone** and locked while the mode is on (the receipts menu says so): every member's Hive reports what they've seen, and every view-once message shows who has seen it (hover for the times).
- Edits, reactions, pins, threads and replies to it go with the message, like for disappearing messages. Saving and forwarding are off for view-once messages.
- **Turning it off** only changes new messages. What was sent while it was on still disappears after it's seen (or at its fallback time), and nothing that already disappeared comes back.

In the database (`setup-viewonce.sql`, on top of `setup-disappearing.sql`): when everyone has seen a message, the sender's Hive and the Hive of whoever saw it last ask `hive_expire_early` to move the `expires_at` of the message, its edit/reaction/pin rows, its thread and the seen rows that only named finished messages forward to "now + the set time"; the sweep right after deletes them. The function can only make an existing `expires_at` earlier (never later, never on a row without one, never in the past), takes at most 200 ids, and for a protected server only works with the server's write token (`hive_expire_early_p`). For unprotected servers it needs no token, so **anyone with the public key could make a disappearing row of an unprotected server vanish early** (not read or change it). That's accepted because those rows were going to disappear anyway; protect the server if it matters. Without the SQL file the app still hides seen messages on time, the rows are deleted at their fallback time, and admins get a one-time note.

What it does not do:

- **It can't stop screenshots**, photos of the screen, copied text or a notification that already popped up. The setting says so.
- Members on an older Hive never send "seen", so messages wait for the fallback time when one of them has to see them (they also show the messages until the fallback). Someone who never opens the server holds things up the same way.
- A server with only you in it has nobody to see your messages: they go at the fallback time.
- Seen rows take room in the history: a page of history holds a few fewer messages.
- The same metadata as disappearing messages, plus: the database sees that seen rows exist (how many, when, how big), not who saw what.
- The MCP server doesn't know bans, kicks or channel access, so for its own messages "everyone" can mean more people than the app counts: it never hides them earlier than the app does.

## View-once attachments

A picture, video or text file can be sent **view once**, like Signal's and WhatsApp's "1" button: attach it (📎, paste or drop), click **1 View once** at the start of the attach tray (it turns orange and the previews blur), then send. It is off by default and goes back to off after every message. It works in the channel's and in a thread's message box, not in open (unencrypted) channels and not with send later. PDFs, audio and other files can't be view once (the toggle says why).

- **The receiver** sees a card "Photo · view once" and nothing is downloaded until they click it. It opens full-screen, without Save, copy, drag or a right-click menu. Once it was on their screen it counts as opened, even if they reload instead of closing it; after closing, the card says **Opened** and can't be opened again (on their other devices too).
- **The sender** can't open it again and sees "Opened by Bob · waiting for Carol" under the card, then "Opened by everyone · disappears in 30 s" (hover for the times).
- **Gone for everyone** 30 seconds after the last member who can see the channel opened it (bots don't count: they can't open it), and at the latest **7 days** after it was sent (the longest `/disappear` and view-once mode's longest fallback; long enough for someone away for a week). A channel timer, the ⏱ button or view-once mode's 1-day fallback win when they are earlier. Text sent with it goes with it.
- In notifications, reply lines, the DM list, pins and the inbox it shows as "📷 Photo · view once". It is not in search by file name, forwarding, saving, export, plugins or the MCP server (`hive_read` says "view-once photo" and `hive_get_attachment` refuses it).
- **It can't stop screenshots** or photos of the screen, and a modified Hive app could keep a copy. The toggle's and the card's tooltips say so.
- Under the hood it reuses view-once mode and disappearing messages: the files travel in `vf` instead of `f` (older apps show only the text), an "opened" row is a signed `{k:"seen", ids, o: 1}`, and the database part is `hive_expire_early` (`setup-viewonce.sql`) and `expires_at` (`setup-disappearing.sql`). No new SQL. Without those files it is hidden on every screen on time and the rows stay until their fallback (or forever without `setup-disappearing.sql`). The encrypted file itself stays in the storage bucket either way (the public key can only add files); once the message row is gone, finding and decrypting it takes a copy of the message (its random path and iv) as well as the channel key.

## Where settings are

Settings (⚙ next to your name, or Ctrl+,) has three groups. Old links to a page id (`openUserSettings("sounds")`) land
where that setting is now.

- **User settings:** My Account, Profile, Status, Privacy & Safety, Devices & Data (export / import, install, Clear
  local data).
- **App settings:** Appearance (theme, background, menus, icons and emoji), Accessibility (Animations, Theme effects,
  Message text size, text size in the message box, high-contrast themes), Messages (compact mode, spacing, formatting,
  big emoji, video embeds, file previews, greentext), Chat box (sending, typing helpers, preview before sending, the
  message box's buttons and height), Notifications & Sounds, Language & Time, Keybinds.
- **Plugins & AI:** Plugins, AI keys.

Server settings: Server (Overview, Emoji, Welcome), People (Roles, Members, Invites), Moderation (Bans, Audit log),
Privacy (Read receipts, View-once mode, Edit history), Bots & plugins (Plugins, Bots, Bot approvals). Channel settings:
Channel (Overview, Type & options), Who can see and post (Access, Permissions), AI. Each has a search box at the top.

## Chat box settings

Settings → Chat box (and Settings → Messages for how messages look). Everything is in `hive-prefs` → `chat` (synced
with your account) and takes effect at once.

- **Greentext** (Settings → Messages). "My > lines are greentext": your lines starting with `>` go out as 4chan-style green text (the `>` stays;
  `>>12345` becomes a link to message 12345, "(You)" when it's yours; right-click a message → Quote as >>id). It is the
  **sender's** choice: such a message carries `gt: true` in its encrypted payload (edits carry their own), so others see it
  green whatever their own setting, and people without greentext keep their quotes. Each viewer can override it: "Other
  people's > lines: as the sender meant / always as quotes / always as greentext". Older Hive versions ignore `gt` and show
  quotes. The MCP server's `hive_read` returns `greentext: true` for such messages. Colour: `--greentext` (#789922 on dark
  backgrounds, #577510 on light ones; custom themes get a green pushed to 4.5:1).
- **Preview before sending**, per server, DM or group (the list in the tab, the server's menu or the DM menu → Preview before
  sending). Every message from the channel or thread box (also edits, GIFs, `/me`, `/shrug`, `/disappear`, `/silent`,
  `/important`) first opens a dialog with the message exactly as it will look: formatting, greentext, mentions, emoji, the
  reply line, attachments (names and thumbnails), the ⏱ timer, silent/important, view-once. **Send** (Enter), **Edit** (Esc,
  back to the box with everything kept), **Discard** (empties the box; for an edit: Cancel edit). A "🔎 Preview on" chip in the
  box shows it's on. "Ask before sending long messages" (500 / 1,000 / 1,500 characters) uses the same dialog everywhere.
  Polls have their own dialog and are not asked again; reactions never ask.
- **Sending:** Enter sends (Shift+Enter new line) or Ctrl/⌘+Enter sends (Enter new line); typing indicator on/off.
- **While you type:** @mention suggestions, :emoji: suggestions, :name: → emoji, text emoticons → emoji on send (`:)` 🙂,
  not in code, off by default), slash command hints and argument suggestions (commands work either way), spellcheck, keep drafts per channel (off:
  the box empties on a switch and saved drafts are deleted), the formatting preview.
- **Message box:** show/hide 📎, GIF, emoji, poll, checklist, 👁 and Send (Send always shows on touch screens); text size; height.
- **The bar and the drawer** (like the hidden icons next to the Windows clock). The buttons right of the text (🎤, GIF, emoji,
  poll, checklist, ⏱, ⏰, 👁, 🧩 and plugins' own buttons; not 📎 and Send) sit either in the bar or in the drawer: the ^ button
  opens a small panel of icons above it (closes on a click outside, Esc, or after you pick one). Default: 🎤, GIF and emoji in
  the bar, the rest in the drawer; a plugin's button starts in the drawer. Drag icons between the two and to reorder, in the
  message box itself or in Settings → Chat box ("In the bar" / "In the drawer", Reset to default). Without a mouse:
  right-click, Shift+F10 or the menu key on an icon (touch: hold it and let go) → Move to the bar / to the drawer / left /
  right, or Ctrl+Shift+arrows (← → move, ↑ into the drawer, ↓ into the bar); in the open drawer the arrows move between icons.
  On touch screens hold an icon to pick it up. A dot on ^ means a button in the drawer is on (a ⏱ timer, a ⏰ time, the
  formatting preview); its tooltip says which. A narrow window keeps as many bar icons as fit and puts the rest at the top
  of the drawer, without changing your layout. The thread panel uses the same layout. A switched-off button is in neither
  place. Stored as `chat.cbLay`, "bar ids|drawer ids" (`voice,gif,emoji|poll,check,dis,later,fmt,plugins`; plugins
  `pl:<id>`, server plugins `pl:s.<id>`; empty = the default), so it follows your account to your other devices.
- **Settings → Messages → What messages show:** formatting on/off (off: text as typed, links and @mentions still work), big emoji, video embeds
  (off: uploaded videos are plain files too), file previews.
- Settings saved by an older Hive (which drops prefs it doesn't know) don't reset these: a synced save without `chat`
  (also `dmFrom` / `frFrom`) keeps this device's. Unknown keys inside `chat` from a newer Hive are kept.

## Grouped menus

Settings → Appearance → Menus → **Group long menus** (also a tick box in the quick Appearance dialog: right-click ⚙ →
Appearance…). Off by default; off, every menu is exactly the flat list it always was. Stored in `hive-prefs` → `menus`
(`{grouped, open}`) and synced with your account like the other settings.

- **Which menus.** The right-click (or long-press) menus of a channel, category, message, member (also the member's ⋯
  in Server settings → Members), server (the rail icon or the server name), a DM in the DM list, and friend, and the plugin menus (🧩 in the channel header, a plugin's own menu on the chat, the
  "plugins in use" chip). A menu is grouped only when it has 6 entries or more in 2 sections or more; shorter menus,
  and menus that already have their own headings (⚙ quick settings, sound, threads list, issue board), stay flat. There
  is no thread right-click menu in Hive today (threads have header buttons; right-clicking a message in a thread gives
  the message menu).
- **Sections, in this order:** Actions (Reply, View profile, Message, Mention…), Notifications (Notify me, Notification
  type, Mark as read / unread, Mute, Remind me), Organise (Move…, Pin, Save, folders, New channel…, Collapse), Edit &
  settings (Settings, Rename, Topic, Nickname, Roles, receipts, Preview before sending, disappearing messages,
  view-once), Copy & share (Copy…, Invite, QR code, Export, Forward, Open link), Plugins (entries plugins add), and
  **Danger zone** last (Delete, Clear, Leave, Kick, Ban, Timeout, Block, Remove friend, Transfer ownership, every red
  entry). Empty sections are left out; the number on a header says how many entries it holds.
- **Open or closed is remembered per kind of menu** (channel, message, member…). Until you change it: channel menus open
  Notifications, category menus Organise, message menus Actions, Edit & settings and Copy & share, server menus
  Notifications and Edit & settings, the others Actions; Danger zone always starts closed. "Reset open sections" (under
  the switch, shown once you've changed one) goes back to that.
- **Keyboard:** ↑/↓ move over the headers and the entries of open sections, Enter or Space on a header opens or closes it,
  ← closes the section you're in (focus goes to its header), → on a header opens it; Enter on an entry, → on a ▸ entry,
  Escape work as before. Screen readers hear each header as a menu item with expanded / collapsed and its count; each
  section is a group named after its header.
- Follows the theme (light, dark, presets, your own) and Animations → Reduce motion (the arrow doesn't turn). On touch
  screens the headers are taller (40 px). Settings saved by an older Hive (without `menus`) keep this device's choice.

## Clearing a channel

Moderators can remove every message of a channel at once: right-click the channel → **Clear channel…**, Channel settings → Overview → Clear channel, or type `/clear` in the channel's message box.

- **Who**: the owner and anyone with **Manage messages** in that channel (a role, or the channel's own permissions; Administrators too). People without it don't see the menu item, the settings card or the `/clear` command, and every Hive ignores a clear they send anyway. In a server nobody owns anyone may (like the other channel settings there). Not in direct messages or group DMs.
- **Confirmation**: a dialog names the channel and says that every message goes for everyone and it can't be undone. In a channel with 50 or more messages (or more than one page of history) you type the channel's name to confirm. Cancel changes nothing.
- **What goes**: every message in the channel up to that moment, with its edits, reactions, pins, polls, files (from view) and threads (a thread on a cleared message goes as a whole, including anything posted in it later). Search, the inbox, pinned messages and saved messages drop them too; replies to them say "cleared message". New messages show as usual. The channel shows "#general was cleared by Alice" where the messages were, and the audit log has it.
- **How it works**: a signed `{k:"channel-clear", id, upto}` event in the server's settings log. `upto` is the newest row the moderator's Hive had seen, so a message that came in at that moment isn't taken along; nothing after the event itself can be cleared by it. Every Hive replays the settings log in row order and checks the permission as of that row, so a reload, another device and someone who joins later see the same thing. The event is sealed with the server key like every channel setting (also for a private channel): it holds only the channel id and a row id.
- **In the database** (protected servers, `setup-clear.sql`): right after the event the moderator's Hive deletes the channel's rows and its threads' rows with the server's manage token (`hive_channel_clear`). Before that it loads the channel's whole history once, to find every thread.

What it does not do:

- **Servers that aren't protected: hidden, not deleted.** The database can't tell who is a moderator there (roles live in the encrypted, signed settings log) and anyone with the public key can see room ids, so there is no safe way to let the public key delete a channel. The encrypted rows stay in the table; anyone with the invite link could still decrypt them with their own tools. Protect the server if that matters.
- In a protected server the rows also stay (and are only hidden) when `setup-clear.sql` hasn't been run (the moderator gets a note), when the moderator's device doesn't have the server's moderator key (someone who only has Manage messages through a channel's own permissions, for example; the dialog says so), and for rows from before the server was protected.
- **Files stay in the storage bucket** as ciphertext nothing points to anymore (SQL can't delete Storage files).
- What people already read, saved elsewhere, screenshotted or got as a notification, they keep. An older Hive that doesn't know clearing keeps showing the messages until it is updated.

## Issue mode

A channel can track its messages as issues, for example an #improvements channel where people post ideas and bugs. Turn it on in Channel settings → Overview → **Issue mode** (needs Manage channels and a server with an owner).

- **What's an issue**: every new top-level message posted while issue mode is on starts as **Open** (replies and thread messages don't). Older messages can be marked by hand. Statuses: Open, In progress, Done, Won't fix, or "Not an issue".
- **Who changes a status**: the author of the message (Open, Done, Won't fix on their own), anyone with **Manage messages** in the channel (any status), and, when "Who can change an issue's status" is set to **Everyone in the channel**, every member. Archive / unarchive: Manage messages, or the author for their own.
- **In the channel**: a coloured pill next to the author's name (click it to change the status), the same under the message's ◉ hover button and its right-click menu (Issue status ▸). Under the header a bar filters All / Open / In progress / Done / Won't fix with counts, and **🗄 View archived (N)** opens the archived list (status, jump to it, Unarchive).
- **Commands** (only in a channel with issue mode on; elsewhere they are plain text): `/done` and `/issue open|doing|done|wontfix|none` as a reply to the issue (or right after opening its issue menu), `/archive done` archives every Done and Won't fix issue of the channel after a confirmation with the count, `/archived` opens the archived list. `/done some text` is sent as a message.
- **Archived issues** leave the channel's view for everyone (while issue mode is on); search, the inbox, unread counts and threads are unchanged. Turning issue mode off shows everything as before; turning it on again brings the statuses back.
- **How it works**: `{k:"channel-settings", id, issues: true|false, issueTriage: "everyone"|null}` in the settings log; `{k:"issue", ref: "<message row id>", st: "open"|"doing"|"done"|"wontfix"|null}` and `{k:"issue-archive", ids: ["<row id>", … ≤ 200], un?: true}`, signed, in the channel's own room (encrypted like a reaction; in a disappearing channel they carry the message's expiry). The latest valid event per message (row order) wins, checked as of its row, so forged or unauthorized ones are ignored by every Hive and a reload or a late joiner sees the same. The counts and the archived list cover the messages loaded so far (`/archive done` first loads up to 10 older pages).
- **Board view**: **List | Board** at the start of the issue bar switches the channel between the messages and a board with a column per status (Open · In progress · Done · Won't fix, with counts). Each card shows the author, the first lines of the message (formatted like in the chat, no previews or files), the time, replies, the thread and the top reactions; **Jump** opens the message in the List. Drag a card to another column to change its status. It moves at once and goes back with the reason if you may not do that or the change can't be sent. On a phone, hold a card, then drag it; hold and let go for its menu. With the keyboard, focus a card and use ← → to move it, ↑ ↓ to go through a column, Enter for its menu. The status filter shows a single column; on a narrow screen the columns swipe sideways. Others' changes and new issues move the cards live. Archived issues stay under View archived. The board covers the messages loaded so far, with **Load older messages** at its bottom. Which channels show as a board is remembered per device.
- **MCP**: `hive_read`, `hive_search` and `hive_wait_for_messages` add `issue: {status, archived}` to every message of a channel in issue mode. It judges them with the same rules as the app (the MCP server replays the settings log like app.js), and `hive_issues`, `hive_issue_set` and `hive_issue_archive` list and change issues (see mcp/README.md "Issue tracking").

## Friends and direct messages

The 💬 button at the top of the server list opens **Home**: the friends page (Online, All, Pending, Blocked, Add friend) and your direct messages on the left. A direct message (DM) works like a channel: replies, edits, reactions, files, GIFs, polls, pins, search, typing, receipts, disappearing messages, view-once mode and notifications (DMs notify for every message unless you mute them in the conversation's ⋯ menu). Ctrl+K finds them too (`@` for DMs only).

- **Add a friend** by their Hive account username (Home → Add friend; needs an account on both sides and `setup-friends.sql`), or from any server you share: click their name or right-click them → Add friend. That second way needs no account.
- **Message someone**: their profile card or right-click → Message, or 💬 on the friends page. Anyone you share a server with, unless their privacy setting says no.
- **Unread DMs as bubbles** under the 💬 button, like Discord: one picture per DM or group with new messages (newest first, at most 5, then "+N" which opens Home), with the count. Click opens the conversation; right-click / long-press: Mark as read, Mute, Close conversation (Leave group for a group). Muted DMs only get a bubble for an @mention; blocked people never.
- **Group DMs** (up to 10 people, from your friends): + next to "Direct messages". The creator can rename the group, add and remove people; anyone can leave (when the creator leaves, the member who joined first owns it).
- **Block**: they stop being your friend and **are told** ("<name> blocked you. You can't send messages here." in your DM, once per block). While you block them, **the database refuses every message in your 1-on-1 DM, from them and from you**; their friend requests and DM starts are dropped (their Hive says the request couldn't be sent). Nothing they tried to send meanwhile shows up after you unblock. In group DMs blocking only hides their messages from you. Works on all your devices (with an account).
- **Privacy** (Settings → Privacy & Safety): who can DM you (friends and people in your servers / friends only / nobody) and who can send friend requests (everyone / friends of friends / people in your servers / nobody). Your own Hive enforces these and ignores what they refuse, without telling the sender. Only "everyone" and "friends of friends" keep your username findable in the directory, which the database enforces.

How it works:

- **A 1-on-1 DM** is a hidden server whose secret both people compute on their own: HKDF over the ECDH shared secret of their two identities' ECDH keys (the key pair that syncs with your account), salted with both user ids. Nobody has to agree on anything first, and all your devices find the same conversation. Its one channel has an id derived from the secret. With `setup-servers.sql` it is registered as a protected server at key version 0 whose tokens both derive from the secret: the database takes its rows only through `hive_post` with the write token, so **nobody else can post into it** (rows with the wrong token or added directly are refused). Nobody owns it: both of you may change its settings.
- **A group DM** is a protected server owned by its creator, hidden from the rail. Removing someone kicks them and **changes the key** (like a kick in a protected server), so they can't read or post anything new. When someone leaves, the owner's Hive changes the key too. Adding someone wraps the current key to them and sends them the secret.
- **Your inbox**: every identity listens on a room derived from its ECDH public key, in the same `messages` table. Friend requests, accepts, "removed", "I started a DM with you" and "you were added to a group" are signed events sealed to the recipient's ECDH key with a one-time key, so only they can read them, and they can check who sent them. Inbox rows expire after 30 days (with `setup-disappearing.sql`).
- **Your friends, blocks, DMs and groups** live in this browser and, with an account, in the account key `social`, encrypted with your vault key like your server list.
- **Online dots**: each friendship's DM has its own (encrypted) presence channel, so friends see each other's status and nobody else does.
- **The username directory** (`setup-friends.sql`): signed-in accounts publish a card with their public keys, signed with their identity key; looking someone up needs a sign-in and is rate-limited (30 per 10 minutes, 200 per day), and an unknown name looks the same as one that isn't findable.

What the database (and anyone with the public key) can see:

- Inbox ids and DM/group ids are hashes. It sees that rows arrive in an inbox (how many, when, how big) but not from whom or what; anyone who knows your ECDH public key (people in your servers, anyone who looked up your card) can compute your inbox id and watch that count.
- One `hive_servers` row per DM pair that was opened (or per friendship: friends' DMs are registered when they become friends), and the same row-count and timing metadata as for any server. Realtime sees one connection subscribing to all your servers' and DMs' channels, which links them to one client.
- The directory: which accounts published a card, their public keys, whether their username is findable, and who looked up something when (not what). Whoever runs the database could hand out a fake card for a username; compare the **safety number** on the profile card in person when it matters.

What it does not do:

- **Blocking in the database** (1-on-1 DMs, `setup-servers.sql`, best with `setup-block.sql`): blocking replaces the DM's write, manage, owner and knock tokens in `hive_servers` with random ones only your devices have (kept in your synced friends list), and revokes its invites, in one call (`hive_server_set_tokens`, owner token required). The blocked person's own tokens (derived from the shared secret) then work for nothing: posting, changing tokens, deleting, registering the DM again ("already protected"). Unblocking puts the derived tokens back. Your Hive also ignores rows that didn't come through the gate, so what they put in directly under the DM's other id never shows. Each change adds 1 to the DM's key version, which is how their Hive notices an unblock it missed. They learn about the block from a signed `blk` event in their inbox, or when the database refuses their post.
- What blocking can't do: they keep what they already read; **in group DMs it only hides** them (the group's key is shared with everyone else); **without `setup-servers.sql` it only hides** (the block dialog says so, and so does the Blocked list); without `setup-block.sql` the app uses `hive_server_set_owner` + `hive_server_rotate`, which leaves the DM's knock room (never shown) and invites (DMs have none) open. If both people block each other, the first lock holds; when it's lifted, the other side's Hive puts its own lock on. Privacy settings stay client-side.
- Leaving a group doesn't remove you on your other devices until they sync; removing someone needs `setup-servers.sql` to lock them out (without it, honest apps hide them, but they keep the key).
- Friends of friends is checked with hashes of each side's friend list salted with your user id: you learn which of *your* friends you have in common, nothing else, but the sender tells you which friends it has among people whose user ids you know.
- Older app versions don't know DMs; settings saved by an older Hive reset the two privacy settings to their defaults.
- Without `setup-friends.sql`, adding by username says "Server setup needed"; everything else works. Without `setup-servers.sql`, DMs work but aren't write-gated (rows go in directly, like a legacy server).

Demo mode has a stand-in for `setup-friends.sql` (`localStorage["hive-demo-nofriends"] = "1"` acts as if it wasn't run).

## Security model

Protected servers (in addition to everything below):

- **A removed member can't read anything new.** Each kick, ban or reset makes a random new server key (a new "key version"), wrapped (ECDH P-256 + AES-GCM) only to the members who stay. Every identity has an ECDH key pair next to its signing key for this, published in its signed roster entry and synced through your account like the signing key.
- **A removed member can't post anymore.** The database takes a protected server's rows only through `hive_post` with a write token derived from the current key, an invite's lobby token (join requests in that invite's lobby, while the invite is valid) or the knock token (an old member asking for the key). The old write token stops working the moment the key changes. Anything they add directly under another server id, or sealed with an old key, is ignored by every app.
- **Invites can expire, be used up or revoked.** The database only hands out an invite's encrypted details while it is valid, and counts each use. An invite doesn't contain the server key: it only lets you ask to join, and a member lets you in.
- **History for new members**: each new key carries the previous one, sealed with the new one, so members (and people let in later) can read back to the start.
- The database still only sees hashes, ciphertext, key version numbers, expiry times and use counts.

What protected servers do NOT do:

- **What someone already read, they keep.** Removing someone can't take back messages or files they saw (or saved) while they were in. The same goes for anyone who had the old secret link before the server was protected: they can read what was posted before then.
- **Metadata stays visible**: the database (and anyone with the public key) still sees how many rows a server and its rooms get, when, how big they are, how many invites it has and how often they are used, and when the key changes.
- **Joining needs someone online.** Nobody in the server has to be online for your request to wait, but you only get in when a member's Hive (or a moderator, with manual approval) is open.
- **Members are trusted with the key.** Anyone in the server can forward what they read, or let someone in with a valid invite. Moderators can change the key and delete messages for real. Ownership hand-over and server deletion need the owner's token, which only the owner's devices have.
- **Leaving doesn't change the key** (people who leave on their own keep the current one until the next kick, ban or reset). Taking someone's moderator role away doesn't either: use Reset server key.
- **Files in the storage bucket aren't gated**: the public key can still upload files anywhere, and deleted messages and servers leave their (encrypted) files behind. New files are encrypted with the key of the moment, so a removed member can't read them.
- Rows a protected server had before it was protected stay under its old id: they can't be deleted for real.
- Claude channels (not encrypted) in a protected server can't be written by tools that don't have the write token (`tools/claude-channel.mjs` posts there only through the MCP server's config, which holds the server secret).

Private channels:

- **Unprotected server: hidden, not secret.** Honest apps hide the channel from people who may not see it, but anyone with the server link has the key and could read it.
- **Protected server: really private.** A channel that some member can't see gets its own key (with versions, like the server key), wrapped only to the members who can see it: not to moderators, unless they are allowed in (the owner and Administrators see every channel). When someone loses access (role taken away, override changed, minimum role, kicked, banned, left) the next app online that can see the channel makes a new version, and an app that is about to post there makes it first. People let in later get the current key, and older ones through a chain, so they can read the history.
- What the database can't do for private channels: everyone in the server has the server's write token, so anyone in the server can still add rows to a private channel's room (every app drops them: they can't see the channel, so they have no permission there, and they don't have its key), and everyone in the server sees how many rows it gets, when and how big. Messages posted before the channel got its first key stay sealed with the server key. What someone already read, they keep.

What this version protects (every server):

- Message text, user names, server and channel names, presence, typing and files in encrypted channels. Supabase (and anyone holding the public key) only sees random-looking ids, ciphertext, sizes and times.
- The server secret stays in the browser: it is only in the invite link after `#`, which browsers don't send anywhere, and the app takes it out of the address bar as soon as the page loads, before asking whether to join (so it doesn't show up in screen shares or screenshots). The browser's history still keeps the link you opened (and may sync it to your other devices): opening an invite link is like saving it. Protected servers' invites can expire, be used up and be revoked, so prefer those; an old legacy `#<secret>` link in someone's history is membership forever.
- Encrypted channels refuse plaintext rows, so the public key can't slip readable messages into them.
- Edits and deletes only count when they come from the sender id of the original message.
- Junk rows can't hide a server's name or channels: the app reads the whole settings log by row id and skips rows that don't decrypt. With `setup-hardening.sql` the database also sets every row's time itself and refuses more than 60 rows per server (or per channel) in 10 seconds; `setup-flood-fix.sql` counts a channel together with its server id, so junk under other server ids can't use up a channel's share. `setup-hardening-2.sql` adds limits per client address on top: rows and bytes added, sign-ins, sign-ups, server registrations, invites, lookups and uploads; someone with many addresses can still add up to those limits from each.

What it does not protect:

- **In a legacy server, anyone with the invite link is a member forever.** They can read everything (older messages too) and post. Kicks and bans only work on honest apps there: to really cut someone off, protect the server (if you own it) or make a new one.
- **Anyone with the link can act as anyone.** Names are just text, and a sender id is only a random id the browser picked; someone with the link can post under another person's name or reuse their id. Edits and deletes are tied to that id, not to a verified person. BOT tags are labels, not proof: a bot that doesn't say it's one and isn't marked (Mark as bot) looks like a person, and can read user-only channels like one.
- **The public key can add rows anywhere.** Server and room ids are visible in the table, so anyone with the key from `config.js` can add junk rows to any server or channel. They can't read or fake messages in encrypted channels, but they can make loading slower (the flood brake limits the rate) and use up the free database's space.
- **Claude channels are public.** Messages, files and the channel name in a plaintext channel can be read, and posted to, by anyone with the public key. The server's name is not sent with those messages. New ones are hidden; encrypt existing ones ("Encrypting an open channel"). After that, what was posted while it was open stays readable unless it was deleted (and its files stay in the bucket either way).
- Metadata is visible: which server and channel ids are active, when, how often, and how big the messages are. With `setup-disappearing.sql`, also which rows are disappearing ones and when they expire (`expires_at`).
- Demo mode keeps everything, secrets included, in this browser's localStorage. It is only for trying things out.
- While you are signed in to a Hive account, the vault key is kept in this browser next to the identity and server secrets it protects (all in localStorage). Anyone who can read this browser's storage gets all of them, as before. Signing out removes the vault key.

## Setup

1. Create a Supabase project (free tier is fine).
2. Open SQL Editor and run the SQL files in this order (each file's header says whether it is safe to run again; `reset-everything.sql` is not a setup step, see "Reset"):
   1. `setup.sql`: the messages table, policies and realtime. Without it nothing works (demo mode only).
   2. `setup-storage.sql` (optional): the file bucket for pasted screenshots, attachments, voice messages, pictures and custom emoji. Without it uploads fail.
   3. `setup-accounts.sql` (optional): accounts (GIF favorites, settings). Without it there are no accounts.
   4. `setup-accounts-v2.sql` (with accounts): passwords and recovery codes never reach the database, identity and server list on every device. Without it new accounts can't be made with this app.
   5. `setup-hardening.sql`: database time for every row, indexes for reading by id, and the flood brake. Without it clients set row times themselves and nothing limits floods.
   6. `setup-servers.sql`: protected servers (the write gate, server keys with versions, invites). Run it BEFORE deploying an app version with protected servers; without it the app keeps working and shows "Server setup needed" where protected servers would be.
   7. `setup-reset.sql`: the reset count every Hive checks at start (see "Reset" below). Safe to run again. Without it a reset isn't noticed by devices (and `reset-everything.sql` refuses to run).
   8. `setup-disappearing.sql`: disappearing messages are deleted from the database too (`expires_at`, `hive_sweep()`, `hive_post2` for protected servers). Safe to run again. Without it they are only hidden.
   9. `setup-viewonce.sql`: view-once mode deletes seen messages right away (`hive_expire_early`, `hive_expire_early_p`). Needs steps 6 and 8. Safe to run again. Without it seen messages are hidden and deleted at their fallback time.
   10. `setup-friends.sql` (with accounts): the username directory for adding friends by username (`hive_directory`, `hive_dir_publish`, `hive_dir_lookup`). Safe to run again. Without it adding by username says "Server setup needed"; adding from a server and direct messages work.
   11. `setup-block.sql` (after step 6): blocking locks the 1-on-1 DM in one step, knock room and invites included (`hive_server_set_tokens`). Safe to run again. Without it blocking still locks the DM through two older functions; without step 6 blocking only hides.
   12. `setup-clear.sql` (after step 6): clearing a channel in a protected server deletes its rows from the database (`hive_channel_clear`, manage or owner token). Safe to run again. Without it cleared channels are only hidden.
   13. `setup-flood-fix.sql` (after step 5): the flood brake counts a room together with its server id (60 rows in 10 seconds per server and room). Safe to run again. Without it someone with the public key can freeze any channel or inbox by adding junk rows with its room id under other server ids.
   14. `setup-notes.sql` (with accounts): Notes to self (`hive_notes`, `hive_notes_list`, `hive_note_put`, `hive_note_del`, `hive_notes_count`). Safe to run again. Without it Notes to self says "Server setup needed".
   15. `setup-trusted.sql` (with accounts, after the others above): trusted accounts and Hive managers (see "Trusted accounts"). Safe to run again; run it again after re-running `setup-accounts-v2.sql`, `setup-notes.sql` or `setup-friends.sql`. Without it everyone has the normal limits and the Trusted accounts menu item doesn't show.
   Last, after every other file (and again whenever you re-run any of them): `setup-hardening-2.sql`, per-IP limits (sign-in, sign-up, registering servers, invites, lookups, rows and bytes added, notes written, uploads), wrong passwords slow down the address instead of locking the account, `hive_expire_early` can't touch inbox rows, both file buckets only take harmless content types, notes are capped per account (25 MB, trusted 100 MB), and new tables and functions aren't reachable with the public key by default. Safe to run again. Afterwards check once that it sees your own address: `select k from hive_private.hive_rl order by win desc limit 20;` (see docs/reports/2026-11-23-secaudit.md). Without it one client can fill the database, keep any account locked, or wipe every pending friend request.
3. Copy the project URL and the anon / publishable key from Project Settings > API into `config.js`.
   The anon key is meant to be public; row level security only allows reading and adding rows.
4. Push the folder to a GitHub repo and turn on Pages (Settings > Pages > Deploy from branch > `main` / root).

Without step 3 the page runs in demo mode, which only talks between tabs of the same browser. `?demo` in the address forces demo mode on a configured page. `?demo=alice` and `?demo=bob` (any short name) give each tab its own identity (name, sender ids, saved servers, settings) over the same demo servers, so two tabs act as two people. Two demo tabs that sign in to the same (demo) account, say `?demo=alice` and `?demo=alice2`, act as two devices of one person. Demo mode also has a stand-in for `setup-servers.sql`, so protected servers and invites work between demo tabs (open an invite link with `?demo=bob` in front of the `#`), and one for `setup-disappearing.sql` (`localStorage["hive-demo-nodis"] = "1"` acts as if it wasn't run), `setup-viewonce.sql` (`localStorage["hive-demo-novo"] = "1"`) and `setup-clear.sql` (`localStorage["hive-demo-noclear"] = "1"`). Demo mode also offers a 10-second disappearing timer and a 1-minute view-once fallback for trying them out.

## Accounts: your identity, servers, favorites and settings on every device

Accounts are optional; chatting needs no account. A Hive account keeps, for every device you sign in on:

- **your identity**: the signing key your roles and ownership are tied to, so you are the same person (same roles, same servers you own) everywhere,
- **your server list**: signing in on a new device joins all your servers; joining or leaving a server anywhere updates the list,
- GIF favorites (star a GIF in the picker, or right-click one in the chat) and your settings.

How to use it:

- Settings ⚙ > "Sign in or create account". An account is a username and a password, no email.
- When you create the account you get a recovery code (like `ABCD-EFGH-JKLM-NPQR`). It is the only way back in if you forget the password: "Forgot password? Use your recovery code" sets a new password and gives you a new code (the old one stops working). Nobody can reset it for you.
- 10 wrong passwords or codes in a row lock the account for 15 minutes.
- Changing the password signs out your other devices. Signing out keeps this device's identity and servers.
- Signing in on a device that already had its own identity switches it to the account's identity (the page reloads). In each server where only the old identity was a member, the device posts a "rekey" signed by the old key and agreed to by the new one, and the roles move over. Where both identities are members already, the old one keeps its roles and the account's identity keeps its own (ask an admin to give them again if needed).
- Accounts made before `setup-accounts-v2.sql` move to the new sign-in the next time they sign in, and get a new recovery code then (shown once).

Setup: run `setup-accounts.sql` and then `setup-accounts-v2.sql` in the SQL Editor (after `setup.sql`). They add tables plus functions the page calls with the anon key. The tables themselves can't be read or written with that key. Each account can store up to 20 keys of 256 KB each. Favorites use one key (`gif_favs`); when they would go over 256 KB the oldest are dropped.

### What the database (and whoever runs it) can see

The password and the recovery code never leave your browser. The browser stretches each one with PBKDF2-SHA256 (600 000 rounds, salted with the username) and splits the result with HKDF into an **auth** value and a **vault** key. Only auth goes to the database, which stores it as a bcrypt hash. The recovery code is made by the browser too.

| The database operator sees | They never see |
| --- | --- |
| usernames, when accounts were made, failed tries | your password or recovery code |
| bcrypt hashes of auth and recovery auth (values derived from the password and code, not the password and code) | your identity's private key |
| session tokens as SHA-256 hashes | server secrets (invite links), server names in your list |
| encrypted blobs: the vault (a random vault key, encrypted twice: with the password's and with the recovery code's vault key), the identity and the server list (encrypted with the vault key), their sizes and when they change | the vault key itself |
| GIF favorites and settings (as before; settings hold no secrets, only server ids and channel ids) | |

Someone who copies the database can still try to guess a weak password offline (bcrypt, then 600 000 PBKDF2 rounds per guess for the vault), so use a good password. The recovery code (80 random bits) can't be guessed.

**If you forget both the password and the recovery code, your identity and synced server list are gone for good.** Nobody, including whoever runs the database, can get them back. Your devices keep what they have locally; servers can be joined again with their invite links, and roles and ownership can be given to your new identity again by the server's owner or admins.

Older app versions still work with accounts that haven't moved to the new sign-in yet; once an account has moved, only the new app can sign in to it.

In demo mode a stand-in in the browser's localStorage plays the database, so you can try accounts without Supabase. It is not secure, so don't use a real password there.

## Reset: starting the whole Hive over

`reset-everything.sql` deletes every account, server and message of this Hive at once, for example to start fresh after testing. It can be run again for every later reset.

1. Once: run `setup-reset.sql` (it adds `hive_meta` with a reset count, and `hive_reset_info()`, which the public key may call).
2. Edit the note at the top of `reset-everything.sql` (everyone sees it), then run the whole file in the SQL Editor. It runs in one transaction: it deletes every row of `messages`, every account (with its sessions and stored data), every protected server and invite, and adds 1 to the reset count with the time and the note. Tables, functions, policies and the bucket stay. Without `setup-reset.sql` it refuses and deletes nothing.
3. Empty the file bucket by hand: Storage > hive > select all > Delete (Supabase doesn't allow that from SQL). Files left there are only ciphertext nobody can find any more, except files posted in Claude channels.

Not reset: the Supabase project, its URL and publishable key, `config.js`, the GitHub repo and the live site. Nothing has to be redeployed.

What people see: the next time Hive starts on a device that had something (an identity, servers, a sign-in), it notices the higher reset count and wipes its own copy of the account and the servers: sign-in and vault key, identity (a new one is made), server list and secrets, per-server keys, drafts, read markers, mutes, saved messages, and the server ids in the settings. Theme (also custom themes and backgrounds), emoji style, sounds, appearance and the display name stay. A notice shows the date and the note, says that the account (by name) no longer exists when there was one, and offers "Create a new account" or "Continue without an account" (then the setup wizard). Each device sees it once per reset; a guest tab handles its own guest. A brand-new device just notes the count. A tab that was open during the reset stops and shows the notice when another tab noticed, when you come back to it, within 15 minutes, or as soon as something looks gone. The MCP server drops its configured servers the same way (see [mcp/README.md](mcp/README.md)).

An app tab of an OLDER version that stays open through a reset doesn't know about it and may post a few rows (its profile) under the old servers' ids. Nobody sees them unless they still have the old invite link, and the new version wipes those links on its next start.

In demo mode `hiveReset.demoReset("note")` in the console does the same to the demo database (`hive-demo-reset` holds the count), `hiveReset.demoMissing()` plays a database without `setup-reset.sql`.

Partial resets (only accounts, or only servers) aren't built: the reset record has a `scope` (always `"all"` now), and `resetGroups` in `app.js` is where the app would wipe only part.

## File previews

Every file is decrypted in your browser, as before; nothing new is stored or sent. Files are treated as hostile:

- **Text-like** (`.txt .log .md .json .csv .tsv` and code: `.js .ts .py .c .css .html .sql .svg .sh .yaml` and more, or a
  `text/*` type): only ever put in the page as text. Code (HTML and SVG included) is shown, never run or rendered. Markdown
  goes through Hive's own message formatter (no HTML, no pictures; links work like in messages), up to 40 KB, then plain.
  At most the first 200 KB is decoded; files that look binary get no preview. Folded to 12 lines with Show more.
- **Lazy:** text files up to 256 KB decrypt when they scroll into view; bigger ones only after "Show a preview".
  Audio, video and PDF only on a click.
- **Audio** (mp3, ogg/opus, wav, m4a/aac, flac, webm, if the browser can play it) and **video**: a `blob:` URL whose type
  comes from Hive's own list, never the sender's type string. Videos start muted. One player at a time.
- **PDF:** must start with `%PDF-`, then opens in a new tab in the browser's own PDF viewer (`application/pdf` blob).
- Settings → Messages: "File previews" off → every file is a download card; "Video embeds" off → no video players.
- Video links: a link whose file name has a broken `%` escape (like `%E0`) used to throw and blank the whole channel; it
  now stays a plain link (security audit, 8 Nov).

## AI helper (a plugin, your own API key)

Since 16 Nov 2026 the AI helper is a plugin, **AI helper** in Browse plugins (hive-plugins repo, `ai-helper/`). Without
it Hive shows no AI at all: no ✨ button, no `/ai`, no Catch up. Hive itself keeps only **Settings → AI keys**: pick
Anthropic (Claude Haiku 5.5 by default, or Sonnet 5.5 / Opus 5.5), OpenAI or OpenRouter, paste your own key, pick a model.
Then ✨ in the message box, or `/ai give me a funny greentext` (also in threads). A device that had a key set gets one
note after the update: "The AI helper is now a plugin: Browse plugins to turn it on" (nothing is installed by itself).

- **The plugin never sees the key.** Hive keeps it and makes the request (permission "Use your AI key", `ai:generate`,
  PLUGINS.md "AI for plugins"); the plugin only gets the answer. Hive checks every request itself: a key is set, the
  plugin's channel allows the AI helper and isn't user only, one request at a time, at most 6 a minute and 60 an hour per
  plugin, about 48,000 characters in. Server plugins never get it.
- **Write with AI:** ✨ (or `/ai` alone) opens the plugin's panel: what to write, "Include the last N messages here"
  (unticked every time; the plugin reads them through Hive, which leaves out disappearing, view-once, blocked people's,
  folded bot and not-yet-due messages). The draft streams in the panel and then goes into your message box; you edit it
  and send it yourself. `/ai <text>` writes at once, without context.
- **Catch up:** a bar "N new messages since you last read #x · Catch up" above the messages when 15 or more came in, `/catchup`
  (the unread ones), `/catchup 50` (the last 50, 1–200) and **Catch up…** in the channel menu: 3–8 bullets in the panel,
  each with jump links, plus Mark as read and Stop. Not in threads any more (the old thread bar went with the core code).
  The panel's footer turns the bar off.
- **Translate** (1.2.0): right-click a message (or its ⋯ menu) → **Translate · AI helper**. Only that message's text goes to
  your provider; the translation appears under the message, small, marked "Translated from <language> · AI helper · Hide
  translation", only for you, on this device: never posted, never saved, gone on reload (cached for the session, so a
  second Translate is instant). Where the AI helper is off, or in a user-only channel, the entry is greyed out with the
  reason and nothing is sent. **AI helper settings…** (channel menu, or the panel's footer → Settings…): **Translate to**
  (default: the browser's language) and **Auto-translate new messages that aren't in my language** (off by default; only
  where the AI helper is on, only messages that arrive while the channel is open, picked by a quick guess on this device;
  needs "Read the channel you have open"). Built on the plugin API's `ui:note` and `ai: true` message entries (PLUGINS.md,
  "Translate and notes under messages"). Not the Claude bot's `/claude translate`, which posts in the channel.

- **The key stays on this device.** It's in localStorage (`hive-ai`; in a guest tab only that tab), not in your settings,
  so it is never synced to your account, never in a settings export, never sent to Supabase and never logged.
  "Remove key" and "Clear local data" delete it. Requests go straight from the browser to the provider
  (`index.html`'s CSP allows exactly `api.anthropic.com`, `api.openai.com` and `openrouter.ai`); Anthropic needs the
  `anthropic-dangerous-direct-browser-access` header for that. Anyone using the browser profile could read the key.
- **The key stays on this device.** It's in localStorage (`hive-ai`; in a guest tab only that tab), not in your settings,
  so it is never synced to your account, never in a settings export, never sent to Supabase and never logged.
  "Remove key" and "Clear local data" delete it. Requests go straight from the browser to the provider
  (`index.html`'s CSP allows exactly `api.anthropic.com`, `api.openai.com` and `openrouter.ai`); Anthropic needs the
  `anthropic-dangerous-direct-browser-access` header for that. Anyone using the browser profile could read the key.
- **Never sent by itself, shown as text:** the AI's answer is untrusted text. It reaches Hive only as text in your message
  box (composer.insert, right after your click or command), and the plugin shows it with textContent.
- **What goes to the provider:** what you type for the plugin and, when you ticked it or use Catch up, the messages it read
  (names, times, text, "replying to …", the channel name and your display name). Never disappearing, view-once, blocked
  people's, folded bot or not-yet-due scheduled messages. Catch up sends at most the newest 200 messages or about 30,000
  characters. Nothing is posted or saved; the summary goes with the panel.
- Errors in plain words (bad key, model not found, rate limit, overloaded, no connection, declined). Sonnet/Opus ask for
  Anthropic's server-side fallback (`server-side-fallback-2026-07-01`); a key without it is retried without.
- **Only in channels that allow it.** Channel settings → AI → "Allow the AI helper" (Manage channels), off by default in
  every channel, new and existing; threads follow their channel; in DMs the ⋯ menu (1-on-1: either of you; groups: the
  owner). `{k:"channel-settings", id, aiHelper: true|false}`. **Never in a user-only channel** (see "AI modes"), whatever
  the switch says: Hive refuses the request.
- These rules are kept by every Hive app of this version, not by encryption: older Hive apps don't know the setting, and a
  modified app could copy what it shows anyway.

## Notifications

Click the bell to allow notifications. You get one for new messages while the tab is in the background or you're in another channel. The tab has to stay open (any tab, minimized is fine). Push while the browser is fully closed would need a push server, which this doesn't have.

## Files

- `index.html` and `src/`: the app. `src/` holds its code as modules by area and its styles (see [src/README.md](src/README.md)); `tools/build.mjs` joins them into `app.js` and `style.css`, the two files the browser loads. Those two are built by the deploy workflow and by `tools/serve-dev.mjs`, and are not in the repo; the deploy serves them, `theme.js` and `qr.js` without comments and indentation (`tools/strip.mjs`, every line kept on its line). `node tools/check.mjs` checks the modules' imports and names, `node tools/test.mjs` runs the tests
- `theme.js`: themes, loaded in `<head>` so the theme is set before the first paint (`window.HiveTheme`)
- `qr.js`: the invite QR code encoder (`window.HiveQR`)
- `config.js`: Supabase URL + anon key
- `mcp/`: the MCP server for Claude (see [mcp/README.md](mcp/README.md)); `tools/claude-channel.mjs`: read and post in Claude channels; `tools/claude-bot.mjs` (+ `claude-bot.cmd`, `claude-bot.test.mjs`): the Claude bot, and `tools/HIVE-BOT-SESSION.md`: its rules for an interactive session (see "Claude bot"); `tools/jira-bot.mjs` (+ `jira-bot.cmd`, `jira-bot.test.mjs`): the Jira and Confluence bot (see "Jira and Confluence bot"); `tools/demo-users.mjs` (+ `demo-users.json`, `demo-users.test.mjs`): demo people for a test server (see "Demo people for a test server"); `tools/deploy.mjs`: deploy with a progress bar
- `HANDOFF.md`: where development stands (for the next session)
- `sw.js`: service worker, only for notifications (Android needs it, and it makes clicks open the right channel)
- `plugins/`: plugins (see [PLUGINS.md](PLUGINS.md)): `sandbox.txt` (the page every plugin runs in, with its runtime; a .txt on purpose, never served as a page), `tests/` (`check-sandbox.mjs`, the attack tests `run.js` + `evil.js`, `probe.js` for the server plugin tests, `cmd.js` for the command tests, `ai.js` for the AI tests, `perm.js` for the permission tests, `overlay.js` + `ov.js` for the overlay and activity tests, `honest.js` a copy of Dice). The plugins hosted with Hive (AI helper, Dice, Mini chat window, Pip, the hello example) live in their own repo, 1vogada/hive-plugins, published at https://1vogada.github.io/hive-plugins/ (PLUGINS.md, "Where Hive's plugins live"); `tools/serve-dev.mjs` serves both locally on one origin
- `PLUGINS.md`: the plugin API, permissions and security model
- `setup.sql`: database table, policies and realtime
- `setup-storage.sql`: optional file bucket
- `setup-accounts.sql`: optional accounts (GIF favorites and settings on all your devices)
- `setup-accounts-v2.sql`: accounts v2: password and recovery code stay in the browser; identity and server list on all your devices
- `setup-hardening.sql`: database-set row times, id indexes and the flood brake (run after the others)
- `setup-servers.sql`: protected servers: the write gate, invites, real deletes
- `setup-reset.sql`: the reset count (`hive_meta`, `hive_reset_info()`) every Hive checks at start
- `reset-everything.sql`: deletes every account, server and message and adds 1 to the reset count (destructive, see "Reset")
- `setup-disappearing.sql`: disappearing messages: `expires_at`, the sweep, `hive_post2`
- `setup-viewonce.sql`: view-once mode: `hive_expire_early` / `hive_expire_early_p` (bring a seen message's expiry forward)
- `setup-friends.sql`: friends: the username directory (`hive_dir_publish`, `hive_dir_lookup`)
- `setup-block.sql`: blocking locks a 1-on-1 DM in the database (`hive_server_set_tokens`)
- `setup-clear.sql`: clearing a channel deletes its rows in protected servers (`hive_channel_clear`)
- `setup-flood-fix.sql`: the flood brake counts per (server, room)
