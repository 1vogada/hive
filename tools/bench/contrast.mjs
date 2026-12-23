// tools/bench/contrast.mjs: can it be read? Every text (4.5:1, large 3:1), icon and control edge (3:1) in every kind of part of
// src/kit/, in every window and on every settings page, in every theme (WCAG 2: 1.4.3, 1.4.11). Worked out from the computed
// styles: colours, see-through fills and opacity laid over each other the way the browser does. What can't be used now (greyed)
// doesn't count, nor text that a theme paints with a gradient.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/contrast.mjs <hive url> [themes] [parts] [only]
//     themes  main (light, dark, paper, midnight, contrast: the default), all, or ids with commas
//     parts   kit (a window, a page, a menu, a month, a side panel made of every part), boxes (tools/bench/windows.mjs), pages
//     only    a pattern for the names of boxes and pages
//   Demo mode only (env.mjs). Exit code 1 if something is too faint.
import { launch, context, open, settle, realErrors } from "./env.mjs";
import { NEEDS, SETUP, WINDOWS } from "./windows.mjs";

const [URL_, THEMES = "main", PARTS = "kit", ONLY = ""] = process.argv.slice(2);
if (!URL_) { console.error("usage: node tools/bench/contrast.mjs <hive url> [main|all|ids] [kit,boxes,pages] [only: a pattern for the names of boxes and pages]"); process.exit(2); }
const MAIN = ["light", "dark", "paper", "midnight", "contrast"], named = new RegExp(ONLY, "i");

