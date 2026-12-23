# Copy a server's layout

Make a new server that starts with the same channels and roles as one you're in.

- **Where**: click the server's name at the top left → **New server like this one** (also in Server settings → Overview). Or the **+** in the server list → **Create a server** → Start with: **The layout of another one**, and pick it under **Copy from**, which says how many channels and roles that is.
- **Copied**: roles (name, color, permissions, order), categories, the channels you can see with their topic, type, settings and role permissions, the [role picker](role-picker.md) and the welcome screen. You own the new server.
- **Not copied**: messages, members and who has which role, permissions for single members, bans, invites, the server's icon and description, emoji, [custom commands](commands.md), plugins and bots. A channel that isn't encrypted becomes an encrypted one that AI members can read ([AI modes](ai-modes.md)).

A big server takes a minute or two: after the first 50 steps the app sends about one a second, so the database's limit per network isn't reached. The window shows how far it is: leave it open until it says that the server is made. Then **Invite people** opens in it. When something couldn't be copied, it says what.

It sends the same signed settings events as making everything by hand, with new ids (`src/server/copy-layout.js`), so there is no database change. Bots can export and apply a layout too: `hive_layout_export` and `hive_layout_apply` ([mcp/README.md](../mcp/README.md)).
