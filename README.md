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

## Setup

1. Create a Supabase project (free tier is fine).
2. Open SQL Editor and run `setup.sql`.
3. Copy the project URL and the anon / publishable key from Project Settings > API into `config.js`.
   The anon key is meant to be public; row level security only allows reading and adding rows.
4. Push the folder to a GitHub repo and turn on Pages (Settings > Pages > Deploy from branch > `main` / root).

Without step 3 the page runs in demo mode, which only talks between tabs of the same browser.

## Notifications

Click the bell to allow notifications. You get one for new messages while the tab is in the background or you're in another channel. The tab has to stay open (any tab, minimized is fine). Push while the browser is fully closed would need a push server, which this doesn't have.

## Files

- `index.html`, `style.css`, `app.js`: the app
- `config.js`: Supabase URL + anon key
- `sw.js`: service worker, only for notifications (Android needs it, and it makes clicks open the right channel)
- `setup.sql`: database table, policies and realtime
