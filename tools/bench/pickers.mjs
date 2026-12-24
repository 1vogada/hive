// tools/bench/pickers.mjs: what people use while they write (docs/emoji-and-gifs.md), with the mouse, the keyboard and a finger.
//   typing    the list above the message box: commands, names, emoji; its keys, composing, the thread's box, the second chat's
//   emoji     the emoji picker: the arrows through all of it, searching from anywhere, several at once, reactions, a phone
//   gifs      the GIF picker: searching, keys, the star, the sources, what it says when something fails, a phone
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/pickers.mjs <hive url> [part,part]
//   Demo mode only, about half a minute. Exit code 1 if something fails. The emoji names, KLIPY and GIPHY are made up here:
//   nothing is fetched from anywhere.
import { launch, context, open, settle, realErrors } from "./env.mjs";

const URL_ = process.argv[2], ONLY = (process.argv[3] || "").split(",").filter(Boolean);
if (!URL_) { console.error("usage: node tools/bench/pickers.mjs <hive url> [typing,emoji,gifs]"); process.exit(2); }
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || got === undefined ? "" : ": " + JSON.stringify(got)}`); };
const browser = await launch(), PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

// ---- made up: a few hundred emoji in emojibase's groups, their names, two GIF sites
const hex = (u) => [...u].map((c) => c.codePointAt(0).toString(16).toUpperCase()).join("-"), TONES = ["🏻", "🏼", "🏽", "🏾", "🏿"];
const KNOWN = { "😀": "grinning face", "🔥": "fire", "👍": "thumbs up", "🐈": "cat", "🐕": "dog", "🎉": "party popper", "🚀": "rocket" };
const EMOJI = [], NAMES = {};
for (const [group, word, from, to] of [[0, "face", 0x1f600, 0x1f644], [1, "hand", 0x1f446, 0x1f44f], [3, "animal", 0x1f400, 0x1f43e], [4, "food", 0x1f345, 0x1f37c], [5, "trip", 0x1f680, 0x1f6a4], [6, "game", 0x1f380, 0x1f393], [7, "thing", 0x1f4a0, 0x1f4fc], [8, "sign", 0x1f525, 0x1f53d], [9, "flag", 0x1f6a9, 0x1f6a9]])
  for (let c = from; c <= to; c++) {
    const unicode = String.fromCodePoint(c), label = KNOWN[unicode] || `${word} ${c - from + 1}`;
    EMOJI.push({ hexcode: hex(unicode), label, unicode, group, order: EMOJI.length + 1, tags: [word], ...(group === 1 ? { skins: TONES.map((t) => ({ hexcode: hex(unicode + t), unicode: unicode + t, label })) } : {}) });
    NAMES[hex(unicode)] = label.replace(/ /g, "_");
  }
const DOT = Buffer.from("R0lGODlhAQABAIAAAMyIRAAAACwAAAAAAQABAAACAkQBADs=", "base64"), CORS = { "access-control-allow-origin": "*" };
const sites = { fail: "", asked: 0 }; // fail: "" | "giphy" | "all" | "many"
const gifs = (who, u) => {
  const q = u.searchParams.get("q") || "popular", at = +(u.searchParams.get("offset") || 0) || ((+u.searchParams.get("page") || 1) - 1) * 30, n = q === "nothing" ? 0 : 30;
  const l = Array.from({ length: n }, (_, i) => ({ id: who + (at + i), w: 200, h: [200, 112, 260, 150][(at + i) % 4], title: `${q} ${who} ${at + i}` }));
  return who === "klipy" ? { result: true, data: { data: l.map((g) => { const f = { gif: { url: `https://static.klipy.com/ii/${g.id}.gif`, width: g.w, height: g.h } }; return { title: g.title, file: { md: f, sm: f } }; }), has_next: at < 60 } }
    : { data: l.map((g) => { const url = `https://media1.giphy.com/media/${g.id}/a.gif`; return { title: g.title, images: { downsized: { url }, fixed_width: { url, width: String(g.w), height: String(g.h) } } }; }), pagination: { total_count: n && 90, count: n, offset: at } };
};

