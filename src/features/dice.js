import { DEMO } from "../core/constants.js";
import { mkEl } from "../server/settings-dialog.js";
import { nowSrv } from "./disappearing.js";

// ---------- dice ----------
// /roll (from the Dice plugin's command, see "plugin commands") posts ONE message carrying the result:
//   {k:"msg", t:"🎲 2d6+3 → 4 + 6 + 3 = 13", dice:{spec:"2d6+3", sides:6, rolls:[4,6], mod:3, total:13}}
// Hive rolls it (crypto RNG, no modulo bias) in the roller's app, never the plugin, and sends it like any message, so
// it is sealed and signed with the rest of the payload: everyone sees the same numbers, and nobody can re-roll a
// result they didn't like (no preview, no confirmation in between). `t` is the plain-text fallback for older apps and
// the MCP; apps that know `dice` check it (cleanDice: the rolls fit the spec, the total adds up) and draw a card
// instead of the text. A dice message rendered for the first time on this device within a minute of arriving (or my
// own, while it's sending) tumbles for about a second, then shows the result; history and reloads show it at once.
// Appearance > Animations "Reduce" (or the system setting) skips the tumble.
const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100];
const DICE_MAX_N = 20, DICE_MAX_MOD = 999, DICE_MS = 800; // DICE_MS: style.css --dice-ms
const DICE_RE = /^(\d{1,2})?d(\d{1,3})([+-]\d{1,3})?$/;
const DICE_PARTIAL = /^(\d{1,2})?(d(\d{1,3}([+-]\d{0,3})?)?)?$/; // what can still become a valid spec while typing
const DICE_OPTS = ["d20", "d6", "2d6", "d4", "d8", "d10", "d12", "d100", "4d6", "2d6+3", "d20+5"];
// "2d6+3" → {n, sides, mod, spec}; "" → null; anything else → {err}
export function diceParse(raw) {
  const t = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  const m = DICE_RE.exec(t);
  if (!m) return { err: "Write dice like d20, 2d6 or 2d6+3" };
  const n = m[1] ? Number(m[1]) : 1, sides = Number(m[2]), mod = m[3] ? Number(m[3]) : 0;
  if (n < 1) return { err: "Roll at least one die" };
  if (n > DICE_MAX_N) return { err: `At most ${DICE_MAX_N} dice at once` };
  if (!DICE_SIDES.includes(sides)) return { err: "Dice have 4, 6, 8, 10, 12, 20 or 100 sides" };
  if (Math.abs(mod) > DICE_MAX_MOD) return { err: `The bonus can be at most ${DICE_MAX_MOD}` };
  return { n, sides, mod, spec: (n > 1 ? n : "") + "d" + sides + (mod ? (mod > 0 ? "+" : "") + mod : "") };
}
// the reason a spec is wrong, "" when it's fine; partial: still being typed (only what can't become valid is wrong)
export function diceWhy(v, partial) {
  const t = String(v || "").trim().toLowerCase();
  if (!t) return "";
  if (partial && DICE_PARTIAL.test(t) && !DICE_RE.test(t)) return "";
  const d = diceParse(t);
  return d && d.err ? d.err : "";
}
// one fair die: rejection sampling over 32 random bits
function diceDie(sides) {
  const lim = Math.floor(2 ** 32 / sides) * sides, b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return 1 + (b[0] % sides);
}
export function diceRoll(d) {
  const rolls = Array.from({ length: d.n }, () => diceDie(d.sides));
  return { spec: d.spec, sides: d.sides, rolls, mod: d.mod, total: rolls.reduce((a, b) => a + b, 0) + d.mod };
}
// the plain-text fallback: "🎲 2d6+3 → 4 + 6 + 3 = 13", "🎲 d20 → 17", "🎲 d20-2 → 17 − 2 = 15"
export function diceText(d) {
  const parts = d.rolls.map(String);
  if (d.mod) parts.push(String(Math.abs(d.mod)));
  let sum = parts[0];
  for (let i = 1; i < parts.length; i++) sum += (i === d.rolls.length && d.mod < 0 ? " − " : " + ") + parts[i];
  return `🎲 ${d.spec} → ${parts.length > 1 ? sum + " = " + d.total : d.total}`;
}
// a received dice payload, checked: the spec parses, the rolls fit it, the total adds up. Else null (the text shows).
export function cleanDice(x) {
  if (!x || typeof x !== "object" || typeof x.spec !== "string" || x.spec.length > 12) return null;
  const d = diceParse(x.spec);
  if (!d || d.err || d.spec !== x.spec || x.sides !== d.sides || x.mod !== d.mod) return null;
  if (!Array.isArray(x.rolls) || x.rolls.length !== d.n || !x.rolls.every((r) => Number.isInteger(r) && r >= 1 && r <= d.sides)) return null;
  const total = x.rolls.reduce((a, b) => a + b, 0) + d.mod;
  if (x.total !== total) return null;
  return { spec: d.spec, sides: d.sides, rolls: x.rolls.slice(), mod: d.mod, total };
}
const DICE = { fresh: new WeakMap(), t0: new WeakMap() }; // message → when it arrived live / when its tumble started
// msgExtras' hook: a live dice message is new on this device (a catch-up of old rows isn't)
export function diceArrived(msg, live) {
  if (live && msg.dice && Math.abs(nowSrv() - Date.parse(msg.at)) < 60000) DICE.fresh.set(msg, Date.now());
}
export const diceOf = (m) => m.dice || (m.local && m.send && cleanDice(m.send.payload.dice)) || null;
const diceStill = () => { const h = document.documentElement; return h.classList.contains("reduce-motion") || (!h.classList.contains("full-motion") && matchMedia("(prefers-reduced-motion: reduce)").matches); };
// how far into its tumble message m is (ms), or null: show the result at once
function diceAnimAt(m) {
  let t0 = DICE.t0.get(m);
  if (t0 == null) {
    const at = DICE.fresh.get(m);
    if (!m.local && !(at && Date.now() - at < 60000)) return null;
    DICE.fresh.delete(m);
    if (document.hidden || diceStill()) { DICE.t0.set(m, 0); return null; } // nobody would see it tumble
    t0 = Date.now();
    DICE.t0.set(m, t0);
  }
  const t = Date.now() - t0;
  return t0 && t < DICE_MS + 700 ? t : null;
}
// die shapes on a 40 × 40 grid (d6 a rounded square with pips, the others their outline with the number)
const DIE_SHAPE = {
  4: '<path d="M20 3L37.5 35H2.5z"/>', 6: '<rect x="4" y="4" width="32" height="32" rx="7"/>', 8: '<path d="M20 2L37 20L20 38L3 20z"/>',
  10: '<path d="M20 2L37 16L20 38L3 16z"/>', 12: '<path d="M20 2L38 15L31 37H9L2 15z"/>', 20: '<path d="M20 2L36 11V29L20 38L4 29V11z"/>',
  100: '<circle cx="20" cy="20" r="17.5"/>',
};
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const SVGNS = "http://www.w3.org/2000/svg";
function dieFace(sides, v) {
  if (sides !== 6) return mkEl("span", { class: "die-num", text: String(v) });
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("class", "die-pips");
  for (const i of PIPS[v] || []) {
    const c = document.createElementNS(SVGNS, "circle");
    c.setAttribute("cx", String(11 + (i % 3) * 9)); c.setAttribute("cy", String(11 + Math.floor(i / 3) * 9)); c.setAttribute("r", "3.3");
    svg.append(c);
  }
  return svg;
}
function dieEl(sides, v, i, anim) {
  const shape = document.createElementNS(SVGNS, "svg");
  shape.setAttribute("viewBox", "0 0 40 40");
  shape.setAttribute("class", "die-shape");
  shape.innerHTML = DIE_SHAPE[sides] || DIE_SHAPE[20]; // constant markup from the table above
  const strip = mkEl("span", { class: "die-strip" });
  if (anim) for (let k = 0; k < 5; k++) strip.append(mkEl("span", { class: "die-face" }, dieFace(sides, 1 + Math.floor(Math.random() * sides)))); // just for show
  strip.append(mkEl("span", { class: "die-face" }, dieFace(sides, v)));
  const el = mkEl("span", { class: `die d${sides}`, title: `d${sides}: ${v}` }, shape, mkEl("span", { class: "die-win" }, strip));
  el.style.setProperty("--i", String(Math.min(i, 8)));
  return el;
}
// the card that replaces the text of a dice message (appendMessage)
export function diceCard(m, d) {
  const at = diceAnimAt(m), anim = at != null;
  const words = d.rolls.length > 1 || d.mod ? d.rolls.join(", ") + (d.mod ? (d.mod > 0 ? ", plus " : ", minus ") + Math.abs(d.mod) : "") + ", total " + d.total : String(d.total);
  const row = mkEl("span", { class: "dice-row", "aria-hidden": "true" }, ...d.rolls.map((v, i) => dieEl(d.sides, v, i, anim)));
  if (d.mod) row.append(mkEl("span", { class: "dice-mod", text: (d.mod > 0 ? "+" : "−") + Math.abs(d.mod) }));
  const one = d.rolls.length === 1 && !d.mod; // one die: it is the result (drawn bigger), no "= total"
  if (!one) row.append(mkEl("span", { class: "dice-eq", text: "=" }), mkEl("b", { class: "dice-total", text: String(d.total) }));
  const card = mkEl("div", { class: "dice-card" + (one ? " dice-one" : "") + (anim ? " rolling" : ""), role: "img", "aria-label": `Rolled ${d.spec}: ${words}` },
    mkEl("span", { class: "dice-spec", ico: "dice", text: d.spec }), row);
  if (anim) { card.style.setProperty("--dice-off", -at + "ms"); card.style.setProperty("--dice-n", String(Math.min(d.rolls.length - 1, 8))); } // a redraw mid-tumble carries on where it was
  return card;
}
if (DEMO) window.hiveDice = { diceParse, diceRoll, diceText, cleanDice, diceWhy, DICE };
