# Warnings (/warn, !warn)

Moderators warn members like a Discord moderation bot does. No database change: warnings are signed settings events
in the server's own log (`{k:"warn", uid, wid, reason}`, `{k:"unwarn", uid, wid}` with `wid: "*"` for all), checked
by every app the same way as kicks and timeouts, and encrypted with the rest of the server.

- **Who**: anyone with Kick, Ban or Timeout members (so the owner and Administrators too), for a member below their
  own top role. Nobody warns the owner or themselves, and there are no warnings in direct messages. Hive managers
  (Trusted accounts) are an account flag the server log can't check, so in a server they warn with a role like
  everyone else.
- **Commands** (both message boxes; `!` works the same as `/`): `/warn @member [reason]`, `/warnings [@member]`
  (on its own: your own warnings; anyone's for a moderator), `/unwarn @member <number|all>` (numbers as `/warnings`
  shows them, oldest = 1). Names with spaces work (`/warn @Ivo Petkov spam`).
- **With the mouse**: right-click a member (or ⋯ on their profile card) → **Warn**. The window asks for a reason, with a
  few ready ones to click, and shows what they were warned for so far; so do the windows for a timeout, a kick and a ban.
  **Warnings** in the same menu, or on their profile card, opens the list. Server settings → Members says how many
  someone has, and **Show** → Warned shows only them (for moderators; everyone sees their own).
- **The warned member** is told once: a window in Hive (a notification too while they're away), with the reason, who
  warned them and how many warnings they have; **Your warnings** opens the list. Their app remembers what it already
  showed (`hive-warn-seen-<server>`).
- The list is a panel beside the messages, newest first with who and when; moderators can remove one (×), remove all, or
  warn again from there. Each warn and removal is also in the audit log. At most 100 are kept per member.