// a small server of my own with a few messages and people in it
async function start(part, o = {}) {
  const errors = [], ctx = await context(browser, { errors, users: ["erin"], ...o });
  // the app's own functions, by name (the files are one script: tools/build.mjs); the made-up names have no checksum
  await ctx.route(/\/app\.js(\?.*)?$/, async (r) => { const res = await r.fetch(), t = (await res.text()).replace(/integrity: ?"sha384-[^"]+"/g, 'integrity: ""'), i = t.lastIndexOf("main();"); r.fulfill({ response: res, body: t.slice(0, i) + "window.__e = (c) => eval(c);\n" + t.slice(i) }); });
  await ctx.route(/emojibase-data@/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(/compact/.test(r.request().url()) ? EMOJI : /github/.test(r.request().url()) ? NAMES : {}) }));
  await ctx.route((u) => /^api\.(klipy|giphy)\.com$/.test(u.host), (r) => {
    const u = new URL(r.request().url()), who = u.host.split(".")[1]; sites.asked++;
    if (sites.fail === "all" || sites.fail === who) return r.abort();
    return r.fulfill({ status: sites.fail === "many" ? 429 : 200, contentType: "application/json", headers: CORS, body: JSON.stringify(sites.fail === "many" ? {} : gifs(who, u)) });
  });
  await ctx.route((u) => /^(static|media\d)\.(klipy|giphy)\.com$/.test(u.host), (r) => r.fulfill({ status: 200, contentType: "image/gif", headers: CORS, body: DOT }));
  const p = (await open(ctx, URL_, "erin")).page, e = (code) => p.evaluate((c) => __e(c), code);
  await settle(p);
  await p.evaluate(async () => { hiveGov.setName("Erin"); await hiveGov.createServer("Home"); for (const d of document.querySelectorAll("dialog[open]")) d.close(); });
  await p.waitForFunction(() => __e("cur() && cur().current"), null, { timeout: 20000 });
  for (const t of ["first message", "second message"]) { await p.locator("#text").fill(t); await p.keyboard.press("Enter"); await p.waitForTimeout(150); }
  await e(`for (const [i, name] of ["Bob", "Bobby Tables", "Carol", "Dave"].entries()) { const uid = String(i).repeat(64); cur().g.roster.set(uid, { uid, name, left: false }); }`);
  await e(`(loadShortcodes().catch(() => {}), 0)`);
  await settle(p);
  const done = async () => { sites.fail = ""; const x = realErrors(errors).filter((y) => !/Failed to fetch|HTTP 429|status of 429/.test(y)); check(`${part}: no page errors`, x.length === 0, x.slice(0, 5)); await ctx.close(); };
  const key = async (...k) => { for (const x of k) await p.keyboard.press(x); };
  return { p, ctx, done, e, key, type: (t) => p.keyboard.type(t), wait: (ms) => p.waitForTimeout(ms) };
}
const many = (t) => [...new Intl.Segmenter().segment(t)].length; // (❤️ is two characters and one emoji)
const inBox = (p, id = "text") => p.evaluate((id) => { const t = document.getElementById(id), a = document.activeElement; return { val: t.value, caret: t.selectionStart, focus: a === t, on: a ? a.id || a.className || a.tagName : "" }; }, id);