// ---- runs in the page: [what, words, ratio, needed] of everything too faint in root
function scan(root) {
  const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), known = new Map();
  const parse = (c) => {
    let v = known.get(c);
    if (v) return v;
    let m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(c), k = 1;
    if (!m) { m = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(c); k = 255; }
    if (m) v = [m[1] * k, m[2] * k, m[3] * k, m[4] === undefined ? 1 : +m[4]];
    else { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255]; }
    known.set(c, v);
    return v;
  };
  const over = (b, f) => [0, 1, 2].map((i) => b[i] + (f[i] - b[i]) * f[3]), blend = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // what is behind el (own: with its own fill), with ink laid on top: [without, with]
  const page = parse(getComputedStyle(document.body).backgroundColor).slice(0, 3);
  const seen = (el, ink, own = true, faint = 1) => {
    const path = []; for (let x = own ? el : el.parentElement; x; x = x.parentElement) { path.unshift(x); if (x.matches("dialog, .ctx, .mf-panel")) break; }
    const inner = own ? null : el;
    const go = (i, back) => {
      if (i === path.length) { const o = inner ? +getComputedStyle(inner).opacity : 1; return [back, over(back, [...ink.slice(0, 3), ink[3] * faint * o])]; }
      const s = getComputedStyle(path[i]), o = +s.opacity, r = go(i + 1, over(back, parse(s.backgroundColor)));
      return o < 1 ? r.map((c) => blend(back, c, o)) : r;
    };
    return go(0, page);
  };
  const shows = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getClientRects().length > 0;
  const idle = (el) => !!el.closest(":disabled, .off, [aria-disabled=true], [inert], .busy, .us-mini, .emo, img, canvas, .avatar, .msg, .thm-p, .fm-top, .wf, .dlg-pic, .fm-pic, .dr-empty, .role-msg"); // (pictures, words on a white board, previews of other themes, a role's colour being tried out, which says itself when it is hard to read, and greyed things)
  const name = (el) => { const c = (x) => (x.className && x.className.baseVal === undefined ? "." + String(x.className).trim().split(/\s+/).slice(0, 3).join(".") : ""); let up = el.parentElement; while (up && !c(up).slice(1)) up = up.parentElement; return `${up ? c(up) + " > " : ""}${el.tagName.toLowerCase()}${c(el)}`.replace(/\.(?=\s|$)/g, ""); };
  const out = [], put = (kind, el, words, r, need) => { if (r < need - 0.005) out.push([kind, name(el), words.trim().replace(/\s+/g, " ").slice(0, 40), Math.round(r * 100) / 100, need]); };
  const strong = document.documentElement.dataset.themeId === "contrast"; // (there a search box has an edge too)
  let n = 0;
  const words = (el, text, pseudo = null) => {
    const s = getComputedStyle(el, pseudo), px = parseFloat(s.fontSize), large = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700), ink = parse(s.webkitTextFillColor || s.color);
    if (!ink[3] || /text/.test(s.webkitBackgroundClip || "")) return;
    const [back, on] = seen(el, ink, true, pseudo ? +s.opacity : 1);
    n++; put(pseudo ? "hold" : "text", el, text, ratio(back, on), large ? 3 : 4.5);
  };
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (el.closest("svg") || !shows(el) || idle(el)) continue;
    const own = [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.data).join("");
    if (/[\p{L}\p{N}?+]/u.test(own) && !el.matches("option, optgroup, select")) words(el, own);
    if (el.matches("input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=hidden]), textarea")) { if (el.value) words(el, el.value); else if (el.placeholder) words(el, el.placeholder, "::placeholder"); }
    if (el.matches("select")) words(el, el.selectedOptions[0] ? el.selectedOptions[0].text : "");
    if (el.matches(".ui-ico")) { const [back, on] = seen(el, parse(getComputedStyle(el).color)); n++; put("icon", el, el.dataset.i || el.parentElement.textContent || el.parentElement.getAttribute("aria-label") || "", ratio(back, on), 3); }
    // an edge: against what is round it and what is in it. (A search box is known by its icon and its words, except in High contrast; a button by its words)
    if (el.matches(".fm-box:not(.ls-find), select, button.fm-choose, .fm-choose.many, .ls-box, .mn-box, .fm-emoji-b, .fm-files, input.fm-hex, input.fm-well, .fm-field > .fm-choose.many") || (strong && el.matches(".ls-find, .mn-q"))) {
      const s = getComputedStyle(el), line = parse(s.borderTopColor);
      if (!parseFloat(s.borderTopWidth) || s.borderTopStyle === "none") continue;
      const [out1, on1] = seen(el, line, false), [in1, on2] = seen(el, line); n++;
      put("edge", el, el.getAttribute("aria-label") || el.textContent || "", Math.min(ratio(out1, on1), Math.max(ratio(in1, on2), ratio(out1, on1))), 3);
    }
    if (el.matches(".us-switch, .mn-sw")) { const [back, on] = seen(el, parse(getComputedStyle(el).backgroundColor), false); n++; put("edge", el, "a switch", ratio(back, on), 3); }
  }
  return { n, out };
}

