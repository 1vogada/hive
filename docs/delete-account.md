# Deleting your account

Settings → My Account → **Delete my account…**, the last row. The window has two steps: what goes and what stays, then your
password. It also offers to make an [encrypted backup](backup.md) first.

**Gone for good:** the username, your identity and server list, friends, settings, read markers, Notes to self, the
directory entry people find you by, and every sign-in. The recovery code stops working. Hive on the device you do it on is
erased as well.

**What stays:**

- Messages you sent. They belong to the servers and chats they're in, and only people with those keys can read them.
  Delete the ones you don't want there before you delete the account.
- What your other devices keep. They're signed out, but Hive there still has your identity and servers until you use Clear
  local data on them.
- Servers you own. Nobody else can become the owner afterwards, so hand them over or delete them first; the window names
  them.

"Leave my servers too" (on unless you untick it) posts a leave in every server you don't own, so you're off the
member lists. Your other devices leave those servers too, the next time Hive is open there.

The username is free again: someone else can take it later. Friends who had you before won't mix the two up, because Hive knows people by
their key and not by the name.

Code: `src/account/devices.js` (deleteAccountFlow), `hive_delete_account` in `setup-devices.sql`.
