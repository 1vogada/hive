# Your profile

Your name, pronouns, picture, banner and About me show on your profile card in every server you're in: Settings → Profile, or **Edit profile** on your own card.

## A different picture (and nickname) per server

Click a server's name at the top left → **Your nickname and picture here…**, then **Server picture** → Upload… and Save. That server shows it instead of your usual picture everywhere: messages, the member list and your card. Remove it there to go back. It's the "Only in <server>" part of Edit profile; Settings → Profile has a list to pick another server.

## Local time and birthday

Edit profile → **Local time** and **Birthday**. Both say "Don't show it" until you pick something.

- **Local time**: your card says what time it is where you are and how far that is from the reader's own time. It's a fixed time zone you pick (this device's is at the top): it doesn't follow you when you travel, and choosing it does tell people in your servers roughly where you live.
- **Birthday**: day and month, never a year. On the day the card says "today 🎂".

They are the fields `tz` and `bd` of the signed profile event (`src/people/local-time.js`), encrypted with each server's key like the rest of your profile. Pick "Don't show it" to clear one again.

## A private note about someone

Click someone's name: under **Note (only you see it)** you can write up to 400 characters. It saves by itself. Only you see it, wherever you meet them. On your account it's encrypted with your own key, so it is on all your signed-in devices and the server can't read it. The other person, bots and plugins never get it. Without an account it stays in this browser. (`src/people/private-notes.js`; about 150 KB in all, the oldest go first after that.)
