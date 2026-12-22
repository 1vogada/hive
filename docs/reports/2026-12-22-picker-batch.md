# Ivo's picks, 22 Dec 2026: account, privacy and notifications

Thirteen of the features Ivo picked, in six pull requests.

| What | Pull request | Page |
|---|---|---|
| Number on the app icon, location out of photos, What's new, hide the chat when you look away, quiet hours, friend online | 44 | [notifications](../notifications.md), [photos and looking away](../looking-away-and-photos.md), [What's new](../whats-new.md) |
| Hide message sizes, change the shortcuts | 49 | [sizes](../hidden-sizes.md), [shortcuts](../shortcuts.md) |
| Panic button | 53 | [panic button](../panic-button.md) |
| Where you're signed in, new sign-in warning, delete my account | 60 | [devices](../devices.md), [deleting your account](../delete-account.md) |
| Encrypted backup | 61 | [backup](../backup.md) |
| Notifications when Hive is closed | after 61 | [push](../push.md) |

## Decisions

- **One SQL file** (`setup-devices.sql`) for the last three. It only adds, so `setup-hardening-2.sql` doesn't have to run again.
- **The export warning** goes to every device of the account, and is written before the file is handed over. People in the
  servers aren't told: a changed app could skip that, so it would promise too much.
- **Confirmed sign-ins stay on the device**, because whoever has the password could change them in the account.
- **Pushes are empty** and subscriptions aren't tied to an account. Tags change with the server's key, so a kicked person
  can't ring anybody; the price is that closed devices miss that server until Hive is opened there once.

## Not tried

The push path against a real push server and the live database: that needs the SQL and the function in place. The function was tested
with stand-ins (`tools/push.test.mjs`), the SQL on a throwaway Postgres (`tools/sqltest/run.sh`), the app in demo mode.
