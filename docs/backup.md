# Encrypted backup

Settings → Devices & Data → **Encrypted backup**. One `.hivebackup` file, locked with a password you pick for it.

**In it:** your identity, your servers and their keys, the keys of your direct messages, friends, private nicknames and
notes about people, Notes to self, drafts, settings, and (unless you untick it) the text of every chat and thread you can
read.

**Not in it:** pictures and other files (their names are), view-once and disappearing messages, your account's sign-in, the
AI key, plugins, and messages still waiting to go out.

## The warning

The file is all of you: whoever opens it can read everything in it and write as you, and nothing can take that back. So making one
is loud:

- the dialog says so before and after,
- **every device signed in to your account gets a red strip**, "YOUR HIVE HAS BEEN EXPORTED", with when and on which
  device. It stays until you answer it on that device, and "It wasn't me" says what to do,
- Settings lists the exports from then on.

The note is saved to your account before the file is handed over: if that fails, there's no file. It tells *you*, in case
somebody else used your computer. It isn't proof against someone who changed Hive's code or copied the browser's storage. People in
your servers aren't told.

## Opening one

**Open a backup** (also on the first page of the setup, for a new device) asks for the file's password, then:

- **Read the chats** shows them from the file, offline.
- **Restore on this device** replaces the Hive in this browser with the one in the file and reloads. Chats load from the
  database again with the restored keys. Sign in to your account afterwards.

It doesn't bring back a deleted account, or messages into a database they're gone from. A forgotten file password can't be
recovered.

## The file

`HIVEBACKUP1`, a random salt, the rounds and an IV, then AES-256-GCM over gzipped JSON. The key comes from the password with
PBKDF2-SHA256, 600 000 rounds. Code: `src/account/backup.js`.
