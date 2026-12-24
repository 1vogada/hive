# src/: Hive's code and styles

Hive's code lives here as ES modules, grouped by area, and its styles as one stylesheet per area. The browser never
loads these files. `tools/build.mjs` joins them into the two files it does load, `app.js` and `style.css`:

- `app.js`: every module that `src/main.js` imports, in that order, then `main.js` itself, inside one function
  (`(() => { "use strict"; ... })();`). Import lines and `export` keywords stay out, so all modules share one scope,
  exactly like the one-file app.js Hive was until 13 Dec 2026. Built that way it had the same text as before the
  split, apart from blank lines between sections and a few setters (see "Rules"); since then, the rules in `shared/`
  come first (see "src/shared/").
- `style.css`: the files `src/style.css` imports, in that order (later rules win, so the order matters).

Both are built by the deploy workflow (`.github/workflows/pages.yml`, after `node tools/check.mjs` passes) and by the
dev server on every request. They are not in the repo (`.gitignore`); never commit them. The deploy then takes the
comments and indentation out of them (and out of `theme.js` and `qr.js`: `tools/strip.mjs`, about 30% less to
download), keeping every line on its line, so `--where` below works on a stack trace from the live site too.
`STRIP=1 node tools/serve-dev.mjs` serves them stripped like that.

The site lets browsers keep each file for ten minutes, one by one, so right after a deploy a new `index.html` can meet an
old `app.js`, and the other way round. When the page and the code change together (an element goes, comes or gets another
id), raise the `?v=` of the files in `index.html`: a new page then never gets the old ones. For an old page with the new
code, `src/core/guards.js` loads the page once more past the cache: name something there that an older page doesn't have.

## Working on it

```sh
node tools/serve-dev.mjs            # http://localhost:8788/?demo=alice (demo mode, no database); builds on every reload
node tools/check.mjs --fix          # after an edit: rewrites import lines and exports to match what modules use
node tools/check.mjs                # must pass (the deploy runs it): names, imports, exports, load order
node tools/test.mjs                 # check + the Node tests (--all adds theme-codes, about 3.5 minutes)
node tools/build.mjs                # writes app.js and style.css at the top of the repo, if you want the files
node tools/build.mjs --where 12345  # line 12345 of app.js (from an error or a stack trace) → which src/ file and line
```

Using a function from another module: just call it, then run `node tools/check.mjs --fix`; it adds the import here and
the `export` there. It also removes imports and exports nobody uses any more. What it can't do, it tells you: a name
nobody defines (a typo, or a browser API to add to `tools/lib/globals.mjs`), a module that assigns to another module's
variable, a new file that `main.js` doesn't import yet.

A new module: create it in the folder of its area, add `import "./area/name.js";` to `src/main.js` at the point where
its code should run (order matters only for code that runs while app.js loads), then `node tools/check.mjs --fix`.
A new stylesheet: add `@import "./css/name.css";` to `src/style.css` where it belongs in the cascade.

## Rules (check.mjs enforces them)

- A module starts with its import lines (only `import { a, b } from "./x.js";`), then one blank line, then its code.
  No comment above the imports; put it under them.
- Exports only as `export function`, `export async function`, `export const`, `export let` or `export class`, at the
  start of a line. No `export default`, no `export { }` lists.
- Top-level names are unique across all of `src/` (they share one scope in app.js).
- An imported variable can't be assigned to (that is ES modules' rule, and check.mjs holds the code to it). When
  another module has to change a variable, the module that owns it gets a small setter, as these do:
  `setIconModeNow` (ui/icons.js), `setLastTyping` (chat/live.js), `nextFbSeq` (ui/feedback.js),
  `fxNewStart` (ui/channel-cards.js).
- Code that runs while app.js loads (not inside a function) may not use a `const`, `let` or `class` that a later
  module (or a later line) declares: it doesn't exist yet. Functions are fine (they exist from the start).