// ---- one of everything (runs in the app)
const PARTS_OF = `const all = () => { const opt = (l) => [["a", l + " one", "What the first one does"], ["b", l + " two", "What the second one does"], { value: "c", label: l + " three", desc: "Not now", off: "It can't be picked here" }];
  const many = ["Ann", "Ben", "Cid"].map((x) => ({ value: x, label: x, sub: "Member", icon: "users" }));
  return [
    fmGroup({ title: "Rows", desc: "What this part is about.", more: "A longer explanation.", act: { label: "Add", icon: "plus", run: () => {} }, foot: "A line under the card." },
      fmRow({ title: "Name", desc: "One line under it", icon: "bell", value: "On", more: "And more about it", badge: "New" }), fmRow({ title: "Goes on", desc: "To another page", icon: "lock", go: () => {}, value: "Off" }),
      fmRow({ title: "Delete it", desc: "For good", icon: "trash", tone: "danger", go: () => {} }), fmSwitch({ title: "A switch", desc: "What it does", on: true }), fmSwitch({ title: "Another", desc: "What it does", on: false, sub: [fmRow({ title: "Under it", desc: "Belongs to it", value: "3" })] }),
      fmSelect({ title: "Drop-down", desc: "Which one", options: [["a", "One"], ["b", "Two"]], value: "a" }), fmSlider({ title: "Slider", desc: "How much", min: 0, max: 10, value: 4, unit: " px", def: 3 }), fmColor({ title: "Colour", desc: "Of it", value: "#3498db", palette: ["#e91e63", "#3498db"], hex: true, def: "#e91e63" }),
      fmTri({ title: "May post", desc: "Here", value: 1, base: true }), fmTri({ title: "May read", desc: "Here", value: -1, base: true }), fmTri({ title: "May look", desc: "Here", value: 0, base: false }), fmRow({ title: "Pick", ctl: fmChoose({ items: many, value: "Ann" }) }), fmRow({ title: "Keys", ctl: fmKeys(["Ctrl", "K"]) })),
    fmPick({ title: "In rows", desc: "One of a few", options: opt("Row"), value: "a" }), fmPick({ title: "As cards", look: "cards", options: [{ value: "a", label: "Card one", desc: "What it does", icon: "bell", badge: "Recommended" }, { value: "b", label: "Card two", desc: "What it does", icon: "lock", badge: { text: "careful", tone: "warn" } }], value: "a" }),
    fmPick({ title: "Side by side", look: "seg", options: [["a", "Left"], ["b", "Right"]], value: "a" }), fmPick({ title: "As chips", look: "chips", options: [["a", "First"], ["b", "Second"]], value: "a" }), fmTicks({ title: "Several", options: opt("Tick"), on: ["a"] }), fmTicks({ title: "Several chips", look: "chips", options: [["a", "First"], ["b", "Second"]], on: ["a"] }),
    fmGroup({ title: "Text" }, fmField({ label: "Empty", placeholder: "What goes in it", hint: "A line under it", optional: true, icon: "search", emoji: true, max: 5, value: "" }), fmField({ label: "Filled", value: "words", max: 6, before: "#", after: "px" }), fmField({ label: "Ready", value: "Spam", ready: ["Spam", "Insults"] }), fmField({ label: "Number", type: "number", value: 4 }), (() => { const f = fmField({ label: "Wrong", value: "x" }); f.err("That isn't right"); return f; })(),
      fmLabel({ label: "People", hint: "Who it is for" }, fmChoose({ many: true, items: many, value: ["Ann", "Ben"] })), fmWords({ label: "Words", hint: "Enter after each", values: ["one", "two"] }), fmLabel({ label: "Emoji" }, fmEmoji({ value: "", none: "No emoji" })), fmFiles({ label: "Drop it here", hint: "Up to 5 MB", add: () => {} }), fmDate({ label: "Day", value: "" })),
    ...["", "warn", "bad", "ok", "accent"].map((tone) => fmNote({ tone, title: "A note " + tone, text: "What it says in one sentence.", icon: "info", act: { label: "Do it", run: () => {} } })),
    fmGroup({ title: "Pills" }, fmRow({ title: "Plain", badge: "plain" }), ...["ok", "warn", "bad", "new"].map((tone) => fmRow({ title: tone, badge: { text: "pill " + tone, tone } }))),
    fmPoints([{ icon: "lock", title: "A point", text: "And what it means" }, { icon: "warn", tone: "warn", title: "Careful", text: "And why" }, { icon: "x", tone: "bad", title: "Bad", text: "And why" }, { icon: "check", tone: "ok", title: "Good", text: "And why" }]),
    fmFacts([{ label: "Made", value: "Yesterday", icon: "calendar" }, { label: "Number", value: "abc", copy: true, mono: true }]), fmQuote({ icon: "msg", who: "Bob", when: "12:30", text: "What he wrote" }), fmCopy({ value: "https://hive.example/abc", label: "The link" }),
    (() => { const x = fmProgress({ label: "On its way" }); if (x.set) x.set(0.4, "Two of five"); return x; })(), fmMore({ label: "Folded", desc: "What few need", value: "On", icon: "info", open: true }, fmRow({ title: "Inside", desc: "A line" })),
    fmBtns(fmBtn({ label: "Main", primary: true }), fmBtn({ label: "Plain" }), fmBtn({ label: "Quiet", ghost: true }), fmBtn({ label: "Delete", danger: true }), fmBtn({ label: "Small", small: true, icon: "plus" })),
    lsTabs({ tabs: [{ id: "a", label: "All", n: 3 }, { id: "b", label: "Waiting", n: 2, hot: true }, { id: "c", label: "Old", n: 1 }], on: "a", set: () => {} }), lsTabs({ look: "seg", tabs: [{ id: "a", label: "All", n: 3 }, { id: "b", label: "Waiting", n: 2 }], on: "a", set: () => {} }), lsBar(lsFind({ label: "Search things", input: () => {} }), fmDrop({ label: "Show", options: [["a", "Everything"]], value: "a" })),
    lsList({ label: "Rows", rows: [{ title: "A row", sub: "Its second line", icon: "users", value: "12", run: () => {}, go: true, badges: ["you", { text: "Owner", tone: "ok" }], acts: [{ icon: "edit", label: "Change", run: () => {} }, { icon: "trash", label: "Delete", danger: true, run: () => {} }], menu: () => [] }, { title: "The chosen one", sub: "Its second line", icon: "users", on: true, run: () => {}, when: "Yesterday" }, { title: "To tick", sub: "Its second line", tick: true, set: () => {} }, { title: "Danger", sub: "Its second line", icon: "warn", tone: "danger", badges: [{ text: "bad", tone: "bad" }] }] }),
    lsPick({ on: new Set(["Ann"]), search: "Search people", items: [...many, { value: "x", label: "Grouped", group: "A group", note: "note" }], pick: () => {} }), lsStats([{ value: 3, label: "Members", icon: "users" }]), lsEmpty({ icon: "search", title: "Nothing here", text: "This is what belongs here.", act: { label: "Create one", primary: true, run: () => {} } }), lsLines({ label: "Answer", values: ["Red", ""], min: 2, max: 5, placeholder: "An answer" }),
  ]; };`;
