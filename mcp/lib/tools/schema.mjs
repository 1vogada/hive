// ---------- tools: the argument shapes and hints they share ----------
export const SERVER = { type: "string", description: "Server name (case-insensitive) or id from hive_list_servers. May be omitted when only one server is configured." };
export const CHANNEL = { type: "string", description: "Channel name with or without '#', e.g. \"general\" or \"#general\" (case-insensitive), or its id from hive_list_channels. With the '#' it is always a name." };
export const MSG_ID = { type: "string", description: "Message id (a number, as returned by hive_read / hive_wait_for_messages)." };
export const RO = { readOnlyHint: true, openWorldHint: true };
// hive_read / hive_search / hive_wait_for_messages: reading in a view-once server posts a small signed "seen"
// row (that is what makes view-once messages disappear), and hive_list_servers finishes pending joins (a
// roster entry): not read-only, but nothing they write changes or removes anyone's content
export const READS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
