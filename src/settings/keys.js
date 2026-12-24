// ---------- changing the shortcuts: which there are, and what may be one ----------
// A shortcut is text: "Mod+Alt+Shift+K" (Mod: Ctrl, or Cmd on a Mac; the parts in this order). prefs.keys {id: text} has
// only the changed ones, "" for one that is off. What runs them: settings/shortcuts.js. Nothing here touches the page.
// [id, default, what it does]
export const KEY_ACTS = [
  ["quick", "Mod+K", "Quick switcher: jump to a server, channel or thread"],
  ["chUp", "Alt+ArrowUp", "Previous channel"],
  ["chDown", "Alt+ArrowDown", "Next channel"],
  ["unUp", "Alt+Shift+ArrowUp", "Previous unread channel"],
  ["unDown", "Alt+Shift+ArrowDown", "Next unread channel"],
  ["srvUp", "Mod+Alt+ArrowUp", "Previous server"],
  ["srvDown", "Mod+Alt+ArrowDown", "Next server"],
  ["areaNext", "F6", "Next part of the window: servers, channels, messages, message box, members"],
  ["areaPrev", "Shift+F6", "Previous part of the window"],
  ["side", "Mod+\\", "Show or hide the channel list"],
  ["settings", "Mod+,", "User settings"],
  ["list", "Mod+/", "The list of shortcuts"],
];
// not one of them, so that no list or search names the hidden notes to someone who looks at the screen: settings/shortcuts.js
// shows it only while they are open
export const KEY_HIDDEN = ["flash", "Mod+.", "Flashlight on or off, in hidden notes"];
const KEY_CODES = {
  Slash: "/", Backslash: "\\", Comma: ",", Period: ".", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`",
};
const KEY_NAMED = /^(F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Insert|Delete)$/;
const KEY_PARTS = /^(Mod\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|[-/\\,.;'[\]=`]|F\d{1,2}|[A-Z][A-Za-z]+)$/;
// the key's name, whatever the keyboard's language: a Latin letter or digit as typed, else the key's place (Ctrl + К on a
// Bulgarian layout is Ctrl + K), "" for one that can't be in a shortcut
function keyName(e) {
  if (/^[a-z0-9]$/i.test(e.key)) return e.key.toUpperCase();
  if (KEY_NAMED.test(e.key)) return e.key;
  const c = String(e.code || "");
  return Object.values(KEY_CODES).includes(e.key) ? e.key : KEY_CODES[c] || (/^(Key|Digit)(.)$/.exec(c) || [])[2] || "";
}
// the shortcut a key press is, "" when it isn't one (yet)
export function keyCombo(e) {
  const n = keyName(e);
  if (!n) return "";
  // a sign that takes Shift on this keyboard ("/" on a German one): the Shift isn't part of the shortcut
  const typed = e.shiftKey && Object.values(KEY_CODES).includes(e.key) && KEY_CODES[e.code] !== e.key;
  return (e.ctrlKey || e.metaKey ? "Mod+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey && !typed ? "Shift+" : "") + n;
}
// why this can't be a shortcut, "" when it can
export function keyRefused(k) {
  const m = KEY_PARTS.exec(k);
  if (!m) return "That key can't be a shortcut.";
  const [, mod, alt, shift, n] = m;
  if (n.length > 1 && !KEY_NAMED.test(n)) return "That key can't be a shortcut.";
  if (!mod && !alt && !/^F\d/.test(n)) return "Add Ctrl or Alt, or it would go off while you type.";
  if ((mod && !alt && /^[TNWR]$/.test(n)) || /^(F5|F11|F12)$/.test(n) || (alt && n === "F4") || (alt && !mod && /^(ArrowLeft|ArrowRight|Home)$/.test(n))) return "Your browser keeps that one for itself.";
  if (mod && !alt && !shift && /^[CVXAZY]$/.test(n)) return "That one is for copying, pasting and undoing.";
  if (mod && !alt && /^(Arrow|Home$|End$|Delete$)/.test(n)) return "That one moves around in the text you type.";
  if (mod && alt && n.length === 1) return "Ctrl + Alt with a letter or sign types a character on many keyboards.";
  return "";
}
export function normKeys(o) {
  const r = {};
  if (o && typeof o === "object") for (const [id, d] of [...KEY_ACTS, KEY_HIDDEN]) if (Object.hasOwn(o, id) && typeof o[id] === "string" && o[id] !== d && (o[id] === "" || !keyRefused(o[id]))) r[id] = o[id];
  return r;
}
// the parts to show, "Ctrl", "Shift", "↑" (⌘ and ⌥ on a Mac)
export function keyParts(k, mac) {
  const m = KEY_PARTS.exec(k);
  if (!m) return [];
  const arrow = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", PageUp: "Page up", PageDown: "Page down" };
  return [m[1] && (mac ? "⌘" : "Ctrl"), m[2] && (mac ? "⌥" : "Alt"), m[3] && "Shift", arrow[m[4]] || m[4]].filter(Boolean);
}
