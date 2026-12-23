# Hive plugins

Plugins add features to Hive without changing Hive itself. Each plugin is a small JavaScript file that
runs in its own sandbox and talks to Hive through a narrow, versioned message API. It only gets what
it was allowed to have.

There are two kinds (see "User plugins and server plugins"):

- **Browse plugins** (the button in Settings → Plugins) is where plugins are found and added. Nothing is
  there from the start: Settings → Plugins lists only what you added, and Server settings → Plugins only what's on there.
- **Your plugins** (user plugins): your own choice, on this device. Settings → **Plugins** → "Your plugins": a switch for
  each, and a page with everything about it behind a click. Updates and developer mode are on the same page.
- **Server plugins**: a server's admins turn them on for everyone in that server (Server settings →
  **Plugins**). Every member's Hive runs them while that server is open. Members install nothing; each can
  turn one off for themselves (click the server's name → "Plugins in this server", or Settings → Plugins → "From your
  servers").
- Hosted with Hive (in their own repo, [1vogada/hive-plugins](https://github.com/1vogada/hive-plugins), published at
  /hive-plugins/ on Hive's own origin (bundled by .github/workflows/pages.yml), each file checked against its SHA-256 in the plugin
  list; see "Where Hive's plugins live"; sandboxed all the same):
  - **AI helper** (`ai-helper/`, user plugin, since 16 Nov 2026): ✨ Write with AI, `/ai`, the Catch up bar, `/catchup`
    and Catch up… in the channel menu, with your own AI key through Hive (see "AI for plugins"). Everything about the AI
    that used to be in Hive's own code.
  - **Pip** (`pip/`, user plugin, since 16 Nov 2026): Ivan Iliev's pixel companion, drawn by Hive on top of the chat
    (see "Pip and overlay plugins").
  - **Mini chat window** (`pip-companion/`, user plugin; called "PiP companion" until 16 Nov 2026, same id): the open
    channel, live, in a small window that stays on top of other apps, with a reply box.
  - **Dice and word count** (`dice/`, user or server plugin): `/roll [dice]` (see "Commands" and "Dice
    messages"), "Roll a d20 / 2d6" in the message box's puzzle menu (puts `/roll d20` in the box), "Count words" on a message.
  - **Voice transcripts** (`voice-transcripts/`, user plugin, since 16 Nov 2026): a Transcript button under voice messages,
    written down on your device (see "Voice transcripts").
  - **Games** (`games/`, user or server plugin, since 22 Dec 2026): `/chess`, `/fourinarow` and `/quiz` (see "Games" below and
    [docs/games.md](docs/games.md)).
- From a link or a file (user plugins only): only with **developer mode** on ("Allow plugins from outside
  Hive", off by default, turning it on asks "I understand the risks").

Code: `src/plugins/` (built into `app.js`, see [src/README.md](src/README.md)), with one-line hooks marked
`// (plugins)` in the other modules; the sandbox page `plugins/sandbox.txt` (stays in Hive: its runtime's hashes are
in Hive's CSP); styles in `src/css/plugins.css`, `plugin-gallery.css` and `plugin-permissions.css`; the tests in
`plugins/tests/`. The plugins hosted with Hive are in the hive-plugins repo.

## Using plugins

- **Browse plugins** (Settings → Plugins, Server settings → Plugins): every plugin hosted with Hive as a card. A click
  shows what it may do, what's new and whether it's on; adding one from there goes through the review below. See "The
  plugin gallery".
- **Adding one** shows what it is, where it comes from, its code fingerprint (SHA-256 over the
  checked manifest and the exact code) and each permission explained in plain words, with the plugin's reason in quotes:
  **It can't work without** (the required ones: accept them or Cancel) and **Yours to decide** (the optional ones, each with
  its state: Allowed, Only while its window is open, Ask every time, Denied). Permissions that can read a lot or act as you
  are marked "careful". See "Required and optional permissions".
- **Its page** (Settings → Plugins → click it; also the gear in the title bar of its window) has its switch, where to find
  it in Hive, its permissions, what it used lately, where its code comes from and **Remove it…**. **Settings → Plugins →
  Permissions** has every plugin's permissions in one window. Both change them at any time; a plugin asks
  for an optional one with Hive's own question when it needs it. A small dot in the channel header shows which plugin
  is using a sensitive permission right now, with **Stop**.
- **Sending**: a plugin with "Send messages as you" asks every time, in the window the request came from
  (the floating window, the panel, or a dialog on the page). Under the title it says which kind of plugin asks ("A plugin you
  added from a file", "Turned on for everyone in *server*"). The text is shown as plain text, and **Send**
  can't be pressed for the first 0.7 s, so a plugin can't time one of your clicks onto it (**Don't send** has the focus).
  "Ask me before each message it sends" on its page turns the question off; it can then post at most 10 messages a minute.
- **Opening a window**: the puzzle button in the channel header (or **Plugins** in the ⋯ there, when it has no room) lists the plugins that have a floating window or a panel, or
  that draw on the chat, each with a switch, then **Your plugins** and **Browse plugins**. **Open** under "Where to find it"
  on a plugin's page and in Browse plugins does the same: the settings close, its window opens. For its first half second a
  window takes no clicks (nor for half a second after Hive's question in it is gone), so the second half of a double click
  never lands in the plugin. The puzzle button in the message box lists the message box entries, by plugin.
- **Its entries in Hive's menus** (a message's, a channel's) stand together under the heading **Plugins**, each with the plugin's
  own icon (Hive's puzzle piece for one from outside) and "Plugin: *name*" under it; the quick switcher shows the same, after
  what Hive itself has that fits as well (Enter takes the first). So a plugin that calls its entry "Delete message" can't pass
  for Hive's. The icon a plugin gives for an entry isn't shown. Its own button in the message box (`pin`) has the plugin's icon
  too.
- Every plugin window has Hive's own title bar: a puzzle piece, "Plugin" (or "Server plugin") and its name, a gear that opens
  its page, and ✕. So plugin content can't pass for Hive's. The bar above the messages begins with the plugin's icon and
  name (Hive's own puzzle piece for one from outside), then the emoji and the text it chose, on a phone too. Its notices
  begin with its name.
- **Developer mode off** stops every plugin from a link or a file (they stay in the list). **Remove** deletes
  the plugin, its permissions and its data. **Check** (on the page of a plugin from a link, under "About it") downloads the manifest and code again; a different
  fingerprint opens the review again and nothing changes without your OK.
- A plugin that floods Hive with requests or tries to leave its sandbox page is stopped for the session
  and its page says why ("Start it again" restarts it).
- Everything stays on this device (`localStorage["hive-plugins"]`, `hive-plugin-data-<id>`); nothing syncs
  with the account. A Hive reset wipes both (`RESET_WIPE.plugins`).

## User plugins and server plugins

| | Your plugins (user) | Server plugins |
|---|---|---|
| Who turns it on | you, in Settings → Plugins | someone with **Manage plugins** in that server |
| Where it runs | your Hive, everywhere you are, as far as its permissions go | every member's Hive, only while that server is the open one |
| What it sees | what you allowed (the open channel or DM, or every new message) | only that server: its channels, messages, presence. Never other servers, DMs, Home or the account |
| Permissions | what you allow | what the server allows **and**, for "careful" ones, what you allow yourself |
| Code | hosted with Hive, or from a link / file (developer mode) | hosted with Hive only (for now) |
| Storage | `hive-plugin-data-<id>` | `hive-plugin-sdata-<server id>:<id>`, wiped when you leave the server |
| Turn it off | its switch | the server's admins for everyone; you for yourself |

### Server plugins: how they work

- **The setting travels with the server, encrypted and signed.** Turning one on or off, or changing what it
  may do, posts `{k: "server-plugin", id, on: true|false, perms: ["ui:composer", ...]}` in the server's settings
  log (the meta room, sealed with the server key like every setting). Every member's app replays the log in
  row order and ends up with the same list. Who may: **Manage plugins** (`P.MANAGE_PLUGINS`, permission bit 19,
  in the role editor; the owner and Administrators have it). Only in servers with an owner (all new servers are
  protected), never in DMs or group DMs. An unsigned, forged, tampered or unauthorized event is ignored by every
  app and shows in the audit log as ignored. The audit log and Server settings → Plugins → "What was changed" say who
  turned what on, with which permissions.
- **Which code.** Only plugins hosted with Hive, named by id. The event carries no code, so a member's Hive
  always runs the code that came with its own copy of Hive, from Hive's own site. An event with a `code` field
  is refused (see "Next step: custom server plugins").
- **Nothing to install.** Members never download, upload or approve anything: an admin turning a plugin on is
  all it takes. The first time you open a server that uses plugins (and when the list or the permissions
  change) a notice says "This server uses a plugin: …" with **Details** (the "Plugins in this server" window: your switch
  for each; a click on one shows what it may do, who turned it on and its fingerprint). The code is fetched from Hive's site the
  first time a server that uses it is opened, then from the browser's cache (revalidated with the site, so a
  Hive update shows at once). The service worker caches nothing, for the app or for plugins.
- **Careful permissions need your own OK.** "Read new messages everywhere" (here: everywhere in this server) and
  "Send messages as you" are off for you until you allow them in "Plugins in this server"; a server plugin that
  sends still asks you before every message (there is no "don't ask" for server plugins).
- **You can turn any server plugin off for yourself.** It stops at once and stays off for you in that server.

### Isolation (enforced in app.js, tested in `plugins/tests/run.js`)

- **One instance per server.** A server plugin runs as its own set of sandbox frames for one server, keyed
  `s:<server id>:<plugin id>` (a user plugin is keyed by its id; ids can't contain ":"), so a user plugin and a
  server plugin with the same id, or the same plugin in two servers, never share frames, MessagePorts, storage,
  salts, menu entries, rate limits or "stopped" state.
- **Only while its server is open.** `splSync` runs from the render hooks: switching to another server, Home or a
  DM stops the instance (its windows close); coming back starts a fresh one. On top of that every check is live:
  `plPermsOf` gives a server plugin no permission at all unless its server is the open one and it is still on (for
  the server and for you), and `plRpc` refuses every call from it otherwise. So a revoke, a "turn off for me" or a
  server switch counts from that instant, before the instance is even stopped.
- **Only its server's data.** `plCurrent(r)` returns null outside its server; `message` events from any other
  server or DM are never sent to it; `presence` is its server's; message menu entries only show on its server's
  messages; message box entries only while in its server.
- **Its own storage**, `hive-plugin-sdata-<server id>:<id>`, 256 KB, deleted when you leave the server (or are
  kicked, or it's deleted) and on a Hive reset (`RESET_WIPE.plugins`). Your choices (on/off, careful OKs, its salt)
  are in `hive-plugin-srv`, per server, deleted the same way.
- **Salted ids per plugin and server** (a random salt per server and plugin on this device): the same channel or
  person has different ids for the user and server instance, and in every server.
- A window's title bar says "Server plugin" and its name; menu entries say "Plugin: name (server)".

### Next step: custom server plugins (not built)

An admin's own plugin for a server would be: the code uploaded as an encrypted attachment in the server (like a
file), the event carrying `code: {sha256, file ref}`, every member's Hive downloading it, checking the hash and
showing "a server plugin by <admin>" with its permissions for a one-time approval per server and per code hash
(a new hash asks again), then running it in exactly the same per-server sandbox. Today's Hive refuses events with
`code`, so an older Hive never runs code it can't check.

### Why plugins don't run "on the server"

Hive has no backend of its own: GitHub Pages serves static files and Supabase stores encrypted rows. A plugin
that ran server-side would need the server key to read anything, which would break the end-to-end encryption.
So plugins run in each member's browser, from code that Pages serves with the app. For something that has to
run all the time (a bot, a reminder service), the way is a member with its own identity, like the MCP server
(`mcp/hive-mcp.mjs`): it joins with an invite, holds the key like any member, and can only do what its roles allow.

### Where Hive's plugins live (the plugin source)

The plugins hosted with Hive are in their own repo, **1vogada/hive-plugins**. The "Deploy Hive" workflow
(`.github/workflows/pages.yml`) copies it into Hive's own site at **`/hive-plugins/`** (on
https://hive.kiripad.dev/hive-plugins/ after the domain move, docs/DOMAIN-MOVE.md; before it,
https://1vogada.github.io/hive-plugins/, the repo's own Pages site on the shared origin). Either way it is Hive's own
origin, so Hive's `connect-src 'self'` covers it, and Hive refuses a plugin source anywhere else (`plSourceCheck`:
another host, another port, `data:`... all refused before any request). A plugin change goes live when that workflow
runs (every push to Hive's main, or Actions → Deploy Hive → Run workflow). The repo can be private: the files are
served publicly, which is needed anyway since every browser downloads the code to run it ("private" only hides the
repo, its history and unpublished work). Nothing secret goes into a plugin; the only GitHub token is the workflow's
read-only `HIVE_PLUGINS_TOKEN`, used to copy the repo at build time.

- `registry.json`: the plugin list. Per plugin: id, name, version, api, scopes (`user`, `server`), permissions,
  description, `commands` (so `/roll` can be explained while Dice is off), `since` (permissions a later version
  added), `changes`, and `files`: the SHA-256 of `manifest.json`, of the code (text with CRLF → LF) and of the gallery's
  pictures; plus the gallery's optional `icon`, `screenshots`, `author`, `homepage`, `changelog`, `tags` (see "The plugin
  gallery"). Made by
  `tools/build-registry.mjs` there. Hive drops odd entries (paths with `..`, bad hashes, unknown scopes, other APIs,
  built-in command names).
- Hive downloads a plugin's files only when something needs them and runs them only if both hashes match and the
  manifest's id, version and permissions are the registry's. Otherwise: refused, and the last version that matched
  keeps running ("Saved copy").
- **Pinned per approval.** A user plugin runs the exact code I approved (kept in its record, `rec.code`, `rec.ver`,
  `rec.files`). A newer version that asks for nothing new installs itself when the list is checked (Settings →
  Plugins → "Install updates automatically", on by default); one that asks for more waits, marked "Update" and its number
  in the list, with the changes and the new permissions on its page, and **Update…** opens the review (new permissions
  marked "new"). A lower version on the site is never installed by itself: the plugin's page offers "Go back to …" under
  "About it", with a confirmation. **Server plugins** run the list's current version on every member's device (checked the
  same way); a new permission needs an admin (each admin is asked once; members read on its page that the server doesn't
  allow that yet).
- **Checking**: at start-up at most every 6 hours (`PLUGIN_CHECK_MS`), and only for someone who uses a plugin hosted
  with Hive. Settings → Plugins and Server settings → Plugins have a card "Updates": the source, when it was last checked,
  **Check now** and **Restart all** (check, then restart every plugin frame: user plugins from what I approved, server
  plugins from each server's settings log as it stands). When some are waiting, a note at the top of Settings → Plugins has
  **Update** or **Update all**.
- **Offline**: the last list (`hive-plugin-registry`) and the last verified code per plugin (`hive-plugin-code-<id>`)
  stay on the device, so plugins keep running when the site can't be reached; Settings says so.
- **Testing locally**: `node tools/serve-dev.mjs 8788` serves this checkout at `/` and `../hive-plugins` at
  `/hive-plugins/` (one origin, like the live site). Another source on the same origin: `hivePlugins.setSource("/x/")`
  in a demo tab's console (the `hive-plugin-source` key; honoured only in demo mode or with developer mode on),
  `setSource(null)` for the default. `config.js` may set `pluginSource` (same-origin path) for another deployment.

### Publishing a plugin hosted with Hive

1. In the hive-plugins repo: a folder `<id>/` with `manifest.json` (see "Writing a plugin"; `id` = the folder
   name, plus `scopes`, `commands`, `permissionsSince`, `changes`, see its README) and the entry script. Raise
   `version` for every change.
2. `node tools/build-registry.mjs` (`--check` only checks), commit, push `main`. Pages publishes it.
3. Nothing to change in Hive (no CSP change, no deploy): it shows in Browse plugins, for people and for servers as its
   `scopes` say; updates arrive as described above.

### The plugin gallery

**Browse plugins**: the button at the top of Settings → Plugins and of Server settings → Plugins, or in the middle of the
page while no plugin is there yet. It is one window (`plGallery`), made only from the plugin list (registry.json): no plugin
code is downloaded to show it. First every plugin as a card: icon, name, author, description, "careful" when one of its
permissions is, "Asks for nothing" when it has none, and how you stand with it: **Add**, **Added**, **Added, off**,
**Update** (opened from a server's settings: **On** there).

- Search (name, description, author, tags, /commands), filters (All / For you / For servers, **Added**, **Asks for
  nothing**) and the order (by name, newest first). They stay as they were for the rest of the session; opened from a
  server's settings it begins with "For servers", and a plugin that is not for servers says "Only for you" there.
- A click on a card shows all about it in the same window: **Where to find it** (its /commands and the places it adds to),
  **What it may do** (each permission in plain words, the plugin's reason in quotes, the full explanation with its risk in
  words behind the "?"; for a server-only plugin the server versions), **What's new in <version>** with "Earlier versions",
  screenshots when the list has some (a click shows one bigger), and **About it**: author, version, date, home page (https
  only), for whom, and tags (a click finds the plugins with that tag).
- Once it is yours, or on in the open server, its switches and the ways to its settings stand on top.

Actions, all through the usual paths. A review is the next step in the same window (`plStep`), with a way back. Its yes
can't be pressed for the first 0.7 s, and Cancel once it is being sent comes too late: the window then shows what came of
it. An action may take a while (a download, the signed event). If someone looks at another plugin by then, that page stays,
and a toast says what became of the first one, or that it waits for a yes (`plgDo`):

- **Add it** (**Add for me** when there is also a button for the server; **Add** on the card): `plSetOn` → the normal review
  (nothing changes on Cancel).
- **Update to x.y.z**: the list's version loaded and checked, then `plApplyUpdate` (asks for more → the review first).
- With Manage plugins in the server the window talks about (the one whose settings it was opened from, else the open one):
  **Add to <server>** shows what it may do there (careful ones off, as in Server settings) and posts the signed
  `server-plugin` event with those permissions, like Save in Server settings → Plugins (same checks, same refusals, same
  audit entry). Its switch **On for everyone in <server>** turns it off again (asks first: it stops for every member).
- Members see "On in <server>", which opens it in "Plugins in this server".

**Registry fields for the gallery** (all optional; a Hive from before the gallery ignores them, and an odd field is
dropped without dropping the entry):

| Field | What | Checked by Hive (`plGalleryFields`, `plAssetCheck`) |
|---|---|---|
| `icon` | `"icon.svg"` or `.png` in the plugin's folder, listed in `files` with its SHA-256 | must be in `files`; downloaded only for the gallery and the plugin cards, at most 64 KB, really an SVG (text starting with `<svg`, no DOCTYPE / entities) or a PNG (its magic bytes), SHA-256 equal to the list's (SVG: text with CRLF → LF, like code; PNG: the bytes) |
| `screenshots` | up to 4 pictures in the folder (.png .jpg .webp .svg), each in `files` | the same, at most 512 KB each |
| `author` | text | 60 characters |
| `homepage` | `https://...` | https only, no user name or password, 200 characters; shown as a link with `rel="noopener noreferrer"` |
| `changelog` | `{"1.1.0": "what changed", ...}`, newest first | versions like 1.2.3, 300 characters each, 20 at most |
| `tags` | `["games", ...]` | 8 at most, 24 characters, shown lower case |

How pictures are shown: never as markup in Hive's page. Hive downloads the file itself (same origin as the list, no
redirects, no cookies), checks size, kind and hash, makes a `Blob` whose type comes from the checked kind (never the
site's Content-Type) and shows it as `<img src="blob:...">`. An SVG in an `<img>` runs no script and loads nothing.
A picture that fails any check isn't shown (Hive's puzzle icon instead; the reason is in its tooltip). Every text field
goes in with `textContent`. The icon doesn't change the plugin's fingerprint (`plHash` covers the manifest's id, name,
version, api, permissions, entry, description, author and the code), so adding or redrawing an icon, tags or a
changelog line doesn't offer an update to anyone.

In the hive-plugins repo these come from each `manifest.json` (`icon`, `screenshots`, `homepage`, `changelog`, `tags`;
`author` as before); `tools/build-registry.mjs` checks them the same way (and refuses SVGs with scripts, event
attributes or outside links), hashes the pictures into `files`, and writes the old one-line `changes` from the
changelog for older Hives.

## Pip and overlay plugins (`ui:overlay`, `activity:read`, since 16 Nov 2026)

**Pip** (hive-plugins `pip/`, user plugin) is Ivan Iliev's pixel companion from his DeepSeek Harness plugin
(dsh-plugin-pip, MIT): a 32 × 32 pixel creature that lives at the bottom of the chat. It walks, sits, naps, smokes (and
hides from the police), hops when a message lands, looks puzzled when one of yours can't be sent, leans in while someone
types, thinks along when you type "hmm" or "I wonder" in the message box, and is pleased when you send the thought. Click
it to say hello (it finds repeated pokes funnier), drag it anywhere over the messages, pull its antenna, right-click it
for its menu. It is not a window: Hive draws it on top of the chat.

### Where to find it

- **Turn it on:** Settings (the ⚙ next to your name) → **Plugins** → **Browse plugins** → **Add** on the **Pip** card → the
  review ("Draw on top of the chat", "Know when things happen", "Keep its own data on this device") → **Add it**. Close
  the window and Settings: Pip stands at the bottom right of the messages, on top of the message box, and says hello
  the first time. It is there again after every reload, in every channel and DM you open.
- **Its menu:** right-click Pip (or focus it with Tab and press the menu key / Shift+F10): size (96, 128, 160, 192 px;
  only the sizes that fit 30 % of the message area's height), Speak up, Animate, Wander about, Show status (the pill on
  hover), what you've been through together (messages landed, best streak, hellos, first met), Forget everything, the
  developer line and "Show antenna handle", then Hive's own **Hide Pip** and **Plugin settings**.
- **Hide / show:** its menu's **Hide Pip** (a notice says where to bring it back, with Undo), or Settings → Plugins → the
  Pip → **Show on the chat** (also behind the ⋯ of its row), or the puzzle button in the channel header → the switch beside
  **Pip**. Hidden stays hidden after a reload. Turning the plugin off (its switch) or removing it takes Pip away too.
- **When it isn't there:** on Home (friends, DMs list), on the welcome page (no server yet), while the person hid it,
  while the tab is in the background or the window is covered (no frames at all then), when the message area is smaller
  than 160 × 120 px. It is there on phones (sizes 96-160 on a usual phone), under the channel list drawer, the member
  list, the thread pane, menus, popups, toasts and every dialog. While Settings or another dialog is open it is behind it.

### How the overlay works (Hive's side)

- **Hive's own layer.** `hive.ui.overlay.open()` (background frame only) makes a `<canvas>` inside the chat area
  (`#main`), from the top of the messages to the top of the message box, `pointer-events: none`, z-index 4: under the
  jump button, the message box's popups (40), menus (100), toasts (150) and dialogs (the top layer). The message box,
  the header, the side bars and Settings are never under it.
- **Hive draws it.** The plugin describes each frame and Hive draws it with `image-rendering: pixelated` and no
  smoothing (whole-number scales stay crisp). A frame is a list of ops: `["s", sheet, sx, sy, sw, sh, dx, dy, scale,
  flip]` (part of a PNG sheet the plugin handed over with `hive.ui.overlay.sheet(id, "data:image/png;base64,...")`: PNG
  bytes only, decoded by Hive, at most 4096 px a side and 1 M pixels, 48 sheets), `["r", colour, x, y, w, h]` (a
  rectangle, `#rgb(a)` / `rgb(a)()` only), `["a", alpha]`, `["g", x, y, radius, "r,g,b", alpha]` (a soft round glow,
  alpha ≤ 0.22, 4 a frame) and `["T", cx, cy, degrees]` / `["T"]` (turn what follows about a point). **Budgets per frame**
  keep it creature-sized, so a plugin can't paint a fake dialog or a fake message over the chat: rectangles and sheets
  at most 320 px a side, 60,000 px² of rectangles and 160,000 px² of sheets in all, 700 ops (one message holds at most 5,000 values). No text op: text is
  whatever the plugin draws into its own sheets, within the same budget.
- **Frames only when shown.** Hive sends `overlay.tick` ({t, n}) at most 30 times a second from its own
  requestAnimationFrame, one at a time; `hive.ui.overlay.draw(ops, hit)` answers it (`draw()` with nothing: the same
  picture). A draw Hive didn't ask for is refused (`rate_limited`); an answer doesn't count against the 40 calls a
  second. No ticks while the tab is hidden, the window is covered (no animation frames), no channel is open or the
  person hid it: the plugin hears `overlay` with `shown: false` and `why` (`tab`, `nochat`, `off`, `small`).
- **`overlay` event**: `{shown, why, w, h, dpr, floor: {left, right} | null (the message box's x range under the
  layer's bottom edge), dark, theme, reducedMotion}`, again whenever one of them changes (resizes, theme, the system's
  reduced-motion setting).
- **Clicks only on its hit areas.** Each frame may carry `hit: [{id, x, y, w, h, cursor?}]`: at most 4, 256 × 256 each,
  80,000 px² in all, cut to the layer (so never over the message box). Only those take the pointer; everywhere else
  clicks, scrolling and selection reach Hive as if the layer weren't there. `overlay.input` brings what happened on a
  hit area, in layer coordinates: `down` / `move` / `up` / `cancel` (pointer captured while pressed), `click`,
  `enter` / `leave`, `menu` (right-click), `key` (← → while its first hit area has focus; Enter / Space are a
  `click`). Never what's under it, never anything outside it.
- **Its menu is Hive's.** `hive.ui.overlay.menu(items)` only within 1.5 s of a `menu` input: Hive's own menu at the
  pointer, with the plugin's icon, its name and "Plugin" at the top, its items as text (`{id, label, checked?, disabled?}`, `{title}`, `"-"`, 32 at
  most), then Hive's **Hide <name>** and **Plugin settings**, which a plugin can't leave out. A pick comes back as
  `overlay.menu` ({id}).
- `hive.ui.overlay.set({label?, say?, hide?})`: `label` names its first hit area for screen readers ("Pip (plugin):
  mellow"), `say` is read out politely (a live region; one every 1.5 s), `hide: true` hides it (only the person shows it
  again). `hive.ui.overlay.close()` removes the layer.
- **Why Hive draws and not the plugin.** The first plan was a `<canvas>` handed to the plugin's frame as an
  OffscreenCanvas (`transferControlToOffscreen` over its MessagePort). The transfer into the opaque-origin sandbox works
  in Chromium 152, but the frame's event loop stalls right after its first drawing is committed (its timers and messages
  never run again; tested 16 Nov 2026 in the Claude desktop browser pane, hidden and visible frames, timers and
  requestAnimationFrame). Drawing from a list of ops also lets Hive enforce the budgets above, which a canvas in the
  plugin's hands couldn't.

### activity:read: what happens, never what it says

`activity` events, to user plugins with the permission: `{kind: "sent"}` (I sent from the main message box),
`{kind: "message", here, forMe}` (someone else's, live; `here`: in the open channel; elsewhere only when it's for me: a
DM, a mention, a reply to me), `{kind: "typing", n}` (others typing in the open channel), `{kind: "compose", state:
"typing" | "cleared"}` (me, at most every 5 s), `{kind: "error"}` (a message of mine couldn't be sent), `idle` / `back` (no
input for 90 s, then the first input), `focus` / `blur` (the window), `channel` (the open channel changed), and
`{kind: "thinking", beat}`. No text, names, ids or channels.

**The thinking watch** (`hive.activity.watch({words})`, once per start): up to 40 words of letters (a letter followed by
`+` means "one or more": `h+m+` is hm, hmm, hmmm), matched as whole words in the main message box by Hive. The plugin
hears only the beats of Pip's thinking along (after Ivan's `thinking.js`): `start` (a word appeared), `stir` (still
pausing at 14, 38 and 80 s), `aha` (typing again after a 2 s pause), `nevermind` (3+ characters deleted within 7 s of
the aha), `stop`, `expire` (3 minutes alone), `reward` (sent while thinking, or the sent text had a word). The draft
never leaves Hive. What it can learn: that one of its (at most 40, fixed) words is in the box, and when you pause or
delete. That's why the words can't change while it runs.

**In the permission manager** (see "The permission manager"): both are user-only (`PL_USER_ONLY`, with `ai:generate`): never in a
server plugin's lists, shown as "never" there. Neither has "Only while its window is open" (an overlay has no window).
`ui:overlay` is harmless and never lights the privacy dot (the drawing is visible by itself); `activity:read` ("sees
some") is logged in Recent use and lights the dot only when Hive's thinking watch tells the plugin a beat about your
message box. A pick in an overlay plugin's menu counts as a click on its own thing for 10 s, so an overlay plugin may
ask for an optional permission (`permissions.request`) right after one, like after a click in its panel.

### What Pip makes of it (Hive's mapping of DeepSeek Harness)

| In DeepSeek Harness | In Hive |
|---|---|
| a session is running (the working lean) | someone else is typing in the channel you have open |
| a turn settled cleanly (the hop, "That landed") | a message from someone else landed in the open channel (at most one hop every 20 s) |
| a failed turn / `api-session/error` (puzzled) | a message of yours couldn't be sent |
| a prompt is waiting on you (curious) / you answered it | a message for you elsewhere (DM, mention, reply) / you sent one |
| the composer watch, the send echo | Hive's thinking watch (the beats above) and "sent" |
| turns finished, best streak (its memory) | messages landed, best streak of them |

Left out: approvals, plans and questions as kinds of prompt (Hive has none), the developer slot's session status. Pip's
own agenda (walks, naps, the toke, the raid, pokes, the antenna) is Ivan's, unchanged. Its preferences and memory are in
its plugin storage on this device (`hive-plugin-data-pip`), so a Hive reset or Remove forgets them.

## The Mini chat window (was "PiP companion")

Renamed on 16 Nov 2026 so nobody mixes it up with Pip; the id is still `pip-companion`, so installs keep working (1.1.1
only changes the name). Opens from the puzzle button in the channel header → the switch beside "Mini chat window", "Floating window".

- With **Document Picture-in-Picture** (Chrome and Edge 116+ on desktop) it is a real always-on-top window
  that stays over other apps. Elsewhere (Firefox, Safari, phones, embedded browsers) it is a floating
  panel inside Hive: drag it by its title bar, resize it from the corner.
- It shows the channel or DM you have open in Hive: the last 60 messages, live (new messages, edits,
  deletes, your own sends), names and times. It follows you when you switch channels, servers or DMs, and
  says "No channel open" on the friends page. Files show as "📎 2 files (open Hive to see)".
- The reply box posts in that channel, as you, after Hive's confirmation (in the floating window itself).
  It hides when you can't post there (permissions, timeout, announcement channel) or when sending isn't
  allowed for the plugin.
- Permissions: `messages:read:current`, `ui:pip` (required) and `messages:send` (optional since 1.1.0): set "Send
  messages as you" to Denied for a read-only companion (the reply box goes at once).
- Never shown: view-once messages, blocked people's messages, messages that disappeared, age-restricted
  channels you haven't clicked through, channels you can't see.

## Permissions

| Permission | What the plugin gets | Risk |
|---|---|---|
| `messages:read:current` | Messages, names and times of the channel or DM you have open, while it is open: `messages.list`, `channel.current`, the `channel`, `messages` and `message` events | reads |
| `messages:read:all` | Every new message in every server and DM, as it arrives (`message` events, no history). A server plugin: only its server's | careful |
| `messages:send` | `messages.send`: text in the open channel, as you, after a confirmation (unless turned off) | careful |
| `presence:read` | Names of the people online in the open server: `presence.online`, the `presence` event | reads |
| `ui:message` | Entries in the message menu; picking one gives the plugin that message | reads (what you pick) |
| `ui:note` | A small note under a message, drawn by Hive with the plugin's name, only on this device, gone on reload (`ui.note.*`, the `note` event): only under a message it got through its own message entry, or one of the open channel's it may read anyway. See "Translate and notes under messages" | none |
| `ui:composer` | Entries in the message box's 🧩 menu; picking one gives it the box's text, and for 30 s `composer.insert` may add text (you still press Send) | reads (what you pick) |
| `ui:command` | Its own `/commands` in the message box (`commands.*`); sending one gives it what you typed after the name, and it may answer once: a dice roll Hive makes and posts as you, or a notice only you see (see "Commands") | reads (what you type after its command), posts a dice roll you asked for |
| `ui:panel` | A floating panel inside Hive | none |
| `ui:pip` | An always-on-top picture-in-picture window (a panel where the browser has none) | none |
| `notifications` | Notices with its name on them; system notifications while Hive is in the background and allowed to notify | none |
| `storage` | Its own key/value storage on this device, 256 KB (a server plugin: per server) | none |
| `ui:banner` | One small bar above the open channel's messages (`ui.banner.*`, the `banner` event) and entries in the channel menu (`ui.addAction` where `"channel"`) | none |
| `ai:generate` | Your own AI provider through Hive (`ai.*`, the `ai.chunk` and `ai` events): Hive keeps the key and makes the request; see "AI for plugins". Never for server plugins | careful |
| `ui:overlay` | Its own pictures on top of the open channel's messages, drawn by Hive within budgets, clicks only on its own hit areas, its menu as Hive's menu (`ui.overlay.*`, the `overlay`, `overlay.tick`, `overlay.input`, `overlay.menu` events); see "Pip and overlay plugins". Never for server plugins | none |
| `activity:read` | What happens, never what it says: sent, a message here or for you, typing, composing, errors, idle, focus, the thinking beats (`activity.watch`, the `activity` event). Never for server plugins | reads (when, not what) |
| `voice:transcribe` | A Transcript button under voice messages; Hive writes them down with the browser's **on-device** speech recognition. The plugin gets neither audio nor text (`voice.status`, `voice.setup`, `voice.install`); see "Voice transcripts". Never for server plugins | reads (on this device; nothing to the plugin) |
| `voice:attach` | While you record, the same recognizer writes down what you say; you see and can correct or remove it, then it goes with the voice message, encrypted. The plugin never sees it. Never for server plugins | reads (on this device; nothing to the plugin) |

What no plugin ever gets, whatever it is allowed: see "Never available to plugins" below.

### Required and optional permissions (since 16 Nov 2026)

Plugin permissions work like app permissions on an Android phone: some a plugin can't work without, others it asks for
when it needs them, and you can change them at any time.

- **Required** (`permissions` in the manifest, as always): what the plugin can't work without. You accept them when you
  add it (to say no, Cancel), and they stay on while the plugin is on. On its page and in the permission manager a required
  one is a switch that is on; turning it off says "*name* needs this" and offers to turn the plugin off instead. A manifest
  from before (no `optionalPermissions`) has only required permissions, so old plugins behave exactly as before.
- **Optional** (`optionalPermissions`, new): the plugin works without them and must cope with "no". Each one is yours
  to set: **Allowed**, **Only while its window is open**, **Ask every time** or **Denied**.
- **Reasons** (`reasons`, new, optional): one line per permission saying why the plugin wants it ("Reads the open channel
  to summarize it"). Shown as plain text in the review, the gallery, the permission manager and Hive's question. They are
  the plugin's own words (untrusted), and covered by its fingerprint.

| State | What the plugin gets | Like Android's |
|---|---|---|
| Allowed | the permission, whenever it is running | Allow / Allow all the time |
| Only while its window is open | the permission only while its panel or floating window is open; the moment the last one closes, calls are refused again (all its frames, background too). Only for what it reads or does as you (read the channel, read everything, see who's online, send, use your AI key) | Allow only while using the app |
| Ask every time | nothing, until it asks with `permissions.request` and you say yes in Hive's question: **Allow this time** (until the plugin stops: a reload, turning it off, Restart all) or, with **Remember my answer** ticked, **Always allow** (it becomes Allowed). No is **Not now** | Ask every time / Only this time |
| Denied | nothing, and no questions | Don't allow |
| Required | on while the plugin is on; off = the plugin off | (an app's install-time permissions) |

Defaults when you turn a plugin on: optional permissions that read or act as you (and careful ones) start at **Ask
every time**, the harmless ones (menu entries, a panel...) at **Allowed**; for plugins from outside Hive everything
that isn't harmless starts at Ask every time. The review shows each one with its state, so you can change it there.

### Hive's question (runtime requests)

```js
// in a click handler of the plugin's own panel (or right after one of its menu entries, bar or command)
const st = await hive.permissions.query("messages:read:current"); // "granted" | "prompt" | "denied"
if (st === "prompt") {
  const ok = await hive.permissions.request("messages:read:current", { reason: "To summarize what you missed" });
  if (ok !== "granted") return showWhyNot(); // "denied": work without it
}
const msgs = await hive.messages.list({ unread: true });
```

- `permissions.query(name)` → `"granted"`, `"prompt"` (it may ask) or `"denied"` (Denied, not declared, not allowed by
  the server, or Only while its window is open and none is).
- `permissions.request(name, {reason?})` → `"granted"` or `"denied"`. Hive draws the question itself, in the plugin's
  window when the request came from there, else as a dialog: the plugin's icon, "Allow *AI helper* to read the messages in
  #general?", where the plugin comes from, the manifest's reason and the plugin's `reason` (≤ 200 characters) as text in
  quotes under "*AI helper* says", what the permission means, a tick **Remember my answer** (off to begin with), and two
  buttons of the same weight: **Not now** and **Allow this time**, with the tick **Never** and **Always allow**. They wait
  0.7 s (like the send question) and none has the focus, so a plugin can't time your click or key.
- **No spam:** only right after a click of yours in the plugin's own things: its panel or window (the click must be in
  that frame), or within 30 s of picking its menu entry, its pinned button or its bar's button (`needs_click` otherwise).
  One question at a time on the whole page (`busy`), at most one every 5 s and 10 an hour per plugin (`rate_limited`).
- **A no counts:** the second one (or one with **Remember my answer** ticked) makes it **Denied**, and later requests
  answer `"denied"` without asking until you change it in Settings. After the first no the question says so, and its button
  reads **Never**. Closing the question (Escape, ✕) answers `"denied"` and counts nothing.
- **A call that needs an optional permission it doesn't hold** fails with the error code **`permission`** (new) and
  `e.permission` (which one) and `e.state` (`"prompt"`: it may ask; `"denied"`: it may not), so the plugin can ask or
  explain. Calls that need a required permission it doesn't hold, or one it never declared, still fail with `denied`, as
  before.
- **Live changes:** when what it holds changes while it runs (an answer, Only while open starting or ending, a change in
  Settings), each of its frames gets the event **`permissions`** `{granted: [...]}`, and `hive.permissions` /
  `hive.has()` follow. Taking away one of its `ui:` permissions (menu entries, commands, the bar) in Settings restarts
  it, as before.

### The permission manager

**Settings → Plugins → Permissions** (also **Permissions…** behind the ⋯ of each plugin's row there, open on that plugin,
and in the privacy dot's menu) is one window, "Plugin permissions", with four tabs. The same rows stand on each plugin's
own page.

- **Plugins**: every plugin of yours and every server plugin of your servers, with what it holds in a line ("8 allowed · 1
  asks you first"); unfolded, each permission with its icon, its name in plain words, "careful" when it is, the plugin's
  reason in quotes, **Required** / **Required here**, your setting, "Used 3m ago", and how many times you said no.
- **Permissions** (Android's "Permission manager"): e.g. "Read the channel you have open" → what it means, and each plugin
  that asks for it, with its state and the same control.
- **Recent use**: per plugin, its last 50 uses of sensitive permissions (reading messages, seeing who's online, sending
  as you, your AI key, a floating window): which permission, when, and where (`#channel · Server`, or just "a direct
  message"); never any message content. On this device only (`hive-plugin-use`), at most one entry per permission every
  15 s, Clear per plugin, wiped with the plugin, when you leave a server (its server plugins' entries) and on a reset.
- **Never**: what no plugin can get (below).

**The privacy dot**: while a plugin is reading messages, seeing who's online, sending, using your AI key (also while a
request runs), has a floating window open, or (`activity:read`) has just been told a thinking beat from Hive's watch of
your message box (in the last 15 s; the other activity events are timing only and don't light it, and drawing on the
chat, `ui:overlay`, never does: Pip being visible is its own indicator), a small chip with a dot and its name shows in the
channel header, in front of the buttons (like a phone's camera / microphone dot). With little room it is only the dot; it
never goes into the ⋯, whatever the person chose for the buttons (`ui/top-bar.js`). Click it: which plugin is doing what,
with **Stop** (it stops for this session; "Start it again" on its page) and the permission manager.

### Server plugins

- **The admins' grant is the ceiling.** Server settings → Plugins lists required and optional permissions; what the
  admins don't tick, no member's Hive gives it (shown to members as "Not allowed by the server"; a request answers
  `"denied"` without a question).
- **Required here**: a switch with which an admin makes an optional permission the plugin declares (and the server
  allows) required there. The signed `server-plugin` event carries it as `req: [...]` (a subset of `perms`; anything else in it
  is dropped, never the event). An older Hive ignores `req`.
- **Members** can't turn off required ones (the plugin's, or required here) other than by turning the whole plugin off
  for themselves (as before). Optional ones are theirs (Allowed by default: the admins chose them). **Careful** ones
  (read everything, send as you) always need each member's own OK, required or not, as before: Ask every time until they
  allow it (on the plugin's page in "Plugins in this server", in the permission manager, or in Hive's question).
- A server plugin's question says "(server plugin)"; the answers are stored in my choices for that server
  (`hive-plugin-srv`), wiped when I leave it.

### Never available to plugins

Not permissions, so never a switch: no plugin can get them, whatever you, an admin or the plugin ask.

- Your keys and secrets: the identity's private keys, server keys and secrets, invite links, write and manage tokens.
- Your account: the session token, the vault key, password and recovery code.
- Raw data: database rows, server and room ids (plugins get salted ids), other plugins' data, Hive's page (DOM), its
  storage and cookies.
- The network: a plugin frame can't download or upload anything (AI requests go through Hive, the key stays in Hive).
- For server plugins: other servers, DMs, Home, the account; your AI key (`ai:generate`), drawing on top of the chat
  (`ui:overlay`) and what you do in Hive (`activity:read`): never given to one.

### Older Hives and new manifests

A Hive from before 16 Nov 2026 reads only `permissions`. It ignores `optionalPermissions` and `reasons` (`plManifest`
keeps only the fields it knows, and the plugin list's `permissions` holds only the required ones), so it **never grants
an optional permission, silently or otherwise**: the plugin just runs without it, there is no `permissions.request`
(`unknown_method`), and a call needing it fails with `denied`. Plugins must cope with that (the ones hosted with Hive do:
the AI helper's Catch up then says where to allow it, the Mini chat window is read-only, Dice has no Count words). Fingerprints
of manifests without optional permissions or reasons are unchanged; one with them hashes differently in an older Hive
(it doesn't see those fields), which there shows as an update to the same version and installs itself.

### What changed for the plugins hosted with Hive (hive-plugins)

| Plugin | Version | Optional now | Without it |
|---|---|---|---|
| AI helper | 1.1.0 | `messages:read:current` | the prompt-only draft works; Catch up and "Include the last N messages" ask first |
| Dice and word count | 1.2.0 | `ui:message` | the dice work; no Count words (the entry comes back when allowed) |
| Mini chat window (was PiP companion) | 1.1.0 (1.1.1: the new name) | `messages:send` | a read-only window |
| Pip | 1.0.0 | none (`ui:overlay`, `activity:read`, `storage` required) | (see below) |

Pip keeps `activity:read` required on purpose: Pip without it would walk and nap but never react to the chat, and an
optional permission starts as "Ask every time", so turning Pip on would mean a question after a click on it before it
does what its card says. Its review lists all three, and once it is added it works at once (no question, no pop-up).

Existing installs keep what they had: what was granted is Allowed (so an AI helper that could read keeps reading), and a
required permission that was unticked before (an old Mini chat window without send, say) stays off.


Ids a plugin sees (channels, authors) are salted per plugin: stable for that plugin, useless anywhere
else, and never a database id. Message ids are the row ids (already visible to anyone with the public key).

## Writing a plugin

A plugin is a manifest and one script.

```json
{
  "id": "hello-counter",
  "name": "Hello counter",
  "version": "1.0.0",
  "api": 1,
  "description": "Counts the messages arriving in the channel you have open.",
  "author": "You",
  "permissions": ["ui:panel", "storage"],
  "optionalPermissions": ["messages:read:current"],
  "reasons": { "messages:read:current": "Counts the messages arriving in the channel you have open" },
  "entry": "plugin.js"
}
```

- `id`: 2-40 characters, `a-z 0-9 -`. The built-in ids can't be used.
- `version`: `1.2.3`. `api`: the plugin API version it was written for (this Hive: `1`).
- `permissions`: the ones it can't work without (required). Unknown ones (from a newer Hive) are listed and ignored.
- `optionalPermissions` (since 16 Nov 2026): the ones it works without and asks for at run time
  (`hive.permissions.request`). A Hive from before ignores them (never grants them). See "Required and optional permissions".
- `reasons` (optional): `{"messages:read:current": "Reads the open channel to count its messages"}`, at most 200 characters
  each, only for permissions it declares; shown as text.
- `entry`: a relative path to the script, next to the manifest (no `..`, same site).

The script (a shorter `examples/hello/plugin.js` in the hive-plugins repo):

```js
(() => {
  if (hive.surface !== "panel") return; // this plugin only does something in its panel
  const h = document.createElement("h2"), p = document.createElement("p");
  document.body.append(h, p);
  let total = 0;
  const draw = (ch) => {
    h.textContent = ch ? `Hello from ${ch.title}` : "Open a channel in Hive";
    p.textContent = `${total} new messages seen while this panel was open`;
  };
  hive.storage.get("total").then((v) => { total = Number(v) || 0; return hive.channel.current(); }).then(draw);
  hive.on("channel", draw);
  hive.on("message", ({ channel }) => { total++; hive.storage.set("total", total); draw(channel); });
})();
```

The script runs once per **surface**, each in its own frame: `background` (a hidden frame, always while the
plugin is on: register menu entries here), `panel`, and `pip` (the floating window, or its in-page stand-in).
`hive.surface` says which. Use `textContent`, not `innerHTML`, for anything that came from messages: the
plugin's own frame is the plugin's problem, but it's good manners.

### Installing it

- **From a link**: host `manifest.json` and the script over https and paste the manifest's link. Hive's
  security policy only lets it download from its own site and `cdn.jsdelivr.net`, so publish on GitHub or npm
  and use a jsDelivr link, for example `https://cdn.jsdelivr.net/gh/<user>/<repo>@<tag>/manifest.json`.
  Pin a tag or commit: Hive pins the code it downloaded anyway, and only updates on **Check** (its page, "About it").
- **From a file**: one JSON bundle, `{"manifest": {...}, "code": "...the script as a string..."}`, up to 512 KB
  of code. For example:
  `node -e "const fs=require('fs');console.log(JSON.stringify({manifest:JSON.parse(fs.readFileSync('manifest.json')),code:fs.readFileSync('plugin.js','utf8')}))" > hello.hiveplugin.json`

### The API (version 1)

`window.hive` (set up by the runtime in `plugins/sandbox.txt` before the plugin's code runs):

| | |
|---|---|
| `hive.api` | `1` |
| `hive.surface` | `"background"`, `"panel"` or `"pip"` |
| `hive.plugin` | `{id, name, version, scope}` (`scope`: `"user"` or `"server"`) |
| `hive.permissions`, `hive.has(p)` | what it holds right now (may be less than asked; follows the `permissions` event). Since 16 Nov 2026 also `hive.permissions.query(p)` and `hive.permissions.request(p, {reason})` (see "Hive's question") |
| `hive.theme` | Hive's colours; also CSS variables `--hive-bg`, `--hive-panel`, `--hive-text`, `--hive-muted`, `--hive-line`, `--hive-accent`, `--hive-on-accent`, `--hive-hover`, `--hive-ok`, `--hive-bad`, `--hive-link`, `--hive-code` |
| `hive.on(event, fn)`, `hive.off(event, fn)` | events, below |
| `hive.call(method, args)` | any method by name; the helpers below wrap it |

Every method returns a promise. Failures reject with an `Error` whose `code` is one of: `denied` (permission
not granted), `unknown_method`, `bad_args`, `bad_message`, `too_big` (over 64 KB), `rate_limited`,
`wrong_surface`, `needs_click`, `no_channel`, `cant_send`, `slowmode`, `too_long`, `empty`, `busy`, `cancelled`,
`no_name`, `too_many`, `quota`, `failed`, `taken` (a command name Hive or another plugin has), `expired` (a command
answer without a valid, unused token from the last 15 s), and since 16 Nov 2026 `not_found`, `no_key`, `ai_off`, `moved`
(the person switched conversations), `ai_failed`, and `permission` (an optional permission it doesn't hold now; the Error
also has `permission` (which one) and `state` (`"prompt"` or `"denied"`), see "Hive's question"). Where Hive has a plain sentence for it (the AI's errors, why the AI
is off here) the Error's `message` is that sentence; otherwise it is the code, as before.

| Helper (method) | Permission | Returns |
|---|---|---|
| `hive.channel.current()` (`channel.current`) | read:current or read:all | `Channel` or `null` |
| `hive.messages.list({limit, unread})` (`messages.list`, limit 1-200 (100 before 16 Nov 2026), default 50; `unread: true`: only what came in since you last read the channel, not yours, as the red "new" line) | read:current | `Message[]`, oldest first |
| `hive.messages.jump(id)` (`messages.jump`, an id from the open channel) | read:current | `true`; `not_found` |
| `hive.channel.markRead()` (`channel.markRead`, only right after a click: its panel, bar, entries) | read:current | `true`; `needs_click` |
| `hive.messages.send({text, replyTo?})` (`messages.send`) | send | `{ok: true}` once Hive has queued it |
| `hive.presence.online()` (`presence.online`) | presence:read | names |
| `hive.ui.addAction({id, where, label, icon?, pin?, ai?})` (`ui.addAction`, `where`: `"message"`, `"composer"` or `"channel"` (the channel menu; picking it opens that channel first), at most 8; `pin: true` (composer only, one per plugin): its own button in the message box instead of an entry in the 🧩 menu; `icon` is taken but not shown any more (23 Dec 2026): everything a plugin adds has the plugin's own icon; `ai: true` (message only, since 16 Nov 2026): an entry that sends the message to the AI, offered only where the plugin may use the AI for it, see "Translate and notes under messages") | ui:message / ui:composer / ui:banner | `true` |
| `hive.ui.removeAction(id)` (`ui.removeAction`) | | `true` |
| `hive.composer.insert(text)` (`composer.insert`, up to 10,000 characters; within 30 s of a click on its entry or pinned button, of sending one of its /commands (into that box: the thread's too), of a click on its bar's button, or right after a click in its own panel / window; refused (`no_channel`) once that box writes to another conversation. An `ai.generate` started in such a window keeps it open until 30 s after its answer) | ui:composer | `true` |
| `hive.commands.register({name, description?, args?})` (`commands.register`, background only, at most 5, 20 calls a minute; again with the same name replaces it) | ui:command | `true` |
| `hive.commands.unregister(name)` (`commands.unregister`) | ui:command | whether it had it |
| `hive.commands.reply({token, dice} \| {token, notice} \| {token, done: true})` (`commands.reply`, background only, once per command, within 15 s; `done`: handled, nothing to show) | ui:command | dice: `{spec, rolls, mod, total}`; notice / done: `true` |
| `hive.ui.toast(text)` (`ui.toast`, ≤ 200 chars, one per 1.5 s) | | `true` |
| `hive.notify({title, body?})` (`notify`, one per 3 s) | notifications | `"toast"` or `"system"` |
| `hive.ui.pip.open({width?, height?})` / `.close()` (`ui.pip.*`, open only right after a click) | ui:pip | `{mode: "pip" \| "panel"}` |
| `hive.ui.panel.open()` / `.close()` (`ui.panel.*`) | ui:panel | `{mode: "panel"}` |
| `hive.ui.close()` (`ui.close`, from a panel or pip surface: closes itself) | | `true` |
| `hive.ui.post(data, to?)` (`ui.post`, `to`: `"background"`, `"panel"`, `"pip"`, else all its other frames) | | how many frames got it (the `post` event `{from, data}`) |
| `hive.ui.banner.show({text, button?, icon?})` / `.hide()` (`ui.banner.*`, text ≤ 160, one bar per plugin, for the open channel only; `icon`: an emoji before the text, shown as an emoji, never as one of Hive's own icons) | ui:banner | `true` |
| `hive.ui.note.show({id, text?, title?, close?})` / `.hide(id)` (`ui.note.*`, since 16 Nov 2026: a note under message `id`, text ≤ 4,000, title ≤ 80, `close` the label of its link (default "Hide"), ≤ 24; the same id again replaces it; refused `not_found` for a message it wasn't handed and can't read, `empty` without text and title) | ui:note | `true` / whether it had one |
| `hive.ai.status()` (`ai.status`) | ai:generate | `{key, provider, model, allowed, why, busy}` (never the key itself) |
| `hive.ai.generate({system?, prompt \| messages, maxTokens?, job?, onText?})` (`ai.generate`; see "AI for plugins") | ai:generate | `{text, provider, model}` |
| `hive.ai.stop(job?)` (`ai.stop`) / `hive.ai.settings()` (`ai.settings`: Settings → AI keys, only right after a click) | ai:generate | `true` / `false` |
| `hive.ui.overlay.open()` / `.close()` (`ui.overlay.*`, background only) | ui:overlay | the `overlay` state / `true` |
| `hive.ui.overlay.sheet(id, png)` (`ui.overlay.sheet`: a PNG data URL ≤ 64 KB, ≤ 4096 px a side, 48 sheets; the same id replaces it) | ui:overlay | `{w, h}` |
| `hive.ui.overlay.draw(ops?, hit?)` (`ui.overlay.draw`, only as the answer to an `overlay.tick`) | ui:overlay | `true` |
| `hive.ui.overlay.menu(items)` (`ui.overlay.menu`, within 1.5 s of its right-click) / `.set({label?, say?, hide?})` | ui:overlay | `true` |
| `hive.activity.watch({words?})` (`activity.watch`, once per start) | activity:read | `true` |
| `hive.call("game.start", {game, title, seats, setup?, token?})`, `hive.call("game.move", {data, status?})`, `hive.call("game.current")`: see "Games" | game:play | `true` (`false`: not sent yet) / `true` / the game or `null` |
| `hive.storage.get/set/remove(key[, value])`, `hive.storage.keys()` (`storage.*`, keys `[A-Za-z0-9_.:-]{1,64}`, JSON values, 256 KB in all) | storage | value / `true` / keys |
| `hive.permissions.query(name)` (`permissions.query`) | | `"granted"` / `"prompt"` / `"denied"` |
| `hive.permissions.request(name, {reason?})` (`permissions.request`, only right after a click in its own things, one at a time, one every 5 s, 10 an hour) | | `"granted"` / `"denied"`; `needs_click`, `busy`, `rate_limited` |
| `hive.log(...)` (`log`) | | prints `[plugin <id>]` in Hive's console |

`Channel`: `{id, name, title, server, kind: "channel" | "dm" | "group", canSend, plain}` (`title` is `#name`
or the DM's name; `plain`: a not-encrypted Claude channel).
`Message`: `{id, at, text, edited, reply, files, pending, thread, author: {id, name, me}}` (`files`: how many;
`reply`: the id of the message it answers; `pending`: still sending).

| Event | Permission | Data |
|---|---|---|
| `channel` | read:current or read:all | `Channel` or `null`: the open channel changed |
| `messages` | read:current | `{}`: something in the open channel changed (new, edited, deleted, sent): list again |
| `message` | read:current (open channel) / read:all (any) | `{channel, message}`: a new message arrived |
| `presence` | presence:read | `{online: [names]}` |
| `action` | (the entry's) | `{id, where, message?, composer?: {text}}`: the person picked one of its entries (background surface only) |
| `command` | ui:command | `{name, args, token}`: the person sent `/name args` (background surface only; only the plugin that owns the command) |
| `surface` | | `{pip, panel, pipMode}`: its windows opened or closed |
| `post` | | `{from, data}`: another of its own frames sent `ui.post` |
| `banner` | ui:banner | `{action: "button" \| "close"}`: the person clicked its bar's button or ✕ (background only) |
| `note` | ui:note | `{id, action: "close"}`: the person clicked the link of its note under message `id` (background only) |
| `ai.chunk` | ai:generate | `{job, text}`: the answer so far (to the frame that asked; at most every 80 ms, the last one is the whole text) |
| `ai` | ai:generate | `ai.status()`'s result: the key or model changed in Settings → AI keys, or the AI may now be used in the open channel, or no longer (`allowed`; only once the plugin has asked `ai.status()`) |
| `overlay` | ui:overlay | `{shown, why, w, h, dpr, floor, dark, theme, reducedMotion}`: its layer changed |
| `overlay.tick` | ui:overlay | `{t, n}`: Hive wants a frame (answer with `ui.overlay.draw`) |
| `overlay.input` | ui:overlay | `{type, target, x, y, button, buttons, shift, pointer, id?, key?}`: on one of its hit areas |
| `overlay.menu` | ui:overlay | `{id}`: the person picked one of its menu items |
| `activity` | activity:read | `{kind, ...}`: see "activity:read" |
| `game` | game:play | the game it has open, whole, or `null`: opened from its card, or something happened in it |
| `permissions` | | `{granted: [...]}`: what it holds changed while it runs (an answer to Hive's question, its window opened or closed for "only while open", a change in Settings) |

### Commands (`ui:command`, API 1, added 9 Nov 2026)

A plugin adds `/commands` from its background frame. They show in the message box's command list in a group with the
plugin's name and picture, and get the same argument hints and checks as Hive's own (Tab completion, values to pick,
what's wrong in red before sending; the plugin's name stands behind the description).

```js
hive.commands.register({
  name: "roll",                       // a-z then a-z 0-9, 2-16 characters
  description: "Roll dice for everyone to see",
  args: [{ name: "dice", type: "dice", options: ["d20", "2d6", "2d6+3"] }],
});
hive.on("command", (c) => {           // {name, args: "what was typed after the name", token}
  hive.commands.reply({ token: c.token, dice: c.args.trim() || "d20" })
    .catch(() => hive.commands.reply({ token: c.token, notice: "Try d20, 2d6 or 2d6+3" }));
});
```

- **Arguments**: at most 4, each `{name, type?, options?, required?, rest?, min?, max?}`. `type`: `"text"` (anything;
  `options` are suggestions), `"choice"` (must be one of `options`), `"dice"` (Hive checks it: `d20`, `2d6+3`...),
  `"number"` (a whole number, `min`/`max`). `options`: up to 24, no spaces. `rest: true` (text, last only) takes the
  rest of the line. No regular expressions or code: Hive does every check itself. Anything else is `bad_args`.
- **Names**: never a built-in command (`clear`, `me`, `issue`, ... and a few kept for later such as `help`), never
  one another running plugin already has (`taken`). Built-in names always win, also over a later Hive's new
  commands. At most 5 per plugin (`too_many`), 20 `commands.register` calls a minute (`rate_limited`), on top of the
  usual 40 calls a second.
- **Where**: a user plugin's commands in every message box (channel and thread panel); a server plugin's only while its
  server is open (and only for its own server's threads), gone the moment the server turns it off, you turn it off
  for yourself or you switch servers. A server plugin's command wins over a user plugin's with the same name.
- **Sending one**: the text is not posted. The plugin's background frame gets `command` with a one-time `token`, and
  may answer **once**, within 15 s, with `commands.reply`:
  - `{token, dice: "2d6+3"}`: **Hive** rolls (crypto RNG) and posts one dice message as you, in the channel or thread
    where you typed the command (as a reply when you were replying), after the same checks as a message you send
    (still there, still allowed to post, slowmode). No "Send?" question: you just sent the command, the plugin
    can't choose the numbers or add any text, and a question would show the result first and let you cancel and roll
    again. Returns `{spec, rolls, mod, total}`.
  - `{token, notice}`: a notice only you see ("🧩 Dice: ..."), as text.
  - A refused answer (`bad_args`...) doesn't use the token up, so the plugin can still answer with a notice; a
    second answer after one that went through is `expired`. No answer in 4 s: Hive says "Dice didn't answer /roll".
  - Plain text messages still go through `messages.send` (permission, question and limits as always).
- **When the plugin isn't there** (plugins hosted with Hive list their commands in `PLUGIN_BUILTIN_REG`, `cmds`):
  typing `/roll` where Dice isn't running with `ui:command` still lists it, greyed, with one line saying why and a
  button that fixes it: **Add it** (or **Turn on** when yours is off; for admins also **For everyone**, which opens it in
  Browse plugins), "ask an admin", "an admin needs to allow Add slash commands" (admins get **Allow**), "you turned it off
  for this server", "was stopped" (**Start again**) or "still starting". Sending it then posts nothing: the text stays and a notice
  says the same, like a wrong argument. No formatting preview for commands (`/ro` being typed included).
- **New permissions in an update** of a plugin hosted with Hive (`since` in `PLUGIN_BUILTIN_REG`, e.g. Dice 1.1.0's
  `ui:command`): the code always comes fresh from Hive's site, but a new permission is never given silently. A user
  plugin asks once ("Dice 1.1.0 can now add slash commands (/roll). Allow it?", `rec.asked`); a server plugin asks
  each admin once per device (`hive-plugin-srv` … `asked`) and shows "Could do more" beside it in Server settings → Plugins,
  with **Allow** on its page there; members read on its page that the server doesn't allow that yet.

### AI for plugins (`ai:generate`, API 1, added 16 Nov 2026)

The AI that used to be in Hive (the ✨ button, `/ai`, Catch up) is the **AI helper** plugin now (hive-plugins `ai-helper/`);
Hive keeps only the provider service: the person's own key (Settings → **AI keys**, `hive-ai` in this browser only, never
synced), the provider and model, the request, and these rules, all checked by Hive on every call:

- **The key never enters a sandbox.** No method or event carries it; errors are Hive's own sentences; Hive makes the
  request (`api.anthropic.com`, `api.openai.com`, `openrouter.ai`, which a plugin frame can't reach anyway).
- **Only with a key** (`no_key`, plus a notice with a Settings button), **only for user plugins** (a server plugin never gets
  `ai:generate`, whatever the server and the member allow).
- **Only where the plugin's channel allows it:** the open channel (or the thread its /command came from); its
  `aiHelper` switch must be on (Channel settings → AI; DMs: the ⋯ menu) and it must not be user only (`ai_off`, with the
  reason). Hive checks the place, not what the plugin says, and stops the request (`moved`) when the person switches away.
- **Limits:** one request at a time per plugin (`busy`), 6 a minute and 60 an hour (`rate_limited`), `system` ≤ 8,000 and
  everything together ≤ 48,000 characters (`too_big`), `maxTokens` 16-8000 (default 4000), `messages` ≤ 40 turns of
  `{role: "user" | "assistant", content}` starting with `user`.
- **What it may send:** what the person types for it, and messages it may read (`messages:read:current`, which the person
  allowed in the review). For a plugin holding `ai:generate`, Hive's message API also leaves out disappearing messages and
  messages not posted yet, on top of what every plugin never gets (view-once, blocked people's, folded bot, not-yet-due
  scheduled, deleted).
- **The answer is untrusted text:** it comes back to the plugin; it reaches Hive's UI only through `composer.insert`'s rules
  (as text, after a click or the plugin's /command, never sent by itself).
- Streaming: `hive.ai.generate({..., onText})` (the runtime turns the `ai.chunk` events into `onText(textSoFar)`).

```js
const st = await hive.ai.status();               // {key, provider, model, allowed, why, busy}
if (st.allowed && st.key) {
  const { text } = await hive.ai.generate({ system: "Answer in one line.", prompt: "Say hi", onText: (t) => (out.textContent = t) });
}
```

### Translate and notes under messages (`ui:note`, `ai: true` entries, API 1, added 16 Nov 2026)

The AI helper's **Translate** (1.2.0) is built from two small host pieces, so the AI never sees a message the person
didn't pick, and Hive, not the plugin, decides where it may be offered:

- **A message entry with `ai: true`** (`ui.addAction({id, where: "message", label, ai: true})`, needs `ui:message`). Hive lists it
  only for a plugin that holds `ai:generate`, and only enabled where the AI may be used for that message: the channel's
  AI helper switch is on (threads follow their channel; DMs: the ⋯ menu), it isn't user only, and the message is one a
  plugin holding `ai:generate` may see (no disappearing, unsent, view-once, blocked people's, folded bot or not-yet-due
  messages; it has text). Elsewhere it is greyed out with the reason as its tooltip, and a click only shows that reason:
  the plugin gets nothing. A click where it is allowed sends the plugin the usual `action` event with that one message
  (`{id, where: "message", message}`), counts as a click on its own thing for 10 s (`plGesture`), and lets the plugin put a
  note under that message. The plugin then calls `ai.generate` as always (Hive checks the place again).
- **A note under a message** (`ui.note.show({id, text, title, close})`, needs `ui:note`). Hive draws it under the message
  text: the text (as text, `dir="auto"`, no HTML, no control or bidi override characters), then a small line "<title> ·
  <plugin name> · <close link>", with a tooltip saying only you see it. It lives in this tab's memory only (`PL.notes`,
  at most 300 messages): never posted, never stored, gone on reload, gone when the plugin stops, dropped when the message
  is edited. Clicking the link removes it and sends the plugin `note {id, action: "close"}`. A plugin may only put one
  under a message it got through its own message entry in this run (Hive remembers the last 200), or under one of the
  open channel's messages it may read anyway (`messages:read:current` / `read:all`). The original message is never hidden
  or changed: a plugin can add a marked note, never replace what someone wrote.
- An older Hive refuses `ai: true` (`bad_args`) and has no `ui.note` (`unknown_method`), and ignores `ui:note` in a manifest
  (listed as not supported), so a plugin built on them simply has no entry there.
- Demo mode only: Settings → AI keys has a provider "Demo (fake answers, nothing sent)" with no key, which streams a
  marked fake answer from the browser itself (`aiFake`), so the AI helper can be clicked through without a key.

### Voice transcripts (`voice:transcribe`, `voice:attach`, API 1, added 16 Nov 2026)

The **Voice transcripts** plugin (hive-plugins `voice-transcripts/`) turns this on; Hive does all of it (app.js, "voice
message transcripts"), so the plugin never gets audio or text:

- **Engine: the browser's own speech recognition, on the device only.** The Web Speech API with `processLocally = true`
  (Chrome 139 or newer on a computer). Hive never starts a recognizer without `processLocally` (Chrome's default sends the
  audio to Google), never on a browser that lacks it or ignores the audio track it is given, and only after
  `SpeechRecognition.available()` says the language pack is there. If it isn't, Hive asks ("Download the speech pack for
  English?") and the browser downloads it itself, once. Nothing goes to Hive's site, the database or an AI provider, so
  the channel's AI switch doesn't apply. (An engine that sends audio away would have to obey that switch and say so in
  its permission's reason; none exists.)
- **Transcript button** (`voice:transcribe`): under every voice message while the plugin runs. A click decrypts the clip and
  plays it **silently** into the recognizer (Web Audio into a MediaStream track, never to the speakers) at normal speed:
  a minute of audio takes about a minute, with progress and Stop. The text stays in that tab's memory, is never stored or
  sent, and goes when the plugin is turned off. One at a time.
- **Sending a transcript** (`voice:attach`, optional, Ask every time by default): while recording, the recognizer listens to
  the recording's microphone track. The preview shows the text above the message box (correct it, or × to send none);
  Send puts it in the voice field: `voice: {d, w, tx}`, `tx` text of at most 4,000 characters, encrypted with the message.
  `cleanVoice` keeps `tx` only as clean text; older Hives drop it.
- **A transcript sent with a message shows for everyone**, collapsed ("Transcript"), plugin or not: it is part of the message.
- **Methods:** `voice.status()` → `{engine: "on-device" | null, lang, pack: "available" | "downloadable" | "downloading" |
  "unavailable" | null, why, transcribe, attach, attachState}`; `voice.setup({lang})` (a BCP 47 tag like `nl-NL`, `""` for
  the browser's language; kept for that run, so the plugin sets it again at start); `voice.install()` (only right after a
  click in the plugin's own panel or entry; Hive asks before the browser downloads). Runtime: `hive.voice.status/setup/install`.
- **Privacy dot / recent use:** "transcribing a voice message on this device", "writing down your voice message on this device".
- Tests: `plugins/tests/voicetx.js` (`runVoiceTx()` in a demo tab; it replaces the microphone with a generated tone and the
  recognizer with a fake one, so it checks Hive's side, not real recognition).

### Dice messages

`commands.reply({dice})` posts `{k: "msg", t: "🎲 2d6+3 → 4 + 6 + 3 = 13", dice: {spec: "2d6+3", sides: 6, rolls: [4, 6],
mod: 3, total: 13}}`, sealed and signed like every message. `t` is the plain-text version for older Hives and the MCP
(`hive_read` adds `dice`). Every app checks `dice` before drawing it (`cleanDice`: the spec parses, there are as many
rolls as dice, each fits the die, the total adds up) and otherwise shows the text. Specs: 1-20 dice of 4, 6, 8, 10,
12, 20 or 100 sides, a bonus of ±999 at most. A dice message can't be edited. A new one tumbles for about a second
on each device that sees it arrive (not when loading history), and not at all with reduced motion.

### Games (`game:play`, API 1, added 22 Dec 2026)

A plugin can put a game in the chat and play it with the people there. Hive keeps who takes part and every move, in order,
signed and encrypted like messages; the plugin has the rules and works out the board from the moves.

- `game.start({game, title, seats, setup, token})` posts Hive's own game card as the person: `game` is a name of 2-16
  letters and digits (best the /command that starts it: Hive uses it to say which plugin is missing), `title` at most 80 characters,
  `seats` 1-8 (the starter has the first) or 0 (everyone plays), `setup` at most 6,000 characters of the plugin's own,
  `token` a command's (then it's posted where the command was typed). Only right after a click or a command, one per 3 s,
  with the checks of any message.
- The card's button (Join, Open the game, Watch, Play) gives the person a seat when one is free, opens the plugin's panel
  and makes that game its open one: `game.current()` and the `game` event have `{id, game, title, setup, seats, players: [{id, name,
  me}], seat (mine, or -1), starter: {id, me}, canPlay, moves: [{by, name, me, seat, at, data}]}`.
- `game.move({data, status})` posts a move in the open game (`data` at most 300 characters), only right after a click in
  the panel. `status` (80 characters) is shown on the card as text.
- **Check every move yourself**: a changed app can send anything. Skip what the rules don't allow, the same way for
  everyone, and all apps show the same board. Hive drops moves from people without a seat, and from anyone who may not
  write there.
- A plugin sees only the game that is open, never the messages around it.

### Versions

`api` is the contract. Within API 1, Hive only **adds**: new methods, new events, new optional arguments,
new fields in results, new permissions. Nothing existing changes meaning, so old plugins keep working.
A breaking change would be API 2: Hive would list `PLUGIN_APIS = [1, 2]` and serve API 1 plugins the old
way for as long as it can. A plugin can feature-test with `hive.call("x").catch(e => e.code === "unknown_method")`.

### Adding an extension point (for Hive's own code)

1. A method: one entry in `PLUGIN_RPC` (`perm`, `args` shape, optional `surface`, `run(r, fr, args)`).
   The dispatcher already does the size, shape, permission and rate checks; throw `plErr("code")` to fail.
2. An event: call `plEmit(name, (r) => payload-or-undefined)` from a one-line hook in the app; return
   `undefined` for plugins that may not have it.
3. A permission: an entry in `PLUGIN_PERMS` with a plain-language label and description, and a risk, and one in
   `PL_PERM_UI` (icon, the question's wording, `inUse`: may be "only while its window is open", `sens`: counts for recent
   use and the privacy dot). A method that holds a sensitive permission without using it (a status call) sets `use: false`.
4. A helper in the runtime (`plugins/sandbox.txt`), then `node plugins/tests/check-sandbox.mjs --fix`
   (the runtime is allowed by its hash in three places).
5. A row in the tables above, and an attack in `plugins/tests/evil.js` if it opens anything new.

## Security model

Plugins are untrusted code. The goal: a plugin can only ever do what its permissions say, and a hostile
plugin with no permissions can do nothing but draw in its own frame.

### How

- **Sandboxed frame, opaque origin.** Every plugin frame is an `<iframe sandbox="allow-scripts">` whose
  `srcdoc` is `plugins/sandbox.txt`, with **no** `allow-same-origin`: its origin is `null`. It can't touch
  Hive's DOM, JavaScript objects, localStorage, IndexedDB or cookies (it has no storage of its own either),
  can't navigate the top page, open popups, submit forms, download, or use camera, microphone, location,
  clipboard, payment or USB (`allow` attribute).
- **Never a page on Hive's site.** The sandbox page is HTML kept in a `.txt` file: Hive fetches it as text and only
  ever uses it as a `srcdoc`. Served as `.html`, any website could frame it, hand it code, and that code would run
  with Hive's own origin and read Hive's storage (fixed 13 Dec 2026). The runtime also refuses to start unless it is
  a sandboxed srcdoc (`location.href` is `about:srcdoc` and the origin is `null`), and the deploy
  (`.github/workflows/pages.yml`) fails if the site has any page besides `index.html` or a scripted SVG.
- **No network.** The sandbox page's Content Security Policy (also set as the iframe's `csp` attribute) is
  `default-src 'none'`: no fetch, XHR, WebSocket, EventSource, beacons, images, fonts, media, nested frames,
  workers or form targets anywhere. Scripts: only the inline runtime (by its SHA-256 hash) and the plugin's
  own code as a `blob:` URL; no `eval`. A srcdoc frame also keeps Hive's page policy, so it gets the
  intersection of both: Hive's own `connect-src` (Supabase, the AI helper's APIs, GIF APIs, jsDelivr) never reaches a plugin, because the sandbox's `connect-src 'none'` applies too. Navigating its own frame to a URL that carries data is blocked by Hive's
  `frame-src` (only youtube-nocookie.com, for video embeds); in the PiP window `frame-src` is `'none'`.
  A frame that loads a second time (reload, navigation, an error page) gets its plugin stopped.
- **One MessagePort per frame.** Hive hands the port over in the frame's first message and never listens
  to `window` messages from plugins. Another frame can't post on that port, and the runtime only accepts
  its init from its own parent (`e.source`), so a plugin can't hijack or impersonate another one.
- **Every message is checked** in `plRpc`: plain JSON data only (no Blobs, ports, Dates...; depth ≤ 8, ≤ 5000
  values), ≤ 64 KB, known method (own property of `PLUGIN_RPC`, so `__proto__` and `toString` are unknown),
  exact argument shape (unknown keys refused), permission, surface, and a rate limit (40 calls/s, bursts of
  80; ~400 refused calls in 10 s stops the plugin). Some methods have their own limits (send, toast, notify,
  composer, storage quota).
- **Plain text only.** Everything a plugin hands to Hive's UI (toasts, notices, menu labels, the text in the
  send confirmation, messages it sends) goes in with `textContent`, control characters and bidi overrides
  stripped. Messages it sends go through the normal renderer like anything you type.
- **Least data.** Plugins get display names, text and times; salted ids; never secrets, keys, tokens,
  raw rows or database ids. View-once, blocked, disappeared, folded bot, not-yet-due scheduled and hidden messages are
  filtered out; for a plugin that may use the AI key also disappearing and not-yet-posted ones.
- **The person decides.** Permissions are granted per plugin and can be revoked; optional ones can be Allowed, Only
  while its window is open, Ask every time or Denied, and a plugin asks for them only through Hive's own question. Sending asks each time by
  default. Windows only open after a click. Plugins from outside Hive need developer mode, show their
  source and fingerprint, are pinned (stored as downloaded) and only change after a new review.

### What the sandbox can't stop

- **Anything you let a plugin read, it could try to pass on.** The network is closed by policy, but no
  browser lets a page policy block **WebRTC**: a plugin could open a peer connection to its own server and
  send what it read through it. The runtime removes `RTCPeerConnection` before the plugin runs, but a
  plugin can get a fresh copy from a nested same-origin frame, so treat that as a speed bump, not a wall.
  DNS prefetch hints are turned off but browsers differ. This is why read permissions say "careful" and
  why plugins from outside Hive need developer mode: only install plugins from people you trust with what
  you let them read.
- **CPU and memory.** A plugin can spin in a loop. Browsers that isolate sandboxed frames in their own
  process keep Hive responsive; others may slow down until you turn the plugin off. Flooding Hive with
  messages is caught (the plugin is stopped).
- **Its own windows.** A plugin draws what it likes inside its frame, including a fake login form. Hive's
  title bar ("Plugin" and its name) is outside the frame and can't be covered. Hive never asks for a password
  inside a plugin window.
- **What you send.** With "Ask me before each message" off, a plugin can post (≤ 10 a minute) as you in
  the open channel.
- **Built-in plugins** are part of Hive and update with it (their fingerprint changes with the code); new
  permissions they ask for still wait for your OK.

### Tests

- `node plugins/tests/check-sandbox.mjs`: the runtime's hash matches the policy in `sandbox.txt`,
  `src/plugins/plugins.js` (PLUGIN_SCRIPTS) and `index.html` (`--fix` writes it).
- Attack tests, in a `?demo=<name>` tab with a server open (demo mode only, they use `window.hivePlugins`):
  `const t = await import("./plugins/tests/run.js"); await t.run();`. It installs `plugins/tests/evil.js`
  under four ids and checks, from inside the sandbox and from Hive's side: reading Hive's DOM, storage and
  cookies; navigating the top page; popups; fetch to the hosts Hive's own page may reach (the AI helper's api.anthropic.com, api.openai.com and openrouter.ai, GIF APIs, jsDelivr, Hive's own site), fetch elsewhere, XHR, WebSocket, beacons, images, stylesheets, scripts, nested
  frames, forms, workers, eval; every method without its permission; unknown methods (`__proto__`,
  `constructor`...); extra and wrongly typed arguments; non-JSON data; messages over 64 KB; prototype
  pollution; fake inits into sibling frames and fake RPCs to the page (nothing sent, an honest plugin keeps
  working and a frame opened during the spam still gets Hive's init); HTML in toasts and menu labels;
  composer writes without a click; the storage quota; flooding (stopped, page responsive); reloading its
  frame (stopped). 9 Nov 2026, after merging main (AI helper, issue mode, UI icons): 134 passed, 0 failed (Claude desktop's browser pane, Chromium). The network
  log showed no request to the attack hosts.
- Server plugins (`runServer` in the same file, run by `run()`; needs two servers where you have Manage plugins):
  the same id (`plugins/tests/probe.js`) as a user plugin and as a server plugin; it runs in server A and not in B;
  its channel is A's; ids salted differently from the user instance; separate instances, frames, ports, storage and
  menu entries; a message in B (and a DM, when the tab has one) never reaches it, one in A does; switching to B
  stops it and the old instance gets no permission or channel; turned on in B too: B's instance doesn't see A's
  storage; nothing runs on Home; a `server-plugin` event signed by a stranger (no Manage plugins) and one changed
  after signing are ignored; an event with `code` (a code hash) is refused; careful permissions (send, read all)
  not given until the member allows them, then a restart with them, and a send still asks (Cancel: nothing sent);
  turning it off for me stops it at once; the server turning it off removes its permissions at once and stops it;
  every evil.js attack again as a server plugin; leaving the server wipes its data. 9 Nov 2026: 231 passed,
  0 failed (98 of them server plugin checks), alice's tab with two protected servers.
- Commands (`runCommands` and part 12 of `runServer`, the probe `plugins/tests/cmd.js`): `commands.*` without
  `ui:command` (also in evil.js, as user and server plugin); built-in and kept names (`clear`, `me`, `issue`, `help`);
  odd names and argument specs (spaces, `__proto__`, unknown types or keys such as a regex, `rest` not last); a name
  another plugin has; more than 5; flooding `commands.register` (20 a minute); a made-up token; the command only
  reaches the plugin that owns it; one dice answer, rolled by Hive, posted once in the open channel and checked with
  `cleanDice`; a second answer refused, a refused one doesn't use the token up; a notice as text; dice + notice at
  once refused; a wrong dice argument caught before sending; a removed plugin's commands gone; a server plugin's
  command only in its server, a late answer from server A while B is open posts nothing, gone when turned off (for me
  or by the server). 9 Nov 2026, branch `dicecmds` after merging main d849c7a: 274 passed, 0 failed (alice's tab,
  two protected servers).
- Overlay and activity (`runOverlay` in `plugins/tests/overlay.js`, probe `plugins/tests/ov.js`; any channel open; drives
  the frames itself, so it also runs in a background tab, and reads the answer to its own drawing, so it is right in one that
  is drawing too): nothing without the permissions; the layer sits in `#main`
  between the header and the message box, `pointer-events: none`, z-index 4; a draw nobody asked for is refused, one
  answering a tick is drawn; over-budget rectangles, sheets, glows and hit areas, unregistered or out-of-bounds sheets,
  odd colours, unknown ops, SVG / GIF / links as sheets, a 4097 px sheet: all refused; a hit area is cut at the layer's
  bottom; `elementFromPoint`: the hit area takes the pointer, the rest of the layer and the message box don't; a click
  outside never reaches the plugin, one on it does in layer coordinates; the menu only after a right-click, its labels as
  text, Hive's Hide and Plugin settings added, the menu and a modal dialog are above the layer; the label is text; a
  hidden tab gets no ticks and can't draw, back in view it does; hidden by the person, shown again; the watch's words
  (once, letters only, 40); every activity kind arrives, without text, names or ids; the message box's text (with
  "hmm") is in none of the messages Hive sent to any plugin frame; a plugin without activity:read hears nothing; a server
  plugin never gets a layer. 16 Nov 2026, branch `pippet`: 45 passed, 0 failed on its own; in the whole suite see the
  report.
- AI and the bar (`runAi`, probe `plugins/tests/ai.js`; needs a protected server I own open; makes the channels
  ai-test-on / ai-test-off / ai-test-useronly once; a fake provider replaces `fetch` for the AI hosts, no real key or call):
  a plugin without `ai:generate` gets nothing from `ai.*` (nor the bar, channel entries, jump, mark read without their
  permissions); no key → `no_key` and nothing sent; with a key it streams (`ai.chunk`, the last one the whole text) and
  Hive's request carries the key, the system text and `maxTokens`; refused where the switch is off and in a user-only
  channel with the switch on (and nothing reached the provider); the plugin hears when the AI may be used here or no longer
  (once per change, without the channel's name or the key); one at a time, Stop, a channel switch stops it; size and
  shape caps; 6 a minute; the answer goes into the box right after the plugin's /command, not without; AI plugins don't
  get disappearing or unsent messages, nobody gets folded bot or not-yet-due ones; `messages.list` unread and 200;
  `messages.jump` `not_found`; Mark as read / AI keys need a click; the bar shows its text as text with the plugin's name,
  its button tells the plugin, it goes with the channel; channel entries and one pinned composer button; `ui.post`; a
  server plugin never gets `ai:generate`; the key is in none of the messages Hive sent to plugin frames (every
  MessagePort message recorded) nor in any srcdoc. 16 Nov 2026, branch `plstore`: the whole suite 391 passed, 0 failed
  (34 of them `runAi`).
- Gallery (`runGallery`, needs the hive-plugins site: `node tools/serve-dev.mjs`): an icon with a wrong or missing
  SHA-256, an icon over 64 KB (while downloading, and with a matching hash), a screenshot over 512 KB, PNG bytes named
  .svg, SVG text named .png, an HTML page named .svg, an SVG with a DOCTYPE / entities, other file kinds: all refused;
  the Blob's type comes from Hive; odd registry fields dropped without dropping the entry (javascript:, http: and
  user:password links, an icon not in `files`; a `..` path drops the entry); HTML in the name, description, author,
  tags, changelog and commands shown as text with no element created, on its card and in its details; only https links; a
  refused icon or screenshot isn't shown; the real gallery (checked icons, what's new, careful marker, search, filters);
  adding one for me and for the server open their review first (a step of the same window) and Cancel changes nothing. 9 Nov 2026, branch `plgallery`: 330 passed,
  0 failed in all (alice's tab, two protected servers).
- Permissions (`runPerms`, probe `plugins/tests/perm.js`, driven by posting onto its frames' ports; needs a channel open
  and, for the server part, a server where I have Manage plugins; `await (await import("./plugins/tests/run.js")).runPerms()`
  runs it alone): optional permissions and reasons in the manifest (unknown ones listed, reasons as text, a name in both
  lists counts as required); fingerprints of manifests without them unchanged; the real plugin list keeps AI helper's
  read permission out of `permissions` (what an older Hive reads); a list entry whose optional permissions differ from
  the manifest's is refused; a denied optional permission refuses calls with `permission` + which + `denied`, an "ask"
  one with `prompt`, required ones work, undeclared ones stay `denied`; `permissions.query` answers; no question without a
  click (`needs_click`); Hive's question names the plugin and what it wants, shows the reasons as text (no element made),
  buttons wait 0.7 s, one at a time (`busy`), "Remember my answer" is off to begin with and changes the words on both
  buttons, Always allow saves it and works without a restart (`permissions` event), one every 5 s and 10 an hour
  (`rate_limited`), Allow this time lasts until a restart, a second no → Denied (no more questions, and the question says so
  first), Never is Denied at once, Escape counts nothing; "only while its window is open" works while the panel is open and
  stops the moment it closes; a window that just came up, or whose question just went, takes no click for half a second;
  recent use logged with time and channel and nothing else; the privacy dot names the plugin and Stop stops it;
  the permission manager (rows, the four states, no "only while open" for menu entries, reasons as text, changes saved, a
  required switch offers to turn the plugin off; the tabs Permissions, Recent use and Never); migration of a record from
  before; server plugins: "required here" kept and odd entries dropped, required / required here / optional / careful /
  not given by the server, a member can't deny required ones (not even in their stored choices) but can deny optional
  ones, the server's grant is the ceiling (no question), a careful one asks, the question says "(server plugin)", Always
  allow saved per server without a restart. 16 Nov 2026, branch `plperms`: the whole suite 462 passed, 0 failed (71 of them
  `runPerms`), alice's demo tab with two protected servers.
- The whole suite after the redesign of the windows and pages (23 Dec 2026, headless Chromium): 554 passed, 0 failed, in one go
  with two protected servers of my own (`await hiveGov.createServer("Attack", true)` makes one) and a few messages in the open
  channel. Without them some parts only say what they need, and count as failed: `runAi` and `runNote` in a server that isn't
  protected, more of them with no server open.