const MENU = `[{ tiles: [{ label: "Reply", icon: "reply", run: () => {} }, { label: "Pinned", icon: "pin", check: true, on: true, set: () => {} }, { label: "Delete", icon: "trash", danger: true, run: () => {} }] }, "-", { title: "A heading", right: "its words" }, { label: "Volume", icon: "volume", range: { min: 0, max: 100, value: 40, unit: " %" } }, { label: "Size", seg: [["s", "Small"], ["l", "Large"]], value: "s", pick: () => {} }, { note: "A sentence about it", icon: "info" }, { note: "Be careful", tone: "warn" }, "-",
  { label: "With words", hint: "What it does, in a line", icon: "bell", value: "Set to this", run: () => {} }, { label: "With a key", kbd: "Ctrl+K", badge: 3, run: () => {} }, { label: "A switch", icon: "lock", on: true, set: () => {} }, { label: "Another", on: false, set: () => {} }, { label: "A tick", check: false, run: () => {} }, { label: "The chosen one", picked: true, run: () => {} }, { label: "More of it", value: "Now", sub: () => [{ label: "x", run: () => {} }] }, { fold: { title: "Folded", open: true }, items: [{ label: "In it", run: () => {} }] }, "-", { label: "Delete it", hint: "For good", icon: "trash", danger: true, run: () => {} }]`;