const parts = {
  async typing() {
    const { p, ctx, done, e, key, type, wait } = await start("typing");
    const list = (k = "main") => p.evaluate((k) => { const l = document.getElementById("sg-" + k); if (!l || l.hidden) return { n: 0, rows: [], at: "", head: "" }; const o = [...l.querySelectorAll("[role=option]")], t = (x) => (x.querySelector(".sg-n") || x.querySelector(".sg-t")).textContent; const ta = document.querySelector(`[aria-controls="sg-${k}-l"]`); return { n: o.length, rows: o.map(t), at: ta ? t(document.getElementById(ta.getAttribute("aria-activedescendant"))) : "", head: l.querySelector(".sg-head").innerText }; }, k);
    const empty = async (id = "text") => { await p.locator("#" + id).click(); await key("Control+a", "Delete"); if (id === "text") await key("Escape"); }; // (Esc in an empty thread box closes the thread)
    await empty(); await type("/"); let l = await list(); check("/ lists the commands, the first one is chosen", l.n > 15 && l.at === l.rows[0], [l.n, l.at]);
    await key("ArrowUp"); l = await list(); check("↑ goes round to the last", l.at === l.rows[l.n - 1], l.at);
    await type("pol"); l = await list(); check("/pol: the poll first", l.at.startsWith("/poll"), l.rows); await key("Tab"); let t = await inBox(p); l = await list(); check("Tab takes it, its arguments follow", t.val === "/poll " && t.focus && /question/.test(l.head), [t, l.head]);
    await key("Control+z"); t = await inBox(p); check("Ctrl+Z takes that back", t.val === "/pol", t.val);
    await key("Escape"); l = await list(); t = await inBox(p); check("Esc closes the list, the text stays", l.n === 0 && t.val === "/pol" && t.focus, [l.n, t]);
    await empty(); await type("/later 5x hello"); await key("Enter"); await wait(120); l = await list(); t = await inBox(p); check("a wrong argument isn't sent, it says why", t.val === "/later 5x hello" && l.head.length > 20, [t.val, l.head]);
    await empty(); await type("hi @bo"); l = await list(); check("@bo: Bob, then Bobby", l.rows[0] === "Bob" && /Bobby/.test(l.rows[1]), l.rows); await key("ArrowDown", "Enter"); t = await inBox(p); check("↓ Enter takes the second, nothing is sent", t.val === "hi @Bobby Tables " && t.focus, t.val);
    await empty(); await type("so :fir"); l = await list(); check(":fir finds the fire", l.rows[0] === ":fire:", l.rows); await key("Enter"); t = await inBox(p); check("Enter takes it", t.val === "so 🔥 ", t.val); await type(":rocket:"); t = await inBox(p); check(":rocket: typed out becomes one by itself", t.val === "so 🔥 🚀", t.val); await key("Control+z"); t = await inBox(p); check("... Ctrl+Z gives the name back", t.val === "so 🔥 :rocket:", t.val); await type("!"); t = await inBox(p); check("... and one goes on behind it", t.val === "so 🔥 :rocket:!", t.val);
    // composing (Japanese, Chinese...): Enter belongs to that
    await empty(); await type("@"); const cdp = await ctx.newCDPSession(p); await cdp.send("Input.imeSetComposition", { text: "bo", selectionStart: 2, selectionEnd: 2 }); await p.evaluate(() => document.getElementById("text").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }))); t = await inBox(p); check("Enter while composing takes nothing", t.val === "@bo", t.val);
    await cdp.send("Input.insertText", { text: "bo" }); await empty();
    // a message that is edited: names, but no commands; Enter saves it when nothing is listed
    await key("ArrowUp"); await wait(80); await key("Control+a"); await type("/po"); l = await list(); check("no commands while editing a message", l.n === 0, l.rows); await key("Control+a"); await type("now @car"); l = await list(); check("... names do come up", l.at === "Carol", l.rows); await key("Escape", "Escape"); await empty();
    // the other boxes
    await e(`void startThreadFlow(cur(), boxFor(cur(), cur().current).rows.filter((x) => x.t && !x.kind)[0])`); await wait(300); await p.locator("dialog[open]").getByRole("button", { name: "Start thread" }).click(); await wait(500);
    if (await p.locator("#tText").isVisible()) { await empty("tText"); await type("@car"); l = await list("thread"); check("the thread's box has it too", l.at === "Carol", l.rows); await key("Tab"); t = await inBox(p, "tText"); check("... and Tab writes there", t.val === "@Carol " && t.focus, t); await key("Control+a", "Delete"); await e(`closeThread()`); await wait(300); } else check("a thread opens", false);
    await e(`(async () => { const s = cur(), id = rand(12); await sendGov(s, { k: "channel", id, name: "beside" }); openSplit(s, id); })()`); await p.locator("#splitText").waitFor({ timeout: 5000 }); await wait(300);
    await empty("splitText"); await type("/si"); l = await list("split"); check("the second chat's box: what works there", l.at.startsWith("/silent"), l.rows); await key("Control+a"); await type(":fir"); await key("Enter"); t = await inBox(p, "splitText"); check("... emoji too", t.val === "🔥 " && t.focus, t); await key("Control+a", "Delete");
    await done();
    // a phone: a tap takes a row and leaves the keyboard where it is
    { const { p, done, type } = await start("typing, phone", { view: PHONE }); await p.locator("#text").tap(); await type("@bo"); const r = await p.evaluate(() => { const l = document.getElementById("sg-main"), b = l.getBoundingClientRect(), f = document.getElementById("composer").getBoundingClientRect(); return { rows: [...l.querySelectorAll("[role=option]")].map((x) => Math.round(x.getBoundingClientRect().height)), over: b.bottom <= f.top + 40, wide: Math.round(b.width) }; }); check("phone: rows a finger can hit, right above the box", r.rows.length > 1 && r.rows.every((h) => h >= 44) && r.over && r.wide === 390, r); await p.locator("#sg-main [role=option]").first().tap(); const t = await inBox(p); check("phone: a tap takes one, the text box keeps the focus", t.val === "@Bob " && t.focus, t); await done(); }
  },

  async emoji() {
    const { p, done, e, key, type, wait } = await start("emoji");
    const now = (q = p) => q.evaluate(() => { const l = document.querySelector(".picker:not([data-m-ghost])"), a = document.activeElement; if (!l) return { open: false, on: a.id || a.tagName }; const m = l.querySelector(".pk-e.at"), b = l.querySelector(".pk-body").getBoundingClientRect(), r = m && m.getBoundingClientRect(); return { open: true, on: a === m ? "emoji" : a.tagName === "INPUT" ? "search" : a.className, at: m && m.dataset.e, name: (l.querySelector(".pk-name b") || { textContent: "" }).textContent, seen: !!r && r.top >= b.top && r.bottom <= b.bottom + 1, heads: [...l.querySelectorAll(".pk-h")].map((h) => h.textContent), stops: [...l.querySelectorAll(".pk-e")].filter((x) => x.tabIndex === 0).length, made: l.querySelectorAll(".pk-e").length, empty: (l.querySelector(".ls-empty") || { textContent: "" }).textContent }; });
    const open = async () => { await p.locator("#emojiBtn").click(); await wait(350); };
    await p.locator("#text").click(); await type("ab"); await key("ArrowLeft"); await open(); let s = await now();
    check("it opens with the focus in the search box, one emoji marked", s.open && s.on === "search" && !!s.at && s.stops === 1, s); check("... not all of them are made at once", s.made < EMOJI.length, s.made);
    await key("ArrowDown"); s = await now(); check("↓ goes into the emoji", s.on === "emoji" && s.seen, s.on); const seen = []; for (let i = 0; i < 40; i++) { await key("ArrowDown"); seen.push((await now()).seen); } check("40 lines down: the marked one is always in view", seen.every(Boolean), seen.indexOf(false)); await key("End"); s = await now(); check("End: the last one", s.name === "Flag 1" && s.seen, s); await key("Home", "ArrowUp"); s = await now(); check("Home, ↑: back in the search box", s.on === "search", s.on);
    await key("ArrowDown"); await type("rocket"); s = await now(); check("letters search from anywhere", s.on === "search" && s.at === "🚀" && s.name === "Rocket", s); await key("Shift+Enter"); s = await now(); let t = await inBox(p); check("Shift+Enter takes it and stays open", s.open && t.val === "a🚀b", t.val); await key("Enter"); await wait(150); s = await now(); t = await inBox(p); check("Enter takes it and closes, back in the text box behind it", !s.open && t.focus && t.val === "a🚀🚀b" && t.caret === t.val.length - 1, t);
    await open(); s = await now(); check("the one used last has its place", s.heads.includes("Recently used"), s.heads); await type("qqq"); s = await now(); check("nothing found: it says so", /qqq/.test(s.empty) && !s.at, s.empty); await key("Escape"); s = await now(); check("Esc clears the search", s.open && !s.empty, s); await key("Escape"); await wait(150); s = await now(); t = await inBox(p); check("Esc again closes it, back in the text box", !s.open && t.focus, [s, t]);
    await open(); await p.locator(".pk-e").nth(1).click(); await p.locator(".pk-e").nth(2).click(); s = await now(); check("clicks take several", s.open && many((await inBox(p)).val) === 6, (await inBox(p)).val); const tabs = []; for (let i = 0; i < 4; i++) { await key("Tab"); tabs.push((await now()).on); } check("Tab goes round in it", tabs[0] === "search" && /pk-tab/.test(tabs[2]) && tabs[3] === "emoji", tabs); await p.mouse.click(700, 200); await wait(150); check("a click beside it closes it", !(await now()).open);
    // a reaction
    await e(`(() => { const r = [...document.querySelectorAll("#log .msg")].at(-1), x = rowMsg(r); emojiMenu(x.s, x.m, { x: 600, y: 300 }); })()`); await wait(300); await type("fire"); await key("Enter"); await wait(400); check("a reaction: Enter reacts and closes", !(await now()).open && (await p.locator("#log .react").count()) === 1, await p.locator("#log .react").count());
    await done();
    { const { p, done } = await start("emoji, phone", { view: PHONE }); await p.locator("#cbChev").tap(); await p.waitForTimeout(250); await p.locator("#emojiBtn").tap(); await p.waitForTimeout(450);
      const r = await p.evaluate(() => { const l = document.querySelector(".picker"), b = l.getBoundingClientRect(), e = [...l.querySelectorAll(".pk-e")].slice(0, 9).map((x) => { const c = x.getBoundingClientRect(); return Math.min(c.width, c.height); }); return { modal: !!l.closest("dialog:modal"), left: b.left, right: b.right, bottom: Math.round(b.bottom), small: Math.min(...e), typing: document.activeElement.matches("input, textarea") }; }); check("phone: a sheet along the bottom, big enough for a finger, no keyboard at first", r.modal && r.left === 0 && r.right === 390 && r.bottom === 844 && r.small >= 44 && !r.typing, r);
      await p.keyboard.press("ArrowDown"); check("phone: with a keyboard plugged in, the arrows work at once", await p.evaluate(() => document.activeElement.matches(".pk-e.at")));
      await p.locator(".pk-e").nth(1).tap(); await p.locator(".pk-e").nth(2).tap(); const two = (await inBox(p)).val; await p.locator(".pk-foot button").tap(); const one = (await inBox(p)).val; check("phone: taps take several, the button takes the last one back", many(two) === 2 && many(one) === 1 && two.startsWith(one), [two, one]); await p.touchscreen.tap(195, 60); await p.waitForTimeout(350); check("phone: a tap beside it closes it", !(await p.locator(".picker:not([data-m-ghost])").count())); await done(); }
  },

  async gifs() {
    const { p, done, e, key, type, wait } = await start("gifs");
    const now = (q = p) => q.evaluate(() => { const l = document.getElementById("gifPanel"), a = document.activeElement; if (!l) return { open: false, on: a.id || a.tagName }; const t = (x) => { const y = l.querySelector(x); return y ? y.textContent.trim() : ""; }, g = a.closest(".gf-tile"), b = l.querySelector(".gf-body").getBoundingClientRect(), r = g && g.getBoundingClientRect(); return { open: true, on: a.className === "gf-pick" ? a.title : /gf-star/.test(a.className) ? "star" : a.tagName === "INPUT" ? "search" : a.className, n: l.querySelectorAll(".gf-tile").length, first: (l.querySelector(".gf-pick") || {}).title, note: t(".gf-note"), said: t(".gf-tail"), by: t(".gf-by"), seen: !r || (r.top >= b.top - 1 && r.bottom <= b.bottom + 1), tab: t(".ls-tabs .on") }; });
    const open = async () => { await p.locator("#gifBtn").click(); await wait(450); }, rows = () => p.locator("#log .msg").count();
    await p.locator("#text").click(); await type("draft"); await open(); let s = await now(); check("it opens with what is popular, the focus in the search box", s.open && s.on === "search" && s.n >= 20 && s.first === "popular klipy 0" && /KLIPY\s*GIPHY/.test(s.by), s);
    await key("ArrowDown"); s = await now(); check("↓ goes into the GIFs", s.on === "popular klipy 0", s.on); await key("ArrowRight"); s = await now(); check("→ to the one beside it", s.on === "popular giphy 0", s.on); const seen = []; for (let i = 0; i < 20; i++) { await key("ArrowDown"); seen.push((await now()).seen); } check("20 down: always in view", seen.every(Boolean), seen); await key("Home", "Tab"); s = await now(); check("Tab: its star", s.on === "star", s.on);
    await type("cat"); await wait(700); s = await now(); check("letters search from anywhere", s.on === "search" && s.first === "cat klipy 0", s); await type("s"); await key("Enter"); await wait(250); s = await now(); check("Enter searches at once and sends nothing", s.open && s.first === "cats klipy 0" && (await inBox(p)).val === "draft", s);
    const n0 = await rows(); await key("ArrowDown", "Enter"); await wait(400); s = await now(); const t = await inBox(p); check("Enter on a GIF sends it, the draft stays, back in the text box", !s.open && t.focus && t.val === "draft" && (await rows()) === n0 + 1 && (await p.locator("#log .files .gif img").count()) === 1, [s, t, await rows()]);
    await open(); await type("nothing"); await wait(700); s = await now(); check("nothing found: it says so, with a way back", /nothing/.test(s.said) && /popular/.test(s.said), s.said); await key("Escape"); await wait(200); s = await now(); check("Esc clears the search", s.open && s.first === "popular klipy 0", s); const asked = sites.asked; await p.locator(".gf input").fill("cats"); await wait(600); check("a search from before asks nobody again", sites.asked === asked && (await now()).first === "cats klipy 0", sites.asked - asked);
    sites.fail = "giphy"; await p.locator(".gf input").fill("one"); await wait(700); s = await now(); check("one source fails: the other one's, and a line about it", s.n >= 15 && /GIPHY/.test(s.note), s); sites.fail = ""; await p.getByRole("button", { name: "Try again" }).click(); await wait(300); s = await now(); check("Try again brings the rest, the focus stays in the picker", !s.note && s.on === "search", s);
    sites.fail = "many"; await p.locator(".gf input").fill("two"); await wait(700); s = await now(); check("too many searches: it says so", /Too many/.test(s.said), s.said); sites.fail = "all"; await p.locator(".gf input").fill("three"); await wait(700); s = await now(); check("no answer at all: Try again", /Try again/.test(s.said), s.said); sites.fail = "";
    await p.locator(".gf input").fill(""); await wait(500); await p.locator(".gf-src").nth(1).click(); await wait(200); check("GIPHY left out", await p.evaluate(() => [...document.querySelectorAll(".gf-pick")].every((x) => /klipy/.test(x.title)))); await p.locator(".gf-src").nth(0).click(); await wait(150); s = await now(); check("both left out: only chickens", /chickens/.test(s.said) && !/Powered/.test(s.by), s.said); await p.locator(".gf-src").nth(0).click(); await p.locator(".gf-src").nth(1).click(); await wait(200);
    await p.locator(".gf .ls-tabs button").nth(1).click(); s = await now(); check("favourites without an account: sign in", s.tab === "Favourites" && /Sign in/.test(s.said), s.said); await e(`accountRpc("hive_signup", { p_username: "erin", p_password: "a long password" }).then((r) => { account.set(r.token, r.username); gifFavs.reset(); return gifFavs.load(); })`); await wait(300); s = await now(); check("signed in: none yet", /No favourites yet/.test(s.said), s.said);
    await p.locator(".gf .ls-tabs button").nth(0).click(); await wait(200); await p.locator(".gf-pick").nth(0).hover(); await p.locator(".gf-star").nth(0).click(); await wait(300); await p.locator(".gf .ls-tabs button").nth(1).click(); await wait(200); s = await now(); check("a star keeps one, nothing is sent", s.n === 1 && (await rows()) === n0 + 1, s);
    await key("Escape"); await wait(150); s = await now(); check("Esc closes it, back in the text box", !s.open && (await inBox(p)).focus, s); await p.locator("#text").fill(""); await type("/gif dog"); await key("Enter"); await wait(500); s = await now(); check("/gif dog opens it with the search done", s.open && s.first === "dog klipy 0" && (await inBox(p)).val === "", s);
    // its left edge
    const box = () => p.evaluate(() => { const r = document.getElementById("gifPanel").getBoundingClientRect(); return [r.left, r.width, r.right].map(Math.round); }), a = await box(); await p.mouse.move(a[0] + 3, 500); await p.mouse.down(); await p.mouse.move(a[0] - 60, 500); await p.mouse.move(a[0] - 97, 500); await p.mouse.up(); const b = await box(); check("dragged wider, its right edge stays", b[1] === a[1] + 100 && b[2] === a[2], [a, b]); await key("Escape", "Escape"); await wait(150); await open(); check("... and that size is kept", (await box())[1] === b[1], await box());
    await p.evaluate(() => window.dispatchEvent(new Event("blur"))); await p.mouse.move(b[0] - 40, 200); await p.mouse.wheel(0, -200); await wait(250); check("another window in front, the chat behind it scrolled: it stays", (await now()).open);
    await done();
    { const { p, done } = await start("gifs, phone", { view: PHONE }); await p.locator("#gifBtn").tap(); await p.waitForTimeout(600); const r = await p.evaluate(() => { const l = document.getElementById("gifPanel"), b = l.getBoundingClientRect(), z = l.querySelector(".gf-star").getBoundingClientRect(); return { modal: !!l.closest("dialog:modal"), left: b.left, right: b.right, bottom: Math.round(b.bottom), star: +getComputedStyle(l.querySelector(".gf-star")).opacity, z: z.width, typing: document.activeElement.matches("input, textarea") }; }); check("phone: a sheet along the bottom, the stars show, no keyboard at first", r.modal && r.left === 0 && r.right === 390 && r.bottom === 844 && r.star === 1 && !r.typing, r);
      const n = await p.locator("#log .msg").count(); await p.locator(".gf-pick").nth(1).tap(); await p.waitForTimeout(500); check("phone: a tap sends it", (await p.locator("#log .msg").count()) === n + 1 && !(await p.locator("#gifPanel").count())); await done(); }
  },
};
for (const [name, run] of Object.entries(parts)) if (!ONLY.length || ONLY.includes(name)) { sites.fail = ""; try { await run(); } catch (err) { check(name, false, String(err && err.message).split("\n").slice(0, 3).join(" ")); } }
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall ok");
process.exit(bad ? 1 : 0);
