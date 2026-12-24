# Where settings are

Every settings window works the same way: a list of pages on the left with a search box on top, the page beside it. On a
phone the list comes first and ← leads back to it, as an Android phone's own back does. Most switches and choices count at
once. What you type, and who may do what, waits for **Save**: a bar at the bottom says so, and leaving the page asks once
more. The **?** beside a name tells the longer story. With the keyboard, ↑ ↓ go through the list and Tab goes on to the page.

The search box finds a setting by its name or by words like "dark mode", "mute" or "font size", also in a sentence ("turn off
notifications"), opens its page and marks it.
From your own settings it also finds those of the server and channel you have open. Ctrl+K finds them too.

## Your settings

⚙ next to your name, or Ctrl+,

**User settings**

- **My Account:** your [account](accounts.md) (password, recovery code, what follows you to other devices),
  [where you're signed in](devices.md), your user ID and safety number, the setup wizard, signing out,
  [deleting the account](delete-account.md). For who looks after this Hive also [Trusted accounts](trusted-accounts.md).
- **[Profile](profile.md):** name, pronouns, name style, picture and banner, about me, local time, birthday, and a nickname and
  picture for one server only. Your card stands beside it, as others see it.
- **Status:** online, idle, do not disturb or invisible, and a custom status with the time it goes away.
- **Privacy & Safety:** who can send you direct messages and friend requests, what others can see,
  [hiding the chat when you look away](looking-away-and-photos.md), blocked people, which servers have read receipts, which
  channels aren't encrypted.
- **Devices & Data:** what this browser keeps, installing Hive as an app, the [encrypted backup](backup.md), exporting and
  importing settings, Clear local data.

**App settings**

- **Appearance:** theme and the theme editor, how much of a theme's effects show, background, icons, emoji style.
- **[Menus](menus.md):** what is in every menu and where, quick buttons, sections, smaller menus, the buttons on top of a
  channel.
- **Accessibility:** animations, theme effects, lighter effects, text sizes, contrast and how readable your theme is, the
  keyboard.
- **Messages:** cosy or compact, space between messages, bubbles and cards, text size, formatting, big emoji, name styles,
  video embeds, file previews, message effects, [greentext](chat-box-settings.md), quick reactions, swipe to reply.
- **[Chat box](chat-box-settings.md):** what Enter does, asking before long messages, the typing indicator, the message box's
  buttons and height, what comes up while you type, drafts, spellcheck, preview before sending.
- **[Notifications & Sounds](notifications.md):** notifications on this device ([also when Hive is closed](push.md)), the
  number on the app icon, sounds, words that alert you, quiet hours, a ping when a friend comes online, and the level of every
  server and chat.
- **Voice & Video:** microphone, camera and speakers, push to talk, ringing, the soundboard ([calls](calls.md)).
- **Language & Time:** 12 or 24 hours.
- **[Keybinds](shortcuts.md):** your own keys for what Hive can do.

**Plugins & AI**

- **[Plugins](plugins.md):** yours with a page for each, Browse plugins, what they may do, developer mode.
- **AI keys:** your own key for an AI provider, the model, and which plugins may use it ([AI helper](ai-helper.md)).

At the bottom of the list: [What's new](whats-new.md).

## Server settings

Click the server's name over the channels, or right-click the server, then **Server settings**. Everyone in the server can look
at most pages; what you may not change is grey or says who can.

- **Server:** Overview (name, icon, banner, description, the owner, [protection](protected-servers.md), your nickname there, a new
  server like this one, leaving, deleting), Emoji, Sounds (on a Hive with calls), [Welcome](welcome-screen.md),
  [Commands](commands.md), [Badges](badges.md), [Statistics](statistics.md).
- **People:** [Roles](roles-and-members.md) with a page for each, Members, [Invites](invites.md) with who asks to join.
- **Moderation:** [Panic button](panic-button.md), Bans, [Audit log](roles-and-members.md#audit-log).
- **Privacy:** Read receipts, [View-once mode](view-once.md), Edit history.
- **Bots & plugins:** Plugins, [Bots](bots.md) with a page for each, [Bot approvals](bot-approvals.md).

Welcome, Panic button, Bans and Audit log are only there for people whose roles let them use these. Bot approvals too, and for
everyone while a request waits there.

## Channel settings

Right-click a channel, or press the gear beside its name, then **Settings**:

- **Channel:** Overview (name, topic, description, guidelines, category, how it is set up, a copy, exporting, clearing,
  deleting), Type & options (the type, a forum's tags and order, who writes, slowmode, disappearing messages, notifications,
  when quiet threads close, [issue mode](issue-mode.md), [age-restricted](age-restricted.md)).
- **Who can see and post:** Access (private or not and [who can open it](servers-and-channels.md#who-can-open-a-channel), the
  lowest role, who is kept out, its own key), Permissions (read only, and what everyone, a role or one person may do here).
- **AI:** who can read the channel, the AI helper, who is an AI member.

A group has the pages that make sense there as **Chat settings** in its ⋯ menu.

Everyone can read the same in short: a click on the channel's name at the top opens **Channel info** (what it is about, its
guidelines, who can open and who can read it, how long messages stay, slowmode). Its first number opens the list of who can
open it, and why.

## Appearance, step by step

The small Hive on top shows every change as you make it, and stays in view while you scroll. Accessibility and Messages
have it too.

- **Pick a theme:** Appearance → Theme, then a card. All, Light, Dark, Cards, Effects and Mine above them show only some.
- **Make your own:** **New theme** beside the page's title (under Mine while that is empty), or **Make your own from this
  theme** under the cards. It starts as the theme you use now. The editor is a page of its own: Colours, Effects and
  Messages, with the preview and how readable it is beside them. Undo and redo are at the top (Ctrl+Z, Ctrl+Y); nothing in
  Hive changes until you press **Create and use** or **Save and use**. ← goes back.
- **Edit, copy, share or delete one of yours:** ⋯ on its card (it is under Mine), or ⋯ at the top of the editor. A copy made
  there takes along what you haven't saved yet.
- **Add a theme someone shared:** the row with that name, paste the `hive-theme:` code. You see it before you add it.
- **Background:** a colour, a gradient or your own picture (Add a picture…, Paste, or Ctrl+V on the page). Dim, Blur and
  Behind the whole app show up once there is one. ⋯ on a picture removes it.
- **The way back from high contrast:** Accessibility → Contrast shows the theme you had before beside the two with the
  most contrast.

## For developers

All three windows are drawn by `src/settings/frame.js`, their pages are made of the parts in `src/kit/`
([menu-style.md](menu-style.md)). Old links to a page id (`openUserSettings("sounds")`) land where that setting is now (`US_ALIAS` in `src/settings/page.js`).
