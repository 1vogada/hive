# Plugins

Plugins add things to Hive without changing Hive itself: dice and games in the message box, a small companion on the chat, the AI helper, transcripts of voice messages. Each one runs in a sandboxed iframe with an opaque origin and no network, and talks to Hive only through a checked, rate-limited message API (version 1). It gets nothing but what its permissions say: never keys, secrets, tokens, the account or Hive's page. The API, how to write one and the threat model (including what a sandbox can't stop, like WebRTC) are in [PLUGINS.md](../PLUGINS.md).

## Where things are

| What for | Where |
|---|---|
| Find one and add it | **Settings → Plugins → Browse plugins** |
| Turn one on or off, update it, remove it | **Settings → Plugins**: the switch beside it, and ⋯ for the rest |
| Everything about one: where it shows up in Hive, what it may do, what it used lately | **Settings → Plugins** → click it, or the gear in the title bar of its window |
| What all of them may do, in one list | **Settings → Plugins → Permissions** |
| Open its window | **Open** under **Where to find it** on its page (and in Browse plugins), or the puzzle button at the top of a channel (there once a plugin that has a window or draws on the chat is on; in the ⋯ there when the window is narrow) |
| Hide it on the chat | the same puzzle button, or **Show on the chat** on its page |
| A server's plugins, for everyone in it | **Server settings → Plugins** (changing them needs **Manage plugins**) |
| A server's plugins, for yourself | click the server's name → **Plugins in this server**, or **Settings → Plugins → From your servers** |
| Your own AI key, for the plugins you let use it | **Settings → AI keys** ([AI helper](ai-helper.md)) |

## Browse plugins

Every plugin hosted with Hive as a card: its icon, name and author, what it does, a red "careful" when it asks for something that can read a lot or act as you, and how you stand with it: **Add**, **Added**, **Added, off** or **Update**. Nothing is there before you add it. Search looks at names, descriptions, authors, tags and /commands. The chips under it show only some of them: For you, For servers, Added, Asks for nothing. The order is by name or newest first. Opened from a server's settings it begins with the ones **For servers**, and says **On** where that server has one.

