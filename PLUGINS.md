# Hive plugins

Plugins add features to Hive without changing Hive itself. Each plugin is a small JavaScript file that
runs in its own sandbox and talks to Hive through a narrow, versioned message API. It only gets what
the person allowed it to have.

- Settings → **Plugins**: the list, on/off, permissions, remove, developer mode.
- Built in (in `plugins/`, part of Hive, sandboxed all the same):
  - **PiP companion** (`plugins/pip-companion/`): the open channel, live, in a small window that stays
    on top of other apps, with a reply box.
  - **Dice and word count** (`plugins/dice/`): an example of the menu extension points.
- From a link or a file: only with **developer mode** on ("Allow plugins from outside Hive", off by default,
  turning it on asks "I understand the risks").

Code: the "plugins" section of `app.js` (search for `---------- plugins ----------`), with one-line hooks
marked `// (plugins)`; the sandbox page `plugins/sandbox.html`; styles at the end of `style.css`.

## Using plugins

- **Turning one on** shows what it is, where it comes from, its code fingerprint (SHA-256 over the
  checked manifest and the exact code) and one tick box per permission, each explained in plain words.
  Permissions that can read a lot or act as you are marked "careful", and for plugins from outside Hive
  they start unticked.
- **Permissions…** changes the ticks at any time. The plugin restarts with the new set.
- **Sending**: a plugin with "Send messages as you" asks every time, in the window the request came from
  (the floating window, the panel, or a dialog on the page). The text is shown as plain text, and **Send**
  can't be pressed for the first 0.7 s, so a plugin can't time one of your clicks onto it. "Ask me before
  each message" can be turned off per plugin; it can then post at most 10 messages a minute.
- **Opening a window**: the 🧩 button in the channel header lists the floating windows and panels of the
  plugins that have them. The 🧩 button in the message box lists the message box entries; plugin entries
  in a message's menu say which plugin they belong to.
- Every plugin window has Hive's own title bar, "🧩 Plugin · <name>", so plugin content can't pass for
  Hive's. Notices from plugins start with "🧩 <name>:".
- **Developer mode off** stops every plugin from a link or a file (they stay installed). **Remove** deletes
  the plugin, its permissions and its data. **Check for update** (link plugins) downloads the manifest and
  code again; a different fingerprint opens the review again and nothing changes without your OK.
- A plugin that floods Hive with requests or tries to leave its sandbox page is stopped for the session
  and the card says why ("Start again" restarts it).
- Everything stays on this device (`localStorage["hive-plugins"]`, `hive-plugin-data-<id>`); nothing syncs
  with the account. A Hive reset wipes both (`RESET_WIPE.plugins`).

## The PiP companion

Opens from the 🧩 button in the channel header → "PiP companion: floating window".

- With **Document Picture-in-Picture** (Chrome and Edge 116+ on desktop) it is a real always-on-top window
  that stays over other apps. Elsewhere (Firefox, Safari, phones, embedded browsers) it is a floating
  panel inside Hive: drag it by its title bar, resize it from the corner.
- It shows the channel or DM you have open in Hive: the last 60 messages, live (new messages, edits,
  deletes, your own sends), names and times. It follows you when you switch channels, servers or DMs, and
  says "No channel open" on the friends page. Files show as "📎 2 files (open Hive to see)".
- The reply box posts in that channel, as you, after Hive's confirmation (in the floating window itself).
  It hides when you can't post there (permissions, timeout, announcement channel) or when sending isn't
  allowed for the plugin.
- Permissions: `messages:read:current`, `messages:send`, `ui:pip`. Untick "Send messages as you" for a
  read-only companion.
- Never shown: view-once messages, blocked people's messages, messages that disappeared, age-restricted
  channels you haven't clicked through, channels you can't see.

## Permissions

| Permission | What the plugin gets | Risk |
|---|---|---|
| `messages:read:current` | Messages, names and times of the channel or DM you have open, while it is open: `messages.list`, `channel.current`, the `channel`, `messages` and `message` events | reads |
| `messages:read:all` | Every new message in every server and DM, as it arrives (`message` events, no history) | careful |
| `messages:send` | `messages.send`: text in the open channel, as you, after a confirmation (unless turned off) | careful |
| `presence:read` | Names of the people online in the open server: `presence.online`, the `presence` event | reads |
| `ui:message` | Entries in the message menu; picking one gives the plugin that message | reads (what you pick) |
| `ui:composer` | Entries in the message box's 🧩 menu; picking one gives it the box's text, and for 30 s `composer.insert` may add text (you still press Send) | reads (what you pick) |
| `ui:panel` | A floating panel inside Hive | none |
| `ui:pip` | An always-on-top picture-in-picture window (a panel where the browser has none) | none |
| `notifications` | Notices with its name on them; system notifications while Hive is in the background and allowed to notify | none |
| `storage` | Its own key/value storage on this device, 256 KB | none |