const SCENES = [
  ["window", `${PARTS_OF} dialogBox({ id: "conBox", title: "A window", sub: "And what it is about", icon: "info", size: "lg", body: all(), acts: [{ label: "Remove", danger: true, left: true, run: () => false }, { label: "Cancel", close: true }, { label: "Save", primary: true, run: () => false }] }).say("Something went wrong")`, "#conBox"],
  ["page", `${PARTS_OF} openUserSettings("chat"); document.querySelector("#dlgUser .us-content").replaceChildren(...all())`, "#dlgUser"],
  ["menu", `openMenu({ x: 300, y: 10 }, () => ${MENU}, { label: "A menu", search: "Find an entry", head: { title: "What it is about", sub: "And more", icon: "users", side: [{ icon: "sliders", label: "Customise this menu", cls: "mn-tune", run: () => {} }] } })`, ".ctx"],
  ["month", `(() => { const f = fmDate({ label: "Day", value: "2026-12-10" }); dialogBox({ id: "conCal", title: "Day", body: [f] }); [...f.querySelectorAll("button")].pop().click(); })()`, "#conCal"],
  ["side panel", `sidePanel("con", { title: "A panel", sub: "What is in it", icon: "inbox", tools: [{ icon: "calendar", label: "Another", run: () => {} }], top: lsFind({ label: "Search", input: () => {} }), draw: () => [pnHead("Today", "3"), pnItem({ icon: "bookmark", who: "Bob", where: "#general", when: "12:30", text: "What he wrote", note: "Until tomorrow", badges: ["new", { text: "late", tone: "bad" }], unread: true, run: () => {}, acts: [{ icon: "trash", label: "Remove", danger: true, run: () => {} }] }), pnItem({ who: "Ann", when: "Yesterday", late: true, text: "Another", tick: false, set: () => {}, off: true })] })`, "#mfPanel"],
  ["switcher", `quickSwitcher()`, "dialog[open]"],
  ["found settings", `openUserSettings("account"); const q = document.querySelector("#dlgUser .set-q"); q.value = "theme"; q.dispatchEvent(new Event("input", { bubbles: true }))`, "#dlgUser"],
  ["unsaved changes", `openServerSettings(cur(), "overview"); const i = document.querySelector("#dlgServer .us-content input"); i.value = "Another"; i.dispatchEvent(new Event("input", { bubbles: true }))`, "#dlgServer"],
  ["emoji picker", `openEmojiPicker($("emojiBtn"), { keep: true, ta: $("text"), side: "top", align: "end", pick: () => {} })`, ".ctx"],
  ["suggestions", async (p) => { await p.locator("#text").fill(""); await p.locator("#text").pressSequentially("/"); }, ".sg"],
  ["Home", async (p) => { await p.locator("#text").fill(""); await p.evaluate(() => __e("openHome()")); }, ".home-page"],
];

