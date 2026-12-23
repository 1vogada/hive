# Encrypted backup

Settings → Devices & Data → **Encrypted backup** → **Back up…**. One `.hivebackup` file, locked with a password you
pick for it. The window has three steps: what goes in it, the file's password, and the work itself, which you can stop.
If it was stopped or didn't work, the window says so and there is no file.

**In it:** your identity, your servers and their keys, the keys of your direct messages, friends, private nicknames and
notes about people, Notes to self, drafts, settings, and the text of every chat and thread you can read (pick **Only the
keys** to leave the chats out; the rest is in it either way).

**Not in it:** pictures and other files (their names are), view-once and disappearing messages, hidden notes, your account's
sign-in, the AI key, plugins, and messages still waiting to go out.

## The warning

The file is all of you: whoever opens it can read everything in it and write as you, and nothing can take that back. So making one
is loud:

- the window says so before and after, and names what couldn't be read (a chat to its start, Notes to self),
- **every device signed in to your account gets a red strip**, "YOUR HIVE HAS BEEN EXPORTED", with when and on which
  device. It stays until you answer it on that device, and "It wasn't me" says what to do,
- Settings → Devices & Data lists the exports from then on.

The note is saved to your account before the file is handed over: if that fails, there's no file, and while it is on its way it
is too late to stop. It tells *you*, in case
somebody else used your computer. It isn't proof against someone who changed Hive's code or copied the browser's storage. People in
your servers aren't told.

## Opening one

**Open a backup** → **Choose a file…** (also on the first page of the setup, for a new device) asks for the file's password
and says whose it is, when it was made and what is in it. Then:

- **Read the chats** shows them from the file, offline: the chats on the left, with a search through all of them.
- **Restore on this device…** replaces the Hive in this browser with the one in the file and reloads, in every tab where it
  is open. Chats load from the database again with the restored keys. You're in its servers again, also in one you left
  since. Sign in to your account afterwards.

It doesn't bring back a deleted account, or messages into a database they're gone from. A forgotten file password can't be
recovered.

## The file

`HIVEBACKUP1`, a random salt, the rounds and an IV, then AES-256-GCM over gzipped JSON. The key comes from the password with
PBKDF2-SHA256, 600 000 rounds. Code: `src/account/backup.js`.