What no plugin ever gets, whatever it is allowed: server secrets and invite links, server keys, write or
manage tokens, the identity's private keys, the account's session token or vault key, database ids of
servers and rooms, raw rows, other plugins' data, Hive's page (DOM), storage or cookies, the network.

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
  "permissions": ["messages:read:current", "ui:panel", "storage"],
  "entry": "plugin.js"
}
```

- `id`: 2-40 characters, `a-z 0-9 -`. The built-in ids can't be used.
- `version`: `1.2.3`. `api`: the plugin API version it was written for (this Hive: `1`).
- `permissions`: the ones it asks for. Unknown ones (from a newer Hive) are listed and ignored.
- `entry`: a relative path to the script, next to the manifest (no `..`, same site).

The script (a shorter `plugins/examples/hello/plugin.js`):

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
  Pin a tag or commit: Hive pins the code it downloaded anyway, and only updates on "Check for update".
- **From a file**: one JSON bundle, `{"manifest": {...}, "code": "...the script as a string..."}`, up to 512 KB
  of code. For example:
  `node -e "const fs=require('fs');console.log(JSON.stringify({manifest:JSON.parse(fs.readFileSync('manifest.json')),code:fs.readFileSync('plugin.js','utf8')}))" > hello.hiveplugin.json`

### The API (version 1)

`window.hive` (set up by the runtime in `plugins/sandbox.html` before the plugin's code runs):

| | |
|---|---|
| `hive.api` | `1` |
| `hive.surface` | `"background"`, `"panel"` or `"pip"` |
| `hive.plugin` | `{id, name, version}` |
| `hive.permissions`, `hive.has(p)` | what the person allowed (may be less than asked) |
| `hive.theme` | Hive's colours; also CSS variables `--hive-bg`, `--hive-panel`, `--hive-text`, `--hive-muted`, `--hive-line`, `--hive-accent`, `--hive-on-accent`, `--hive-hover`, `--hive-ok`, `--hive-bad`, `--hive-link`, `--hive-code` |
| `hive.on(event, fn)`, `hive.off(event, fn)` | events, below |
| `hive.call(method, args)` | any method by name; the helpers below wrap it |

Every method returns a promise. Failures reject with an `Error` whose `code` is one of: `denied` (permission
not granted), `unknown_method`, `bad_args`, `bad_message`, `too_big` (over 64 KB), `rate_limited`,
`wrong_surface`, `needs_click`, `no_channel`, `cant_send`, `slowmode`, `too_long`, `empty`, `busy`, `cancelled`,
`no_name`, `too_many`, `quota`, `failed`.

| Helper (method) | Permission | Returns |
|---|---|---|
| `hive.channel.current()` (`channel.current`) | read:current or read:all | `Channel` or `null` |
| `hive.messages.list({limit})` (`messages.list`, limit 1-100, default 50) | read:current | `Message[]`, oldest first |
| `hive.messages.send({text, replyTo?})` (`messages.send`) | send | `{ok: true}` once Hive has queued it |
| `hive.presence.online()` (`presence.online`) | presence:read | names |
| `hive.ui.addAction({id, where, label, icon?})` (`ui.addAction`, `where`: `"message"` or `"composer"`, at most 8) | ui:message / ui:composer | `true` |
| `hive.ui.removeAction(id)` (`ui.removeAction`) | | `true` |
| `hive.composer.insert(text)` (`composer.insert`, within 30 s of a click on its entry) | ui:composer | `true` |
| `hive.ui.toast(text)` (`ui.toast`, ≤ 200 chars, one per 1.5 s) | | `true` |
| `hive.notify({title, body?})` (`notify`, one per 3 s) | notifications | `"toast"` or `"system"` |
| `hive.ui.pip.open({width?, height?})` / `.close()` (`ui.pip.*`, open only right after a click) | ui:pip | `{mode: "pip" \| "panel"}` |
| `hive.ui.panel.open()` / `.close()` (`ui.panel.*`) | ui:panel | `{mode: "panel"}` |
| `hive.ui.close()` (`ui.close`, from a panel or pip surface: closes itself) | | `true` |
| `hive.storage.get/set/remove(key[, value])`, `hive.storage.keys()` (`storage.*`, keys `[A-Za-z0-9_.:-]{1,64}`, JSON values, 256 KB in all) | storage | value / `true` / keys |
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
| `surface` | | `{pip, panel, pipMode}`: its windows opened or closed |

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
3. A permission: an entry in `PLUGIN_PERMS` with a plain-language label and description, and a risk.
4. A helper in the runtime (`plugins/sandbox.html`), then `node plugins/tests/check-sandbox.mjs --fix`
   (the runtime is allowed by its hash in three places).
5. A row in the tables above, and an attack in `plugins/tests/evil.js` if it opens anything new.

## Security model

Plugins are untrusted code. The goal: a plugin can only ever do what its permissions say, and a hostile
plugin with no permissions can do nothing but draw in its own frame.

### How

- **Sandboxed frame, opaque origin.** Every plugin frame is an `<iframe sandbox="allow-scripts">` whose
  `srcdoc` is `plugins/sandbox.html`, with **no** `allow-same-origin`: its origin is `null`. It can't touch
  Hive's DOM, JavaScript objects, localStorage, IndexedDB or cookies (it has no storage of its own either),
  can't navigate the top page, open popups, submit forms, download, or use camera, microphone, location,
  clipboard, payment or USB (`allow` attribute).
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
  raw rows or database ids. View-once, blocked, disappeared and hidden messages are filtered out.
- **The person decides.** Permissions are granted per plugin and can be revoked. Sending asks each time by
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
  title bar "🧩 Plugin · name" is outside the frame and can't be covered. Hive never asks for a password
  inside a plugin window.
- **What you send.** With "Ask me before each message" off, a plugin can post (≤ 10 a minute) as you in
  the open channel.
- **Built-in plugins** are part of Hive and update with it (their fingerprint changes with the code); new
  permissions they ask for still wait for your OK.

### Tests

- `node plugins/tests/check-sandbox.mjs`: the runtime's hash matches the policy in `sandbox.html`,
  `app.js` and `index.html` (`--fix` writes it).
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
