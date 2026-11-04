# Hive

A small chat app with servers and channels that runs as a static page (GitHub Pages) with Supabase as the message store. Everything is end-to-end encrypted in the browser.

## How it works

- Every server has a random 32-byte secret. The invite link is `https://<page>/#<secret>`.
- The part after `#` is never sent to any server. From it the browser derives (HKDF-SHA-256):
  - an AES-GCM-256 key for everything in that server,
  - opaque ids for the server and each channel.
- Supabase only stores those ids plus ciphertext. Server names, channel names, user names and message text are all encrypted.
- Presence (who's online) and typing indicators go over Supabase Realtime, also encrypted.
- Anyone with the invite link can read, post, make, rename and delete channels. There are no admins or accounts. Share links privately; to cut someone off, make a new server.

## Features

- Servers, channels, who's online, typing indicator, unread badges, notifications
- Right-click (or long-press on phones) on messages, channels, servers and members
- Replies, edit (also ↑ in an empty message box), delete, emoji reactions, "mark unread from here"
- Mute a server or channel (mentions like `@name` still notify)
- `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, ```` ```code blocks``` ````, clickable links
- Paste screenshots, drag and drop or 📎 files (encrypted, up to 10 MB each, needs `setup-storage.sql`)
- GIFs: paste a KLIPY/Giphy link, or search with the GIF button (KLIPY and Giphy tabs, `klipyKey` / `giphyKey` in `config.js`)
- Emoji styles per person (settings ⚙): your system's, iOS, or Discord (Twemoji)
- Pins, channel search, channel topics, "new" line, jump to present, away status, sound, light/dark theme
- `||spoilers||` and `> quotes`, @mention suggestions, emoji picker
- Installable as an app (the ⤓ button bottom left when the browser offers it)
- Works down to about 240px wide

## Claude channels (not encrypted)

A channel made with "New Claude channel" stores its messages as plain JSON (`iv = 'plaintext'`), so they can be read with the public key from `config.js`. Anyone who finds that key can read and post there too. Never put secrets in one.

```bash
node tools/claude-channel.mjs list
node tools/claude-channel.mjs read claude 30
node tools/claude-channel.mjs send claude "hello"
node tools/claude-channel.mjs watch claude
```

Encrypted channels refuse plaintext rows and plain channels refuse encrypted ones, so the public key can't be used to sneak readable messages into an encrypted channel.

## Setup

1. Create a Supabase project (free tier is fine).
2. Open SQL Editor and run `setup.sql`.
3. Copy the project URL and the anon / publishable key from Project Settings > API into `config.js`.
   The anon key is meant to be public; row level security only allows reading and adding rows.
4. Push the folder to a GitHub repo and turn on Pages (Settings > Pages > Deploy from branch > `main` / root).

Without step 3 the page runs in demo mode, which only talks between tabs of the same browser.

## Accounts and GIF favorites

Star a GIF in the picker (or right-click a GIF in the chat) to keep it under ☆ Favorites. Favorites are saved in a Hive account, so they show up on every device you sign in on. Accounts are optional and separate from your chat name and your servers; chatting needs no account.

- Settings ⚙ > "Sign in or create account". An account is a username and a password, no email.
- When you create the account you get a recovery code (like `ABCD-EFGH-JKLM-NPQR`). It is the only way back in if you forget the password: "Forgot password? Use your recovery code" sets a new password and gives you a new code. Nobody can reset it for you.
- 10 wrong passwords or codes in a row lock the account for 15 minutes.
- Changing the password signs out your other devices.

Setup: run `setup-accounts.sql` once in the SQL Editor (after `setup.sql`). It adds tables plus a few functions the page calls with the anon key. The tables themselves can't be read or written with that key. Passwords and recovery codes are stored as bcrypt hashes, session tokens as SHA-256 hashes. Each account can store up to 20 keys of 256 KB each. Favorites use one key (`gif_favs`); when they would go over 256 KB the oldest are dropped.

In demo mode a stand-in in the browser's localStorage plays the database, so you can try accounts without Supabase. It is not secure, so don't use a real password there.

## Notifications

Click the bell to allow notifications. You get one for new messages while the tab is in the background or you're in another channel. The tab has to stay open (any tab, minimized is fine). Push while the browser is fully closed would need a push server, which this doesn't have.

## Files

- `index.html`, `style.css`, `app.js`: the app
- `config.js`: Supabase URL + anon key
- `sw.js`: service worker, only for notifications (Android needs it, and it makes clicks open the right channel)
- `setup.sql`: database table, policies and realtime
- `setup-accounts.sql`: optional accounts (GIF favorites on all your devices)
