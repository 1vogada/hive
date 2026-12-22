# Voice and video calls

Talk, turn on your camera and share your screen, in a voice channel, a DM or a group DM. Always end-to-end encrypted: if a
call can't be encrypted, it doesn't start. Calls need a call server ([your own](../tools/calls-server/README.md)); without
`callsUrl` in `config.js` Hive shows nothing about calls.

## Where things are

- **Make a voice channel:** right-click the server or a category → New voice channel. In servers with an
  owner, for people with Manage channels.
- **Join:** open the voice channel → Join voice. Who is in it shows under its name in the channel list, with small signs
  for muted, camera and screen. The channel has a normal text chat too, below the call.
- **Stage channel:** New stage channel, in the same menus. A few people speak, everyone else listens, up to 100 in all.
  Whoever has Manage channels is a host and always speaks. Listeners press the hand button; a host then clicks Let them
  speak, or right-clicks anyone there to let them up or send them back. Speakers stay on the list for next time.
- **Call someone:** open the DM or group DM → the phone or camera button at the top. The others' Hives ring for 45
  seconds if Hive is open there. Nothing rings when Hive is closed.
- **In a call:** mute, deafen, camera, share screen, full screen, settings, hang up. Mute, deafen and hang up are also at
  the bottom left (at the top on a phone) while you look at other channels.
- **Push to talk:** Settings → Voice & Video → Push to talk (off by default), and pick the key there. The key works while a
  Hive window is in front; a letter key doesn't count while you type. In the call there is also a button to hold.
- **Pop out:** the small-window button in the call opens a window that stays on top of everything, with the people, videos
  and main buttons. Only there in Chrome, Edge and other Chromium browsers on a computer. It never opens by itself.
- **Soundboard:** the note button in the call → click a sound, and everyone in the call hears it, with your name on it.
  Hive has eight of its own. A server can add up to 24 more: Server settings → Sounds → **Add sounds** (several files at
  once, or drop them anywhere on that page), for people with Manage emoji and sounds; any sound file, of a longer one the
  first 10 seconds. Click one there to rename it; ▶ plays it for you alone. In DMs there are only Hive's own.
- **Missed calls:** a DM or group keeps a line per call: how long it was, or "Missed call" with a Call back button. It
  arrives like a message, so also when Hive was closed.
- **Someone is too loud or quiet:** right-click them in the call.
- **Microphone, camera, speakers, noise suppression, the ring, the soundboard (off, or how loud):** Settings → Voice & Video.

One call at a time: joining another one leaves the first. Up to 25 people in a call, 100 in a stage channel.

## Who can join

Whoever can see the channel and post in it (to listen in a stage channel, seeing it is enough). Someone who is kicked, banned, timed out or loses the channel is out of the
call at once, and the others make new keys. AI members and bots are never in a call, also not in a
channel they can read: no app gives them a key.

People set to Invisible show in the call they are in: the others have to know who hears them.

## What keeps a call private

- **The keys.** Everyone makes a key of their own for what they send (32 random bytes) and gives it to each other person
  in the call through Hive's own encrypted and signed channel, wrapped for that one person (ECDH, AES-GCM). The call
  server never gets a key, and neither does the database.
- **New keys when someone comes or goes.** Who left can't open what follows, who comes can't open what was before.
- **Nothing to open later.** The keys exist only in the memory of the open tabs. When the call is over they are gone.
- **The room's number** is derived from the channel's key. Who can't read the channel can't find its call.
- **A lying call server** can cut a call off or drop parts of it. It can't listen, and it can't play anything to you:
  sound that wasn't sealed with a person's key is thrown away.
- **Sound is sent at a constant size,** without the loudness value browsers normally attach, so the traffic doesn't show
  who is talking or hint at the words.
- **Push to talk stays on your device:** while you don't hold the key your app sends silence of the same size as speech,
  so not even the call server can tell when you press it.
- **The others don't learn your address.** Browsers only connect to the call server, never to each other.
- **In a stage channel nobody depends on a listener's app behaving.** It never opens the microphone, and if a changed one
  sends sound anyway, nobody accepts its key, so it stays noise. Who may speak is in the server's signed settings log.
- **The soundboard sends no sound.** The others' apps get a short signed and encrypted note, "play this one", over Hive's
  own channel, and each plays its own copy. The call server has no part in it. A server's own sounds are stored encrypted
  like its icon, as plain samples made in the uploader's browser, so nobody has to open a file made by a stranger.
- **Nothing is written down.** The call server keeps no logs and records nothing.

What stays visible to the call server and the company it runs at: the internet addresses of the people in a call, when
they were in it, how much data they sent, and whether it is sound, camera or screen. Not who they are in Hive, nor which
server or channel. Everyone in a call can record it on their own computer, like in any app.

## When something doesn't work

- **"Hive may not use your microphone":** click the icon left of the address in the browser → allow the microphone. You
  can listen without one.
- **"This browser can't encrypt calls":** use a current Chrome, Edge, Firefox or Safari.
- **Connecting never ends:** the network blocks calls. They need UDP 7882 or TCP 7881 to the call server; some company
  networks only allow web pages.
- **On a phone** the browser has to stay open: when it is in the background, the system may stop the microphone. Phones
  can't share their screen.

## The code

`src/calls/core.js` (who is in a call, the room's number, the keys), `room.js` (the connection), `view.js` (what you see),
`popout.js` (the floating window), `record.js` (the line a DM keeps), `settings.js`; `calls/` (LiveKit's library and Hive's worker, loaded when someone joins); `tools/calls-server/` (the
server). Tests: `node tools/calls-server/test.mjs`, and `tools/bench/calls.mjs` (three people in real calls).
