# AI helper (a plugin, your own API key)

Since 16 Nov 2026 the AI helper is a plugin, **AI helper** in **Settings → Plugins → Browse plugins** (hive-plugins repo,
`ai-helper/`). Without it Hive shows no AI at all: no ✨ button, no `/ai`, no Catch up. A device that had a key set gets one
note after the update, "The AI helper is now a plugin: add it from Browse plugins.", with a button that opens it there
(nothing is installed by itself).

## Your key

Hive itself keeps only **Settings → AI keys**:

1. **Provider**: Anthropic, OpenAI or OpenRouter. One with a key says "Key saved".
2. **API key**: paste your own and press **Save key** (the line under the box says where to make one, and to give it a
   spending limit there). After that the page shows only its first and last letters, with **Try it** (one very short
   request, to see that it works). **Remove your … key…**, at the very end of the page, takes it away.
3. **Model**: for Anthropic Claude Haiku 5.5 unless you pick Sonnet 5.5 or Opus 5.5; for the others you type the model's
   exact id.

**Plugins that may use it** lists every plugin of yours that asks for the key, whether you allow it and when it last did; a
click opens that plugin's page. **What leaves this device, and where it works** says the rest in short.

With a key and the plugin, press **Write with AI** (✨) in the message box, or type `/ai give me a funny greentext` (also in
threads). The button stands behind **^** in the message box until you drag it onto the bar. It is there only in channels and
conversations that allow the AI helper (below), and comes the moment one does.

## What it does, and its limits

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
- **Translate** (1.2.0): right-click a message (or its ⋯ menu) → **Translate**, under Plugins. Only that message's text goes to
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
  **Remove your … key…** and **Clear local data** delete it. Requests go straight from the browser to the provider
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
  owner). `{k:"channel-settings", id, aiHelper: true|false}`. **Never in a user-only channel** (see [AI modes](ai-modes.md)), whatever
  the switch says: Hive refuses the request.
- These rules are kept by every Hive app of this version, not by encryption: older Hive apps don't know the setting, and a
  modified app could copy what it shows anyway.
