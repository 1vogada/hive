# Accounts: your identity, servers, favorites and settings on every device

Accounts are optional; chatting needs no account. A Hive account keeps, for every device you sign in on:

- **your identity**: the signing key your roles and ownership are tied to, so you are the same person (same roles, same servers you own) everywhere,
- **your server list**: signing in on a new device joins all your servers; what you join or leave on one device, the others join or leave too,
- GIF favorites (star a GIF [in the picker](emoji-and-gifs.md#gifs), or right-click one in the chat) and your settings.

How to use it:

- Settings → My Account → **Create an account** or **Sign in**. An account is a username and a password, no email. The same page says what an account does for you, and later whether your identity and servers sync on this device.
- Both are one window with two tabs, **Sign in** and **Create an account**. The [first visit](#the-first-visit) offers it too, and so does the page you see while you have no server. What isn't right is said at the box it belongs to; the eye shows a password, and Hive says when Caps Lock is on.
- A new account gets a recovery code (like `ABCD-EFGH-JKLM-NPQR`), shown once, on a page of its own: **Copy** it or **Save as a file**, tick **I saved my recovery code**, then **Done**. It is the only way back in if you forget the password. **Forgot the password?**, under the password box, takes the code and a new password, and gives you a new code (the old one stops working). Nobody can reset it for you.
- 10 wrong passwords or codes in a row lock the account for 15 minutes.
- Changing the password (Settings → My Account → Password → **Change…**) signs out your other devices. **Sign out of this device**, at the end of the same page, keeps this device's identity and servers, unless you tick "Remove everything from this device too" (for a computer other people use; signing in again brings them back). Hive open in another tab of this browser is emptied with it. What you changed last is saved to the account first. If that doesn't work, Hive says what would be lost before it removes anything.
- A new password needs at least 10 characters and can't be a common one, only numbers, or your username (`pwWeak`, `src/account/server-list.js`). The bar under the box says how good it is while you type. Older, shorter ones keep working; change yours if it's short. Check: `tools/bench/signout.mjs`.
- Signing in on a device that already had its own identity switches it to the account's identity (the page reloads). In each server where only the old identity was a member, the device posts a "rekey" signed by the old key and agreed to by the new one, and the roles move over. Where both identities are members already, the old one keeps its roles and the account's identity keeps its own (ask an admin to give them again if needed).
- Signing in with **another** person's account on a device an account already used clears what the first person left there: friends, DMs and groups, drafts, settings, their AI key, installed plugins, name and profile. None of it goes into the new account; the first person's own account keeps its copy (drafts, plugins and the AI key live on the device only, so those are gone). A tab where the first person still had Hive open starts again as the new one. Check: `tools/bench/takeover.mjs`.
- Accounts made before `setup-accounts-v2.sql` move to the new sign-in the next time they sign in, and get a new recovery code then (shown once).

## Settings on several devices

What you change is on your account a moment later. Your other devices take it over when Hive starts there, and whenever they save something themselves.

- What you changed on a device counts, for that one setting; everything else is as the account has it. So a tab that stayed open for days, a laptop that was offline or one with a wrong clock never puts its old settings over newer ones.
- The same setting changed on two devices: the one that saves last wins. A list (words that alert you, say) is one setting. Your
  own themes and your server folders count one by one: a theme made here goes beside one made there, and opening a folder
  doesn't undo what another device did to it.
- A change made without a connection, or right before you close Hive, waits on that device and is saved as soon as it can be.
- A mute or a custom status that runs out ends once the device has the account's newest settings.
- Saved messages with their reminders, and favourite GIFs, go one by one: what one device saves or takes out never takes away
  what another one saved meanwhile. A reminder is known on the others within minutes
  ([Remind me about a message](message-tools.md#remind-me-about-a-message)).
- Without an account there is nothing between devices, but two tabs of one browser share their settings: what you change in
  one is there in the other at once. Servers, friends, groups, private nicknames and notes about people from both are kept, too.

Code: `settingsSync` in `src/settings/sync.js` and the rules in `src/settings/merge.js` (`node tools/settings-merge.test.mjs`);
`savedMsgs` in `src/chat/saved.js`, `gifFavs` in `src/features/gifs.js`.

## Your name and profile on several devices

What people see of you is in your servers, in events that only you can sign; the account doesn't keep it. Each of your devices
has a copy of your name, your profile and the picture you use in one server only.

- A new device takes them over from your servers. Until it has read the first one it shows your username, and it posts nothing.
  With a new account the username is your name until you type another one.
- What you change on a device goes to every server, and your other devices read it there. The newest change counts, by the order
  in which the database got them, so a wrong clock doesn't matter. Your name and the rest of the profile count separately.
- A device only posts what was changed on it. A tab that stayed open for days or a laptop that was offline doesn't bring an old
  name or picture back, and a profile you clear stays cleared.
- What you change without a connection is posted once there is one again, also after a restart.
- Until 23 December 2026, signing in on a new device put your username and an empty profile in every server. A device that still
  has your name and profile keeps them and puts them back there, also when a device that still runs an older Hive does it again.

Code: `rosterSync` and the rules above it in `src/server/rekey.js`, `myCopy` in `src/people/profiles.js`.

## The first visit

A browser that has nothing of Hive yet starts with a few questions, one at a time (`setupWizard`, `src/account/setup.js`). **Skip setup** is on every one of them, and nothing is chosen for you:

1. **How you want to use Hive**: with an account (create one, or sign in), on this device only, or as a guest. A guest lives in that tab and is gone when you close it; the bar on top moves it into an account before that. **Restore from a backup…** is here too ([encrypted backup](backup.md)).
2. **What people call you**, with a message the way others will see it. A picture, pronouns and an about me come with your first server.
3. **Your look**: themes that change Hive as you click them, and **Lighter effects** for a slower computer.
4. **Notifications**: what one looks like. The browser only asks when you click **Turn on notifications**.
5. **Your first server**: paste an invite, create one, or add a friend. Opened with an invite link, the first question already says that it waits, and Hive asks about that server at the end.

Settings → My Account → **Setup wizard** → **Start** runs it again.

## Setting it up

Run `setup-accounts.sql` and then `setup-accounts-v2.sql` in the SQL Editor (after `setup.sql`). They add tables plus functions the page calls with the anon key. The tables themselves can't be read or written with that key. Each account can store up to 20 keys of 256 KB each. Favorites use one key (`gif_favs`); when they would go over 256 KB the oldest are dropped.

## What the database (and whoever runs it) can see

The password and the recovery code never leave your browser. The browser stretches each one with PBKDF2-SHA256 (600 000 rounds, salted with the username) and splits the result with HKDF into an **auth** value and a **vault** key. Only auth goes to the database, which stores it as a bcrypt hash. The recovery code is made by the browser too.

| The database operator sees | They never see |
| --- | --- |
| usernames, when accounts were made, failed tries | your password or recovery code |
| bcrypt hashes of auth and recovery auth (values derived from the password and code, not the password and code) | your identity's private key |
| session tokens as SHA-256 hashes | server secrets (invite links), server names in your list |
| encrypted blobs: the vault (a random vault key, encrypted twice: with the password's and with the recovery code's vault key), the identity and the server list (encrypted with the vault key), their sizes and when they change | the vault key itself |
| GIF favorites and settings (as before; settings hold no secrets, only server ids and channel ids) | |

Someone who copies the database can still try to guess a weak password offline (bcrypt, then 600 000 PBKDF2 rounds per guess for the vault), so use a good password. The recovery code (80 random bits) can't be guessed.

**If you forget both the password and the recovery code, your identity and synced server list are gone for good.** Nobody, including whoever runs the database, can get them back. Your devices keep what they have locally; servers can be joined again with their invite links, and roles and ownership can be given to your new identity again by the server's owner or admins.

Older app versions still work with accounts that haven't moved to the new sign-in yet; once an account has moved, only the new app can sign in to it.

In demo mode a stand-in in the browser's localStorage plays the database, so you can try accounts without Supabase. It is not secure, so don't use a real password there.
