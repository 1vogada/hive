# Where settings are

Settings (⚙ next to your name, or Ctrl+,) has three groups. Old links to a page id (`openUserSettings("sounds")`) land
where that setting is now.

- **User settings:** My Account, Profile, Status, Privacy & Safety, Devices & Data (export / import, install, Clear
  local data).
- **App settings:** Appearance (theme, background, icons and emoji), [Menus](menus.md) (what is in every menu, quick
  buttons, sections), Accessibility (Animations, Theme effects, Lighter effects, text sizes, contrast, keyboard), Messages
  (cosy or compact, spacing, bubbles and cards, formatting, big emoji, name styles, embeds, file previews, message effects,
  greentext, quick reactions, swipe to reply), [Chat box](chat-box-settings.md) (sending, the message box's buttons and
  height, typing helpers, preview before sending), Notifications & Sounds, Voice & Video, Language & Time,
  [Keybinds](shortcuts.md).
- **Plugins & AI:** Plugins, AI keys.

## Appearance, step by step

The small Hive on top shows every change as you make it, and stays in view while you scroll. Accessibility and Messages
have it too.

- **Pick a theme:** Appearance → Theme, then a card. All, Light, Dark, Cards, Effects and Mine above them show only some.
- **Make your own:** **New theme** beside the page's title, or **Make your own from this theme** under the cards. It
  starts as the theme you use now. The editor is a page of its own: Colours, Effects and Messages, with the preview and how
  readable it is beside them. Undo and redo are at the top (Ctrl+Z, Ctrl+Y); nothing in Hive changes until you press
  **Create and use** or **Save and use**. ← goes back.
- **Edit, copy, share or delete one of yours:** ⋯ on its card (it is under Mine), or ⋯ at the top of the editor. A copy made
  there takes along what you haven't saved yet.
- **Add a theme someone shared:** the row with that name, paste the `hive-theme:` code. You see it before you add it.
- **Background:** a colour, a gradient or your own picture (Add a picture…, Paste, or Ctrl+V on the page). Dim, Blur and
  Behind the whole app show up once there is one. ⋯ on a picture removes it.
- **The way back from high contrast:** Accessibility → Contrast shows the theme you had before beside the two with the
  most contrast.

Server settings: Server (Overview, Emoji, Welcome), People (Roles, Members, Invites), Moderation (Bans, Audit log),
Privacy (Read receipts, View-once mode, Edit history), Bots & plugins (Plugins, Bots, Bot approvals). Channel settings:
Channel (Overview, Type & options), Who can see and post (Access, Permissions), AI. Each has a search box at the top. All
three are drawn by `src/settings/frame.js`, so they look and behave the same.
