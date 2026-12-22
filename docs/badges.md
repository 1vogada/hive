# Badges and name styles

## Badges

A small mark a server gives to people, such as 🏆 Winner 2026. It's only a picture: a badge gives no rights.

- **Make one**: Server settings → Badges → **New badge…**: an emoji and a name (up to 30 characters). Up to 40 per server. Needs Manage server.
- **Give it**: tick people right after making it, later with **Who gets it…**, or right-click a member → **Badges…** (also in the ⋯ menu on their profile card).
- **Where it shows**: the first three after the name in messages and the member list (hover for the names), all of them with their names on the profile card. Not in DMs.

## Name styles

Edit profile → **Name style**: one color, two colors as a gradient, and a glow or a shimmer. It shows in every server you're in, wins over the color of your role, and gets lighter or darker where a theme needs that to stay readable. The shimmer stands still when reduced motion is on.

To see plain names: User settings → Messages → **Name styles** off. That's for you only.

## How it works

Badges are two settings in the signed settings log, sealed like every setting: `{k:"server-setting", key:"badge", value:{id, e: emoji, n: name}}` (an empty `n` deletes it) and `{key:"badge-give", value:{id, u: user id, on}}`. The same replay rules as other settings apply, so only people with Manage server can change them, and every change is in the audit log. Someone who moves to a new key keeps their badges. Code: `src/server/badges.js`.

A name style is the profile field `ns: {a, b, fx}` (`src/people/name-style.js`), checked on arrival: two `#rrggbb` colors and an effect from a fixed list, so nobody can put other styles on your screen. No database change; older apps ignore both.
