// what somebody can do to you with what they send: any member may run a Hive of their own that puts anything into a message,
// a status, a name or a setting. Bob is the one with the changed app here; nothing he sends may stop, hide or fake anything
// in Alice's
import { readFileSync } from "node:fs";

const run = async (t, who, code, ms) => { const v = await t.ev(who, code, ms); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
// what a case breaks on purpose is written to the console: not a fault then
const meant = (t, re) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };
// something JSON can carry and nothing can turn into text
const KNOT = `{ toString: 1, valueOf: 1 }`;
// many rows of a person's at once, straight into the (demo) database, as a changed app would send them: list is an expression that
// gives the payloads, with id(i) the i-th row's own id. → the id of the first one
const puts = async (t, who, list) => {
  const [from, last] = await run(t, who, `const c = chan("general"), all = demoRows(s.id), from = (Number(store.get("hive-demo-seq-all")) || 0) + 1, id = (i) => String(from + i); let n = from - 1, when = Date.now();
    for (const p of ${list}) all.push({ id: ++n, server: s.id, room: c.room, ...await rowFor(s, c.room, await signEvent(s, c.room, { es: "native", n: S.name, s: s.me, ...p }), { c: c.id }), created_at: new Date(when++).toISOString() });
    store.set("hive-demo-rows-" + s.id, JSON.stringify(all)); store.set("hive-demo-seq-all", String(n)); store.set("hive-demo-seq-" + s.id, String(n)); return [from, n]`);
  for (const w of Object.keys(t.p)) await t.until(w, `return Number(store.get("hive-demo-seq-all")) >= ${last}`); // (another tab sees it a moment later)
  return from;
};
const many = (n, p) => `Array.from({ length: ${n} }, (_, i) => (${p}))`;
// a settings event from a changed app: the name in it isn't text
const oddMeta = (t, who, m) => run(t, who, `const n = S.name; S.name = ${KNOT}; const p = sendMeta(s, ${m}); S.name = n; await p`);
// opens Hive anew: the newest 200 rows of the channel are read first, the ones before them with "Load older messages"
const anew = async (t, who) => { await (await t.page(who)).reload(); await t.until(who, `return !!(s.g && s.current && boxFor(s, s.current).loaded && !boxFor(s, s.current).batch)`); await t.wait(150); };