- A module in `shared/` uses only the `shared/` modules before it (in `main.js`'s order) and only globals that both the
  browser and Node have, and exports every top-level name; `src/package.json` has to say `"type": "module"`. See
  "src/shared/" below.
- The same section comments as before mark what each part does: `// ---------- name ----------` for a section,
  `// --- name` and `// ---- name` for parts of it. Hooks other features add to a module are marked with a comment
  naming the feature, like `// (plugins)`.

## The map

Folders hold an area; files follow the order they run in (`src/main.js`).

| Folder | What is in it |
|---|---|
| `shared/` | The rules the MCP server runs too, one copy (see "src/shared/" below): limits and `clean`, permissions and the kinds of settings events, roles, nicknames, the role picker, channel settings and overrides, key layers and private channels' key rules, message rules (edit, delete, what a message can hold, polls, checklists, issues, disappearing), bot settings and bot approvals, which settings events and which rows count (`gov-check.js`, `rows.js`) |
| `core/` | First to run: the frame and stale-page guards, constants (and Hive's design in one comment: `constants.js`), helpers, crypto, identity keys and signatures, the database client, its plain calls (`dbRpc`) and its brake (`transport.js`), presence at the pace the database allows (`pace.js`), the state `S` |
| `kit/` | What every menu, window, settings page and side panel is made of (docs/menu-style.md): `el.js` (`mkEl`), `float.js` (where a floating thing goes), `menu.js` + `menu-rows.js` (a menu and what it can hold), `menu-parts.js` (menus every feature adds its own entries to), `form.js`, `list.js`, `choose.js` (picking one or many from a list; people, roles, channels and places for it: `ui/choosers.js`), `when.js` (days, times, for how long), `dialog.js`, `panel.js` |
| `menus/` | The menus of a message, channel, category, server, member, yourself, thread, DM, group and friend: their names, heads and own entries (features add theirs with `menuAdd`); what a right-click and a long press open (`context.js`) |
| `ui/` | Pieces of the interface used everywhere: busy/done feedback on buttons, the save bar, icons, emoji packs, question windows (`dialogs.js`), the buttons on top of a channel (`top-bar.js`: one list, measured, the ⋯ for the rest), the emoji picker (`emoji-picker.js`; its data and what you used last: `emoji-data.js`, the quick reactions: `quick-reactions.js`) and `:shortcodes:`, navigation and back/forward, server folders, the quick switcher, the channel list's card effects, installing as an app, enter/exit animations (`motion.js`) |
| `account/` | Accounts, trusted accounts and Hive managers, the vault (your identity on every device), the server list on the account, guest mode and the setup wizard, Hive resets, your devices and deleting the account (`devices.js`), the encrypted backup (`backup.js`), the strip under the header that asks something (`strip.js`) |
| `server/` | A server's life: creating and joining (`lifecycle.js`; the windows, and the page without a server: `new-server.js`), governance (owner, roles, permissions, the settings log) and how events are applied (`gov-apply.js`), rekeys, the gate every row passes (`row-gate.js`), legacy claims, welcome screen and role picker, server settings (`settings-dialog.js`: the window and its pages' list; `overview.js`: its first page), roles (`roles.js`: the list, `role-page.js`: one of them), members and the member list, timeouts, kicks and bans (`moderation.js`: the window that asks, the Bans page), the audit log's page (`audit.js`), warnings, the panic button, bans and roles with an end, AI modes, what a server has of its own (`own-list.js`: the page Emoji, Sounds, Commands and Badges share; `own-files.js`: adding and renaming the two that are files; `sample.js`: a message that shows how something will look), copying a layout, many settings at the pace the database takes them (`send-many.js`), the settings logs kept in this browser |
| `protected/` | Protected servers: versioned server keys and the write gate (`keys.js`), wrapping keys to people, invites and the invite dialog, pending joins, real deletes and ownership with the database's tokens, their part of Server settings (the Invites page: `server-settings.js`) |
| `channels/` | New channels and categories (`new-channel.js`), channel settings (`settings.js`: the window and Overview; `options-tab.js`, `access.js`, `permissions.js`: its other pages), private channels and their keys, slowmode, what a channel can be set to (`options.js`), the warning in front of an age-restricted one and what isn't shown before it (`age-warning.js`), forum and media channels, notification types, clearing a channel, encrypting an open channel |
| `bots/` | Bot settings and their page, bot approvals, what was changed on a bot or a server's plugin (`changes.js`) |
| `people/` | Profiles, name styles, local time and birthday, private nicknames and notes, encrypted pictures (`pictures.js`) and cutting them to size (`crop.js`), the profile card, Edit profile (`edit-profile.js`: the window and Settings → Profile are the same form) |
| `chat/` | Messages coming in (`incoming.js`; a chat's first page, and what it says when that couldn't be loaded: `loading.js`) and going out (`sending.js`, `delivery.js`, `acks.js`), live catch-ups, presence and typing, notifications, files, read markers and pins, message actions and flows, export, seen heads, messaging extras (message links, forwarding, saved messages, reminders, the inbox, search, side panels), what goes through every chat for such a list (`all-chats.js`), the chat with the keyboard (`row-keys.js`; what a message says: `row-says.js`; which box the letters go to: `type-on.js`; F6: `areas.js`) |
| `render/` | Drawing: the rail and channel list (`render.js`, `sidebar.js`, `panes.js`), the channel's name and log (`log.js`), the markdown formatter, code highlighting, one message (`message.js`: `appendMessage`; `patchMessage` / `refDrawn` / `dropMessage` redraw only the rows a change touches, `render.js`'s `unreadDrawn` only a badge's button and row: docs/reports/2026-12-13-redraws.md), the member list (`members.js`) |
| `composer/` | The message boxes. What one is writing belongs to its chat, with the reply or edit, the files and what was picked for it (`drafts.js`); the three boxes, and whose draft is in each (`boxes.js`); their keys and Enter (`submit.js`), Ctrl+Z (`undo.js`), their height and the grip that resizes it (`box.js`), attachments, the list that comes up while you type (`suggest.js`; what is in it: `slash-list.js` for commands, `mentions.js`, `ui/shortcodes.js`), slash commands (`slash.js`), the button bar and its drawer; the picture editor, and what it shares with the whiteboard (`drawing.js`) |
| `threads/` | Threads: who may do what (`rules.js`), sending, the panel and its message box |
| `settings/` | Preferences (`prefs.js`), status and custom status, notification levels and keyword alerts, shortcuts, appearance, settings synced to the account (`sync.js`; what counts when several devices changed something: `merge.js`), quiet hours, hiding the chat, the one frame User, Server and Channel settings are drawn in (`frame.js`: the section list, the page, phones, focus and arrow keys), the User settings window (`page.js`) with its pages (`tab-*.js`, `shortcuts.js`, `chatbox-layout.js`; Profile, Voice & Video and Plugins are with their features), the search in all three (`search.js`), the theme editor (`theme-editor.js`, with its Effects and Messages tabs in `effects-editor.js` and `message-style.js`), chat box settings |
| `features/` | Features of their own: GIFs (`gifs.js`: searching, favourites, GIFs in messages; `gif-picker.js`), disappearing messages, send later, view-once (messages and files), edit history, polls, checklists, tasks, events and the calendar, times, tables and formulas to write (`table-maths.js`), the whiteboard, message effects, two chats side by side (`split.js`), video embeds, video messages, voice messages and transcripts, file previews, issue mode and the issue board, dice, What's new, the server's statistics (`stats.js`; its columns and tables: `stat-charts.js`) |
| `calls/` | Voice and video calls (docs/calls.md): who is in one and its keys (`core.js`), the connection to the call server (`room.js`), what you see (`view.js`), stage channels, the soundboard, the window on top, what a DM keeps of a call, Settings → Voice & Video (`settings.js`) |
| `dm/` | Friends and direct messages: the state, 1-on-1 DMs, their keys that change every day (`turns.js`) and blocking, names, a ping when a friend comes online, the inbox, friend actions and the username directory, group DMs, Home (`home.js`: its list and header, `friends-page.js`: the page) |
| `notes/` | Notes to self, hidden notes and the flashlight, the view |
| `plugins/` | Plugins (see PLUGINS.md): manifests, the plugin source, gallery pictures, running them, the RPC and methods, commands, surfaces, overlays, activity, notes, adding and reviews (`install.js`), permissions, updates, what every plugin page and window is made of (`parts.js`), Settings → Plugins, a plugin's page (`plugin-page.js`), server plugins and their pages (`server-page.js`), the gallery, the AI provider and Settings → AI keys |
| `boot.js`, `main.js` | `main()` wires everything up and opens the app; `main.js` lists every module in order and calls it |
| `css/` | The stylesheets, in `src/style.css`'s order: `base.css` (colour tokens) and `layout.css` first, `effects.css` and `message-style.css` near the end |

Most files begin with the section comment they had in the old app.js, so searching for a section's name still finds it.

## src/shared/

The code the app and the MCP server (`mcp/lib/`) both run, one copy for both, so a rule changes in one place and
the two can't drift apart. app.js gets these modules like any other (they come right after `core/guards.js` in
`main.js`); the MCP server imports them as they are (`import { permsIn } from "../../src/shared/governance.js"`), which
is why `src/package.json` says `"type": "module"`.

