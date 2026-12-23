# Notifications when Hive is closed

Settings → Notifications & Sounds → On this device → **Notifications when Hive is closed**. Off until you turn it on, for each
device. On an iPhone or iPad, add Hive to the home screen first and turn it on in there. Where it can't work, the switch
says why.

The notification only says **New message**. Click it and Hive opens with the rest. It follows your notification levels
(All, Only @mentions, Nothing, `/important`, `/silent`), threads you're in, quiet hours and Do not disturb, and at most
one comes every 30 seconds. While Hive is open, you get its normal notifications instead.

## When none comes

- Only messages sent from the Hive app ring, also a new post in a forum and a forwarded message. Bots, Claude and words that
  alert you don't, and neither do scheduled messages or calls.
- After someone is kicked from a protected server its key changes. Your closed devices hear about that server
  again once Hive has been open there. That's on purpose: someone kicked can't ring you any more.
- A newly joined server or channel counts from a minute after Hive on that device knows about it.
- A battery saver, or a browser that isn't allowed to run in the background, can hold them back.

## Who learns what

The message itself never goes near this. When you send one, your Hive gives the function a few **tags**: hashes only
members of that server can make. Every device subscribed to one gets an **empty** push.

| Who | Sees | Doesn't see |
|---|---|---|
| The database and the function | that a device with some push address wants some tags, that devices share tags, when a tag is used and from which network address | which account, server, channel or person that is, any text |
| Google, Apple, Mozilla or Microsoft (whoever makes the browser) | that a device of theirs got an empty push from Hive, and when | who wrote, where, what |
| Members of a server | nothing new | who has notifications on |

That is more than Hive gives away without it, so it's off by default. Turning it off deletes the device's row.

## Setting it up (whoever runs this Hive)

1. Run `setup-devices.sql` in the SQL editor (once, see [Setup](setup.md)).
2. Supabase dashboard → **Edge Functions** → **Deploy a new function** → **Via Editor**. Name it `push`, replace the
   code with all of `supabase/functions/push/index.ts`, and press **Deploy function**.
3. Open the function's settings and turn **Verify JWT** off, then save.
4. Open `https://<project>.supabase.co/functions/v1/push` in a browser. It should say **Hive push is ready**. That also
   makes the signing key, once; until then the app says it isn't set up.

Nothing else to fill in: the function gets its database key from Supabase.

Code: `src/chat/push.js`, `sw.js`, `supabase/functions/push/index.ts`, `setup-devices.sql` (d). Test: `node tools/push.test.mjs`.
