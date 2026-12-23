// tools/bench/menus.mjs: the menus, windows and settings pages, used like a person does (docs/menu-style.md).
//   keys      right-click and button menus with the mouse and the keyboard: arrows, letters, submenus, Esc, focus going
//             back; switches; a mouse crossing other entries on its way to a submenu
//   touch     a phone: a long press, the sheet, a submenu over it and back, dragging it down, a tap beside it
//   windows   questions and forms: a double click or tap, a held Enter, a password never in clear, pressed twice, closed
//             while it works, typed text kept (Esc, news from others), a sheet's list and grips don't drag it away
//   mine      Settings → Menus: hide, quick buttons, order by keyboard and by dragging, grouped and smaller menus, reset
//   boxes     every window (tools/bench/windows.mjs) on a computer and a phone: a title, an icon and a ✕, nothing wider than
//             its box, every control has a name, big enough for a finger, and Esc closes it
//   pages     every page of User, Server and Channel settings on a computer and a phone: nothing breaks, nothing is
//             wider than its box, every control has a name, and what the settings search promises is really there
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/menus.mjs <hive url> [part,part]
//   Demo mode only, about a minute. Exit code 1 if something fails.
import { launch, context, open, settle, realErrors } from "./env.mjs";
import { NEEDS, SETUP, WINDOWS } from "./windows.mjs";

