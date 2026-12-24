// for the cases about writing a message (tools/bench/flows/drafts.mjs, enter.mjs, unsent.mjs, undo.mjs, voice.mjs): what stands in the three message boxes, what
// went out, and the ways to get something in there. t: tools/bench/flows.mjs
export const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
export const says = async (t, who, text) => { await run(t, who, `await sendEvent(s, s.current, { k: "msg", t: ${JSON.stringify(text)} }); return 0`); return t.until("alice", `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.t === ${JSON.stringify(text)} && m.id`); };
export const WIDE = { width: 1500, height: 820 };
// what the three boxes show, "channel|chat beside|thread", each: words[files]{edit or reply}. "-": that box isn't there
export const seen = (t, who = "alice") => t.p[who].evaluate(() => [["text", "tray", "composeBar"], ["splitText", "splitTray", "splitBar"], ["tText", "tTray", "tComposeBar"]].map((ids) => {
  const [box, tray, bar] = ids.map((id) => { const e = document.getElementById(id); return e.getClientRects().length ? e : null; }), files = tray ? [...tray.querySelectorAll(".tray-name")].map((x) => x.textContent).join() : "";
  return (box ? box.value : "-") + (tray ? `[${files}]` : "") + (bar ? (/^Edit/.test(bar.innerText) ? "{edit}" : "{reply}") : "");
}).join("|"));
export const line = async (t, who = "alice") => (await t.text(who, "#toast.show")).join().replace(/\s+/g, " "), hush = (t, who = "alice") => run(t, who, `$("toast").classList.remove("show"); return 0`);
export const copied = async (t, who = "alice") => { await run(t, who, `window.__copied = ""; navigator.clipboard.writeText = async (x) => { window.__copied = x; }; return 0`); await t.click(who, "#toast button"); await t.wait(80); return run(t, who, "return window.__copied"); };
// a channel's messages: words[files], (re) for an answer, * for an edited one, !sending, !failed or !queued for one that isn't out yet
export const sent = (t, ch, who = "alice") => run(t, who, `return boxFor(s, chan("${ch}").id).rows.map((m) => m.t + (m.files.length ? "[" + m.files.map((f) => f.name).join() + "]" : "") + (m.re ? "(re)" : "") + (m.edited ? "*" : "") + (m.local ? "!" + m.state : ""))`);
export const waits = (t, ch) => run(t, "alice", `return [...(boxFor(s, chan("${ch}").id).later || new Map()).values()].map((m) => m.t + (m.mfx ? " with " + m.mfx : "") + (m.exp ? " for " + Math.round((m.exp - m.lat) / 6e4) + " min" : ""))`);
export const to = async (t, ch, who = "alice") => { await t.click(who, "#channelList li[data-channel]", ch); await t.wait(250); }, rail = async (t, id) => { await t.click("alice", `#serverList .rail-btn[data-server="${id}"]`); await t.wait(350); };
export const pick = (t, ta, names, who = "alice") => t.p[who].locator({ text: "#fileInput", splitText: "#splitFile", tText: "#tFileInput" }[ta]).setInputFiles(names.map((n) => (typeof n === "string" ? { name: n, mimeType: "text/plain", buffer: Buffer.from(n) } : n)));
// words and files, and Enter
export const write = async (t, words, names = [], ta = "text", who = "alice") => { const p = t.p[who]; await p.locator("#" + ta).click(); if (words) await p.keyboard.type(words); if (names.length) await pick(t, ta, names, who); await p.keyboard.press("Enter"); await t.wait(60); };
// under the messages that aren't out yet: which files go up, and why it doesn't go
export const under = async (t, who = "alice", log = "#log") => (await t.text(who, `${log} :is(.local-files, .local-status)`)).map((x) => x.replace(/ \| · \| /g, " · ").replace(/\s+/g, " "));
// what the line at the bottom says in the next ms, one after the other
export const heard = async (t, who, ms) => { const l = []; for (const t0 = Date.now(); Date.now() - t0 < ms;) { const x = await line(t, who); if (x && l.at(-1) !== x) l.push(x); await t.wait(100); } return l; };
// a picture, for setInputFiles
export const png = async (t, name = "pic.png", w = 300, h = 200) => ({ name, mimeType: "image/png", buffer: Buffer.from(await t.p.alice.evaluate(([w, h]) => { const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = w; c.height = h; g.fillStyle = "#3a7"; g.fillRect(0, 0, w, h); g.fillStyle = "#fa3"; g.fillRect(w / 4, h / 4, w / 2, h / 2); return c.toDataURL("image/png").split(",")[1]; }, [w, h]), "base64") });
// files take ms to be made ready from now on (one after the other, as on a slow phone). bad: a pattern for names that can't be sent
export const readying = (t, ms, bad = "", who = "alice") => run(t, who, `if (!window.__ready) { const f = cleanedFile; cleanedFile = async (x) => { await new Promise((r) => setTimeout(r, window.__ready.ms)); return window.__ready.bad && new RegExp(window.__ready.bad).test(x.name) ? null : f(x); }; } window.__ready = { ms: ${ms}, bad: ${JSON.stringify(bad)} }; return 0`);
// a file takes ms to go up from now on. window.__ups: how many have begun
export const uploads = (t, ms, who = "alice") => run(t, who, `if (!s.conn.__up) { s.conn.__up = s.conn.upload; s.conn.upload = async (...a) => { window.__ups++; await new Promise((r) => setTimeout(r, window.__upMs)); return s.conn.__up.apply(s.conn, a); }; } window.__upMs = ${ms}; window.__ups = 0; return 0`);
export const thread = async (t, name = "The trip", id = "thr1111111111111") => { const ref = await says(t, "alice", "about " + name); await run(t, "alice", `await sendEvent(s, s.current, { k: "thread", id: "${id}", ref: ${JSON.stringify(ref)}, name: ${JSON.stringify(name)} }); return 0`); };
export const on = (t, what, who = "alice") => run(t, who, `start${what}(boxFor(s, s.current).rows.findLast((m) => m.s === s.me && !m.deleted && !m.local)); return 0`);
// something is picked for the next message in the middle, in the menus of ⏰, ✨ and ⏱
export const menu = async (t, btn, entry) => { await t.p.alice.evaluate((id) => document.getElementById(id).click(), btn); await t.wait(120); await t.click("alice", ".mn .mn-i", entry); await t.wait(100); };
export const picks = async (t) => { await menu(t, "laterBtn", "In 1 hour"); await menu(t, "effectBtn", "Hearts"); await menu(t, "disappearBtn", "After 1 hour"); };
export const button = (t, form = "composer") => t.p.alice.evaluate((id) => document.querySelector(`#${id} .send`).getAttribute("aria-label"), form);
// the same person in a second tab: [its page, code to run in it (s and chan at hand)]
export const second = async (t) => {
  const { open } = await import("./env.mjs"), page = (await open(t.p.alice.context(), t.p.alice.url().split("?")[0], "alice")).page, ev = (code) => page.evaluate(([c, id]) => __e(`(async () => { const s = S.servers.get(${JSON.stringify(id)}), chan = (x) => [...s.channels.values()].find((y) => y.name === x); ${c} })()`), [code, t.srv]);
  for (let i = 0; i < 60 && !(await page.evaluate((id) => __e(`!!(S.servers.get("${id}") && S.servers.get("${id}").ready)`), t.srv)); i++) await t.wait(100);
  await ev(`await openServer(s.id, chan("general").id)`); await page.evaluate(() => { for (const d of document.querySelectorAll("dialog[open]")) d.close(); }); await t.p.alice.bringToFront(); await run(t, "alice", `await openChannel(s, chan("general").id); return 0`);
  return [page, ev];
};
// the GIF picker finds these, whatever one looks for (the sites themselves aren't asked)
export const gifsHere = async (t, n = 12) => {
  const ctx = t.p.alice.context(), head = { "access-control-allow-origin": "*" }, url = (i) => `https://static.klipy.com/ii/${i}.gif`, list = Array.from({ length: n }, (_, i) => ({ title: "gif " + i, file: Object.fromEntries(["md", "sm"].map((k) => [k, { gif: { url: url(i), width: 200, height: 150 } }])) }));
  await ctx.route((u) => /^api\.(klipy|giphy)\.com$/.test(u.host), (r) => r.fulfill({ status: 200, contentType: "application/json", headers: head, body: JSON.stringify(/klipy/.test(r.request().url()) ? { result: true, data: { data: list, has_next: false } } : { data: [], pagination: { total_count: 0, count: 0, offset: 0 } }) }));
  await ctx.route((u) => /^(static|media\d)\.(klipy|giphy)\.com$/.test(u.host), (r) => r.fulfill({ status: 200, contentType: "image/gif", headers: head, body: Buffer.from("R0lGODlhAQABAIAAAMyIRAAAACwAAAAAAQABAAACAkQBADs=", "base64") }));
};
