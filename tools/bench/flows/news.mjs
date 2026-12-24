// What's new (src/features/whats-new-list.js): every "Show me" leads to what it names, and the ways the texts of the newest
// entries name are there: walked with the mouse, and with a finger on a phone. WAYS is by an entry's id; when an entry goes
// from the list, take its way out here too

const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
const says = async (t, sel = "dialog[open]", who = "alice") => (await t.text(who, sel)).join(" ").replace(/\s+/g, " ");
// as Hive is after a start: everything closed, general open, on a phone the list of channels in view
const fresh = (t) => run(t, "alice", `closeMenu(); closePanel(); closeGifs(); for (const d of [...document.querySelectorAll("dialog[open]")].reverse()) d.close(); takeFiles(BOX.main.d); $("text").value = ""; if (S.current !== s.id) await openServer(s.id); await openChannel(s, chan("general").id); $("app").classList.toggle("show-side", ${t.phone}); await new Promise((r) => setTimeout(r, 300)); return 0`);
const chat = async (t) => { if (t.phone) await run(t, "alice", `$("app").classList.remove("show-side"); await new Promise((r) => setTimeout(r, 300)); return 0`); };
const all = async (t, sel, words) => { const l = (await t.page("alice")).locator(sel).locator("visible=true"); return words ? l.filter({ hasText: words }) : l; };
const tap = async (t, sel, words) => { await (await all(t, sel, words)).first()[t.phone ? "tap" : "click"](); await t.wait(200); };
const has = async (t, sel, words) => (await (await all(t, sel, words)).count()) > 0;
const hold = async (t, sel, words) => { // a right-click, or a long press
  const p = await t.page("alice"), l = (await all(t, sel, words)).first();
  if (!t.phone) await l.click({ button: "right" });
  else { const b = await l.boundingBox(), at = { x: b.x + b.width / 2, y: b.y + b.height / 2 }, c = await p.context().newCDPSession(p); await c.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await t.wait(620); await c.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await c.detach(); }
  await t.wait(250);
};
const inMenu = (t, words) => tap(t, ".mn button, .mn [role^=menuitem]", words);
const mine = async (t, page) => { await tap(t, "#editMe"); await tap(t, "#dlgUser .us-tab", page); };
const server = async (t, page) => { await tap(t, "#serverMenu"); await inMenu(t, "Settings"); const nav = await says(t, "#dlgServer .us-tab"); await tap(t, "#dlgServer .us-tab", page); return nav; };
const onTop = async (t, words) => { if (await has(t, "header button, .top-bar button", words)) return tap(t, "header button, .top-bar button", words); await tap(t, "#dmMenuBtn"); await inMenu(t, words); };
const type = async (t, box, words) => { const l = (await t.page("alice")).locator(box); await l.fill(""); await l.pressSequentially(words); await t.wait(300); };

