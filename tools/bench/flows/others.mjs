// what somebody can do to you with what they send: any member may run a Hive of their own that puts anything into a message,
// a status, a name or a setting. Bob is the one with the changed app here; nothing he sends may stop, hide or fake anything
// in Alice's

const run = async (t, who, code, ms) => { const v = await t.ev(who, code, ms); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
// what a case breaks on purpose is written to the console: not a fault then
const meant = (t, re) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };
// something JSON can carry and nothing can turn into text
const KNOT = `{ toString: 1, valueOf: 1 }`;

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
  "a page of rows that show nothing isn't an empty channel": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "bob", `const c = chan("general"); await sendSealed(s, c.room, await signEvent(s, c.room, { k: "msg", t: "still here", es: "native", n: S.name, s: s.me }), { c: c.id })`);
    await t.until("alice", `return document.querySelectorAll("#log .msg").length > 0`);
    await run(t, "bob", `const c = chan("general"), all = demoRows(s.id); let id = Number(store.get("hive-demo-seq-all")) || 0, when = Date.now();
      for (let i = 0; i < 210; i++) all.push({ id: ++id, server: s.id, room: c.room, ...await rowFor(s, c.room, await signEvent(s, c.room, { k: "react", ref: "1", e: "👍", n: S.name, s: s.me }), { c: c.id }), created_at: new Date(when++).toISOString() });
      store.set("hive-demo-rows-" + s.id, JSON.stringify(all)); store.set("hive-demo-seq-all", String(id)); store.set("hive-demo-seq-" + s.id, String(id))`);
    await (await t.page("alice")).reload();
    await t.until("alice", `return !!(s.g && s.current && boxFor(s, s.current).loaded && boxFor(s, s.current).seen.size >= 200)`); await t.wait(400);
    const seen = (await t.text("alice", "#log")).join();
    t.ok("the messages before 200 reactions to something older are there", /still here/.test(seen), seen.slice(0, 200));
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
