// Ctrl+Z in a message box: every message that is being written has its own history, so what stood in another chat, was sent already, or belongs to
// an edit never comes back in it (src/composer/undo.js)
import { on, pick, readying, run, says, seen, sent, thread, to, WIDE } from "../writing.mjs";

const box = (t, ta = "text") => t.p.alice.evaluate((id) => document.getElementById(id).value, ta);
// that key again and again, until nothing changes any more: what the box showed, one after the other
const steps = async (t, key, ta = "text") => { const l = []; for (let i = 0; i < 40; i++) { const was = await box(t, ta); await t.p.alice.keyboard.press(key); const now = await box(t, ta); if (now === was) break; l.push(now); } return l; };

export const cases = {
  "word by word, and forth again": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), key = (k) => p.keyboard.press(k); await p.locator("#text").click(); await type("one two three");
    const back = await steps(t, "Control+z"), forth = await steps(t, "Control+Shift+z"); await steps(t, "Control+z"); const y = await steps(t, "Control+y"); t.ok("back a word at a time, forth with both keys", back.join("|") === "one two |one |" && forth.join("|") === "one |one two |one two three" && y.join() === forth.join(), [back, forth, y]);
    for (let i = 0; i < 3; i++) await key("Backspace"); const del = await box(t); await key("Control+z"); t.ok("what was deleted letter by letter is one step", del === "one two th" && (await box(t)) === "one two three", [del, await box(t)]);
    await key("Control+a"); await type("x"); await key("Control+z"); const all = await box(t); await type("y"); t.ok("all of it was marked and typed over: it is back, and marked", all === "one two three" && (await box(t)) === "y", [all, await box(t)]);
    await key("Control+z"); await type(" four"); const gone = await steps(t, "Control+Shift+z"); t.ok("typed on after a step back: there is nothing to go forth to", !gone.length, [gone, await box(t)]);
    await p.locator("#text").fill(""); await type("one three"); for (let i = 0; i < 5; i++) await key("ArrowLeft"); await type("two "); const mid = await box(t); await key("Control+z"); await type("2 "); t.ok("in the middle: the cursor is where it was", mid === "one two three" && (await box(t)) === "one 2 three", [mid, await box(t)]);
  },
  "each chat has its own": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x); await p.setViewportSize(WIDE); await thread(t); await p.locator("#text").click(); await type("general words"); await to(t, "design"); const none = await steps(t, "Control+z"); await p.locator("#text").click(); none.push(...(await steps(t, "Control+z"))); await type("only design"); const own = await steps(t, "Control+z");
    t.ok("in another channel: nothing of the first one's words", !none.length && own.join("|") === "only |", [none, own]);
    await to(t, "general"); await p.locator("#text").click(); const there = await box(t), back = await steps(t, "Control+z"), forth = await steps(t, "Control+Shift+z"); t.ok("back there: its own goes on", there === "general words" && back.join("|") === "general |" && forth.at(-1) === "general words", [there, back, forth]);
    await run(t, "alice", `openSplit(s, s.current); await openChannel(s, chan("design").id); return 0`); await t.wait(300); await p.locator("#splitText").click(); const side = await steps(t, "Control+z", "splitText"); await p.locator("#text").click(); const main = await steps(t, "Control+Shift+z"); t.ok("the chat is beside: the same there, and the one in the middle has its own", side.join("|") === "general |" && main.at(-1) === "only design", [side, main]);
    await run(t, "alice", `closeSplit(); await openChannel(s, chan("general").id); await openThread(s, "thr1111111111111"); return 0`); await t.wait(250); await p.locator("#tText").click(); const th = await steps(t, "Control+z", "tText"); await type("in the thread"); const thb = await steps(t, "Control+z", "tText"); t.ok("a thread too", !th.length && thb.join("|") === "in the |in |", [th, thb]);
  },
  "what was sent doesn't come back": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), key = (k) => p.keyboard.press(k); await p.locator("#text").click(); await type("a secret"); await key("Enter"); await t.wait(200); const after = await steps(t, "Control+z"); await type("next"); const next = await steps(t, "Control+z");
    t.ok("Ctrl+Z after Enter: the box stays empty", !after.length && next.join("|") === "" && next.length === 1 && (await sent(t, "general")).join() === "a secret", [after, next, await sent(t, "general")]);
    await readying(t, 500); await type("with a file"); await pick(t, "text", ["a.txt"]); await key("Enter"); await t.wait(60); await t.click("alice", "#log .local-files .link-btn"); await t.wait(100); const back = await steps(t, "Control+z"); await type("!"); await key("Control+z"); t.ok("taken back: it is there, and one goes on from that", !back.length && (await seen(t)) === "with a file[a.txt]|-|-", [back, await seen(t)]);
  },
  "an edit, and what was written before it": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), key = (k) => p.keyboard.press(k); await says(t, "alice", "first"); await p.locator("#text").click(); await type("my draft"); await on(t, "Edit"); await key("End"); await type(" and more"); const l = await steps(t, "Control+z"), f = await steps(t, "Control+Shift+z"), at = await seen(t); await key("Escape"); const draft = await box(t), d = await steps(t, "Control+z");
    t.ok("in the edit: down to what the message says, no further", l.join("|") === "first and |first |first" && f.at(-1) === "first and more" && at.startsWith("first and more{edit}"), [l, f, at]); t.ok("after it: the draft, with its own", draft === "my draft" && d.join("|") === "my |", [draft, d]);
    await on(t, "Edit"); await key("End"); await type("!"); await key("Enter"); await t.wait(250); const saved = await steps(t, "Control+z"); t.ok("saved: the edit doesn't come back", !saved.some((x) => /first/.test(x)) && (await sent(t, "general")).join() === "first!*", [saved, await sent(t, "general")]);
  },
  "what comes in at once is one step": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), key = (k) => p.keyboard.press(k), got = {}; let mid2 = []; await p.locator("#text").click();
    const step = async (name, put, first = "hi ") => { await p.locator("#text").fill(""); await run(t, "alice", "BOX.main.d.hist = null; return 0"); await p.locator("#text").click(); await type(first); await put(); await t.wait(80); const now = await box(t); await key("Control+z"); const was = await box(t); await key("Control+Shift+z"); got[name] = [now, was, await box(t)]; };
    await step("an emoji", async () => { await run(t, "alice", `insertAtCaret("🙂", $("text")); return 0`); });
    await step("an emoji right behind a word", async () => { await run(t, "alice", `insertAtCaret("🙂", $("text")); return 0`); }, "hi");
    await p.locator("#text").fill(""); await type("hello"); for (let i = 0; i < 3; i++) await key("ArrowLeft"); await run(t, "alice", `insertAtCaret("🙂", $("text")); return 0`); await t.wait(80); const mid = await box(t); await key("Control+z"); await type("X"); mid2 = [mid, await box(t)];
    await step("a name from the list", async () => { await type("@Bo"); await t.wait(200); await key("Enter"); });
    await step("pasted words", async () => { await p.evaluate(() => { const d = new DataTransfer(); d.setData("text/plain", "pasted words here"); document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })) && document.execCommand("insertText", false, "pasted words here"); }); });
    t.ok("an emoji", got["an emoji"][0].length > 3 && got["an emoji"][1] === "hi " && got["an emoji"][2] === got["an emoji"][0], got["an emoji"]);
    t.ok("... also right behind a word", got["an emoji right behind a word"].join("|") === "hi🙂|hi|hi🙂", got["an emoji right behind a word"]); t.ok("... in the middle of one: the caret is there again", mid2.join("|") === "he🙂llo|heXllo", mid2);
    t.ok("a name from the list: what was typed for it is there again", /^hi @Bob/.test(got["a name from the list"][0]) && got["a name from the list"][1] === "hi @Bo" && got["a name from the list"][2] === got["a name from the list"][0], got["a name from the list"]);
    t.ok("pasted words", got["pasted words"].join("|") === "hi pasted words here|hi |hi pasted words here", got["pasted words"]);
  },
};