A click on a card opens all about that plugin in the same window: where you find it in Hive once it is on, what it may do in plain words (the plugin's own reason in quotes, the full explanation behind the "?"), what's new in this version and in earlier ones, pictures, its author, home page and tags. Below are the buttons **Add it** (**Add for me** when you could also add it to the open server) and, with Manage plugins, **Add to** the server's name.

Adding one shows a review first, as the next step in the same window:

- **It can't work without**: what the plugin needs. To say no to one of these, press **Cancel**: nothing is added.
- **Yours to decide**: what it works without. Each has its own setting, now and later on the plugin's page.
- **Where its code comes from**: its version, author and the fingerprint (SHA-256) of its exact code.

What the list says about a plugin is only ever shown as text, links are https only, and icons and pictures are pinned by SHA-256 in the list like the code, size-checked and shown only as pictures Hive made from the checked bytes (PLUGINS.md, "The plugin gallery").

## What a plugin may do

Permissions work like an Android phone's (since 16 Nov 2026). **Required** ones are what the plugin can't work without: to take one away, turn the plugin off. **Optional** ones are yours to set:

| Choice | What the plugin gets |
|---|---|
| Allowed | it, whenever the plugin runs |
| Only while its window is open | it, but not in the background |
| Ask every time | nothing, until Hive has asked you |
| Denied | nothing, and it can't ask |

**When Hive asks.** A plugin can ask for an optional permission only right after you click something of its own, and only so often. The question is Hive's, with the plugin's icon and name on it: "Allow AI helper to read the messages in #general?", the plugin's reasons in quotes, and what the permission means. **Not now** and **Allow this time** (until the plugin stops) can't be pressed for the first 0.7 seconds, so no click that was meant for something else answers it. With **Remember my answer** ticked they are **Never** and **Always allow**. After you said no once, the next no is for good, and the button says so: **Never**. Closing the question counts as nothing. You can change every answer later.

**Sending as you** needs your OK for each message too: the question shows the text exactly as it would be sent, where to, and which plugin asks ("A plugin you added from a file"). "Ask me before each message it sends" on the plugin's page turns that off for one plugin; it can then post up to 10 messages a minute.

**Settings → Plugins → Permissions** shows all of them in one window, with four tabs: **Plugins** (each plugin with its permissions), **Permissions** ("Read the channel you have open": which plugins have it), **Recent use** (the last 50 sensitive uses of each plugin: what, when and in which channel, never what was written) and **Never** (what no plugin can get: keys, secrets, the account, raw data, the network).

**A small light at the top of the channel**, in front of the buttons, shows the name of a plugin while it reads messages, uses your AI key or has a floating window open (only its dot when there is little room). It never goes into the ⋯. Click it to see what it does and to stop it.

Everything a plugin shows says whose it is: its window has Hive's own title bar with "Plugin" and its name, the bar it can put above the messages begins with its icon and name, and its notices begin with its name. Its entries in the menus of messages and channels stand together under **Plugins**, each with the plugin's own icon and "Plugin:" and its name under it. A plugin from outside Hive always has Hive's puzzle piece as its icon, and what it says about itself or why it wants a permission stands in quotes ("It says: …").

## Updates

Plugins hosted with Hive come from their own repo (1vogada/hive-plugins, published on Hive's own origin under `/hive-plugins/`), each file checked against the SHA-256 in its plugin list. A new version that asks for nothing new is installed by itself (**Settings → Plugins → Install updates automatically**); one that asks for more waits until you have seen what (**Update** opens the review). **Check now** looks for new versions right away, and **Restart all** starts every plugin again, for when one hangs. When the site can't be reached they keep running from the last checked copy. A plugin of yours that is taken off the plugin list stays as it is and gets no more updates; its page says so, and you can remove it there.

Plugins from a link (https, from this site or cdn.jsdelivr.net) or a file need **Settings → Plugins → Developer mode → Allow plugins from outside Hive**. They show their fingerprint and stay at the code you approved until you approve another one. With developer mode off they don't run.

Your plugins, what you allowed them and what they save stay on this device. Removing one deletes what it was allowed and what it saved here, and a Hive reset wipes them all. Installs from before the permissions of 16 Nov 2026 keep what they had.

## Server plugins

Someone with **Manage plugins** (owners and Administrators have it) adds a plugin hosted with Hive for a whole server: **Server settings → Plugins → Browse plugins → Add**. The review has a switch for each thing it may do there, with the careful ones off to begin with, and **Turn on for everyone** does what it says. Nobody installs anything.

- **Server settings → Plugins** lists what is on, each with a switch for everyone. Click one for its page: **What it may do here** is the most it can get in this server, for anyone, and an optional permission can be made **Required here**, so members can't deny it for themselves. Changes on that page are saved together with **Save**. When someone else changes the plugin in the meantime, Save keeps that and adds only what you changed, and it never turns a plugin on again that someone turned off: it says who did. Plugins that were on before are under **Turned off** and start again with what they were allowed, and what was **Required here**, then. **What was changed** is the list from the audit log (View audit log).
- **Members** see a notice the first time, and find them under the server's name → **Plugins in this server**. They can turn each one off for themselves and deny what is optional. "Careful" permissions (reading everything, sending as them) each member must allow themselves, whatever the admins chose.
- It runs in every member's own sandbox, only while that server is open, and is fed only that server's channels and messages, with its own storage per server (deleted when you leave).
- The setting is a signed, encrypted settings event (`{k:"server-plugin", id, on, perms, req?}`) like every other server setting, so forged ones are ignored.

Details: PLUGINS.md, "User plugins and server plugins" and "Required and optional permissions".
