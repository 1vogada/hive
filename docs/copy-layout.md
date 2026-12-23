# Copy a server's layout

Make a new server that starts with the same channels and roles as one you're in.

- **Where**: click the server's name at the top left → **New server like this one** (also in Server settings → Overview). Or the **+** in the server list → **Create a server** → Start with: **The layout of another one**, and pick it under **Copy from**, which says how many channels and roles that is.
- **Copied**: roles (name, colour, permissions, order), categories, the channels you can see with their topic, type, settings and role permissions, the [role picker](role-picker.md) and the welcome screen. You own the new server.
- **Not copied**: messages, members and who has which role, permissions for single members, who was let speak on a stage, bans, invites, the server's icon and description, emoji, [custom commands](commands.md), plugins and bots. A channel that isn't encrypted becomes an encrypted one that AI members can read ([AI modes](ai-modes.md)).

A big server takes a minute or two: the app sends no more steps at a time than the database takes from one network (`src/server/send-many.js`). The window shows how far it is: leave it open until it says that the server is made. Then **Invite people** opens in it. **Cancel** calls it off, also half-way: what was made by then is deleted again.

When something couldn't be copied, it says what. If the connection broke off half-way, **Try the rest again** goes on where it was, **Open it as it is** leaves it at that.

It sends the same signed settings events as making everything by hand, with new ids (`src/server/copy-layout.js`), so there is no database change. Bots can export and apply a layout too: `hive_layout_export` and `hive_layout_apply` ([mcp/README.md](../mcp/README.md)).
