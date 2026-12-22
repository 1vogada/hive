# Your devices

Settings → My Account → **Where you're signed in** lists every device signed in to your Hive account: what it is
("Chrome on Windows"), when it signed in and when it was last here.

- **Sign out** ends that device's sign-in. It stops syncing with your account the next time it's online. What Hive
  already keeps on it (your identity, the servers you're in and their keys) stays there, so someone holding it could
  still read those servers.
- **Also erase Hive on it** (in the same question) is for a lost phone: the next time Hive opens there with internet, it
  removes everything it keeps, as Clear local data does. It can't reach a device that never opens Hive again.
- **Sign out all other devices** does the first one for all of them. Changing your password does too.

## New sign-ins

When someone signs in to your account, every other device you're signed in on shows a strip at the top (and a
notification when Hive isn't in front): what signed in, when, and "Was this you?". **It was me** puts it away on that device.
**Not me** signs it out and takes you to changing your password. An open Hive looks every 5 minutes and whenever you come back
to it.

If someone signs *you* out, Hive says so on that device when it notices, with what to do.

## What the database knows

The time of each sign-in, when each device was last here, and a sealed name it can't read. No addresses and no locations are kept. An
order to erase a device is sealed with your account's vault key and names that one device, so neither the database nor
someone with only a stolen session can make one up. Which sign-ins you've confirmed is kept on each device, not in the
account: whoever has your password could change it there.

Code: `src/account/devices.js`, `setup-devices.sql`.