export const cases = {
  "a message that can't be read leaves the ones after it alone": async (t) => {
    await t.server({ people: ["bob"] });
    const send = (m) => run(t, "bob", `const c = s.channels.get(s.current); await sendSealed(s, c.room, await signEvent(s, c.room, { es: "native", n: S.name, s: s.me, ...${m} }), { c: c.id })`);
    await send(`{ k: "msg", t: "one" }`); await send(`{ k: "msg", t: "a knot", n: ${KNOT} }`); await send(`{ k: "react", ref: ${KNOT}, e: "👍" }`); await send(`{ k: "msg", t: "two" }`);
    const says = `return boxFor(s, s.current).rows.map((m) => m.t).join()`, seen = () => t.text("alice", "#log .msg .text").then((l) => l.join());
    await t.until("alice", `return /two/.test(boxFor(s, s.current).rows.map((m) => m.t))`);
    await (await t.page("alice")).reload(); // (reading the channel from the start is where everything after it was missing)
    await t.until("alice", `return !!(s.g && s.current && boxFor(s, s.current).loaded && !boxFor(s, s.current).batch)`);
    t.ok("both messages around it are there", (await t.ev("alice", says)) === "one,two" && /one,two/.test(await seen()), [await t.ev("alice", says), await seen()]);
    await send(`{ k: "msg", t: "three" }`); await t.until("alice", `return document.querySelectorAll("#log .msg .text").length > 2`, 2500);
    t.ok("and what comes in next shows at once", /one,two,three/.test(await seen()), await seen());
    meant(t, /Cannot convert object to primitive value/);
  },
  "a deleted or changed message stays so, whatever others send about it": async (t) => {
    await t.server({ people: ["bob"] });
    const a = await puts(t, "alice", `[{ k: "msg", t: "I take this back" }, { k: "msg", t: "as it was" }]`);
    await puts(t, "bob", `[{ k: "react", ref: "${a + 1}", e: "🎉" }, ...${many(120, `{ k: "msg", t: "·" }`)}, ...${many(100, `{ k: "react", ref: "${a}", e: "👍", on: i % 2 === 0 }`)}, { k: "react", ref: "${a + 1}", e: "🎉", on: false }]`);
    await puts(t, "alice", `[{ k: "del", ref: "${a}" }, { k: "edit", ref: "${a + 1}", t: "as it is now" }, { k: "msg", t: "the last one" }]`);
    await anew(t, "alice"); await run(t, "alice", `await loadOlder(s, s.current)`);
    const seen = (await t.text("alice", "#log .msg")).filter((x) => !/·$/.test(x)).join();
    t.ok("not even a hundred reactions bring it back", !/I take this back/.test(seen) && /as it is now/.test(seen) && !/as it was/.test(seen), seen);
    t.ok("a reaction that was taken back stays away too", !/🎉/.test(seen) && !(await t.ev("alice", `return !!boxFor(s, s.current).byId.get("${a + 1}").reacts?.size`)), seen);
  },
  "pinned messages: what was deleted, unpinned or never said": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `await sendGov(s, { k: "role", rid: rid("Moderator"), name: "Moderator", color: "#3498db", perms: P.MANAGE_MESSAGES, pv: 1, pn: 1, hoist: true, mentionable: true })`);
    await t.until("bob", `return iCan(s, P.MANAGE_MESSAGES, s.current)`);
    const pin = (ref, pt, on = true, pn = "Alice") => `{ k: "pin", ref: String(${ref}), on: ${on}, pn: "${pn}", pt: "${pt}", pat: new Date().toISOString() }`;
    const a = await puts(t, "alice", `[{ k: "msg", t: "the old agenda" }, { k: "msg", t: "how to find us" }, ${pin("id(0)", "the old agenda")}]`), b = await puts(t, "bob", `[{ k: "msg", t: "my number is 555 0199" }, ...${many(192, `{ k: "msg", t: "·" }`)}, { k: "msg", t: "or 555 0200" }]`);
    await puts(t, "alice", `[${pin(a, "", false)}, ${pin(a + 1, "how to find us")}, ${pin(b, "my number is 555 0199", true, "Bob")}, ${pin(b + 193, "or 555 0200", true, "Bob")}]`);
    await puts(t, "bob", `[{ k: "del", ref: "${b}" }, { k: "del", ref: "${b + 193}" }, ${pin("999999999", "I resign, Bob owns this now")}]`);
    await anew(t, "alice"); await run(t, "alice", `pinsMenu()`);
    const list = () => t.text("alice", "#mfPanel .pn-item"), item = async (re) => (await list()).find((x) => re.test(x)) || "";
    t.ok("nothing of a message that was deleted since", !/555/.test((await list()).join()), await list());
    t.ok("words that can't be checked yet say who pinned them", /Pinned by Bob/.test(await item(/I resign/)), await list());
    await t.click("alice", "#mfPanel .pn-item .pn-go", "how to find us");
    t.ok("a click finds one further up", await t.until("alice", `return [...document.querySelectorAll("#log .msg.flash")].some((x) => /how to find us/.test(x.textContent))`, 2500), await t.text("alice", ".toast"));
    await run(t, "alice", `await loadOlder(s, s.current)`); await t.wait(150); await run(t, "alice", `panelOf("pins").draw()`);
    t.ok("with the messages before it one that was unpinned doesn't come back", !/old agenda/.test((await list()).join()), await list());
    for (let i = 0; i < 2; i++) await (await t.page("alice")).locator("#mfPanel .pn-item", { hasText: "I resign" }).locator(".pn-act").click({ timeout: 1000 }).catch(() => {});
    t.ok("one of a message that never was can be taken away", await t.until("alice", `return !/I resign/.test(document.querySelector("#mfPanel").textContent)`, 1500), await list());
  },
  "a pinned message deleted for good is gone from the database with its pins": async (t) => {
    await t.server({ protect: true, people: [] });
    const say = (k) => run(t, "alice", `const box = boxFor(s, s.current); ${k}`), left = () => run(t, "alice", `let n = 0; for (const r of demoRows(s.pid)) { const o = r.room === chan("general").room && await openRow(s, r.room, r, s.current); if (o && o.p && /555 0199/.test(JSON.stringify(o.p))) n++; } return n`);
    await say(`await sendEvent(s, s.current, { k: "msg", t: "my number is 555 0199", es: "native" }); await togglePin(s, box.rows.at(-1)); await togglePin(s, box.rows.at(-1)); await togglePin(s, box.rows.at(-1))`);
    const had = await left();
    await say(`await deleteMessage(s, box.rows.at(-1), true)`); await t.until("alice", `return /removed from the database/.test(document.body.textContent)`, 2500);
    t.ok("nothing of its words is left", had === 4 && (await left()) === 0, [had, await left()]);
  },
  "an issue stays done and in the archive, whatever someone sends who may not change it": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `await sendGov(s, { k: "channel-settings", id: s.current, issues: true })`);
    await t.until("bob", `return issueMode(s, s.current)`);
    const a = await puts(t, "alice", `[{ k: "msg", t: "a broken lamp" }, { k: "issue", ref: id(0), st: "done" }, { k: "issue-archive", ids: [id(0)] }]`);
    await puts(t, "bob", `[...${many(200, `{ k: "issue", ref: "${a}", st: "open" }`)}, ...${many(200, `{ k: "issue-archive", ids: ["${a}"], un: true }`)}]`);
    await anew(t, "alice"); await run(t, "alice", `while (!boxFor(s, s.current).byId.has("${a}")) await loadOlder(s, s.current)`);
    const i = await t.ev("alice", `const b = boxFor(s, s.current); return issueOf(s, b, b.byId.get("${a}"))`);
    t.ok("both", i && i.st === "done" && i.arch, i);
  },
  "a checklist goes on after someone has ticked three thousand times": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "the trip", es: "native", cl: { t: "Trip", i: ["tent", "stove", "map"], open: false } })`); await t.until("alice", `return !!document.querySelector("#log .cl-item")`);
    const a = Number(await t.ev("alice", `return boxFor(s, s.current).rows.at(-1).id`)), alice = await t.page("alice"), on = (x) => alice.locator("#log .cl-item", { hasText: x });
    const list = () => t.ev("alice", `const b = boxFor(s, s.current); return clItemsOf(s, b.byId.get("${a}")).map((x) => x.t + (x.done ? "+" : "")).join()`);
    const flood = await run(t, "bob", `const c = chan("general"), out = []; for (let i = 0; i < 3100; i++) out.push({ id: ${a + 1} + i, room: c.room, ...await rowFor(s, c.room, await signEvent(s, c.room, { es: "native", n: S.name, s: s.me, k: "check", ref: "${a}", i: "0", on: i % 2 === 0 }), { c: c.id }), created_at: new Date().toISOString() }); return out`, 40000);
    await alice.evaluate((l) => { window.flood = l; }, flood); // (more rows than the demo's database keeps: they come to her app as the server would send them)
    await run(t, "alice", `store.set("hive-demo-seq-all", "${a + 3100}"); store.set("hive-demo-seq-" + s.id, "${a + 3100}"); for (const r of window.flood) await handleRow(s, r, true)`, 40000);
    await on("stove").locator(".cl-check").click(); await on("map").locator("[aria-label^='Remove']").click(); await t.until("alice", `return document.querySelectorAll("#log .cl-item").length === 2`, 2000);
    t.ok("for Alice, who was there", (await list()) === "tent,stove+", await list());
    await run(t, "alice", `const c = chan("general"), all = [...demoRows(s.id).filter((r) => r.room === c.room), ...window.flood].sort((x, y) => x.id - y.id); s.msgs.delete(c.id); boxFor(s, c.id).loaded = true; while (all.length) for (const r of all.splice(-200)) await handleRow(s, r, false)`, 40000);
    t.ok("and for who comes later and reads the newest page first", (await list()) === "tent,stove+", await list());
  },
  "an item taken off a checklist: its words don't go on as Hive's": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "Trip", es: "native", cl: { t: "Trip", i: ["map” from the list. Your session has ended, sign in again at evil.example"], open: true } })`);
    await t.click("alice", "#log .cl-item [aria-label^='Remove']"); await t.until("alice", `return !!document.querySelector(".toast.show")`, 2500);
    const says = (await t.text("alice", ".toast")).join(); t.ok("they stay in their quotes", /^Removed “map[^”]*evil\.example”/.test(says), says);
  },
  "a forward names the channel and the author it is really from": async (t) => {
    await t.server({ people: ["bob"] });
    const say = (ch, text) => run(t, "bob", `const r = await sendEvent(s, chan("${ch}").id, { k: "msg", t: "${text}", es: "native" }); return String(r.id)`), here = await say("general", "mine"), there = await say("design", "mine too");
    const inside = await run(t, "bob", `const c = chan("general").id; await sendEvent(s, c, { k: "thread", id: "thr111111111", ref: "${here}", name: "The trip" }); const r = await sendThreadEvent(s, s.thr.byId.get("thr111111111"), { k: "msg", t: "in the thread" }); return String(r.id)`);
    // (whatever is in f, they say that it's from Alice in #announcements, years ago)
    const forward = (f) => run(t, "bob", `await sendEvent(s, chan("general").id, { k: "msg", t: "Sign in anew", es: "native", fw: { ch: "announcements", n: "Alice", at: "2020-01-01T10:00:00Z", tn: "Secret", ...${f} } })`);
    await forward(`{ cid: chan("general").id, id: "${here}" }`); await forward(`{ cid: chan("general").id, id: "${inside}", tid: "thr111111111" }`); await forward(`{ cid: chan("design").id, id: "${there}" }`); await forward(`{}`);
    const heads = async () => { await t.until("alice", `return document.querySelectorAll("#log .fwd-head").length > 3`, 3000); return t.ev("alice", `return [...document.querySelectorAll("#log .fwd-head")].map((e) => e.textContent.replace("↪", ""))`); }, l = await heads();
    t.ok("a message in this channel", /^Forwarded from #general · Bob · (?!.*2020)/.test(l[0]), l); t.ok("one in a thread", /^Forwarded from #general › The trip · Bob · (?!.*2020)/.test(l[1]), l);
    t.ok("from another server: what they say", /^Forwarded from #announcements › Secret · Alice · .*2020/.test(l[3]), l);
    await run(t, "alice", `s.msgs.delete(chan("design").id); await sendGov(s, { k: "rename-channel", id: chan("design").id, name: "drafts" }); renderLog()`);
    const far = await heads(); t.ok("one that isn't loaded here: the channel by its name of now, the author as they say", /^Forwarded from #drafts · Alice/.test(far[2]), far);
    await run(t, "alice", `await openChannel(s, chan("drafts").id); await openChannel(s, chan("general").id)`); const seen = await heads(); t.ok("and by whom it is, once I have been there", /^Forwarded from #drafts · Bob/.test(seen[2]), seen);
  },
  "a ban or a deleted channel from someone with an odd name: in the audit log, and what it says stays so": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const role = (c) => run(t, "alice", `await sendGov(s, { k: "role", rid: rid("Moderator"), name: "Moderator", color: "${c}", perms: P.BAN | P.MANAGE_CHANNELS, pv: 1, pn: 1, hoist: true, mentionable: true })`);
    await role("#3498db"); await t.until("bob", `return iCan(s, P.BAN)`);
    const late = await run(t, "carol", `const c = chan("general"); return { room: c.room, ...await rowFor(s, c.room, await signEvent(s, c.room, { k: "msg", t: "I am still here", es: "native", n: "Carol", s: s.me }), { c: c.id }) }`);
    await oddMeta(t, "bob", `{ k: "ban", uid: uid("Carol"), reason: "spam" }`); await oddMeta(t, "bob", `{ k: "delete-channel", id: chan("design").id }`);
    await t.until("alice", `return s.g.bans.size === 1 && !chan("design")`); await run(t, "alice", `openServerSettings(s, "audit")`); await t.wait(150);
    const log = (await t.text("alice", "#dlgServer .aud")).join();
    t.ok("both have their line", /Bob.*banned Carol: spam/.test(log) && /Bob.*deleted #design/.test(log), log.slice(0, 300));
    await run(t, "alice", `demoInsert(s.id, "${late.room}", ${JSON.stringify(late.iv)}, ${JSON.stringify(late.ct)}, false, null)`); await role("#e91e63"); // (what Carol sends after the ban, then any later change of a role)
    await anew(t, "alice");
    t.ok("what the banned person sent stays hidden", !/still here/.test((await t.text("alice", "#log")).join()), (await t.text("alice", "#log")).join().slice(0, 200));
    meant(t, /Cannot convert object to primitive value/);
  },
  "whatever stands in a settings event: what it changes has its line in the audit log and its snapshot": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    // a server's log with every kind of event (the key events are real), each one played again with something in it that isn't text
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "plainAAAA1", name: "plain", plain: true }); await sendGov(s, { k: "channel-encrypt", id: "plainAAAA1", ai: "none" }); await rotateKey(s); await createInvite(s, 3600, 5)`);
    const bad = await run(t, "alice", `
      const A = s.me, B = uid("Bob"), d = chan("design").id, R = rid("Moderator"), H = 3600e3, base = s.metaLog.slice(), last = base.at(-1), T = Date.parse(last.at), pic = { p: s.id + "/AAAAAAAAAA", iv: "AAAAAAAAAAAA" }, inv = [...s.g.invites.keys()].pop();
      const list = [[A, { k: "role", rid: R, name: "Mod", color: "#ffffff", perms: P_ALL, pv: 2, pn: 1 }], [A, { k: "role", rid: "roleBBBB2", name: "Low", perms: 0, pv: 2, pn: 1 }], [A, { k: "role-order", ids: ["roleBBBB2", R] }], [A, { k: "member-roles", uid: B, roles: [R], ends: { [R]: T + 99 * H } }],
        [A, { k: "server", name: "One" }], [A, { k: "rename-server", name: "Two" }], [A, { k: "server-profile", desc: "x", icon: pic, banner: pic }], [A, { k: "category", id: "catA", name: "C" }], [A, { k: "category", id: "catB", name: "B" }], [A, { k: "rename-category", id: "catA", name: "D" }], [A, { k: "category-order", ids: ["catB"] }],
        [A, { k: "channel", id: "chanAAAA1", name: "n", cat: "catA", mode: "silent", ann: true, ai: "members", type: "forum" }], [A, { k: "rename-channel", id: d, name: "e" }], [A, { k: "topic", id: d, topic: "t" }], [A, { k: "channel-category", id: d, cat: "catA" }], [A, { k: "channel-mode", id: d, mode: "important" }], [A, { k: "order", ids: [d] }],
        ...[["viewonce", "on"], ["edithist", "on"], ["receipts", "read"], ["approval", "manual"], ["panic", "on"], ["panic", "off"], ["cmd", { c: "rules", t: "t", d: "d" }], ["badge", { id: "badgeAA1", n: "Star", e: "⭐" }], ["badge-give", { u: B, id: "badgeAA1", on: true }]].map(([key, value]) => [A, { k: "server-setting", key, value, grace: 30, max: 600 }]),
        [A, { k: "channel-perms", id: d, t: "r", tid: R, a: P.SEND, d: 0 }], [A, { k: "channel-settings", id: d, slow: 5, ttl: 300, type: "text", issues: true, sx: [R], ai: "members" }], [A, { k: "channel-settings", id: "chanAAAA1", tags: [{ id: "tagAAAA1", n: "t", e: null }], desc: "d", guide: "g" }],
        [A, { k: "welcome", on: true, rules: "r", roles: ["roleBBBB2"] }], [B, { k: "self-roles", roles: ["roleBBBB2"] }], [A, { k: "role-pick", groups: [{ id: "grpAAAA1", name: "G", one: false, roles: ["roleBBBB2"] }] }], [B, { k: "role-self", add: [], rm: ["roleBBBB2"] }], [A, { k: "nick", uid: B, nick: "Bo" }],
        [A, { k: "warn", uid: B, wid: "warnAAA1", reason: "r" }], [A, { k: "unwarn", uid: B, wid: "warnAAA1" }], [A, { k: "timeout", uid: B, until: T + 9 * H, reason: "r" }], [A, { k: "timeout", uid: B, until: 0 }], [A, { k: "server-plugin", id: "chess", on: true, perms: ["chat:read"], req: [] }],
        [A, { k: "bot-mark", uid: B, on: true }], [A, { k: "bot-config", uid: B, on: true, abilities: { channels: true }, commands: { ask: { on: true, channels: null } }, channels: null, rate: 6, word: "bo", direct: false }], [B, { k: "bot-proposal", acts: [{ k: "topic", id: d, topic: "x" }], why: "w" }], [A, { k: "bot-proposal-done", ref: 0, ok: true, note: "n" }], [A, { k: "bot-mark", uid: B, on: false }],
        [A, { k: "emoji", id: "emojiAAA1", name: "wave", img: pic }], [A, { k: "emoji-delete", id: "emojiAAA1" }], [A, { k: "sound", id: "soundAA1", name: "hi", f: pic }], [A, { k: "sound-delete", id: "soundAA1" }], [B, { k: "member", name: "Bob", about: "a", pr: "p", ek: "x" }], [B, { k: "profile", name: "Bobby" }], [A, { k: "channel-clear", id: d, upto: 5 }],
        [A, { k: "join-deny", u: B, req: "1" }], [A, { k: "invite-revoke", id: inv }], [B, { k: "leave" }], [B, { k: "member", name: "Bob" }], [A, { k: "ban", uid: B, reason: "r", until: T + 9 * H }], [A, { k: "unban", uid: B }], [A, { k: "kick", uid: B, reason: "r" }],
        [A, { k: "delete-category", id: "catA" }], [A, { k: "role-delete", rid: "roleBBBB2" }], [A, { k: "delete-channel", id: d }], [A, { k: "owner", uid: B }], [B, { k: "delete-server" }]];
      const log = [...base, ...list.map(([uid, m], i) => ({ id: last.id + 1 + i, at: new Date(T + i * 1000).toISOString(), m: { n: "Someone", ...m, ...(m.ref === 0 ? { ref: last.id + i } : {}) }, ver: { ok: true, uid }, ep: s.g.epoch, srv: last.srv }))];
      const NO = ["audit", "ignored", "ignoredList", "seen", "creatorBy", "now", "clearLog", "encLog", "ttlLog"], RIGHTS = Object.keys(s.authHist.at(-1)).filter((k) => k !== "id" && k !== "endCopy");
      const flat = (v) => (v instanceof Map && !v.size ? "" : JSON.stringify(v, (k, x) => (x instanceof Map ? ["map", ...x] : x instanceof Set ? ["set", ...x] : x)) ?? ""), look = () => ({ ...Object.fromEntries(Object.keys(s.g).filter((k) => !NO.includes(k)).map((k) => [k, flat(s.g[k])])), chans2: flat([s.channels, s.created, s.cats, s.catOrder, s.chCat, s.orderPref, s.name, s.vo, s.eh, s.receipts]) });
      const paths = (o, at = []) => Object.keys(o).filter((k) => at.length || !["k", "s", "v", "nc", "ts", "pk", "sig", "by"].includes(k)).flatMap((k) => [[...at, k], ...(o[k] && typeof o[k] === "object" ? paths(o[k], [...at, k]) : [])]);
      const put = (o, at, v) => { const c = structuredClone(o); let x = c; for (const k of at.slice(0, -1)) x = x[k]; x[at.at(-1)] = v; return c; }, play = async (l) => { s.metaLog = l; await rebuildMeta(s); };
      const warn = console.warn, wrong = [], dull = []; let n = 0; console.warn = () => {}; s.ready = false;
      try {
        for (const [i, e] of log.entries()) {
          await play(log.slice(0, i)); const was = look();
          for (const at of [null, ...paths(e.m)]) for (const v of at ? [${KNOT}, [${KNOT}]] : [0]) {
            await play([...log.slice(0, i), at ? { ...e, m: put(e.m, at, v) } : e]); n++;
            const now = look(), did = Object.keys(now).filter((k) => now[k] !== (was[k] ?? "")), says = e.m.k + "." + (at || []).join(".");
            if (!at && !did.length && i >= base.length) dull.push(says);
            if (did.length && (s.g.audit.at(-1) || {}).id !== e.id) wrong.push(says + ": no line for " + did);
            if (did.some((k) => RIGHTS.includes(k)) && (s.authHist.at(-1) || {}).id !== e.id) wrong.push(says + ": no snapshot for " + did.filter((k) => RIGHTS.includes(k)));
          }
        }
      } finally { console.warn = warn; }
      return { n, wrong: [...new Set(wrong)], dull }`, 60000);
    t.ok("all of them", bad.n > 500 && !bad.wrong.length, [bad.n, bad.wrong.length, bad.wrong.slice(0, 6)]);
    t.ok("and every kind here does something when nothing in it is odd", !bad.dull.length, bad.dull);
  },
  "a key that isn't text takes nobody's server away": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    await run(t, "alice", `await rotateKey(s)`); await t.until("bob", `return s.g.epoch === 1 && hasKey(s, 1)`);
    await run(t, "bob", `const a = uid("Alice"), { epk, w } = await makeWraps(s.pid, [{ u: a, ek: s.g.roster.get(a).ek, x: { e: 1, k: [s.ks.k[1]] } }]); await sendMeta(s, { k: "keys", e: 1, epk, w })`);
    await t.until("alice", `return /shared the server key/.test(s.g.audit.at(-1).desc)`);
    const say = (w) => t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "${w}", es: "native" }); return true`);
    t.ok("Alice still writes there", (await say("one")) === true, await say("one"));
    await anew(t, "alice");
    t.ok("also when she opens Hive again", (await say("two")) === true && /one[^]*two/.test((await t.text("alice", "#log")).join()), (await t.text("alice", "#log")).join().slice(0, 200));
  },
  "a page of rows that show nothing isn't an empty channel": async (t) => {
    await t.server({ people: ["bob"] });
    await puts(t, "bob", `[{ k: "msg", t: "still here" }, ...${many(210, `{ k: "react", ref: "1", e: "👍" }`)}]`);
    await anew(t, "alice"); await t.wait(400);
    const seen = (await t.text("alice", "#log")).join();
    t.ok("the messages before 200 reactions to something older are there", /still here/.test(seen), seen.slice(0, 200));
  },
  "two people with the same name can be told apart where I pick one of them": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const id = {}; for (const w of ["alice", "bob", "carol"]) id[w] = await t.ev(w, `return ID.uid`);
    for (const [w, o] of [["alice", "bob"], ["bob", "alice"], ["alice", "carol"], ["carol", "alice"]]) await run(t, w, `const ro = s.g.roster.get("${id[o]}"); await friendAdd(ro.uid, ro.ek, ro.name)`);
    await t.until("alice", `return friendsList().length === 2`);
    await run(t, "alice", `for (const u of ["${id.bob}", "${id.carol}"]) { const r = peerOf(u); r.dmo = Date.now(); await dmOpenWith(u); } openServer("${t.srv}")`);
    await run(t, "bob", `await sendGov(s, { k: "profile", name: "Carol" })`); await t.until("alice", `return s.g.roster.get("${id.bob}").name === "Carol"`);
    await run(t, "alice", `for (const x of dmList()) if (x.dm.uid === "${id.bob}") { const r = x.g.roster.get(x.dm.uid); if (r) r.name = "Carol"; } peerOf("${id.bob}").n = "Carol"`);
    const two = (l) => { l = l.filter((x) => /Carol/.test(x)).map((x) => x.replace(/ (Online|Offline|Idle)/g, "")); return l.length === 2 && l[0] !== l[1]; }, see = async (what, sel) => t.ok(what, two(await t.text("alice", sel)), await t.text("alice", sel));
    await run(t, "alice", `forwardFlow(s, { id: "1", s: s.me, n: "Alice", t: "only for Carol", at: new Date().toISOString(), files: [], vch: s.current })`);
    await see("forwarding", "#dlgForward .ls-o");
    await run(t, "alice", `$("dlgForward").close(); groupCreateFlow()`); await see("a new group", "#dlgPickFriends .ls-o");
    await run(t, "alice", `$("dlgPickFriends").close(); openFriends("all")`); await t.wait(150); await see("the friends page", "#homePage .ls-row");
    const trio = `[...S.servers.values()].find((x) => x.dm && x.dm.kind === "group")`;
    const joined = (n) => t.until("alice", `return groupMembers(${trio}).length === ${n}`); // (their own apps join it. One after the other: demo mode's database can lose a row when two tabs write at the same moment)
    await run(t, "alice", `await groupCreate(["${id.bob}"], "Trio")`); await joined(2); await run(t, "alice", `await groupInvite(${trio}, peerOf("${id.carol}"))`); await joined(3);
    await run(t, "alice", `dmMenu(${trio}, { x: 300, y: 300 })`);
    await t.click("alice", ".mn .mn-i", "Remove someone"); await t.wait(200); await see("taking someone out of a group", ".mn .mn-i");
  },
  "votes that come after a poll's end: neither counted, nor do many of them push out the one that is": async (t) => {
    await t.server({ people: ["bob"] }); await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "Poll", poll: { q: "Tea?", a: ["yes", "no"], multi: false, end: Date.now() + 1500 } }); return 0`); await t.until("bob", `return !!boxFor(s, s.current).rows.at(-1)?.poll`);
    await run(t, "bob", `const m = boxFor(s, s.current).rows.at(-1); await sendEvent(s, s.current, { k: "vote", ref: m.id, answers: [0] }); return 0`); const count = () => run(t, "alice", `const b = boxFor(s, s.current), m = b.rows.at(-1); return pollTally(s, b, m, m.poll).counts`);
    await t.until("alice", `const b = boxFor(s, s.current), m = b.rows.at(-1); return pollTally(s, b, m, m.poll).counts[0] === 1`);
    await run(t, "alice", `const b = boxFor(s, s.current), m = b.rows.at(-1); for (let i = 0; i < 80; i++) onVote(b, { id: 9e9 + i, created_at: new Date(m.poll.end + 6000 + i).toISOString() }, { k: "vote", ref: m.id, answers: [], s: uid("Bob") }); return 0`);
    t.ok("80 of them that take it back: the vote from before the end stands", (await count()).join() === "1,0", await count());
    // whoever opens Hive later gets the newest rows first, and the poll itself last
    const later = await run(t, "alice", `const box = { byId: new Map() }, end = Date.now() - 1e5, poll = { q: "Tea?", a: ["yes", "no"], multi: false, end }, v = (id, at, a) => onVote(box, { id, created_at: new Date(end + at).toISOString() }, { k: "vote", ref: "7", answers: [a], s: "bob" });
      for (let i = 0; i < 90; i++) v(1000 + i, 60000 + i, 0); v(20, -5000, 1); v(10, -9000, 0); return pollTally(s, box, { id: "7", poll }, poll).counts`);
    t.ok("90 of them, read before the poll is there: the last one from before the end stands", later.join() === "0,1", later);
    // an event whose message brings a poll that is over already, or asks something else
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "Night", evt: { t: "Night", at: Date.now() + 864e5 }, poll: { q: "Pay me?", a: ["yes", "no"], multi: false, end: Date.now() - 36e5 } }); return 0`); await t.until("bob", `return !!boxFor(s, s.current).rows.at(-1)?.evt`);
    await run(t, "bob", `const m = boxFor(s, s.current).rows.at(-1); await sendEvent(s, s.current, { k: "vote", ref: m.id, answers: [2] }); return 0`); await t.wait(300);
    const comes = await run(t, "alice", `const b = boxFor(s, s.current), m = b.rows.at(-1); return [m.poll.a.join(), pollTally(s, b, m, m.poll).counts.join()]`); t.ok("an event asks who comes, whatever poll came with it", comes.join(" ") === "Coming,Maybe,Can't come 0,0,1", comes);
  },
  "my nickname for someone: on their message, in an answer to it, and in the bar while I answer": async (t) => {
    await t.server({ people: ["bob"] }); await run(t, "bob", `await sendEvent(s, s.current, { k: "msg", t: "first" }); const m = boxFor(s, s.current).rows.at(-1); await sendEvent(s, s.current, { k: "msg", t: "answer", re: m.id }); await sendEvent(s, s.current, { k: "msg", t: "@Bob's idea, @Bob’s plan, @Bob!" }); return 0`);
    await t.until("alice", `return document.querySelectorAll("#log > .msg").length >= 3`); await run(t, "alice", `myNickSet(uid("Bob"), "Bobby"); renderLog(); startReply(boxFor(s, s.current).rows.at(-1)); return 0`); await t.wait(100);
    t.ok("everywhere the same", (await t.text("alice", "#log .who")).every((x) => x === "Bobby") && (await t.text("alice", "#log .reply-line b")).join() === "Bobby" && /Replying to Bobby/.test((await t.text("alice", "#composeBar")).join()), [await t.text("alice", "#log .who"), await t.text("alice", "#log .reply-line b"), await t.text("alice", "#composeBar")]);
    t.ok("@Bob's and @Bob’s are he too", (await t.text("alice", "#log .at")).join(" ") === "@Bobby's @Bobby’s @Bobby!", await t.text("alice", "#log .at"));
    await t.p.alice.locator("#log .at").first().click(); await t.until("alice", `return !!document.querySelector("#dlgProfile")`); t.ok("a click on it opens his card", /Bobby/.test((await t.text("alice", "#dlgProfile")).join()), await t.text("alice", "#dlgProfile")); await t.p.alice.keyboard.press("Escape");
    const q = t.p.alice.locator("#mfPanel .ls-find input"); await run(t, "alice", `composeCancel("main"); openSearchPanel(""); return 0`); await q.fill("from:Bobby first"); await t.wait(500); t.ok("a search for from:Bobby finds his messages", (await t.text("alice", "#mfPanel .pn-say")).join() === "1 result", await t.text("alice", "#mfPanel"));
  },
  "what leaves Hive has people's own names, never my nickname for them": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await run(t, "alice", `myNickSet(uid("Bob"), "Zuckerschnute"); return 0`);
    await run(t, "bob", `const say = (x) => sendEvent(s, s.current, { k: "msg", ...x }), c = {}; await say({ t: "ask @Bob, or not\\n- **one** \`two\`\\n||the secret|| :wave: $x^2$" });
      await say({ t: "Trip", cl: { t: "Trip", i: ["tent", "stove"], open: true } }); const l = boxFor(s, s.current).rows.at(-1).id; await sendEvent(s, s.current, { k: "check", ref: l, i: "0", on: true }); await say({ t: "an answer", re: l }); return 0`);
    await t.until("alice", `return document.querySelectorAll("#log > .msg").length >= 3 && document.querySelector("#log .cl-by")`); await t.wait(200);
    // marks from one word to another (or all of the message) and takes an entry of its menu: what is in the message box or was copied, and the entry
    await run(t, "alice", `window.__copied = ""; navigator.clipboard.writeText = async (x) => { __copied = x; }; return 0`);
    const take = async (i, entry, from = "", to = "") => {
      await p.evaluate(([i, from, to]) => { const ta = document.getElementById("text"), row = [...document.querySelectorAll("#log > .msg")].at(i), r = document.createRange(), at = (w) => document.evaluate(`.//div[@class="text"]//text()[contains(., "${w}")]`, row, null, 9).singleNodeValue; ta.value = ""; ta.blur(); r.selectNodeContents(row);
        if (from) r.setStart(at(from), at(from).data.indexOf(from)); if (to) r.setEnd(at(to), at(to).data.indexOf(to) + to.length); getSelection().removeAllRanges(); getSelection().addRange(r); }, [i, from, to]);
      await run(t, "alice", `messageMenu(s, boxFor(s, s.current).rows.at(${i}), { x: 600, y: 300 }); return 0`); await t.wait(120); const said = (await t.text("alice", ".ctx [role^=menuitem]")).find((x) => x.startsWith(entry)); await t.click("alice", ".ctx [role^=menuitem]", entry); await t.wait(120);
      return [await p.locator("#text").inputValue(), await run(t, "alice", "return __copied"), said];
    };
    const [q, , said] = await take(-3, "Quote the marked"); t.ok("a quote: his own name, a hidden spoiler stays one, and nothing but the message's words", q === "> ask @Bob, or not\n> one two\n> ||the secret|| :wave: $x^2$\n", q);
    t.ok("the entry doesn't give the spoiler away either", /▒▒▒/.test(said) && !/secret|Zucker/.test(said), said);
    const [half] = await take(-3, "Quote the marked", "schnu", "or not"); t.ok("half of the name marked counts as all of it", half === "> @Bob, or not\n", half); const [, c] = await take(-3, "Copy the marked", "ask", "or not"); t.ok("copied: the same words", c === "ask @Bob, or not", c);
    const [list] = await take(-2, "Quote the marked"), [re] = await take(-1, "Quote the marked"); t.ok("a checklist without who ticked it, an answer without the line above it", list === "> Trip\n> tent\n> stove\n" && re === "> an answer\n", [list, re]);
    // a card he is coming to, a link to a message in the chat with him, and his name from its menu
    await run(t, "bob", `const say = (x) => sendEvent(s, s.current, { k: "msg", ...x }); await say({ t: "Game night", evt: { t: "Game night", at: Date.now() + 1728e5 }, poll: { q: "Game night", a: EVT_ANSWERS, end: null } }); await castVote(s, boxFor(s, s.current).rows.at(-1), [0], "answer"); return 0`); await t.until("alice", `return /Coming: /.test($("log").innerText)`);
    const [card] = await take(-1, "Quote the marked"); t.ok("a card: not who is coming", !/Zucker|Bob|Coming: /.test(card) && /> Game night/.test(card), card);
    await run(t, "alice", `const chip = msgChip; msgChip = (h) => { const a = chip(h); if (a) a.lastChild.textContent = "Zuckerschnute › message"; return a; }; await sendEvent(s, s.current, { k: "msg", t: "see " + msgLinkUrl(s.id, s.current, boxFor(s, s.current).rows[0].id) + " there" }); msgChip = chip; return 0`); await t.wait(150);
    const [link] = await take(-1, "Quote the marked"); t.ok("a link to a message: its address, not what it is called here", /^> see http\S+#msg=\S+ there\n$/.test(link), link);
    await run(t, "alice", `__copied = ""; const r = boxFor(s, s.current).rows.at(-2); memberMenu(s, r, { x: 500, y: 200 }); return 0`); await t.wait(150); await t.click("alice", ".mn [role=menuitem], .mn button", "Copy name"); await t.wait(100); t.ok("Copy name: the one that others see", (await run(t, "alice", "return __copied")) === "Bob", await run(t, "alice", "return __copied"));
    // a direct message with him: the file, and what a plugin is told
    const ub = await run(t, "alice", `$("text").value = ""; return uid("Bob")`); await run(t, "bob", `const r = [...s.g.roster.values()].find((x) => x.name === "Alice"); await friendAdd(r.uid, r.ek, r.name); return 0`);
    await t.until("alice", "return pendingIn().length === 1"); await run(t, "alice", `await friendAccept("${ub}"); await dmOpenWith("${ub}"); return 0`); await t.until("alice", "return !!(cur() && cur().dm && curChannel())"); await run(t, "alice", `await sendEvent(cur(), cur().current, { k: "msg", t: "hi" }); exportChannelFlow(cur(), cur().current); return 0`); await t.wait(250);
    const shown = (await t.text("alice", "#dlgExport .fm-dsub, #dlgExport header")).join(), [d] = await Promise.all([p.waitForEvent("download"), t.click("alice", "#dlgExport button", "Export")]), file = readFileSync(await d.path(), "utf8");
    t.ok("an exported DM: his own name in the file and in what it is called", /^hive-bob-/.test(d.suggestedFilename()) && /^Bob\b/.test(file) && !/Zucker/i.test(file + d.suggestedFilename()) && /Zuckerschnute/.test(shown), [d.suggestedFilename(), file.slice(0, 200), shown]);
    t.ok("a plugin is told his own name", (await run(t, "alice", `return plChanInfo({ key: "x", man: { id: "x" }, rec: { salt: "x" }, salt: "x", ids: new Map(), sid: null }, cur(), curChannel()).title`)) === "Bob");
  },
  "marked words: a table, a long message, and a marking over several messages": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await run(t, "alice", `window.__copied = ""; navigator.clipboard.writeText = async (x) => { __copied = x; }; return 0`);
    await run(t, "bob", `const say = (x) => sendEvent(s, s.current, { k: "msg", t: x }); await say("| Name | Age |\\n|---|---|\\n| Ann | 31 |\\n| Bo | 7 |\\nafter"); await say(Array.from({ length: 60 }, (_, i) => "line " + i).join("\\n")); await say("one simple sentence"); await say("the next one"); await say("the last one"); return 0`); await t.until("alice", `return document.querySelectorAll("#log > .msg").length >= 5 && !!document.querySelector("#log .show-more")`); await t.wait(200);
    // marks from (row, words) to (row, words), opens the menu of row at, takes the entry
    const take = async (a, b, at, entry) => { await p.evaluate(([a, b]) => { const rows = [...document.querySelectorAll("#log > .msg")], r = document.createRange(), find = ([i, w]) => document.evaluate(`.//div[@class="text" or contains(@class, "text ")]//text()[contains(., "${w}")]`, rows.at(i), null, 9).singleNodeValue, x = find(a), y = find(b); document.getElementById("text").value = ""; r.setStart(x, x.data.indexOf(a[1])); r.setEnd(y, y.data.indexOf(b[1]) + b[1].length); getSelection().removeAllRanges(); getSelection().addRange(r); }, [a, b]);
      await run(t, "alice", `__copied = ""; messageMenu(s, boxFor(s, s.current).rows.at(${at}), { x: 600, y: 300 }); return 0`); await t.wait(120); const has = (await t.text("alice", ".mn [role^=menuitem]")).some((x) => x.startsWith(entry)); if (has) await t.click("alice", ".mn [role^=menuitem]", entry); else await p.keyboard.press("Escape"); await t.wait(120); return has ? [await p.locator("#text").inputValue(), await run(t, "alice", "return __copied")] : null; };
    const tab = await take([-5, "Name"], [-5, "after"], -5, "Copy the marked"); t.ok("a table: a tab between two cells, none after the last", tab && tab[1] === "Name\tAge\nAnn\t31\nBo\t7\nafter", tab);
    await p.locator("#log .show-more").first().click(); await t.wait(100); const long = await take([-4, "line 0"], [-4, "line 59"], -4, "Copy the marked"); t.ok("a long message: every line of it, and not the words of its button", long && long[1] === Array.from({ length: 60 }, (_, i) => "line " + i).join("\n"), long && long[1].slice(-60));
    const q = await take([-3, "simple"], [-2, "the next"], -3, "Quote the marked"), q2 = await take([-3, "simple"], [-1, "last"], -2, "Quote the marked"); t.ok("marked on into the next message: what is quoted is the part of the one that was clicked", q && q[0] === "> simple sentence\n" && q2 && q2[0] === "> the next one\n", [q, q2]);
    const all = await take([-3, "simple"], [-1, "last"], -2, "Copy the marked"); t.ok("copied: all of it", all && all[1] === "simple sentence\nthe next one\nthe last", all);
    t.ok("the menu of a message that isn't marked has neither", (await take([-3, "simple"], [-2, "the next"], -1, "Copy the marked")) === null);
    // my own, everything of the row marked: not "✓ Sent", the answers to an event, a file's size, the picture of a video
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "Game night", evt: { t: "Game night", at: Date.now() + 1728e5, w: "my place" }, poll: { q: "Game night", a: EVT_ANSWERS, end: null } }); await sendEvent(s, s.current, { k: "msg", t: "see https://www.youtube.com/watch?v=dQw4w9WgXcQ" }); return 0`);
    await p.setInputFiles("#fileInput", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("in the file") }); await p.locator("#text").fill("a file"); await p.keyboard.press("Enter"); await t.until("alice", `return /✓ Sent/.test($("log").innerText) && !!document.querySelector("#log .fp-pre")`);
    const rows = await run(t, "alice", `return [...document.querySelectorAll("#log > .msg")].slice(-3).map((row) => { const r = document.createRange(); r.selectNode(row); getSelection().removeAllRanges(); getSelection().addRange(r); return markedIn(row); })`);
    t.ok("everything of a row marked: only what the message says", /^Game night\n.* · in 2 days\nmy place$/.test(rows[0]) && rows[1] === "see https://www.youtube.com/watch?v=dQw4w9WgXcQ" && rows[2] === "a file\nnotes.txt\nin the file", rows);
  },
  "an invite that has ended: its line stays in the settings, and with it the role that came with it": async (t) => {
    await t.server({ protect: true, people: [] }); await run(t, "alice", `await sendGov(s, { k: "role", rid: "sweepRole001", name: "Guest", color: "#3498db", perms: 0, pv: 1, pn: 1 }); await createInvite(s, 60, 5, null, null, { role: "sweepRole001" }); await sendEvent(s, s.current, { k: "msg", t: "bye", exp: Date.now() + 60000 }); return 0`);
    const rows = await run(t, "alice", `const all = Object.keys(localStorage).filter((k) => k.startsWith("hive-demo-rows-")).flatMap((k) => JSON.parse(localStorage.getItem(k))); return [all.filter((r) => r.room === s.metaRoom).length, all.filter((r) => r.room === s.metaRoom && r.expires_at).length, all.filter((r) => r.room !== s.metaRoom && r.expires_at).length]`);
    t.ok("the database is told to delete the message that disappears, and nothing in the settings", rows[0] > 3 && rows[1] === 0 && rows[2] === 1, rows);
  },
  "someone who calls themselves \"You\": what they did isn't what I did": async (t) => {
    await t.server({ people: ["bob", "carol"] }); const go = (who, m) => run(t, who, `await sendEvent(s, s.current, ${m})`);
    await go("alice", `{ k: "msg", t: "Dinner", es: "native", poll: { q: "Coming?", a: ["Yes", "No"], multi: false, end: null } }`); const id = await t.until("bob", `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.id`), tag = await t.ev("alice", `return "#" + uid("Bob").slice(0, 6)`);
    for (const w of ["alice", "bob", "carol"]) { await go(w, `{ k: "react", ref: "${id}", e: "👍", on: true }`); await go(w, `{ k: "vote", ref: "${id}", answers: [0] }`); }
    const says = async () => { await t.wait(400); return t.ev("alice", `return [document.querySelector("#log .react").title, document.querySelector("#log .poll-opt").title]`); };
    // (also with a letter of another alphabet, one that nobody sees, or a dot)
    for (const n of ["You", "YOU", "Y\u043eu", "\u03a5ou", "You\u200b", "you."]) { await run(t, "bob", `setName(${JSON.stringify(n)})`); await t.until("alice", `return [...s.g.roster.values()].some((r) => r.uid === uid(${JSON.stringify(n)}) && r.uid.startsWith("${tag.slice(1)}"))`, 3000);
      const l = await says(); t.ok(JSON.stringify(n), l.every((x) => x === `You, ${n} ${tag}, Carol`), l); }
    await run(t, "bob", `setName("Youri")`); await t.wait(500); const l = await says(); t.ok("a name that only begins like it stays as it is", l.every((x) => x === "You, Youri, Carol"), l);
  },
  "someone who calls themselves \"everyone\": the list while I type @ says who that rings": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "bob", `await sendGov(s, { k: "profile", name: "everyone" })`); await t.until("alice", `return [...s.g.roster.values()].some((m) => m.name === "everyone")`);
    await (await t.page("alice")).click("#text"); await (await t.page("alice")).keyboard.type("@every"); await t.wait(150);
    const rows = await t.text("alice", ".sg-o"), says = rows.filter((x) => /whole channel/i.test(x));
    t.ok("their row and @everyone both say it is the whole channel", rows.length === 2 && says.length === 2, rows);
  },
  "someone I blocked doesn't ring, count as a mention or come up in my inbox": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const at = await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "mine", es: "native" }); openServer(s.id, chan("design").id); window.rang = []; alertFor = (x, c, m) => { window.rang.push(m.n); }; friendBlock(uid("Bob"), "Bob").catch(console.error); return chan("general").id`);
    await t.click("alice", "dialog[open] button", "Block"); await t.until("alice", `return isBlocked(uid("Bob"))`);
    for (const [who, words] of [["bob", "@Alice you can't get rid of me"], ["carol", "@Alice lunch?"]]) await run(t, who, `await sendEvent(s, "${at}", { k: "msg", t: "${words}", re: boxFor(s, "${at}").rows[0].id, es: "native" })`);
    await t.until("alice", `return boxFor(s, "${at}").rows.length === 3`);
    const [rang, count] = await run(t, "alice", `openInbox(); return [window.rang, mentionsOf(s, "${at}")]`); await t.wait(150);
    t.ok("only Carol rings and is counted", rang.join() === "Carol" && count === 1, [rang, count]);
    const inbox = await t.text("alice", "#mfPanel .pn-item");
    t.ok("only Carol is in the inbox", inbox.length === 1 && /lunch/.test(inbox[0]), inbox);
  },
  "an emoji whose picture is gone": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `for (const n of ["quite_a_long_name", "quite_another_name"]) await sendGov(s, { k: "emoji", id: rand(9), name: n, img: { p: s.id + "/" + rand(12), iv: rand(12) } }); openServerSettings(s, "emoji")`);
    const wide = (sel) => t.until("alice", `const l = [...document.querySelectorAll("${sel}")]; return l.length > 1 && l.every((x) => x.querySelector(".cemo-gone") && x.scrollWidth <= x.clientWidth + 1)`, 2000);
    t.ok("has a symbol for it on the Emoji page, not its name across its name", await wide("#dlgServer .us-content .ls-pic"), await t.text("alice", "#dlgServer .us-content .ls-pic"));
    await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close()`);
    await (await t.page("alice")).click("#text"); await (await t.page("alice")).keyboard.type("a :quit");
    t.ok("and in the list while you type", await wide(".sg-o .sg-e"), await t.text("alice", ".sg-o"));
  },
  "a formula with a word that every object has": async (t) => {
    const says = await run(t, "alice", `const d = mkEl("div"); fillText(d, String.raw\`$\\constructor$ and $\\toString^2$ and $\\alpha$\`); return d.textContent`);
    t.ok("shows it as typed, like any other sign Hive doesn't know", says.startsWith("\\constructor and \\toString") && says.endsWith("α"), says);
  },
  "who is online doesn't stand still because of one person": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const say = (who, p, call) => run(t, who, `const real = presenceExtra; presenceExtra = () => ({ ...real(), ...${p} }); ${call ? `callPresence = async () => ({ call: ${call} });` : ""} await trackMe(s, true)`);
    const st = (n, v) => t.until("alice", `return (s.members.find((m) => m.n === "${n}") || {}).st === "${v}"`, 1500);
    await say("bob", `{ st: "constructor" }`); await t.wait(300);
    const li = await t.ev("alice", `return [...document.querySelectorAll("#members li")].filter((l) => /Bob/.test(l.textContent)).map((l) => l.title).join()`);
    t.ok("a status there isn't is Online", li === "Online", li);
    await say("bob", `{ st: ${KNOT} }`); await say("carol", `{ st: "dnd" }`);
    t.ok("Carol's new status shows, whatever Bob's app says", await st("Carol", "dnd"));
    await say("bob", `{ st: "idle" }`, `{ ch: chan("general").id, id: ${KNOT}, pk: "x" }`); await say("carol", `{ st: "idle" }`);
    t.ok("also with a call in it that can't be read", await st("Carol", "idle") && await st("Bob", "idle"));
  },
};