const URL_ = process.argv[2], ONLY = (process.argv[3] || "").split(",").filter(Boolean), NAMED = new RegExp(process.argv[4] || "", "i");
if (!URL_) { console.error("usage: node tools/bench/menus.mjs <hive url> [keys,touch,windows,mine,boxes,pages] [only: a pattern for the names of boxes or pages]"); process.exit(2); }
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || got === undefined ? "" : ": " + JSON.stringify(got)}`); };
const browser = await launch(), PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

// a small server of my own with a few messages in it
async function start(part, o = {}) {
  const errors = [], ctx = await context(browser, { errors, users: ["erin"], ...o });
  // the app's own functions, by name (the files are one script: tools/build.mjs)
  await ctx.route(/\/app\.js(\?.*)?$/, async (r) => { const res = await r.fetch(), t = await res.text(), i = t.lastIndexOf("main();"); r.fulfill({ response: res, body: t.slice(0, i) + "window.__e = (c) => eval(c);\n" + t.slice(i) }); });
  const p = (await open(ctx, URL_, "erin")).page;
  await settle(p);
  await p.evaluate(async () => {
    hiveGov.setName("Erin");
    await hiveGov.createServer("Home");
    for (const d of document.querySelectorAll("dialog[open]")) d.close();
  });
  await p.waitForFunction(() => __e("cur() && cur().current"), null, { timeout: 20000 });
  for (const t of ["first message", "second message", "third one"]) { await p.locator("#text").fill(t); await p.keyboard.press("Enter"); await p.waitForTimeout(150); }
  await settle(p);
  const done = async () => { const e = realErrors(errors); check(`${part}: no page errors`, e.length === 0, e.slice(0, 5)); await ctx.close(); };
  return { p, ctx, done, errors, e: (code) => p.evaluate((c) => __e(c), code) };
}
// what is open: how many levels, the entry that is marked
const menu = (p) => p.evaluate(() => {
  const all = [...document.querySelectorAll(".mn.ctx, dialog.mn-sheet[open] .mn:not([hidden])")].filter((x) => !x.closest("[inert]")), a = document.activeElement, kind = document.querySelector(".ctx[data-kind]:not([inert])");
  return { n: all.length, at: a && a.closest(".mn") ? (a.querySelector(".mn-t, .mn-tt") || a).textContent.trim() || a.getAttribute("aria-label") : a ? a.id || a.tagName : "", kind: kind ? kind.dataset.kind : "", labels: all.length ? [...all[all.length - 1].querySelectorAll(".mn-i .mn-t, .mn-tile .mn-tt")].map((x) => x.textContent) : [] };
});

// what was drawn by hand before there was src/kit/ (docs/menu-style.md): none of it should come back
const OLD = ".us-row, .us-h, .us-desc:not(.us-lead), .us-hr, .us-radios, .us-range, .us-select, .us-copy, .srv-card, .srv-sec, .srv-row, .srv-note, .acc-field, .acc-err, .mf-row, .mf-dlg, .cf-dlg, p.muted:not(.fm-p), .save-bar.sticky:not(.us-content .save-bar)"; // (a settings page saves with the save bar, a window with its buttons)
// what is wrong with the window on top: wider than its box, a control without a name or under something else; on a phone: too small for a finger
const faults = (p, phone) => p.evaluate(async ([phone, OLD]) => {
  const d = [...document.querySelectorAll("dialog[open]")].pop(), out = [], seen = (x) => { const c = x.getBoundingClientRect(); return c.width > 0 && c.height > 0; }, name = (x) => `${x.tagName.toLowerCase()}.${String(x.className).split(" ").slice(0, 2).join(".")}`;
  if (!d) return ["nothing open"];
  const junk = /\[object \w+\]|\bundefined\b|\bNaN\b/.exec(d.innerText); if (junk) out.push(`not words: ${junk[0]}`);
  await Promise.all(d.getAnimations().map((a) => a.finished.catch(() => {}))); // (it has come in)
  const box = d.getBoundingClientRect();
  if (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1) out.push(`off the screen: ${[box.left, box.top, box.right, box.bottom].map(Math.round)}`);
  for (const x of d.querySelectorAll("*")) { const c = getComputedStyle(x); if (x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 30 && !/hidden|clip|auto|scroll/.test(c.overflowX) && c.display !== "inline" && !x.closest("svg, code, textarea, input, select, .msg, table") && seen(x)) out.push(`wide: ${name(x)} ${x.scrollWidth}>${x.clientWidth}`); }
  for (const x of d.querySelectorAll("button, input:not([type=hidden]), select, textarea")) if (seen(x) && !(x.getAttribute("aria-label") || x.getAttribute("aria-labelledby") || x.title || x.textContent.trim() || (x.labels && x.labels.length) || x.placeholder)) out.push(`no name: ${name(x)}`);
  if (phone) for (const x of d.querySelectorAll("button, select, input:not([type=hidden], [type=checkbox], [type=radio], [type=range], [type=color])")) { const r = (x.matches(".ls-main") ? x.closest(".ls-row") || x : x).getBoundingClientRect(); /* (a row's own button covers the row) */ if (seen(x) && !x.closest("p, .msg, .mn-emojis, table") && !x.matches(".fm-q") && r.height < 31.5) out.push(`small for a finger: ${name(x)} ${Math.round(r.width)}x${Math.round(r.height)} "${(x.getAttribute("aria-label") || x.textContent).trim().slice(0, 20)}"`); }
  // (in a row that is a button all over, the other buttons lie above it)
  for (const x of d.querySelectorAll(":is(.ls-row, .fm-row) :is(button:not(.ls-main), a[href], input, select)")) { const c = x.getBoundingClientRect(), hit = seen(x) && getComputedStyle(x).visibility === "visible" && document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2), l = hit && hit.closest("label"); if (hit && !x.contains(hit) && !hit.contains(x) && !(l && l.contains(x)) && x.closest(".ls-row, .fm-row").contains(hit)) out.push(`can't be reached: ${name(x)} under ${name(hit)}`); }
  const old = [...new Set([...d.querySelectorAll(OLD)].filter(seen).map((x) => "." + [...x.classList].join(".")))];
  return [...new Set(out)].slice(0, 5).concat(old.length ? `old parts: ${old.slice(0, 5).join(" ")}` : []);
}, [phone, OLD]);

