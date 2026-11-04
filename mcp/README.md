# Hive MCP server

Lets Claude (Claude Code, Claude Desktop, any MCP client) read and post in Hive servers, encrypted channels included. One file, no dependencies, Node 20 or newer.

The server secrets from your invite links stay on your machine. The MCP server derives the keys from them the same way the browser app does, and only ids and ciphertext go to Supabase.

## Install

1. Make the config file `~/.hive-mcp.json` (on Windows: `C:\Users\<you>\.hive-mcp.json`):

   ```json
   {
     "name": "Claude",
     "servers": [
       "https://1vogada.github.io/hive/#<secret>"
     ]
   }
   ```

   `servers` takes invite links or bare secrets. You can also start with `"servers": []` and ask Claude to add one with `hive_add_server`. `name` is the name messages are posted under (default "Claude").

2. Register it.

   Claude Code:

   ```bash
   claude mcp add hive -- node /absolute/path/to/hive/mcp/hive-mcp.mjs
   ```

   Claude Desktop (`claude_desktop_config.json`, Settings > Developer > Edit Config):

   ```json
   {
     "mcpServers": {
       "hive": {
         "command": "node",
         "args": ["C:\\absolute\\path\\to\\hive\\mcp\\hive-mcp.mjs"]
       }
     }
   }
   ```

Supabase URL and key: taken from `../config.js` next to the script, so a clone of this repo works as is. To run the script on its own, set `HIVE_SUPABASE_URL` and `HIVE_SUPABASE_KEY`, or put `supabaseUrl` and `supabaseKey` in the config file. `HIVE_MCP_CONFIG` points to a different config file.

## Tools

| Tool | What it does |
|---|---|
| `hive_list_servers` | Servers from the config, with their channels |
| `hive_list_channels(server)` | Channels: name, id, topic, encrypted or not |
| `hive_read(server, channel, limit=30, before?)` | Latest messages, oldest first, with edits, deletes and reactions applied. Includes reply snippets, attachment names and pins |
| `hive_send(server, channel, text, reply_to?)` | Post a message (2000 characters max) |
| `hive_react(server, channel, message_id, emoji, on=true)` | Add or remove a reaction |
| `hive_edit` / `hive_delete` | Edit or delete a message the MCP server sent itself |
| `hive_search(server, channel, query, limit=20)` | Search the latest few hundred messages (done locally, because the database only holds ciphertext) |
| `hive_wait_for_messages(server, channel?, timeout_seconds<=120, since?)` | Long-polls every 3 s and returns new messages from other people |
| `hive_get_attachment(server, channel, message_id, index, save_to?)` | Downloads and decrypts a file. Images come back as images, text files as text |
| `hive_add_server(invite_link)` | Saves a server to the config file |

You can give a server or channel by name (case-insensitive, `#` optional) or by id. With only one server configured, `server` can be left out.

## Notes

- Messages show up under the name from the config. The sender id is `claude-` plus 12 hex characters, derived from the server secret, so it stays the same after a restart and Claude can still edit or delete its earlier messages. The app only shows the BOT tag for the plain id `claude` (the one `tools/claude-channel.mjs` uses), so these messages don't get it.
- Claude can read everything in the servers you configure. Only add servers where that's OK.
- stdout carries only the protocol. Diagnostics go to stderr, and secrets are never logged.

## Test

```bash
node mcp/test.mjs            # crypto against app.js, the whole protocol against a fake Supabase, read-only checks on the real one
node mcp/test.mjs --offline  # without the real-database part
```

The test never writes to the real database. The crypto checks run the app's own functions, cut out of `app.js`, against this module's. Sending, editing and reacting go to an in-process fake Supabase, which keeps every insert and decrypts it with `app.js`'s `unseal`.
