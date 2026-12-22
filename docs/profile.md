# Your profile

Your name, pronouns, picture, banner and About me show on your profile card in every server you're in: Settings → Profile, or **Edit profile** on your own card. Both are the same form, with your card beside it as people will see it while you change things (on a phone above it). Nothing is saved before you press Save, and leaving with changes asks first.

**Name style** (colours and an effect for your name) is described in [Badges and name styles](badges.md).

## Pictures

**Upload…** opens a window that cuts the picture to size: drag it or use the arrow keys, change its size with the slider, the wheel, two fingers or + and -, turn it with ↻ or R. For a profile picture it also shows how small it looks beside a message. The rest of the picture isn't uploaded. The banner without a picture is a colour you pick.

## A different picture (and nickname) per server

Click a server's name at the top left → **Your nickname and picture here…**. That opens the form at **Only in one server** (with one server it says its name), where you can also pick another server. A picture and a nickname set there show in that server instead of your usual ones: in messages, the member list and your card. You can change several servers before you press Save. Remove the picture or empty the nickname to go back. Above your card, **Everywhere** and the server's name switch between the two looks.

## Local time and birthday

Edit profile → **About you** → **Local time** and **Birthday**. Both say "Don't show it" until you pick something.

- **Local time**: your card says what time it is where you are and how far that is from the reader's own time, written with the reader's own clock (Settings → Language & Time). It's a fixed time zone you pick (this device's is at the top): it doesn't follow you when you travel, and choosing it does tell people in your servers roughly where you live.
- **Birthday**: day and month, never a year. On the day the card says "today 🎂".

They are the fields `tz` and `bd` of the signed profile event (`src/people/local-time.js`), encrypted with each server's key like the rest of your profile. Pick "Don't show it" to clear one again.

## Status and custom status

Settings → Status, or a click on your picture at the bottom left.

- **Online, Idle, Do not disturb, Invisible**: Do not disturb holds back popups and sounds, Invisible shows you as offline to everyone. While something is held back the page says so, with a button to end it.
- **Custom status**: an emoji and up to 80 characters next to your name, a few ready-made ones to click, and when it goes away by itself: after 30 minutes, 1 hour or 4 hours, at the end of today, at a time you pick, or never. Picking a ready-made one also picks an end that fits it ("Out for lunch" an hour, "On holiday" never); you can change it before you press Save.

Code: `src/settings/status.js`.

## A private note about someone

Click someone's name: under **Note (only you see it)** you can write up to 400 characters. It saves by itself. Only you see it, wherever you meet them. On your account it's encrypted with your own key, so it is on all your signed-in devices and the server can't read it. The other person, bots and plugins never get it. Without an account it stays in this browser. (`src/people/private-notes.js`; about 150 KB in all, the oldest go first after that.)
