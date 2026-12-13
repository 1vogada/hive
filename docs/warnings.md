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
  shows them, oldest = 1). Names with spaces work (`/warn @Ivo Petkov spam`). Right-click a member: **Warn…** and
  **Warnings (n)**.
- **The warned member** is told once: a dialog in Hive (a notification too while they're away), with the reason, who
  warned them and how many warnings they have. Their app remembers what it already showed (`hive-warn-seen-<server>`).
- The warnings panel lists them newest first with who and when; moderators can remove one (×), remove all, or warn
  again from there. Each warn and removal is also in the audit log. At most 100 are kept per member.
