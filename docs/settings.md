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

Server settings: Server (Overview, Emoji, Welcome), People (Roles, Members, Invites), Moderation (Bans, Audit log),
Privacy (Read receipts, View-once mode, Edit history), Bots & plugins (Plugins, Bots, Bot approvals). Channel settings:
Channel (Overview, Type & options), Who can see and post (Access, Permissions), AI. Each has a search box at the top. All three are drawn by `src/settings/frame.js`, so they look and behave the same.
