# Where settings are

Settings (⚙ next to your name, or Ctrl+,) has three groups. Old links to a page id (`openUserSettings("sounds")`) land
where that setting is now.

- **User settings:** My Account (the [account](accounts.md), [where you're signed in](devices.md), your user ID and safety
  number, signing out, [deleting it](delete-account.md)), [Profile](profile.md), Status, Privacy & Safety (who can reach you, what
  others see, blocked people, read receipts, what isn't encrypted), Devices & Data (what this browser keeps, installing Hive as
  an app, the [encrypted backup](backup.md), export and import of settings, Clear local data).
- **App settings:** Appearance (theme, background, icons and emoji), [Menus](menus.md) (what is in every menu, quick
  buttons, sections), Accessibility (Animations, Theme effects,
  Message text size, text size in the message box, high-contrast themes), Messages (compact mode, spacing, formatting,
  big emoji, video embeds, file previews, greentext), Chat box (sending, typing helpers, preview before sending, the
  message box's buttons and height), [Notifications & Sounds](notifications.md), Voice & Video,
  Language & Time (12 or 24 hours), Keybinds.
- **Plugins & AI:** Plugins, AI keys.

Server settings: Server (Overview, Emoji, Sounds, Welcome, Commands, Badges, Statistics), People (Roles, Members,
Invites), Moderation (Panic button, Bans, Audit log), Privacy (Read receipts, View-once mode, Edit history), Bots &
plugins (Plugins, Bots, Bot approvals).

Channel settings (right-click a channel or press the gear beside its name → **Settings**):

- **Channel:** Overview (name, icon, topic, description, guidelines, category, make a copy, export, clear, delete),
  Type & options (the type, a forum's tags and order, who writes, slowmode, disappearing messages, notifications, when
  quiet threads close, issue mode, age-restricted).
- **Who can see and post:** Access (private or not and who can open it, the lowest role, its own key), Permissions
  (read only, and what one role or person may do here).
- **AI:** who can read the channel, the AI helper, who is an AI member.

A group has the pages that make sense there as **Chat settings** in its ⋯ menu.

Everyone can read the same in short: a click on the channel's name at the top opens **Channel info** (what it is about, its
guidelines, who can open and who can read it, how long messages stay, slowmode). Its first number opens the list of who can
open it, and why.

Each has a search box at the top. All three are drawn by `src/settings/frame.js`, so they look and behave the same.