const parts = {
  async keys() {
    const { p, done, e } = await start("keys");
    const chan = p.locator("#channelList li").filter({ hasText: "general" }).first();
    await chan.click({ button: "right" });
    let m = await menu(p);
    check("a right-click on a channel opens its menu", m.n === 1 && m.kind === "channel" && m.labels.length > 6, m);
    await p.keyboard.press("ArrowDown"); m = await menu(p);
    const first = m.at;
    await p.keyboard.press("End"); m = await menu(p);
    check("End goes to the last entry", m.at === "Delete channel", m.at);
    await p.keyboard.press("ArrowDown"); m = await menu(p);
    check("↓ on the last one goes round to the top", m.at === first || m.at === "Customise this menu", m.at);
    await p.keyboard.press("n"); m = await menu(p);
    check("a letter jumps to an entry", m.at === "Notify me", m.at);
    await p.keyboard.press("ArrowRight"); m = await menu(p);
    check("→ opens the submenu on its first entry", m.n === 2 && m.at === "As the server says", m);
    await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter"); m = await menu(p);
    check("a choice in it stays open", m.n === 2 && (await e("notifLevel(cur(), cur().current)")) === "mentions", m);
    await p.keyboard.press("ArrowLeft"); m = await menu(p);
    check("← goes back to the menu", m.n === 1 && m.at === "Notify me", m);
    await p.keyboard.press("Escape"); m = await menu(p);
    check("Esc closes it", m.n === 0, m);

    // the keyboard's own way in, and the focus back where it was
    const tab = p.locator("#serverMenu");
    await tab.focus(); await p.keyboard.press("Enter"); m = await menu(p);
    check("Enter on a menu button opens it on its first entry", m.n === 1 && m.kind === "server" && m.at !== "", m);
    await p.keyboard.press("Escape");
    check("... and Esc gives the focus back to the button", (await menu(p)).at === "serverMenu", (await menu(p)).at);
    await tab.click(); const once = (await menu(p)).n; await tab.click();
    check("a second click on the button closes it", once === 1 && (await menu(p)).n === 0, once);

    // the mouse: over an entry with a submenu, then across others on the way to it
    await chan.click({ button: "right" });
    const row = p.locator('.mn.ctx:not([inert]) .mn-i[data-id="notify"]');
    await row.hover(); await p.waitForTimeout(400); m = await menu(p);
    check("resting on an entry opens its submenu", m.n === 2, m.n);
    const sub = await p.locator(".ctx-sub:not([inert])").boundingBox(), r = await row.boundingBox();
    await p.mouse.move(r.x + r.width - 30, r.y + r.height + 14, { steps: 4 });
    await p.mouse.move(sub.x + 30, sub.y + 60, { steps: 6 }); await p.waitForTimeout(350);
    check("the way there may cross another entry", (await menu(p)).n === 2, (await menu(p)).n);
    await p.mouse.click(700, 60); m = await menu(p);
    check("a click beside it closes all of it", m.n === 0, m.n);
    // a switch stays open
    await chan.click({ button: "right" });
    await p.locator('.mn.ctx:not([inert]) [data-id="mute"]').click();
    check("a switch in a menu leaves it open", (await menu(p)).n === 1 && (await e("notifLevel(cur(), cur().current)")) === "none", await menu(p));
    await p.locator('.mn.ctx:not([inert]) [data-id="mute"]').click(); await p.keyboard.press("Escape");
    check("... and off again, it is what it was", (await e("notifLevel(cur(), cur().current)")) === "mentions", await e("notifLevel(cur(), cur().current)"));
    // muted for a while
    await e(`setLevel("c", cur().current, "none", 60)`);
    check("muted for an hour", await e(`notifLevel(cur(), cur().current) === "none" && prefs.notif.u["c-" + cur().current][0] > Date.now() + 59 * 60e3`));
    await e(`(prefs.notif.u["c-" + cur().current][0] = Date.now() - 1, muteTick())`);
    check("... and back after it", (await e("notifLevel(cur(), cur().current)")) === "mentions" && await e(`!prefs.notif.u["c-" + cur().current]`), await e("notifLevel(cur(), cur().current)"));
    // the message menu: Shift+F10 on a message, and its quick row
    await p.locator("#log .msg").last().click({ button: "right" }); m = await menu(p);
    check("a message has a menu", m.kind === "message" && m.labels.includes("Delete message"), m);
    await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown"); m = await menu(p);
    const tile = m.at;
    await p.keyboard.press("ArrowRight"); m = await menu(p);
    check("← → move along the quick row", tile !== m.at && m.n === 1, [tile, m.at]);
    await p.keyboard.press("Escape");
    await done();
  },

  async touch() {
    const { p, done } = await start("touch", { view: PHONE });
    const msg = await p.locator("#log .msg").last().boundingBox(), x = msg.x + 120, y = msg.y + msg.height / 2;
    const cdp = await p.context().newCDPSession(p);
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    await touch("touchStart", [[x, y]]); await p.waitForTimeout(700); await touch("touchEnd", []); await p.waitForTimeout(300);
    let m = await menu(p);
    const sheet = p.locator("dialog.mn-sheet[open]");
    check("a long press opens the message's sheet", m.n === 1 && (await sheet.count()) === 1 && (await sheet.getAttribute("data-kind")) === "message", m);
    const b = await sheet.boundingBox();
    check("it sits along the bottom, as wide as the screen", Math.round(b.x) === 0 && Math.round(b.width) === 390 && Math.abs(b.y + b.height - 844) < 2, b);
    await sheet.locator('[data-id="remind"]').tap(); await p.waitForTimeout(350); m = await menu(p);
    check("a submenu goes over it, with a way back", m.n === 1 && (await sheet.locator('.mn:not([hidden]) [aria-label^="Back"]').count()) === 1, m);
    await sheet.locator('.mn:not([hidden]) [aria-label^="Back"]').tap(); await p.waitForTimeout(350);
    check("... and back", (await sheet.locator('.mn:not([hidden]) [data-id="remind"]').count()) === 1);
    const s2 = await sheet.boundingBox();
    await touch("touchStart", [[195, s2.y + 10]]);
    for (let i = 1; i <= 8; i++) { await touch("touchMove", [[195, s2.y + 10 + i * 40]]); await p.waitForTimeout(16); }
    await touch("touchEnd", []); await p.waitForTimeout(500);
    check("a drag down closes it", (await sheet.count()) === 0);
    await p.locator("#log .msg").last().scrollIntoViewIfNeeded();
    await touch("touchStart", [[x, y]]); await p.waitForTimeout(700); await touch("touchEnd", []); await p.waitForTimeout(300);
    await p.touchscreen.tap(195, 60); await p.waitForTimeout(400);
    check("a tap beside it closes it", (await sheet.count()) === 0);
    await done();
  },

  async windows() {
    {
      const { p, done, e } = await start("windows, computer");
      const chan = p.locator("#channelList li").filter({ hasText: "general" }).first();
      // a double click on an entry: its window comes up under the second click
      await chan.click({ button: "right" });
      const del = await p.locator('.mn.ctx:not([inert]) [data-id="delete"]').boundingBox();
      await p.mouse.dblclick(del.x + 40, del.y + del.height / 2); await p.waitForTimeout(150);
      check("a double click on an entry leaves its question open", (await p.locator("#dlgConfirm[open]").count()) === 1);
      await p.keyboard.press("Escape");
      // Enter held down since the menu isn't an answer
      await p.locator("#log .msg").last().hover(); await p.locator("#log .msg").last().click({ button: "right" });
      const had = await p.locator("#log .msg").count();
      await p.keyboard.press("End"); await p.keyboard.press("ArrowUp"); await p.keyboard.down("Enter"); for (let i = 0; i < 8; i++) await p.keyboard.down("Enter"); await p.keyboard.up("Enter"); await p.waitForTimeout(150);
      check("a held Enter doesn't answer the question it opened", (await p.locator("#dlgConfirm[open]").count()) === 1 && (await p.locator("#log .msg").count()) === had);
      await p.keyboard.press("Escape");
      // a password, and work that takes a moment
      await e(`(window.__got = undefined, window.__runs = 0, ask({ title: "Unlock", password: "off", ok: "Unlock", run: () => { window.__runs++; return new Promise((r) => setTimeout(r, 400)); }, fb: { done: "Unlocked" } }).then((v) => { window.__got = v; }), 0)`);
      await p.locator("#dlgInputField").fill("s3cret-words");
      const said = new Set(), ok = p.locator("#dlgInputOk");
      await ok.click();
      for (let i = 0; i < 14; i++) { const t = await p.evaluate(() => { const b = document.getElementById("dlgInputOk"); if (b && i_click(b)) b.click(); return (b ? b.textContent : "") + "|" + (document.getElementById("toast") || {}).textContent; function i_click(x) { return !x.disabled && x.classList.contains("fb-done"); } }).catch(() => ""); said.add(t); await p.waitForTimeout(70); }
      await p.waitForTimeout(400);
      check("a password is never written out", ![...said].some((t) => t.includes("s3cret")) && [...said].some((t) => t.includes("Unlocked")), [...said]);
      check("the answer comes back, and it ran once", (await p.evaluate(() => [window.__got, window.__runs])).join() === "s3cret-words,1", await p.evaluate(() => [window.__got, window.__runs]));
      await e(`(window.__got = undefined, ask({ title: "Name", value: "x", run: () => new Promise((r) => setTimeout(r, 300)) }).then((v) => { window.__got = v; }), 0)`);
      await ok.click(); await p.keyboard.press("Escape"); await p.waitForTimeout(450);
      check("closed while it works: who asked still hears that it worked", (await p.evaluate(() => window.__got)) === "x", await p.evaluate(() => window.__got));
      // what is typed on a settings page stays when others do something, and leaving asks first
      await e(`openChannelSettings(cur(), cur().current, "overview")`);
      const d = p.locator("#dlgChannel[open]"), topic = d.getByLabel("Topic");
      await topic.fill("a new topic"); await d.locator(".us-head h2").click(); await p.evaluate(() => document.activeElement.blur());
      await e("refreshChannelSettings()");
      check("news from others doesn't take what I typed", (await topic.inputValue()) === "a new topic", await topic.inputValue());
      await p.keyboard.press("Escape");
      check("leaving with unsaved changes asks first", (await d.count()) === 1 && /Save or discard/.test(await d.locator(".save-note").first().textContent()));
      await topic.press("End"); await p.keyboard.type("!"); await p.keyboard.press("Escape");
      check("... and again after more was typed", (await d.count()) === 1);
      await p.keyboard.press("Escape"); await p.waitForTimeout(200);
      check("twice in a row means it", (await d.count()) === 0);
      // a side panel gives the focus back to its button
      await p.locator("#inboxBtn").focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
      await p.locator('#mfPanel [aria-label="Close"]').click(); await p.waitForTimeout(300);
      check("a closed side panel gives the focus back", (await p.evaluate(() => document.activeElement.id)) === "inboxBtn", await p.evaluate(() => document.activeElement.id || document.activeElement.tagName));
      // Esc on a window that a side panel opened closes the window alone
      await e("openChanInfo()"); await p.waitForTimeout(200);
      await p.locator('#mfPanel [aria-label="Channel settings"]').click(); await p.waitForTimeout(300); await p.keyboard.press("Escape"); await p.waitForTimeout(400);
      check("Esc closes a window, not the panel behind it", await p.evaluate(() => !document.querySelector("dialog[open]") && !!document.querySelector("#mfPanel") && document.activeElement.getAttribute("aria-label") === "Channel settings"), await p.evaluate(() => [!!document.querySelector("dialog[open]"), !!document.querySelector("#mfPanel"), document.activeElement.outerHTML.slice(0, 90)]));
      await done();
    }
    const { p, done, e } = await start("windows, phone", { view: PHONE });
    const cdp = await p.context().newCDPSession(p), touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    const drag = async (x, y, dy) => { await touch("touchStart", [[x, y]]); for (let i = 1; i <= 12; i++) { await touch("touchMove", [[x, y + dy * i / 12]]); await p.waitForTimeout(16); } await touch("touchEnd", []); await p.waitForTimeout(500); };
    // a double tap on Delete: the red button comes up under the finger
    const msg = await p.locator("#log .msg").last().boundingBox(), n = await p.locator("#log .msg").count();
    await touch("touchStart", [[msg.x + 120, msg.y + msg.height / 2]]); await p.waitForTimeout(700); await touch("touchEnd", []); await p.waitForTimeout(350);
    const row = p.locator('dialog.mn-sheet[open] [data-id="delete"]'); await row.scrollIntoViewIfNeeded(); await p.waitForTimeout(100);
    const at = await row.boundingBox(), tap = async () => { await touch("touchStart", [[at.x + at.width / 2, at.y + at.height / 2]]); await touch("touchEnd", []); };
    await tap(); await p.waitForTimeout(90); await tap(); await p.waitForTimeout(400);
    check("a double tap on Delete doesn't answer the question", (await p.locator("#dlgConfirm[open]").count()) === 1 && (await p.locator("#log .msg").count()) === n);
    await p.locator("#dlgConfirmCancel").tap(); await p.waitForTimeout(300);
    // a sheet with a list, and rows to drag
    await e(`(window.__pick = lsPick({ on: new Set(), search: "Find", items: Array.from({ length: 60 }, (_, i) => ({ value: i, label: "star friend " + i })), pick: () => {} }), dialogBox({ id: "dlgTry", title: "New group", size: "md", body: [window.__pick], acts: [{ label: "Create", primary: true, run: () => true }] }), 0)`);
    await p.waitForTimeout(400);
    const opts = p.locator("#dlgTry .ls-opts"), L = await opts.boundingBox();
    await drag(L.x + 100, L.y + L.height - 40, -220); const y = await opts.evaluate((x) => x.scrollTop);
    await drag(L.x + 100, L.y + 60, 160);
    check("scrolling back up in a sheet's list doesn't drag the sheet", y > 50 && (await opts.evaluate((x) => x.scrollTop)) < y && (await p.evaluate(() => { const d = document.getElementById("dlgTry"); return !!d && d.open && !d.style.translate; })), y);
    check("names stay as they are", (await p.locator("#dlgTry .ls-t").first().textContent()) === "star friend 0", await p.locator("#dlgTry .ls-t").first().textContent());
    await e(`(document.getElementById("dlgTry")._w.close(), openPollDialog("chan", "What?"), 0)`); await p.waitForTimeout(400);
    const lines = p.locator("#dlgPoll .ls-line input"); await lines.nth(0).fill("one"); await lines.nth(1).fill("two");
    const g = await p.locator("#dlgPoll .ls-line .ls-grip").first().boundingBox();
    await drag(g.x + g.width / 2, g.y + g.height / 2, 60);
    check("a grip moves its row, not the sheet", (await p.locator("#dlgPoll[open]").count()) === 1 && (await lines.evaluateAll((l) => l.map((x) => x.value))).slice(0, 2).join() === "two,one", await lines.evaluateAll((l) => l.map((x) => x.value)));
    await done();
  },

  async mine() {
    const { p, done, e } = await start("mine");
    const lost = await e(`[...menuKindsBy].filter(([, K]) => !K.name).map(([k, K]) => k + ": " + K.parts.map((x) => x.id).join())`); // (a kind that nobody named: its entries would never show)
    check("every entry belongs to a menu that exists", !lost.length, lost);
    const openIt = async () => { await p.locator("#log .msg").last().click({ button: "right" }); const m = await menu(p); await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); return m.labels; };
    const before = await openIt();
    await p.locator("#log .msg").last().click({ button: "right" });
    await p.locator(".mn.ctx:not([inert]) .mn-tune").click();
    const dlg = p.locator("#dlgUser[open]");
    check("Customise this menu opens its page", (await dlg.locator(".us-head h2").textContent()) === "Message menu", await dlg.locator(".us-head h2").textContent());
    await dlg.locator('.ls-row[data-id="save"] [aria-label^="Hidden"]').click();
    await dlg.locator('.ls-row[data-id="pin"] [aria-label^="Quick button"][aria-pressed="true"], .ls-row[data-id="reply"] [aria-label^="Quick button"][aria-pressed="true"]').first().click();
    await dlg.locator('.ls-row[data-id="pin"] [aria-label^="Quick button"]').click();
    const quick = await e(`menuQuick("message")`);
    check("a quick button out and another in", !quick.includes("reply") && quick.includes("pin"), quick);
    // the order: by keyboard, then by dragging
    const list = p.locator('.mnu-rows .fm-group', { has: p.locator(".fm-h", { hasText: "Copy & share" }) }).locator(".ls-row");
    const ids = () => list.evaluateAll((l) => l.map((x) => x.dataset.id));
    const was = await ids();
    await list.nth(0).locator(".ls-grip").focus(); await p.keyboard.press("ArrowDown");
    const moved = await ids();
    check("↓ on a grip moves the row", moved[0] === was[1] && moved[1] === was[0], [was, moved]);
    const from = await list.nth(2).locator(".ls-grip").boundingBox(), to = await list.nth(0).boundingBox();
    await p.mouse.move(from.x + 8, from.y + 8); await p.mouse.down(); await p.mouse.move(from.x + 8, to.y + 4, { steps: 8 }); await p.mouse.up();
    const dragged = await ids();
    check("dragging it moves it too", dragged[0] === moved[2], [moved, dragged]);
    await p.keyboard.press("Escape");
    const after = await openIt();
    check("the menu follows: hidden, in the row, in order", before.includes("Save message") && !after.includes("Save message") && after.indexOf("Pin") >= 0 && after.indexOf("Pin") < 5 && !before.slice(0, 5).includes("Pin"), after);
    await e(`openUserSettings("menus")`);
    check("the list says which menus you changed", (await dlg.locator('[data-sub="message"] .fm-pill').textContent()) === "Changed");
    await dlg.locator(".fm-row", { hasText: "Group long menus" }).click(); await dlg.locator(".fm-row", { hasText: "Smaller menus" }).click();
    await dlg.locator('[data-sub="message"]').click();
    await dlg.getByRole("button", { name: "Reset this menu" }).click();
    check("Reset puts it back", (await e(`menuChanged("message")`)) === false);
    await p.keyboard.press("Escape");
    await p.locator("#log .msg").last().click({ button: "right" });
    const folds = await p.locator(".mn.ctx:not([inert]) .mn-fold").count(), h = await p.locator(".mn.ctx:not([inert]) .mn-i").first().evaluate((x) => x.offsetHeight);
    check("grouped and smaller menus", folds > 1 && h < 32, [folds, h]);
    await p.keyboard.press("Escape");
    await done();
  },

  async boxes() {
    await Promise.all([["computer", false], ["phone", true]].map(async ([w, phone]) => {
      const { p, done, e, errors } = await start("boxes, " + w, phone ? { view: PHONE } : {});
      await e(SETUP);
      const wrong = [], all = Object.entries(WINDOWS).filter(([name]) => NAMED.test(name));
      for (const [name, code] of all) {
        const n = errors.length;
        // (a window that waits for its answer doesn't come back: only its first moment counts)
        const threw = await p.evaluate(([needs, code]) => Promise.race([Promise.resolve(__e(`(async () => { ${needs} await (${code}); })()`)).then(() => "", (x) => String((x && x.message) || x)), new Promise((r) => setTimeout(() => r(""), 350))]), [NEEDS, code]);
        await p.waitForTimeout(150);
        const r = threw ? ["threw: " + threw] : await faults(p, phone);
        if (!threw && r[0] !== "nothing open") {
          const kit = await p.evaluate(() => { const d = [...document.querySelectorAll("dialog[open]")].pop(); return d.matches(".dlg") ? [!(d.querySelector(".dlg-head h3") || {}).textContent && "no title", !d.querySelector(".dlg-x") && "no ✕", !d.querySelector(".dlg-ico, .dlg-pic, .dlg-head.own") && "no icon"].filter(Boolean) : ["not made with dialogBox"]; });
          r.push(...kit);
          // (one step each: a window over a settings page first, and on a phone from the page to the list of pages)
          for (let i = 0; i < (phone ? 3 : 2) && await p.locator("dialog[open]").count(); i++) { await p.keyboard.press("Escape"); await p.waitForTimeout(60); }
          if (await p.locator("dialog[open]").count()) r.push("Esc doesn't close it");
        }
        await p.evaluate(() => { for (const d of [...document.querySelectorAll("dialog[open]")].reverse()) d.close(); });
        r.push(...realErrors(errors.slice(n)));
        if (r.length) wrong.push([name, ...r]);
      }
      for (const x of wrong) console.log(`     ${w}: ${JSON.stringify(x)}`);
      check(`${w}: ${all.length} windows, each with a title, an icon, a ✕, names, room, and closed by Esc`, wrong.length === 0, wrong.length + " are not");
      await done();
    }));
  },

  async pages() {
    await Promise.all([["computer", false], ["phone", true]].map(async ([w, phone]) => {
      const { p, done, e } = await start("pages, " + w, phone ? { view: PHONE } : {});
      await e(SETUP); // (roles to list and to open, a badge)
      const list = await e(`[...US_TABS.filter((t) => t.id).map((t) => ["user", t.id]), ...SRV_TABS.filter((t) => !t.show || t.show(cur())).map((t) => ["server", t.id]), ...CH_TABS.filter((t) => !t.show || t.show(cur())).map((t) => ["channel", t.id]), ["server", "roles", cur().g.roleOrder[0]]]`);
      const wrong = [];
      for (const [who, id, sub] of list.filter((x) => NAMED.test(x.join("/")))) {
        await e(who === "user" ? `openUserSettings("${id}")` : who === "server" ? `openServerSettings(cur(), "${id}"${sub ? `, "${sub}"` : ""})` : `openChannelSettings(cur(), cur().current, "${id}")`);
        await p.waitForTimeout(120);
        const r = await faults(p, phone);
        if (r.length) wrong.push([who + "/" + id + (sub ? "/one" : ""), ...r]);
      }
      for (const x of wrong) console.log(`     ${w}: ${JSON.stringify(x)}`);
      check(`${w}: ${list.length} settings pages, nothing too wide or without a name`, wrong.length === 0, wrong.length + " have something");
      if (!phone) {
        // every promise of the settings search: the heading or row it names is on that page, or it is a page of its own by that name
        const gone = [];
        await e(`openUserSettings("account")`);
        for (const [i, x] of (await e(`usFindEntries().map((x) => [x.label, x.path])`)).entries()) {
          if (/^(Server|Channel) settings/.test(x[1])) continue; // (they open in a window of their own)
          await e(`usFindEntries()[${i}].run()`); await p.waitForTimeout(25);
          if (x[1] && !/^(User settings|App settings|Plugins & AI)$/.test(x[1]) && !(await e(`!!document.querySelector("#dlgUser .set-flash") || document.querySelector("#dlgUser .us-head h2").textContent === ${JSON.stringify(x[0])}`))) gone.push(x.join(" @ "));
        }
        check("the settings search only promises what is there", gone.length === 0, gone);
        // the channel's too, in its own settings (a server's may name what only some servers have: then the page just opens)
        const lost = [], pages = await e(`CH_TABS.filter((t) => !t.show || t.show(cur())).length`);
        for (const [i, label] of (await e(`chFindEntries(cur(), curChannel()).map((x) => x.label)`)).entries()) {
          if (i < pages) continue;
          await e(`(document.querySelectorAll(".set-flash").forEach((x) => x.classList.remove("set-flash")), chFindEntries(cur(), curChannel())[${i}].run())`); await p.waitForTimeout(25);
          if (!(await e(`!!document.querySelector("#dlgChannel .set-flash")`))) lost.push(label);
        }
        check("... of the channel as well", lost.length === 0, lost);
        // the other way round: every heading, setting and choice on a page is found by its own name. Not what people wrote
        // or made (rows of a list), a row that only leads to another page, nor a choice that says nothing without its setting
        // ("All", "1 day")
        const unknown = [];
        for (const [who, id] of list.filter((x) => !x[2])) {
          await e(who === "user" ? `openUserSettings("${id}")` : who === "server" ? `openServerSettings(cur(), "${id}")` : `openChannelSettings(cur(), cur().current, "${id}")`);
          unknown.push(...(await p.evaluate(([who, id]) => {
            const d = document.querySelector({ user: "#dlgUser", server: "#dlgServer", channel: "#dlgChannel" }[who]), page = d.querySelector(".us-head h2").textContent, out = new Set();
            const all = __e({ user: "usFindEntries()", server: "srvFindEntries(cur())", channel: "chFindEntries(cur(), curChannel())" }[who]), find = __e("setFind"), norm = __e("setNorm");
            for (const n of d.querySelectorAll(".us-content :is(.fm-h, .fm-t, .fm-lab, legend)")) {
              if (n.closest(".ls, [data-id], .fm-preview, .fm-note, .fm-points") || (n.closest(".fm-row") || n).querySelector(".fm-go")) continue;
              const x = n.cloneNode(true); for (const y of x.querySelectorAll(".fm-pill, .fm-opt-l, button")) y.remove();
              const t = x.textContent.replace(/\s+/g, " ").trim();
              if (!t || /^(\d.*|All|None|Other|More|Normal|Everyone|Demo|Claude .*|Erin.*|.*\bHome|Interests)$/.test(t)) continue;
              if (!find(all, norm(t).split(" ").filter(Boolean)).some((h) => h.label === page || h.path.includes(page) || h.label === t)) out.add(`${who}/${id}: ${t}`);
            }
            return [...out];
          }, [who, id])));
        }
        check("... and it finds every setting by its own name", unknown.length === 0, unknown);
      }
      await done();
    }));
  },
};
for (const [name, run] of Object.entries(parts)) if (!ONLY.length || ONLY.includes(name)) { try { await run(); } catch (err) { check(name, false, String(err && err.message).split("\n").slice(0, 3).join(" ")); } }
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall ok");
process.exit(bad ? 1 : 0);