| File | What is in it |
|---|---|
| `basics.js` | The limits every Hive app enforces (text, files, rows), `UID_RE`, `clean`, `channelSlug`, `plText` (text without what can't be seen) |
| `governance.js` | Permission bits and `permsIn` / `chanPerms` / `rolePos`, the kinds of settings events and what each needs, AI modes (`aiModeOf`, `aiShut`, `isBotIn`), bot marks |
| `gov-rules.js` | The role picker, the welcome screen's check, channel settings and overrides (`setChan`, `chanOf`), nicknames, `normRole` / `normOrder` |
| `keys.js` | Which key layer a row may use (`layerOf`, `protLayerWhy`), key events, invites and private channels' keys: which count and what they change (`protWhy`, `applyProt`, `chanKeyWhy`, `applyChanKeys`, `wrapList`) |
| `messages.js` | `textLimit`, `govFx`, `mayEdit` / `mayDelete`, `rowPlain`, disappearing times, edit history's warning, what a message can hold (`cleanFile`, `cleanFw`, `cleanPoll`, `cleanDice`, …) and which of it is drawn (`cardOf`, `gifOnly`), checklists, issues (`issKeep`, `issState`) |
| `bots.js` | Bot settings (`botCfgWhy`, `botWhy`, `botCmdWhy`) and bot approvals (`botGovWhy`, `propWhy`, `selfRaiseWhy`, …) |
| `rows.js` | Which rows of a channel count and show: the gate (`rowGate`), slowmode (`slowFor`, `slowSoon`), a bot's rate (`botOver`), media and forum channels (`mediaNo`, `postsOnly`) |
| `gov-check.js` | Which settings events count (`govWhy`: the whole check, every kind and every field), what the ones for channels, warnings and rekeys change |

What may go in: code with no page, no app state and no I/O, which only uses other `shared/` modules before it and
globals that Node has too (`tools/lib/globals.mjs`: GLOBALS and NODE_GLOBALS); `tools/check.mjs` refuses anything
else, and `tools/check-mcp.mjs` refuses a second copy of one of these names in `mcp/`. Crypto stays out: the app's runs
on WebCrypto and the MCP server's on Node's, so `b64u`, `hkdf`, signing and verifying are each side's own.

Moving another rule here: cut it out of its module into the `shared/` file of its area (or a new one, imported from
`main.js` after the ones it uses), run `node tools/check.mjs --fix`, then delete the MCP server's copy and run
`node tools/check-mcp.mjs --fix`, which imports the shared one wherever the copy was used. `node mcp/test.mjs` runs
the app's rules against the MCP server's replay of scripted settings logs (sections 0 and 1d to 1j). `rows.js`,
`gov-check.js` and `keys.js`, and `textLimit`, `govFx`, `mayEdit` and `mayDelete`, are the gate that every row passes: they
need the most care of all. People have older Hives open for days, and everybody has to make the same server out of the same
rows, so what counted yesterday has to count tomorrow.

A new rule that hides or shortens something, or a new kind or field of a settings event, belongs here from the start: what the
app leaves out and the MCP server doesn't is a way to write to Claude where no person sees it, and an event that only one of
them takes gives the two different members, channels and keys. That goes for reading a field too: a value that can't be made into
text (`{toString: null}`) breaks the replay of that event off, so both have to read it at the same place (`textOk`).