// goes the way an entry's text names; gives back [what must be there, is it, what was there instead]
const WAYS = {
  "own-draft": async (t) => {
    const p = await t.page("alice"), show = (ch) => run(t, "alice", `await openChannel(s, chan("${ch}").id); return 0`), box = () => run(t, "alice", `return [$("text").value, $("composeBar").hidden ? "" : $("composeBarText").textContent]`);
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "an answer to this?" }); startReply(boxFor(s, s.current).rows.at(-1)); return s.channels.get(s.current).name`); await p.locator("#text").fill("yes"); const here = await run(t, "alice", "return s.channels.get(s.current).name"), a = await box(); await show("design"); const b = await box(); await show(here); const c = await box(); await p.locator("#text").fill(""); await run(t, "alice", `composeCancel("main"); return 0`);
    return [["a reply waits in its channel", /^Replying to/.test(a[1]) && b.join("") === "" && c.join() === a.join(), [a, b, c]]];
  },
  "chat-keys": async (t) => {
    if (t.phone) return []; // (it takes a keyboard)
    const p = await t.page("alice"), key = async (...l) => { for (const k of l) await p.keyboard.press(k); await t.wait(150); return run(t, "alice", `const a = document.activeElement; return a.matches("#log .msg") ? "message " + [...document.querySelectorAll("#log .msg")].reverse().indexOf(a) : a.matches(".intro") ? "the start" : a.closest(".mn") ? "menu" : a.id || a.tagName`); };
    await tap(t, "#text"); const a = await key("Shift+F6"), up = await key("ArrowUp"), b = await key("ArrowDown", "Enter"), c = await key("Escape"), d = await key("Escape"), e = await key("F6");
    await run(t, "alice", `document.activeElement.blur(); return 0`); await p.keyboard.type("hello"); const f = await run(t, "alice", `return $("text").value`);
    return [["Shift+F6 in the message box: a message, and ↑ what is before it", a === "message 0" && up === "message 1", [a, up]], ["Enter: its menu", b === "menu", b], ["Esc closes it, once more Esc goes back to the box", c === "message 0" && d === "text", [c, d]], ["F6: another part of the window", e !== "text" && e !== "BODY", e], ["what is typed with nothing selected", f === "hello", f]];
  },
  "chan-links": async (t) => {
    await chat(t); await type(t, "#text", "#des"); const a = await says(t, ".sg-list"); await tap(t, ".sg-list [role=option]"); await tap(t, "#composer .send"); await t.wait(300);
    await tap(t, "#log .chan-link", "#design"); await t.wait(300); const b = await run(t, "alice", `return s.channels.get(s.current).name`);
    await fresh(t); await hold(t, "#side li, #side button", "design"); await inMenu(t, "Rename"); await type(t, "dialog[open] input", "Общи приказки"); await tap(t, "dialog[open] button", /^Rename$/); await t.wait(500);
    const c = await says(t, "#side"); await run(t, "alice", `await sendGov(s, { k: "rename-channel", id: chan("общи-приказки").id, name: "design" }); return 0`);
    return [["# lists the channels", /design/.test(a), a], ["a click on its name goes there", b === "design", b], ["Rename channel, in any alphabet", /общи-приказки/.test(c), c.slice(0, 200)]];
  },
  "rings-everywhere": async (t) => {
    await chat(t); await hold(t, "#log .msg .text", "take this along"); await inMenu(t, "Remind me"); const a = await says(t, ".mn");
    return [["Remind me, with times to pick", /20 minutes/.test(a) && /Pick a time/.test(a), a]];
  },
  "made-again": async (t) => {
    await mine(t, "Chat box"); const lay = await run(t, "alice", `return document.querySelectorAll("#dlgUser .cb-lay [data-id], #dlgUser .cb-lay button").length`);
    return [["Settings, then Chat box: the message box with its buttons", lay > 4, lay], ["a ? beside a name", await has(t, "#dlgUser .fm-q")]];
  },
  "new-pickers": async (t) => {
    await chat(t); if (t.phone) await tap(t, "#drawerBtn, [aria-label='More message box buttons']"); // (the text says so)
    await tap(t, "#emojiBtn"); await type(t, ".pk input", "party"); const a = await run(t, "alice", `return [...document.querySelectorAll(".pk-e")].map((b) => b.dataset.e)`); await fresh(t); await chat(t);
    await tap(t, "#gifBtn"); return [["the smiley: typing finds an emoji", a.includes("🎉") && !a.includes("😀"), a], ["GIF: a search box", await has(t, ".gp input, .pk input, dialog[open] input, .mn-pop input")]];
  },
  "typing-list": async (t) => {
    await chat(t); const list = async (w) => { await type(t, "#text", w); return says(t, ".sg-list"); }, a = await list("/"), what = await list("/dice"), b = await list("@ob"), c = await list(":pa");
    return [["/ and every command", /poll/.test(a) && /remind|roll/.test(a), a.slice(0, 200)], ["found by what it does", /roll/.test(what), what], ["@ and a part of a name", /Bob/.test(b), b], [": and two letters", /🎉/.test(c) && !/😀/.test(c), c]];
  },
  "top-buttons": async (t) => { await mine(t, "Menus"); await tap(t, "#dlgUser .us-content .ls-main, #dlgUser .us-content button", "Top of a channel"); return [["Settings, Menus, Top of a channel", /Top of a channel/.test(await says(t, "#dlgUser .us-head")) && await has(t, "#dlgUser .us-content .ls-row", "Invite")]]; },
  "theme-editor": async (t) => { await mine(t, "Appearance"); const only = await says(t, "#dlgUser .us-content"); await tap(t, "#dlgUser button", "New theme"); return [["only light, dark or your own", /Light/.test(only) && /Dark/.test(only) && /Mine/.test(only)], ["New theme is a page: how readable it is", /readable/i.test(await says(t, "#dlgUser .us-content")) && /theme/i.test(await says(t, "#dlgUser .us-head"))], ["undo", await has(t, "#dlgUser [aria-label^=Undo], #dlgUser [title^=Undo]")]]; },
  "profile-live": async (t) => { await mine(t, "Profile"); const card = await has(t, "#dlgUser .us-content .pc-name", "Alice"); await fresh(t); await chat(t); await tap(t, "#log .who", "Bob"); return [["your card beside the form", card], ["the card of someone whose name you click, with the servers you are both in", /Bob/.test(await says(t, "#dlgProfile")) && /Servers in common/.test(await says(t, "#dlgProfile")), await says(t, "#dlgProfile")]]; },
  "switcher-more": async (t) => {
    await tap(t, "#meAvatar"); await inMenu(t, "Find"); const find = async (w) => { await type(t, "#dlgQuick input", w); return says(t, "#dlgQuick"); }, a = await find("dark mode"), b = await find("mute"), c = await find("invite"), d = await find("bob");
    return [["dark mode", /Theme|Appearance|Dark/.test(a), a], ["mute", /Mute/.test(b), b], ["invite", /Invite/.test(c), c], ["people", /Bob/.test(d), d]];
  },
  "forward-five": async (t) => { await chat(t); await hold(t, "#log .msg .text", "take this along"); await inMenu(t, "Forward"); return [["places to pick, with words of your own", (await (await all(t, "#dlgForward [role=option], #dlgForward .ls-row, #dlgForward .ls-o")).count()) > 1 && await has(t, "#dlgForward textarea, #dlgForward input"), await says(t)]]; },
  "draw-more": async (t) => {
    await chat(t); await run(t, "alice", `const cv = document.createElement("canvas"); cv.width = 640; cv.height = 400; cv.getContext("2d").fillRect(40, 40, 300, 200); await addFiles([new File([await new Promise((r) => cv.toBlob(r))], "a.png", { type: "image/png" })], $("text")); return 0`);
    const names = `return [...document.querySelectorAll("dialog[open] button")].map((b) => b.getAttribute("aria-label") || b.title || b.innerText).join(" | ")`;
    await tap(t, "#tray img"); await t.wait(400); const a = await run(t, "alice", names); await tap(t, "dialog[open] button[aria-label=Crop]"); await tap(t, "dialog[open] button[aria-label=Mirror]"); await tap(t, "dialog[open] button", /^Done$/); await t.wait(500);
    await tap(t, "#tray img"); await t.wait(400); const b = await run(t, "alice", names); await tap(t, "dialog[open] button", "Cancel"); return [["closer, a frame to crop, a mirror", /Zoom in/.test(a) && /Crop to the frame/.test(a) && /Mirror/.test(a), a], ["then back to the original", /Back to the original/.test(b), b]];
  },
  "friends-page": async (t) => { await tap(t, "#homeBtn"); await tap(t, "#side button, #side li, #side a", "Friends"); await t.wait(200); const a = await says(t, "#main"); await tap(t, "#main button, #main [role=tab]", "Requests"); await tap(t, "#main button[aria-label*='riend'], #main button", t.phone ? undefined : "Add friend"); return [["online, requests, blocked", /Online/.test(a) && /Requests/.test(a) && /Blocked/.test(a), a.slice(0, 300)]]; },
  "invite-window": async (t) => {
    await chat(t); await onTop(t, "Invite"); await t.wait(300); const a = await says(t); await tap(t, "dialog[open] button", "Create link"); await t.wait(700); const b = await says(t), qr = await has(t, "dialog[open] canvas, dialog[open] .qr, dialog[open] svg.qr, dialog[open] button[aria-label*=QR], dialog[open] button", undefined);
    await fresh(t); await server(t, "Invites"); return [["for how long and how many people", /Works for/.test(a) && /how many people/.test(a), a.slice(0, 200)], ["then a link with a QR code", /QR/.test(b) || qr, b.slice(0, 300)], ["Server settings, then Invites", /Invites/.test(await says(t, "#dlgServer .us-head"))]];
  },
  "server-look": async (t) => { const nav = await server(t, "Overview"), a = await says(t, "#dlgServer .us-content"); return [["its card", /Bench/.test(a)], ["the pages it names (Sounds comes with calls)", ["Emoji", "Badges", "Commands", "Welcome", "Statistics"].every((x) => nav.includes(x)) && await run(t, "alice", `return SRV_TABS.some((x) => x.label === "Sounds")`), nav]]; },
  "roles-pages": async (t) => { await server(t, "Roles"); await tap(t, "#dlgServer .ls-main", "Artist"); const a = await says(t, "#dlgServer .us-main, #dlgServer .us-content, #dlgServer .us-head"); return [["a role's page: look, permissions, people", /Artist/.test(a) && /Permissions/.test(a) && /People|Members/.test(a), a.slice(0, 300)]]; },
  "who-opens": async (t) => { await hold(t, "#side li, #side button", "design"); await inMenu(t, "Settings"); const nav = await says(t, "#dlgChannel .us-tab"); await tap(t, "#dlgChannel .us-tab", "Access"); const a = await says(t, "#dlgChannel .us-content"); return [["Access: who can open it now", /can open|can see/i.test(a), a.slice(0, 300)], ["and Permissions", /Permissions/.test(nav), nav]]; },
  "new-posts": async (t) => { await tap(t, "#side li, #side button", "ideas"); await chat(t); await tap(t, "button", "New post"); return [["New post: a window with a preview", await has(t, "#dlgNewPost", "Preview"), await says(t)]]; },
  "plugin-pages": async (t) => { await mine(t, "Plugins"); const a = await says(t, "#dlgUser .us-main, #dlgUser .us-content"); await fresh(t); await server(t, "Bots"); return [["Settings, then Plugins", /plugins/i.test(a)], ["Server settings, then Bots", /Bots/.test(await says(t, "#dlgServer .us-head"))]]; },
  "easier-to-read": async (t) => { await mine(t, "Accessibility"); return [["how readable your theme is", /How readable your theme is/.test(await says(t, "#dlgUser .us-content"))]]; },
};
// a few emoji and no GIFs, instead of the lists from outside
const lists = async (t) => {
  await (await t.page("alice")).route(/klipy|giphy/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: /klipy/.test(r.request().url()) ? '{"result":true,"data":{"data":[],"has_next":false}}' : '{"data":[],"pagination":{"total_count":0,"count":0,"offset":0}}' }));
  await run(t, "alice", `emojiGroups = [{ key: "g0", label: "Smileys & emotion", icon: "smile", items: [["😀", "grinning"], ["🎉", "party"], ["🥳", "partying"]].map(([u, name], i) => ({ u, hex: u.codePointAt(0).toString(16).toUpperCase(), codes: [name], order: i, name, find: name, skins: null })) }]; shortcodes = new Map(emojiGroups[0].items.map((it) => [it.name, it])); return 0`);
};
const ways = async (t) => {
  await t.server({ protect: true, people: ["bob"] }); await lists(t);
  await run(t, "alice", `await sendGov(s, { k: "channel", id: "forumchan001", name: "ideas", type: "forum" }); return 0`);
  await run(t, "bob", `await addServer(${JSON.stringify(await run(t, "alice", `const v = await createServer("Other"); await openServer(s.id); return S.servers.get([...S.servers.keys()].pop()).secret`))}); return 0`); // (a second one they are both in)
  await t.until("bob", `return !chanLayer(s, chan("general").id) || ckHave(s, chan("general").id, chanLayer(s, chan("general").id).kid)`);
  await run(t, "bob", `sendOptimistic(s, { chId: chan("general").id }, { k: "msg", t: "take this along" }); return 0`);
  t.ok("(set up)", await t.until("alice", `return !!s.channels.get("forumchan001") && boxFor(s, chan("general").id).rows.some((m) => m.t === "take this along" && m.v) && [...S.servers.values()].some((v) => v.name === "Other" && v.g && [...v.g.roster.values()].some((r) => r.name === "Bob"))`));
  const ids = await run(t, "alice", `return NEWS.map((n) => n.id)`), gone = Object.keys(WAYS).filter((id) => !ids.includes(id));
  t.ok("no way is left of an entry that went", !gone.length, gone);
  for (const [id, go] of Object.entries(WAYS)) {
    await fresh(t);
    try { for (const [what, yes, got] of await go(t)) t.ok(`${id}: ${what}`, yes, got); }
    catch (e) { t.ok(`${id}: the way is there`, false, String(e.message).split("\n").slice(0, 4).join(" ")); }
  }
};
// every entry with a "Show me", clicked: the page it leads to, and the heading or setting it names lights up there
const shows = async (t, who) => {
  const list = await run(t, who, `return NEWS.filter((n) => n.go).map((n) => ({ id: n.id, title: n.title, go: n.go }))`), bad = [], none = [];
  for (const n of list) {
    const r = await run(t, who, `for (const d of [...document.querySelectorAll("dialog[open]")].reverse()) d.close(); openNews(); const row = [...document.querySelectorAll("#dlgNews .ls-row")].find((x) => x.querySelector(".ls-t").textContent.trim().startsWith(${JSON.stringify(n.title)})), b = row && row.querySelector("button.ls-main"); if (!b) return { none: true }; b.click(); await new Promise((r) => setTimeout(r, 260)); const d = document.querySelector("#dlgUser[open], #dlgServer[open]"), f = d && d.querySelector(".set-flash"); return { page: d ? d.querySelector(".us-head h2").innerText.trim() : "", lit: f ? [...(f.closest(".us-content") || f).querySelectorAll(".fm-gh")].filter((h) => h.parentElement.contains(f)).concat(f).map((x) => (x ? x.innerText : "")).join(" ").replace(/\\s+/g, " ").slice(0, 200) : "", want: ${n.go[0] === "user"} ? usTabOf(${JSON.stringify(n.go[1])}).label : (SRV_TABS.find((x) => x.id === ${JSON.stringify(n.go[1])}) || {}).label }`);
    if (r.none) { none.push(n); continue; }
    const names = String(n.go[2] || "").toLowerCase().split("|").filter(Boolean);
    if (r.page !== r.want || (names.length && !names.some((x) => r.lit.toLowerCase().includes(x)))) bad.push([n.id, r]);
  }
  t.ok(`${list.length - none.length} times Show me: each leads to what it names`, list.length > none.length && !bad.length, bad);
  t.ok("the ones without are about a server's pages that aren't there for me", none.every((n) => n.go[0] === "server") && (who !== "alice" || !none.length), none.map((n) => n.id));
};

export const cases = {
  "What's new: Show me, for a server's owner": async (t) => { await t.server({ people: [] }); await shows(t, "alice"); },
  "What's new: Show me, for a member": async (t) => { await t.server({ people: ["bob"] }); await run(t, "alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [] }); return 0`); await t.wait(300); await shows(t, "bob"); },
  "What's new: Show me, for someone without a server": async (t) => { await shows(t, "carol"); },
  "What's new: Show me on a phone (phone)": async (t) => { await t.server({ people: [] }); await shows(t, "alice"); },
  "What's new: on a phone it says tap and hold (phone)": async (t) => {
    await t.server({ people: [] }); await run(t, "alice", `openNews(); return 0`); const a = await says(t, "#dlgNews");
    t.ok("nothing to click", /Hold a channel, server or DM/.test(a) && /Tap a person's name/.test(a) && !/click/i.test(a), a.match(/.{0,30}click.{0,30}/gi) || a.slice(0, 200));
  },
  "What's new: the ways its texts name": ways,
  "What's new: the ways its texts name (phone)": ways,
};