const browser = await launch(), errors = [], ctx = await context(browser, { errors, users: ["erin"] });
await ctx.route(/\/app\.js(\?.*)?$/, async (r) => { const res = await r.fetch(), t = await res.text(), i = t.lastIndexOf("main();"); r.fulfill({ response: res, body: t.slice(0, i) + "window.__e = (c) => eval(c);\n" + t.slice(i) }); });
const p = (await open(ctx, URL_, "erin")).page;
await settle(p);
await p.evaluate(async () => { hiveGov.setName("Erin"); await hiveGov.createServer("Home"); for (const d of document.querySelectorAll("dialog[open]")) d.close(); });
await p.waitForFunction(() => __e("cur() && cur().current"), null, { timeout: 20000 });
await p.locator("#text").fill("first message"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
await p.evaluate((c) => __e(c), SETUP);
await p.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
const themes = await p.evaluate((w) => (w === "all" ? HiveTheme.PRESET_ORDER.filter((x) => x !== "system") : null), THEMES) || (THEMES === "main" ? MAIN : THEMES.split(","));
const run = (code) => p.evaluate((c) => Promise.race([Promise.resolve(__e(`(async () => { ${c} })()`)).then(() => "", (x) => String((x && x.message) || x)), new Promise((r) => setTimeout(() => r(""), 350))]), code);
const found = new Map(); let count = 0; // "kind|who" → {words, theme → ratio}
// everything in the open thing, in each theme; and with the mouse over one of each kind of row
const look = async (where, sel) => {
  await p.waitForTimeout(80);
  const all = await p.evaluate(([src, sel, themes]) => {
    const scan = (0, eval)(`(${src})`), root = [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length).pop(), out = [];
    for (const a of document.getAnimations()) { try { a.finish(); } catch { a.cancel(); } } // (it has come in)
    if (!root) return null;
    for (const t of themes) { HiveTheme.apply(t, [], null); out.push([t, scan(root)]); }
    return out;
  }, [scan.toString(), sel, themes]);
  if (!all) { console.log(`FAIL ${where}: nothing is open`); process.exitCode = 1; return; }
  for (const [t, r] of all) { count += r.n; for (const [kind, who, words, ratio, need] of r.out) { const k = `${kind} ${who}`, f = found.get(k) || found.set(k, { where, words, need, by: {} }).get(k); f.by[t] = Math.min(f.by[t] || 99, ratio); } }
};
const HOVER = ".mn-i:not(.off), .ls-o, .ls-row.can, button.fm-row, label.fm-row, .us-tab:not(.on), .rows .fm-opt:not(.on), .pn-item.can, .qs-row";
const shut = () => p.evaluate(() => { __e("closeMenu(); closePanel()"); for (const d of [...document.querySelectorAll("dialog[open]")].reverse()) d.close(); });
if (/kit/.test(PARTS)) for (const [name, code, sel] of SCENES) {
  const threw = typeof code === "function" ? await code(p) : await run(code);
  if (threw) { console.log(`FAIL ${name}: ${threw}`); process.exitCode = 1; continue; }
  await look(name, sel);
  // under the mouse: the first of each kind of row that has a second line, a value or an icon
  const spots = await p.evaluate(([sel, H]) => { const root = [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length).pop(), had = new Set(); return !root ? [] : [...root.querySelectorAll(H)].filter((x) => { const k = [...x.classList].slice(0, 2).join("."); if (had.has(k) || x.closest(".off") || !x.checkVisibility()) return false; had.add(k); return true; }).map((x, i) => { x.dataset.con = String(i); return i; }); }, [sel, HOVER]);
  for (const i of spots) { const l = p.locator(`[data-con="${i}"]`); await l.hover({ timeout: 1500 }).catch(() => {}); await look(name + ", under the mouse", `[data-con="${i}"]`); }
  await p.mouse.move(2, 2); await shut();
}
await p.evaluate(() => __e("openServer(S.order[0])")); await p.waitForTimeout(150);
if (/boxes/.test(PARTS)) for (const [name, code] of Object.entries(WINDOWS)) {
  if (!named.test(name)) continue;
  const threw = await run(`${NEEDS} await (${code});`);
  await p.waitForTimeout(120);
  if (threw || !(await p.locator("dialog[open]").count())) { console.log(`     ${name}: ${threw || "nothing opens"}`); await shut(); continue; }
  await look(name, "dialog[open]"); await shut();
}
if (/pages/.test(PARTS)) for (const [who, id, sub] of await p.evaluate(() => __e(`[...US_TABS.filter((t) => t.id).map((t) => ["user", t.id]), ...SRV_TABS.filter((t) => !t.show || t.show(cur())).map((t) => ["server", t.id]), ...CH_TABS.filter((t) => !t.show || t.show(cur())).map((t) => ["channel", t.id]), ["server", "roles", cur().g.roleOrder[0]]]`))) {
  if (!named.test([who, id, sub].join("/"))) continue;
  await run(who === "user" ? `openUserSettings("${id}")` : who === "server" ? `openServerSettings(cur(), "${id}"${sub ? `, "${sub}"` : ""})` : `openChannelSettings(cur(), cur().current, "${id}")`);
  await look(`${who}/${id}${sub ? "/one" : ""}`, "dialog[open]"); await shut();
}
const list = [...found].sort((a, b) => Math.min(...Object.values(a[1].by)) - Math.min(...Object.values(b[1].by)));
for (const [k, f] of list) console.log(`FAIL ${k} "${f.words}" (${f.where}; needs ${f.need}): ${themes.filter((t) => f.by[t]).map((t) => `${t} ${f.by[t]}`).join(", ")}`);
const e = realErrors(errors).filter((x) => !/loadEmojiData/.test(x)); if (e.length) { console.log("page errors: " + e.slice(0, 4).join("\n")); process.exitCode = 1; }
console.log(list.length ? `\n${list.length} kinds of text, icon or edge are too faint somewhere (${count} looked at, ${themes.length} themes)` : `\nall ${count} can be read (${themes.length} themes)`);
if (list.length) process.exitCode = 1;
await browser.close();
