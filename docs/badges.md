# Badges and name styles

## Badges

A small mark a server gives to people, such as 🏆 Winner 2026. It's only a picture: a badge gives no rights.

Everything is in Server settings → **Badges**. Making and giving them needs Manage server; everyone else can look at who has which.

- **Make one**: **New badge**, at the top of the page (in the middle while there is none yet): an emoji, a name (up to 30 characters) and, if you like, who gets it. Up to 40 per server.
- **Change it**: click it in the list. Its page shows how it looks in a message and on a profile while you change the emoji or the name; **Save** comes up at the bottom.
- **Give it**: **Give it to…** on its page, or in its ⋯ menu in the list: one person or many at once. The database takes only so many changes a minute from one network, so a badge for a whole big server takes a while: the window says how far it is, and closing it stops there. Or right-click a member → **Badges** (also in the ⋯ menu on their profile card).
- **Take it back**: ✕ behind the person on the badge's page, or the same member menu. People who left the server are listed there too, marked "Left the server".
- **Delete it**: **Delete badge…** at the end of its page, or in its ⋯ menu in the list. It says how many people lose it.
- **Where it shows**: the first three after the name in messages and the member list (hover for the names), all of them with their names on the profile card. Not in DMs.

## Name styles

Edit profile → **Name style**: one colour, two colours as a gradient, and a glow or a shimmer. It shows in every server you're in, wins over the colour of your role, and gets lighter or darker where a theme needs that to stay readable. The shimmer stands still when reduced motion is on.

To see plain names: User settings → Messages → **Name styles** off. That's for you only.

## How it works

Badges are two settings in the signed settings log, sealed like every setting: `{k:"server-setting", key:"badge", value:{id, e: emoji, n: name}}` (an empty `n` deletes it) and `{key:"badge-give", value:{id, u: user id, on}}`. The same replay rules as other settings apply, so only people with Manage server can change them, and every change is in the audit log. Someone who moves to a new key keeps their badges. Code: `src/server/badges.js`.

A name style is the profile field `ns: {a, b, fx}` (`src/people/name-style.js`), checked on arrival: two `#rrggbb` colours and an effect from a fixed list, so nobody can put other styles on your screen. No database change; older apps ignore both.
