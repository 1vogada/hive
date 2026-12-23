// what people open from the message box and from a message: forwarding, saving, reminders, events, polls, checklists,
// scheduled messages, the panels beside the chat

// in every case: what is in a channel (by its name), without what is still being sent; a new channel; a message posted
const IN = `const got = (n) => boxFor(s, chan(n).id).rows.filter((m) => !m.local && !m.deleted).map((m) => m.t);`;
const channels = (t, ...names) => t.ev("alice", `for (const n of ${JSON.stringify(names)}) await sendGov(s, { k: "channel", id: rand(12), name: n })`);
const post = async (t, who, text, extra = "") => { await t.ev(who, `sendOptimistic(s, { chId: s.current }, { k: "msg", t: ${JSON.stringify(text)}${extra} })`); return t.until(who, `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.t === ${JSON.stringify(text)} && m.id`); };

export const cases = {
  "forwarding to three places while one of them is deleted": async (t) => {
    await t.server({ people: [] });
    await channels(t, "one", "two", "three"); await post(t, "alice", "take this along");
    await t.ev("alice", `forwardFlow(s, boxFor(s, s.current).rows.at(-1))`);
    for (const n of ["one", "two", "three"]) await t.click("alice", "#dlgForward .ls-o", n);
    await t.ev("alice", `await sendGov(s, { k: "delete-channel", id: chan("one").id })`);
    await t.click("alice", "#dlgForwardOk");
    await t.until("alice", `return document.querySelector("#dlgForward .dlg-say:not([hidden])")`, 2000);
    const got = await t.ev("alice", `${IN} return ["two", "three"].map(got)`), say = await t.text("alice", "#dlgForward .dlg-say");
    t.ok("the other two have it", got.every((l) => l.join() === "take this along"), got);
    t.ok("the window says which one didn't get it, and why", /#one\b.*gone/.test(say[0] || ""), say);
    t.ok("nothing in it stays locked", await t.ev("alice", `return !document.querySelector("#dlgForward [inert]")`));
  },
  "a message is deleted while its Forward window is open": async (t) => {
    await t.server({ people: ["bob"] });
    const id = await post(t, "alice", "not for everyone");
    await t.until("bob", `return boxFor(s, s.current).byId.has("${id}")`);
    await t.ev("bob", `forwardFlow(s, boxFor(s, s.current).byId.get("${id}"))`);
    await t.click("bob", "#dlgForward .ls-o", "design");
    await t.ev("alice", `await sendEvent(s, s.current, { k: "del", ref: "${id}" })`);
    await t.until("bob", `return boxFor(s, s.current).byId.get("${id}").deleted`);
    await t.click("bob", "#dlgForwardOk"); await t.wait(400);
    t.ok("its words don't go out any more", !(await t.ev("bob", `${IN} return got("design")`)).length);
    t.ok("the window says why", /was deleted/.test((await t.text("bob", "#dlgForward")).join()), await t.text("bob", "#dlgForward .dlg-foot"));
  },
};
