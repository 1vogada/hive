# AI modes: who can read a channel

Every channel says who can read it, with a small icon in the channel list (hover for the words), a line in Channel info,
and Channel settings → AI. Pick it when you make the channel.

| Mode | Icon | What it means |
|---|---|---|
| **User only** | shield | End-to-end encrypted, and **no AI can read it**. The default for every encrypted channel of a protected server, new and existing. |
| **AI + users** | bot | Encrypted against the database and outsiders, but the server's **AI members** (Claude's MCP server, other bots) can read and post. A banner under the header ("AI can read this channel. Messages here are sent to Claude (Anthropic) or the server's other AI members to be answered."), "· AI can read this" in the message box, the same in its threads, and a notice everyone has to click away once per channel (again after the mode changes). |
| **Open** | globe | A Claude channel: not encrypted at all, anyone with the app's public key can read and post (see [Claude channels](claude-channels.md)). New ones are hidden; an existing one can be encrypted ([Encrypting an open channel](claude-channels.md#encrypting-an-open-channel)). |

- **AI members** carry a BOT tag (member list, profile card, their messages): everyone whose roster entry says `bot: true`
  (the MCP server and `claude-channel` post that themselves; once said, it sticks), and everyone marked by hand:
  right-click a member, or the ⋯ on their profile card → **Mark as bot** (`{k:"bot-mark", uid, on: true}`: the owner,
  Administrators, Manage server or Kick members, for someone below them; anyone may mark themselves). **Remove bot tag**
  (`on: false`) needs the owner or an Administrator, and only takes the mark away: a bot that says it's one itself stays
  one (an admin's mark on top of that just keeps it a bot if it ever stops saying so).
- **How "User only" is enforced (protected servers):** the channel always has its own key (like a private channel's, made
  before its first message), wrapped only to members who aren't AI members. An AI member has no permissions in it at all,
  whatever its roles (also as owner or Administrator): the channel isn't in its list, what it posts there is dropped by every
  app, it can't hand out or change the key, and key events that wrap the key to it are refused. When a member who had the
  key becomes an AI member, the channel gets a new key without them. Switching to **AI + users** makes a new key *without*
  the old one inside: AI members read from the switch on, never what was written while it was user only (people let in
  later read from the switch on too). Switching back makes a new key without the AI members.
- `{k:"channel-settings", id, ai: "none" | "members"}` (Manage channels) changes the mode; `{k:"channel", …, ai: "members"}`
  makes an AI + users channel. Without `ai`, an encrypted channel of a protected server is user only.
- **Unprotected (legacy) servers can't enforce it:** anyone with the invite link has the key to every channel, AI included.
  There User only can't be picked for a new channel, and Channel settings → AI says why; protect the server to get
  user-only channels.
- DMs and groups have no AI modes (no AI members there).
- Not covered: the channel's name, which stands in the server's settings log like every channel's (the server's key opens it,
  so an AI member's program can read it). Messages from before a channel got its own key (an existing channel, from before this version) stay sealed
  with the server key, which AI members have. An older Hive app doesn't know any of this: it can hand a user-only key to
  an AI member (every app of this version and the MCP server refuse that event, but a dishonest bot keeps what it got) and
  may post there with the server key (dropped by every app, but readable with the server key). Keep everyone on the
  current version. What an AI member read while it could, it keeps.
- The MCP server never reads or posts in a user-only channel, even if it somehow got a key; `hive_list_channels` shows each
  channel's `ai` (see [mcp/README.md](../mcp/README.md)).
