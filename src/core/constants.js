// =====================================================================
// Hive: end-to-end encrypted servers and channels on a static page.
//
// Every server has a 32-byte secret. The invite link is  <page>#<secret>.
// The part after # never leaves the browser. From the secret we derive:
//   key       AES-GCM key for everything in the server
//   id        public hash that groups the server's rows in the database
//   metaRoom  hash of the server's settings log (name, channels)
//   room(ch)  hash for each channel
// The database only sees those hashes and ciphertext.
//
// Exception: a channel created as "not encrypted" stores its rows as plain
// JSON (iv = "plaintext") so tools like Claude can read it with the public key.
//
// Rows in a channel are events: msg, edit, del, react. Edits/deletes only
// count when they come from the same sender id as the original message.
// =====================================================================

export const $ = (id) => document.getElementById(id);
export const enc = new TextEncoder();
export const dec = new TextDecoder();
export const cfg = window.CHAT_CONFIG || {};
// ?demo in the address forces demo mode (handy for testing without touching the real database)
export const DEMO = !cfg.supabaseUrl || !cfg.supabaseAnonKey || new URLSearchParams(location.search).has("demo");
export const MAX_LEN = 2000;
export const LONG_MAX = 10000;     // with Send long messages, and in DMs (see long messages)
export const CT_MAX = 12000;       // the database's limit on a row's ct (setup.sql); longer rows are compressed first
export const HISTORY = 200;
export const PAGE = 1000;          // rows per request when reading forward by id (Supabase's own max is 1000)
export const MAX_PAGES = 30;       // per full read of one room: anyone with the public key can flood a room with junk rows
export const GROUP_MS = 5 * 60 * 1000;
export const PLAIN_IV = "plaintext";
export const QUICK = ["👍", "❤️", "😂", "😭", "🔥", "💀"];
// only used when the full emoji list (emojibase-data, loaded from jsDelivr) can't be fetched
export const FALLBACK_EMOJI = [
  "😀", "😁", "😂", "🤣", "😭", "🥲", "😅", "😊", "😍", "🥰", "😘", "😎", "🤓", "🤔", "🤨", "😐", "🙄", "😏", "😬", "😮",
  "😱", "😳", "🥺", "😢", "😤", "😡", "🤬", "🤯", "😴", "🤤", "🤢", "🤮", "🥵", "🥶", "😈", "💀", "☠️", "👻", "🤡", "💩",
  "👍", "👎", "👌", "✌️", "🤞", "🤙", "👋", "👏", "🙌", "🙏", "💪", "🫡", "🫶", "👀", "🧠", "🫩", "🤫", "🤧", "🥀", "💔",
  "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💯", "🔥", "✨", "⭐", "🎉", "🎊", "✅", "❌", "⚠️", "❓", "❗", "💤",
  "🐝", "🍯", "🌻", "🐶", "🐱", "🐸", "🦆", "🍕", "🍔", "🍟", "🌮", "🍺", "☕", "🎮", "💻", "📱", "🖨️", "📦", "🚀", "🏆",
  "😔", "😮", "✌️", "💯",
];
export const MAX_FILE = 10 * 1024 * 1024;
export const MAX_FILES = 10;
export const BUCKET = "hive";
