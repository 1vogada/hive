// Changing the shortcuts (src/settings/keys.js): what a key press is on different keyboards, what is refused, what a
// saved setting may hold. node tools/keys.test.mjs
import { KEY_ACTS, KEY_HIDDEN, keyCombo, keyParts, keyRefused, normKeys } from "../src/settings/keys.js";

let bad = 0, n = 0;
const is = (what, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(ok ? "  ok  " : "  FAIL", what, ok ? "" : JSON.stringify(got) + " instead of " + JSON.stringify(want)); };
const ev = (key, code, mods = "") => ({ key, code, ctrlKey: mods.includes("c"), metaKey: mods.includes("m"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });

is("Ctrl+K", keyCombo(ev("k", "KeyK", "c")), "Mod+K");
is("Cmd+K", keyCombo(ev("k", "KeyK", "m")), "Mod+K");
is("Ctrl+K on a Bulgarian layout", keyCombo(ev("к", "KeyK", "c")), "Mod+K");
is("Ctrl+A on AZERTY goes by the letter", keyCombo(ev("a", "KeyQ", "c")), "Mod+A");
is("Ctrl+/ on a German layout (Shift+7)", keyCombo(ev("/", "Digit7", "cs")), "Mod+/");
is("Ctrl+Shift+/ on a US layout", keyCombo(ev("?", "Slash", "cs")), "Mod+Shift+/");
is("Alt+J on a Mac (types ∆)", keyCombo(ev("∆", "KeyJ", "a")), "Alt+J");
is("Alt+Shift+Up", keyCombo(ev("ArrowUp", "ArrowUp", "as")), "Alt+Shift+ArrowUp");
is("Ctrl alone is nothing", keyCombo(ev("Control", "ControlLeft", "c")), "");
is("Enter is nothing", keyCombo(ev("Enter", "Enter", "c")), "");

const all = [...KEY_ACTS, KEY_HIDDEN];
is("every default may be one", all.filter((a) => keyRefused(a[1])).map((a) => a[0]), []);
is("no two defaults are the same", new Set(all.map((a) => a[1])).size, all.length);
is("the list that everything shows doesn't name the hidden notes", KEY_ACTS.filter((a) => /hidden|flash/i.test(a.join(" "))), []);
for (const k of ["K", "Shift+K", "ArrowUp", "Mod+T", "Mod+Shift+W", "Mod+C", "F5", "Alt+F4", "Alt+ArrowLeft", "Mod+ArrowLeft", "Mod+Alt+E", "Mod+Escape", "", "Alt+Mod+K"]) is(`refused: ${k || "nothing"}`, !!keyRefused(k), true);
for (const k of ["Mod+J", "Alt+1", "F8", "Mod+Shift+K", "Alt+PageDown", "Mod+Alt+ArrowUp", "Mod+="]) is(`allowed: ${k}`, keyRefused(k), "");

is("a saved setting keeps only known, changed and allowed ones", normKeys({ quick: "Mod+J", side: "", list: "Mod+/", chUp: "K", evil: "Mod+J", settings: 5, flash: "Mod+J" }), { quick: "Mod+J", side: "", flash: "Mod+J" });
is("a broken one is empty", [normKeys(null), normKeys("x"), normKeys([])], [{}, {}, {}]);
is("shown on a PC", keyParts("Mod+Alt+ArrowUp", false), ["Ctrl", "Alt", "↑"]);
is("shown on a Mac", keyParts("Mod+Alt+ArrowUp", true), ["⌘", "⌥", "↑"]);
console.log(bad ? `\n${bad} of ${n} failed` : `\nall ${n} passed`);
process.exit(bad ? 1 : 0);
