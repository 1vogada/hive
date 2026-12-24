// the shared parts (src/kit/) as people meet them: buttons, windows, choosers, lists, side panels, the settings frame and its search

const top = "dialog[open]:last-of-type";
// what has the focus, in a few words
const FOCUS = `(() => { const a = document.activeElement; return !a || a === document.body ? "nothing" : (a.getAttribute("aria-label") || a.innerText || a.value || a.className || a.tagName).trim().replace(/\\s+/g, " ").slice(0, 60); })()`;
const focus = (t, who = "alice") => t.ev(who, `return ${FOCUS}`);
// failures that a case makes on purpose are written to the console: not a fault then
const meant = (t, re) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };
// words that run out of the window or are cut off without a "…": the names of a server whose names are all as long and as wide as they can be
const LONG = `const out = async (open) => { for (const d of document.querySelectorAll("dialog[open]")) d.close(); Promise.resolve(open()).catch(() => {}); await new Promise((r) => setTimeout(r, 350));
  const d = [...document.querySelectorAll("dialog[open]")].pop(), tw = document.createTreeWalker(d.querySelector(".us-col") || d, NodeFilter.SHOW_TEXT), r = document.createRange(), bad = []; let seen = 0;
  while (tw.nextNode()) { const n = tw.currentNode; if (!/w{30}/i.test(n.data) || !n.parentElement.getClientRects().length) continue; seen++; r.selectNodeContents(n); const q = r.getBoundingClientRect();
    let e = n.parentElement; while (e !== d && getComputedStyle(e).overflowX === "visible" && !e.matches(".us-col, .dlg-foot")) e = e.parentElement; const b = e.getBoundingClientRect();
    if (getComputedStyle(e).textOverflow !== "ellipsis" && (q.left < b.left - 1 || q.right > b.right + 1)) bad.push((n.parentElement.className || n.parentElement.tagName) + " " + Math.round(q.right - b.right)); }
  return seen ? bad : "no such name here"; };`;
const longNames = async (t) => {
  await t.server({ people: [], name: "W".repeat(32) });
  await t.ev("alice", `await sendGov(s, { k: "channel", id: rand(12), name: "w".repeat(40) }); await sendGov(s, { k: "role", rid: rand(9), name: "W".repeat(30), color: "#3498db", perms: 0, pv: 1, pn: 1 }); await sendGov(s, { k: "server-setting", key: "badge", value: { id: "badge-wide", e: "🏆", n: "W".repeat(30) } }); s.g.roster.get(s.me).name = "W".repeat(32); openChannel(s, chan("w".repeat(40)).id)`);
  const plug = `{ key: "counter", sid: null, rec: { src: "url" }, man: { id: "counter", name: "Word counter", reasons: {} }, frames: new Set() }`;
  for (const [what, open] of [["a role's page", `openServerSettings(s, "roles", rid("W".repeat(30)))`], ["a badge's page", `openServerSettings(s, "badges", "badge-wide")`], ["the quick switcher", "quickSwitcher()"], ["scheduled messages", `laterList(BOX.main.d)`], ["a plugin in the gallery", `plGallery({ s, id: "dice" })`],
    ["a plugin sends as me", `plAskSend(${plug}, { surface: "background" }, s, s.channels.get(s.current), "Hello", null)`]]) { const bad = await t.ev("alice", `${LONG} return out(() => ${open})`); t.ok(what, Array.isArray(bad) && !bad.length, bad); }
};
const mid = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

export const cases = {
  "a button doesn't say Saved when nothing was saved": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `prefs.keys = { [KEY_ACTS[0][0]]: "Alt+Shift+K" }; savePrefs(); openUserSettings("keybinds")`);
    await t.click("alice", "#dlgUser button", "Reset all"); await p.waitForSelector("dialog.dlg[open]");
    await t.click("alice", "dialog.dlg[open] button", "Cancel"); await t.wait(150);
    const said = (await t.text("alice", "#dlgUser .us-body button")).filter((x) => /Saved|Saving|Done/.test(x));
    t.ok("Cancel in the question: the button behind it says nothing", !said.length, said);
    await t.ev("alice", `const box = mkEl("div", {}); window.__w = dialogBox({ title: "Try", body: [box] }); box.append(fmBtn({ label: "Open it", run: async () => { await new Promise((r) => setTimeout(r, 60)); } }))`);
    await t.click("alice", `${top} button`, "Open it"); await t.wait(200);
    t.ok("a button that opened something says nothing of the kind", (await t.text("alice", `${top} .dlg-body button`)).join() === "Open it", await t.text("alice", `${top} .dlg-body button`));
  },
  "Copied is only said when it was copied": async (t) => {
    const p = await t.page("alice");
    await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no clipboard here")); document.execCommand = () => false; });
    await t.ev("alice", `window.__w = dialogBox({ id: "tryCopy", title: "Code", body: [fmCopy({ value: "abc-def", label: "Your code" })] })`);
    await t.click("alice", "#tryCopy .fm-copy button"); await t.wait(150);
    t.ok("the button doesn't say it", !/Copied/.test((await t.text("alice", "#tryCopy .dlg-body")).join()), await t.text("alice", "#tryCopy .dlg-body"));
    meant(t, /clipboard/);
  },
  "two choices in a row that can't be saved": async (t) => {
    await t.ev("alice", `window.__set = []; window.__w = dialogBox({ title: "Pick", body: [fmPick({ title: "Size", options: [["a", "Small"], ["b", "Middle"], ["c", "Large"]], value: "a", set: async (v) => { __set.push(v); await new Promise((r) => setTimeout(r, 250)); throw new Error("The server said no."); } })] })`);
    await t.click("alice", `${top} .fm-opt`, "Middle"); await t.wait(60); await t.click("alice", `${top} .fm-opt`, "Large");
    await t.wait(900);
    const now = await t.ev("alice", `return document.querySelector("dialog[open] .fm-opt.on").innerText.trim()`);
    t.ok("it ends on what was saved before", now === "Small", { now, tried: await t.ev("alice", "return __set") });
    meant(t, /server said no/i);
  },
  "a list that is opened while another one is open takes the arrow keys": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `const of = (n) => ["One", "Two", "Three"].map((x) => ({ value: n + x, label: n + " " + x })); window.__w = dialogBox({ title: "Two lists", size: "md", body: [fmLabel({ label: "First" }, fmChoose({ items: of("A"), value: "", set: (v) => { window.__got = v; } })), fmLabel({ label: "Second" }, fmChoose({ items: of("B"), value: "" }))] })`);
    await p.locator(`${top} .fm-choose`).nth(1).click(); await t.wait(200); // (its list hangs under it: the other one stays in reach)
    await p.locator(`${top} .fm-choose`).nth(0).click(); await t.wait(250);
    await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter"); await t.wait(150);
    t.ok("the list that is open now was used", (await t.ev("alice", "return window.__got")) === "ATwo", await t.ev("alice", "return window.__got || null"));
  },
  "a list to choose from opens with the arrow keys, like a drop-down": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `window.__w = dialogBox({ title: "Give it", size: "md", body: [fmLabel({ label: "Who" }, fmChoose({ items: ["Ann", "Ben", "Cid"].map((x) => ({ value: x, label: x })), none: "Nobody" }))] })`);
    const { alice } = t.p, said = () => t.ev("alice", `return document.querySelector("dialog[open] .fm-choose").innerText`);
    await alice.locator("dialog[open] .fm-choose").focus();
    await alice.keyboard.press("ArrowDown");
    t.ok("arrow down opens it", await t.until("alice", `return !!document.querySelector(".mn-pick .ls-pick")`, 1500) === true);
    await alice.keyboard.press("ArrowDown"); await alice.keyboard.press("Enter"); await t.wait(250);
    t.ok("arrow down and Enter take the next one", await said() === "Ann", await said());
    t.ok("and the focus is on the drop-down again", await t.ev("alice", `return document.activeElement.matches(".fm-choose")`));
  },
  "adding several people keeps the keyboard's place": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__w = dialogBox({ title: "People", size: "md", body: [fmLabel({ label: "Who" }, fmChoose({ many: true, items: ["Ann", "Ben", "Cid"].map((x) => ({ value: x, label: x })), value: ["Ann", "Ben"], add: "Add someone" }))] })`);
    await p.locator(`${top} .fm-chip-add`).focus(); await p.keyboard.press("Enter"); await t.wait(200);
    await p.keyboard.press("End"); await p.keyboard.press("Enter"); await t.wait(80); await p.keyboard.press("Escape"); await t.wait(200);
    t.ok("Esc in the list: the focus is on the button again", /Add someone/.test(await focus(t)), await focus(t));
    await p.locator(`${top} .fm-chip-x`).nth(1).focus(); await p.keyboard.press("Enter"); await t.wait(80);
    t.ok("taking one out: the focus stays among them", !/^nothing|^dialog/i.test(await focus(t)) && (await t.ev("alice", `return !!document.activeElement.closest(".fm-choose")`)), await focus(t));
  },
  "a switch that asks first keeps the focus after the answer": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__w = dialogBox({ title: "One", size: "md", body: [fmSwitch({ title: "Careful", on: false, set: async () => { const yes = await dialogBox({ title: "Sure?", acts: [{ label: "Cancel", close: true }, { label: "Yes", primary: true, run: () => true }] }).done; await new Promise((r) => setTimeout(r, 80)); return !!yes; } })] })`);
    await p.locator(`${top} .us-switch`).focus(); await p.keyboard.press("Space"); await t.wait(200);
    await t.click("alice", `${top} button`, "Cancel"); await t.wait(300);
    t.ok("Cancel: off again, and the focus is on it", await t.ev("alice", `const c = document.querySelector("dialog[open] .us-switch"); return !c.checked && document.activeElement === c`), await focus(t));
  },
  "a page that a button on another page opens has the focus": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `openUserSettings("appearance"); const b = mkEl("button", { type: "button", id: "goThere", onclick: () => usGo("notifications") }, "There"); document.querySelector("#dlgUser .us-content").append(b); b.focus()`);
    await p.keyboard.press("Enter"); await t.wait(200);
    t.ok("the focus is on what the new page is called", /^Notifications/.test(await focus(t)), await focus(t));
  },
  "a window over an open menu": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__w = dialogBox({ title: "Lists", size: "md", body: [fmChoose({ items: ["A", "B"].map((x) => ({ value: x, label: x })), value: "A", label: "Letter" })] })`);
    await p.locator(`${top} .fm-choose`).click(); await t.wait(200);
    await t.ev("alice", `window.__w2 = dialogBox({ title: "Somebody asks", acts: [{ label: "Fine", primary: true }] })`); await t.wait(100);
    t.ok("the list is closed, so it doesn't lie behind the window", await t.ev("alice", `return !menuEl`));
    await t.ev("alice", `__w2.close(); document.querySelector("dialog[open] .fm-choose").click()`); await t.wait(200);
    await t.ev("alice", `__w.close()`); await t.wait(100);
    t.ok("a window that closes takes its open list along", await t.ev("alice", `return !menuEl`));
  },
  "lines typed into a window can be moved with the keyboard": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__l = lsLines({ label: "Answer", values: ["Red", "Green", "Blue"], min: 2, max: 6 }); window.__w = dialogBox({ title: "Poll", size: "md", body: [__l] })`);
    await p.locator(`${top} .ls-lines input, ${top} input`).nth(2).focus();
    await p.keyboard.press("Shift+Tab"); await t.wait(30);
    let on = await t.ev("alice", `return document.activeElement.className + " " + (document.activeElement.getAttribute("aria-label") || "")`);
    for (let i = 0; i < 3 && !/ls-grip/.test(on); i++) { await p.keyboard.press("Shift+Tab"); on = await t.ev("alice", `return document.activeElement.className + " " + (document.activeElement.getAttribute("aria-label") || "")`); }
    t.ok("Tab reaches a line's grip, which has the line's name", /ls-grip.*Move answer \d/i.test(on), on);
    if (/ls-grip/.test(on)) { await p.keyboard.press("ArrowUp"); await t.wait(100); const v = await t.ev("alice", `return [...document.querySelectorAll("dialog[open] input")].map((i) => i.value).filter(Boolean).join()`); t.ok("the arrows move it", v !== "Red,Green,Blue", v); }
  },
  "Tab leaves a list with a search box": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__r = pickBox({ title: "Many", many: true, ok: "Take them", items: Array.from({ length: 60 }, (_, i) => ({ value: "v" + i, label: "Thing " + i })) })`); await t.wait(100);
    await p.locator(`${top} .ls-find input`).focus(); await p.keyboard.press("Tab"); await t.wait(30);
    t.ok("from the search box straight to the buttons", await t.ev("alice", `return !!document.activeElement.closest(".dlg-foot")`), await focus(t));
  },
  "a calendar whose first days can't be chosen": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `const day = (n) => { const d = new Date(Date.now() + n * 864e5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }; window.__w = dialogBox({ title: "When", size: "md", body: [fmLabel({ label: "Day" }, fmDate({ value: "", min: day(2) }))] })`);
    await p.locator(`${top} .fm-choose, ${top} .fm-field button`).first().click(); await t.wait(200);
    t.ok("Tab can reach a day", (await t.ev("alice", `return [...document.querySelectorAll(".cal-day")].filter((b) => b.tabIndex === 0 && !b.disabled).length`)) === 1, await t.ev("alice", `return [...document.querySelectorAll(".cal-day")].filter((b) => b.tabIndex === 0).map((b) => b.disabled)`));
  },
  "dragging a row to the edge of a long list": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__done = null; window.__w = dialogBox({ title: "Order", size: "md", body: [lsList({ label: "Things", rows: Array.from({ length: 60 }, (_, i) => ({ title: "Thing " + i, id: "t" + i, grip: true })), sort: (ids) => { window.__done = ids; } })] })`); await t.wait(100);
    const g = p.locator(`${top} .ls-grip`).first(), [x, y] = await mid(g), box = await p.locator(`${top} .dlg-body`).boundingBox();
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y + 30, { steps: 3 }); await p.mouse.move(x, box.y + box.height - 6, { steps: 6 }); await t.wait(900);
    const far = await t.ev("alice", `return document.querySelector("dialog[open] .dlg-body").scrollTop`);
    t.ok("held still at the edge it goes on by itself", far > 150, far);
    await p.mouse.up(); await t.wait(150);
    const at = await t.ev("alice", `return __done ? __done.indexOf("t0") : -1`);
    t.ok("and lands where it was let go", at > 8, at);
  },
  "a grey button says why it can't be pressed": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__w = dialogBox({ title: "Name", size: "sm", body: [fmField({ label: "Name" })], acts: [{ label: "Cancel", close: true }, { label: "Create", primary: true, off: "It needs a name first" }] })`);
    const b = p.locator(`${top} .dlg-foot button.primary`), [x, y] = await mid(b);
    await p.mouse.click(x, y); await t.wait(80);
    t.ok("a click shows the reason", /It needs a name first/.test((await t.text("alice", `${top} .dlg-foot`)).join()), await t.text("alice", `${top} .dlg-foot`));
    await t.ev("alice", `__w.close(); window.__w = dialogBox({ title: "Name", body: [fmField({ label: "Name" })], acts: [{ label: "Create", primary: true, off: "It needs a name first" }] })`);
    await p.locator(`${top} input`).focus(); await p.keyboard.press("Enter"); await t.wait(80);
    t.ok("Enter too", /It needs a name first/.test((await t.text("alice", `${top} .dlg-foot`)).join()), await t.text("alice", `${top} .dlg-foot`));
    await t.ev("alice", `__w.ready(true)`);
    t.ok("and it goes once it can be pressed", !/It needs a name/.test((await t.text("alice", `${top} .dlg-foot`)).join()), await t.text("alice", `${top} .dlg-foot`));
  },
  "Enter on a switch in a window isn't the window's answer": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__ran = 0; window.__w = dialogBox({ title: "Add it?", size: "md", body: [fmSwitch({ title: "It may read messages", on: false }), fmTick({ title: "Really" }), fmField({ label: "Name", value: "x" })], acts: [{ label: "Cancel", close: true }, { label: "Add", danger: true, primary: true, keep: true, run: () => { window.__ran++; } }] })`);
    for (const s of [".us-switch", ".fm-tick input"]) { await p.locator(`${top} ${s}`).focus(); await p.keyboard.press("Enter"); await t.wait(60); }
    t.ok("nothing was pressed", (await t.ev("alice", "return __ran")) === 0, await t.ev("alice", "return __ran"));
    await p.locator(`${top} .fm-field input`).focus(); await p.keyboard.press("Enter"); await t.wait(60);
    t.ok("in a text box it still is", (await t.ev("alice", "return __ran")) === 1, await t.ev("alice", "return __ran"));
  },
  "a window's other buttons while one of them works": async (t) => {
    await t.ev("alice", `window.__other = 0; window.__stop = 0; window.__w = dialogBox({ title: "Send", size: "md", acts: [{ label: "Delete", danger: true, left: true, run: () => { window.__other++; return false; } }, { label: "Stop", stop: true, keep: true, run: () => { window.__stop++; __go(); } }, { label: "Send", primary: true, run: () => new Promise((r) => { window.__go = r; }) }] })`);
    await t.click("alice", `${top} button`, "Send"); await t.wait(80);
    t.ok("another one can't be pressed meanwhile", await t.ev("alice", `return [...document.querySelectorAll("dialog[open] .dlg-foot button")].find((b) => b.textContent === "Delete").disabled`));
    await t.click("alice", `${top} button`, "Stop"); await t.wait(150);
    t.ok("Stop works", (await t.ev("alice", "return __stop")) === 1, await t.ev("alice", "return __stop"));
  },
  "a long text to go on writing": async (t) => {
    await t.ev("alice", `window.__w = dialogBox({ title: "Text", size: "md", body: [fmField({ label: "Text", rows: 4, value: "What is there already" })] })`); await t.wait(60);
    const c = await t.ev("alice", `const a = document.activeElement; return [a.tagName, a.selectionStart, a.selectionEnd, a.value.length]`);
    t.ok("the caret is at its end and nothing is marked", c[0] === "TEXTAREA" && c[1] === c[3] && c[2] === c[3], c);
  },
  "the focus never lands on a button that takes something away": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `const box = mkEl("div", { class: "us-content" }); const draw = (n) => box.replaceChildren(lsList({ label: "Things", rows: Array.from({ length: n }, (_, i) => ({ title: "Thing " + i, id: "t" + i, acts: [{ icon: "trash", label: "Delete", danger: true, run: () => { const s = focusSpot(box); draw(n - 1); focusBack(box, s); } }] })) }), fmBtns(fmBtn({ label: "Clear all", run: () => { window.__cleared = 1; } }))); draw(1); window.__w = dialogBox({ title: "Things", size: "md", body: [box] })`);
    await p.locator(`${top} .ls-act`).focus(); await p.keyboard.press("Enter"); await t.wait(120);
    const at = await t.ev("alice", `const a = document.activeElement; return { button: a.tagName === "BUTTON", inside: !!a.closest("dialog[open]") }`);
    t.ok("the last row was deleted: not on Clear all, but still in the window", !at.button && at.inside, at);
  },
  "a setting that is found": async (t) => {
    const p = await t.page("alice");
    const find = async (words) => {
      await t.ev("alice", `openUserSettings("account")`);
      const q = p.locator("#dlgUser .set-q"); await q.fill(words); await t.wait(80);
      const hit = p.locator("#dlgUser .set-hits button").first();
      if (!(await hit.count())) return { hit: null };
      const says = (await hit.innerText()).replace(/\s+/g, " "); await hit.click(); await t.wait(250);
      return { hit: says, on: await t.ev("alice", `const a = document.activeElement; return a.tagName + " " + (a.type || "") + " " + (a.labels && a.labels[0] ? a.labels[0].innerText.split("\\n")[0] : a.closest(".fm-row, .fm-group, .fm-pick") ? a.closest(".fm-row, .fm-group, .fm-pick").innerText.split("\\n")[0] : "") + " " + a.className`) };
    };
    for (const [words, on] of [["push to talk", /INPUT/], ["soundboard volume", /INPUT range/], ["show device names", /H3 .*Devices/], ["outside hive", /INPUT checkbox/], ["midnight", /INPUT radio|BUTTON/]]) {
      const r = await find(words);
      t.ok(`"${words}" is found, and the focus is on it`, !!r.hit && on.test(r.on) && !/fm-q|fm-undo/.test(r.on), r);
    }
  },
  "a row that goes once it is done": async (t) => {
    const p = await t.page("alice"), on = () => t.ev("alice", `const a = document.activeElement; return a.tagName + " " + (a.closest(".fm-row, .fm-field, .fm-item") || a).innerText.split("\\n")[0]`), rows = () => t.ev("alice", `return [...document.querySelectorAll("#dlgUser .us-body .fm-t")].filter((x) => x.textContent === "Show device names").length`);
    await t.ev("alice", `window.__names = false; navigator.mediaDevices.enumerateDevices = async () => ["audioinput", "videoinput", "audiooutput"].map((kind) => ({ kind, deviceId: __names ? kind : "", label: __names ? "My " + kind : "" })); navigator.mediaDevices.getUserMedia = async () => { __names = true; return { getTracks: () => [] }; }; openUserSettings("calls", "Show device names|Devices"); return 0`);
    await t.wait(150); const a = [await on(), await rows()]; await p.keyboard.press("Enter"); await t.wait(200); const b = [await on(), await rows()];
    t.ok("Allow, for the names of the devices: the focus is on what is there now", /^BUTTON Show device names/.test(a[0]) && a[1] === 1 && /^SELECT/.test(b[0]) && b[1] === 0, [a, b]);
    await t.ev("alice", `closeUserSettings(); window.__seen = 0; new MutationObserver(() => { __seen += [...document.querySelectorAll("#dlgUser .us-body .fm-t")].some((x) => x.textContent === "Show device names"); }).observe(document.body, { childList: true, subtree: true }); openUserSettings("calls"); return 0`); await t.wait(200);
    t.ok("the next time it isn't there for a moment either", (await t.ev("alice", "return window.__seen")) === 0);
  },
  "a list on a settings page with nothing in it yet": async (t) => {
    // the page gives its button once: it stands in the empty list, and beside the title as soon as there is something in it
    await t.ev("alice", `window.__n = 0; const d = settingsDialog("dlgTry", "Try"), draw = () => drawFrame(d, { key: "x", title: "Try", label: "Try", on: "a", inSection: true, keepScroll: true, search: { q: "", entries: () => [], onQuery: () => {}, label: "Search" }, go: () => {}, back: () => {}, close: () => d.close(),
      tabs: [{ id: "a", label: "Things", icon: "tag", tools: () => [fmBtn({ label: "New thing", icon: "plus", primary: true, run: () => { __n++; draw(); } })] }],
      render: (el) => { el.append(lsList({ label: "Things", rows: Array.from({ length: __n }, (_, i) => ({ title: "Thing " + i })), empty: { icon: "tag", title: "No things yet", tools: true } })); } }); draw(); d.showModal()`);
    const where = () => t.ev("alice", `return [...document.querySelectorAll("#dlgTry .us-body button")].filter((b) => /New thing/.test(b.textContent)).map((b) => (b.closest(".ls-empty") ? "in the list" : b.closest(".us-head") ? "beside the title" : "elsewhere"))`);
    let at = await where(); t.ok("empty: one button, in the list", at.join() === "in the list", at);
    await t.click("alice", "#dlgTry .ls-empty button", "New thing"); await t.wait(80);
    at = await where(); t.ok("then: one button, beside the title", at.join() === "beside the title", at);
    t.ok("the focus went along", /New thing/.test(await focus(t)), await focus(t));
  },
  "buttons that say the same in one window": async (t) => {
    await t.ev("alice", `window.__w = dialogBox({ title: "Several", size: "md", body: [fmField({ label: "Old password", type: "password" }), fmField({ label: "New password", type: "password" }), fmCopy({ label: "Link", value: "a" }), fmRow({ title: "Number", ctl: fmCopy({ value: "b" }) }), lsLines({ label: "Answer", values: ["Red", "Green", "Blue"] })] })`);
    const names = await t.ev("alice", `return [...document.querySelectorAll("dialog[open] .dlg-body button")].map((b) => b.getAttribute("aria-label") || b.textContent.trim())`);
    t.ok("each says whose it is", new Set(names).size === names.length, names);
  },
  "the small Hive on top of a settings page (phone)": async (t) => {
    const p = await t.page("alice"); await p.setViewportSize({ width: 360, height: 640 });
    // what is under the preview's lower edge can be seen (12 px of it are a fade)
    const low = `document.querySelector("#dlgUser .us-preview-wrap").getBoundingClientRect().bottom - 12`;
    const over = await t.ev("alice", `openUserSettings("appearance"); const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); await sleep(200); const out = [];
      for (const x of usFindEntries()) { if (/settings \\(/i.test(x.path || "")) continue; for (const f of document.querySelectorAll(".set-flash")) f.classList.remove("set-flash"); x.run(); await sleep(30);
        const f = document.querySelector("#dlgUser .set-flash"); if (f && document.querySelector("#dlgUser .us-preview-wrap") && f.getBoundingClientRect().top < ${low} - 1) out.push(x.label); } return out;`, 30000);
    t.ok("no setting that is found lies behind it", Array.isArray(over) && !over.length, over);
    await t.ev("alice", `usGo("appearance")`); await t.wait(200);
    const card = p.locator("#dlgUser .fm-opt", { hasText: "Mist" }).first(); await card.scrollIntoViewIfNeeded(); await t.wait(100);
    const y = (await card.boundingBox()).y; await card.tap(); await t.wait(400);
    const moved = Math.abs((await card.boundingBox()).y - y);
    t.ok("the background that is tapped stays under the finger", moved < 2, moved);
  },
  "the search of a server's settings only offers what is there": async (t) => {
    await t.server({ people: ["bob"] });
    for (const who of ["alice", "bob"]) {
      const gone = await t.ev(who, `const out = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        for (const [list, id] of [[srvFindEntries(s), "dlgServer"], [chFindEntries(s, chan("general")), "dlgChannel"]]) for (const x of list) {
          for (const f of document.querySelectorAll(".set-flash")) f.classList.remove("set-flash");
          x.run(); await sleep(20);
          const d = document.getElementById(id), page = d.querySelector(".us-head h2");
          if (!d.querySelector(".set-flash") && page.textContent !== x.label) out.push(x.path + ": " + x.label);
        }
        for (const d of document.querySelectorAll("dialog[open]")) d.close();
        return out;`, 40000);
      t.ok(`${who === "alice" ? "the owner" : "a member"}: every entry is on its page`, Array.isArray(gone) && !gone.length, gone);
    }
  },
  "unsaved changes that were taken back": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice");
    await t.ev("alice", `openServerSettings(s, "overview")`);
    const i = p.locator("#dlgServer .us-content input[type=text], #dlgServer .us-content input:not([type])").first(), was = await i.inputValue();
    await i.fill("Another name"); await t.wait(80); await i.fill(was); await t.wait(80);
    await t.ev("alice", `document.querySelectorAll("#dlgServer .save-bar").forEach((b) => { b.hidden = true; b.classList.add("dirty"); })`); // (a bar nobody sees)
    await p.locator("#dlgServer .us-tab", { hasText: "Members" }).click(); await t.wait(150);
    t.ok("a bar that doesn't show holds nobody", /Members/.test((await t.text("alice", "#dlgServer .us-head h2")).join()), await t.text("alice", "#dlgServer .us-head h2"));
  },
  "a button that leads to another page, while something isn't saved": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), page = async (d) => (await t.text("alice", d + " .us-head h2")).join();
    await t.ev("alice", `openServerSettings(s, "overview")`);
    const i = p.locator("#dlgServer .us-content input[type=text], #dlgServer .us-content input:not([type])").first();
    await i.fill("Another name"); await t.wait(80);
    await t.ev("alice", `srvGo("roles")`); await t.wait(150);
    t.ok("the page stays, with what was typed", /Overview/.test(await page("#dlgServer")) && (await i.inputValue()) === "Another name", await page("#dlgServer"));
    await t.ev("alice", `document.querySelector("#dlgServer .save-bar.held").heldAt = 0; openServerSettings(s, "bans")`); await t.wait(150);
    t.ok("also when something outside asks for another page", /Overview/.test(await page("#dlgServer")), await page("#dlgServer"));
    await t.ev("alice", `srvGo("bans")`); await t.wait(150);
    t.ok("asked for once more, it goes", /Bans/.test(await page("#dlgServer")), await page("#dlgServer"));
    await t.ev("alice", `srvGo("overview")`); await i.fill("A third name"); await t.wait(80);
    await t.ev("alice", `srvGo("roles", "", { sure: true })`); await t.wait(150);
    t.ok("given up on purpose: it goes at once", /Roles/.test(await page("#dlgServer")), await page("#dlgServer"));
    await t.ev("alice", `$("dlgServer").close(); openUserSettings("profile")`); await t.wait(200);
    const bio = p.locator("#dlgUser .us-content textarea").first(); await bio.fill("something about me"); await t.wait(80);
    await t.ev("alice", `usGo("notifications")`); await t.wait(150);
    t.ok("User settings do the same", (await bio.count()) === 1 && (await bio.inputValue()) === "something about me", await page("#dlgUser"));
  },
  "a word that is only half typed": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `window.__words = []; window.__w = dialogBox({ title: "Words", size: "md", body: [fmWords({ label: "Words", set: (v) => { window.__words = v; } }), fmField({ label: "Other" })], acts: [{ label: "Done", primary: true, keep: true, run: () => {} }] })`);
    const i = p.locator(`${top} .fm-words input.fm-in`);
    await i.fill("hal"); await p.keyboard.press("Escape"); await t.wait(100);
    t.ok("Esc throws it away", (await t.ev("alice", "return __words")).length === 0, await t.ev("alice", "return __words"));
    if (!(await p.locator(top).count())) await t.ev("alice", `window.__w = dialogBox({ title: "Words", size: "md", body: [fmWords({ label: "Words", set: (v) => { window.__words = v; } }), fmField({ label: "Other" })] })`);
    await i.fill("half"); await p.locator(`${top} .fm-field input`).last().click(); await t.wait(100);
    t.ok("a click into the next box keeps it", (await t.ev("alice", "return __words")).join() === "half", await t.ev("alice", "return __words"));
    await i.fill("two"); await p.locator(`${top} .dlg-x`).click(); await t.wait(150);
    t.ok("the ✕ doesn't save what was half typed", (await t.ev("alice", "return __words")).join() === "half", await t.ev("alice", "return __words"));
  },
  "two people with the same name in a list to choose from": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("bob", `await setName("Sam")`); await t.ev("carol", `await setName("Sam")`);
    await t.until("alice", `return [...s.g.roster.values()].filter((r) => r.name === "Sam").length === 2`);
    await t.ev("alice", `const two = [...s.g.roster.values()].filter((r) => r.name === "Sam").map((r) => r.uid); window.__tags = two.map(uidTag); window.__w = dialogBox({ title: "Who", size: "md", body: [fmChoose({ items: () => personItems(s), value: two[0], label: "Who" })] })`);
    const [a, b] = await t.ev("alice", "return __tags"), shows = await t.text("alice", `${top} .fm-choose`);
    t.ok("the closed box says which one", shows.join().includes(a), shows);
    await t.click("alice", `${top} .fm-choose`); await t.wait(200);
    const rows = (await t.text("alice", ".ls-o")).filter((x) => /Sam/.test(x));
    t.ok("the list tells them apart", rows.length === 2 && rows.some((x) => x.includes(a)) && rows.some((x) => x.includes(b)), rows);
  },
  "a name in Arabic leaves the #tag and the time after it as they are": async (t) => {
    const line = (sel) => t.ev("alice", `const el = [...document.querySelectorAll(${JSON.stringify(sel)})].pop(), tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(), out = [];
      while (tw.nextNode()) for (let i = 0; i < tw.currentNode.length; i++) { r.setStart(tw.currentNode, i); r.setEnd(tw.currentNode, i + 1); const b = r.getBoundingClientRect(); if (b.width) out.push([b.left + b.width / 2, tw.currentNode.data[i]]); }
      return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join("")`); // (its letters from left to right, as they are on the screen)
    await t.ev("alice", `const sub = "المشرفون · #3a2b4c"; window.__w = dialogBox({ title: "Try", sub: "محمد · 11:04 AM", body: [lsList({ rows: [{ title: "Bob", sub }] }), lsPick({ items: [{ value: "a", label: "Carol", sub }], set: () => {} }), mkEl("p", { id: "tryTag" }, "محمد ", mkEl("span", { class: "uid", text: "#3a2b4c" }))] })`);
    for (const [what, sel, end] of [["under a window's title", `${top} .dlg-sub`, "11:04 AM"], ["in a list", `${top} .ls-row .ls-s`, "#3a2b4c"], ["in a list to choose from", `${top} .ls-o .ls-s`, "#3a2b4c"], ["behind a name", "#tryTag", "#3a2b4c"]]) { const l = await line(sel); t.ok(what, l.endsWith(end), l); }
    await t.ev("alice", `__w.close(); openMenu({ x: 300, y: 200 }, [{ label: "One", run: () => {} }], { label: "Try", head: { title: "محمد", sub: "المشرفون · #3a2b4c" } })`);
    const l = await line(".mn-hd-s"); t.ok("on top of a menu", l.endsWith("#3a2b4c"), l);
  },
  "people's words stay as they wrote them": async (t) => {
    const r = await t.ev("alice", `const w = dialogBox({ title: "x", body: ["crown Alice", "constructor", "🔒 Bob", "T Rex", "# general"].map((x) => fmRow({ title: x })) }); const got = [...w.el.querySelectorAll(".fm-t")].map((e) => e.textContent.trim() + (e.querySelector(".ui-ico") ? "*" : "")); w.close(); return got`);
    t.ok("only a glyph of ours becomes an icon", JSON.stringify(r) === JSON.stringify(["crown Alice", "constructor", "Bob*", "T Rex", "# general"]), r);
  },
  "side panels without a server and on Home, opened with the keyboard": async (t) => {
    const p = await t.page("alice");
    const open = async (where) => {
      await p.locator("#inboxBtn").focus(); await p.keyboard.press("Enter"); await t.wait(250);
      const r = await t.ev("alice", `const p = document.querySelector(".mf-panel"), b = p && p.getBoundingClientRect(); return b ? { w: Math.round(b.width), h: Math.round(b.height), focus: p.contains(document.activeElement), says: document.querySelector("#inboxBtn").getAttribute("aria-expanded") } : null`);
      t.ok(`${where}: the inbox shows`, !!r && r.w > 200 && r.h > 100, r);
      t.ok(`${where}: the focus is in it, and its button says that it is open`, !!r && r.focus && r.says === "true", r);
      await p.keyboard.press("Escape"); await t.wait(200);
      t.ok(`${where}: Esc closes it and the focus is on its button again`, await t.ev("alice", `return !document.querySelector(".mf-panel") && document.activeElement.id === "inboxBtn" && document.activeElement.getAttribute("aria-expanded") === "false"`), await focus(t));
    };
    if (await p.locator("#inboxBtn").isVisible()) await open("no server yet");
    await t.server({ people: [] });
    await t.ev("alice", `openHome()`); await t.wait(300); await open("Home");
    await t.ev("alice", `openNotes()`); await t.wait(300); await open("Notes to self");
    await t.ev("alice", `openServer(s.id)`); await t.wait(300); await open("a server");
  },
  "a side panel that is drawn again": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `window.__n = Array.from({ length: 60 }, (_, i) => i); window.__p = sidePanel("try", { title: "Try", draw: () => __n.map((i) => pnItem({ id: "i" + i, icon: "bookmark", who: "Alice", text: "Item " + i, acts: [{ icon: "trash", label: "Remove", danger: true, run: () => { __n = __n.filter((x) => x !== i); __p.draw(); } }] })) })`);
    await t.ev("alice", `__p.body.scrollTop = 700; __p.draw()`); await t.wait(60);
    const at = await t.ev("alice", `return __p.body.scrollTop`);
    t.ok("it stays scrolled where it was", at > 600, at);
    const names = await t.ev("alice", `return [...__p.querySelectorAll(".pn-act")].slice(0, 2).map((b) => b.getAttribute("aria-label"))`);
    t.ok("its small buttons are named after their row", /Item 0/.test(names[0]) && /Item 1/.test(names[1]), names);
    await t.ev("alice", `__p.body.scrollTop = 0`);
    const p = await t.page("alice"), first = p.locator(".mf-panel .pn-item").first(); await first.hover();
    const [x, y] = await mid(p.locator(".mf-panel .pn-act").first()); await p.mouse.dblclick(x, y); await t.wait(100);
    t.ok("a double click takes one away, not two", (await t.ev("alice", "return __n.length")) === 59, await t.ev("alice", "return __n.length"));
  },
  "the arrow keys in a side panel and in a list, from the search box and back": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), at = async () => (await focus(t)).slice(0, 24);
    await t.ev("alice", `window.__q = sidePanel("try", { title: "Try", top: lsFind({ placeholder: "Search here", input: () => {} }), draw: () => ["one", "two", "three"].map((n) => pnItem({ id: n, icon: "bookmark", who: "Alice", text: "Item " + n, run: () => {}, acts: [{ icon: "trash", label: "Remove", run: () => {} }] })) })`);
    await p.locator(".mf-panel .ls-find input").focus();
    const seen = [];
    for (const k of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) { await p.keyboard.press(k); seen.push(await at()); }
    const n = seen.map((x) => (/one|two|three/.exec(x) || ["box"])[0]).join(" ");
    t.ok("down through the rows, up again into the box", n === "one two three three two one box", seen);
    await p.keyboard.type("ab"); await p.keyboard.press("ArrowUp");
    t.ok("in the box ↑ stays a text box's own key", (await p.locator(".mf-panel .ls-find input").inputValue()) === "ab" && (await t.ev("alice", `return document.activeElement.matches(".ls-find input")`)));
    await t.ev("alice", `closePanel(); openServerSettings(s, "roles")`); await t.wait(200);
    await p.locator("#dlgServer .ls-row .ls-main").first().focus(); const a = await at(); await p.keyboard.press("ArrowDown"); const b = await at(); await p.keyboard.press("ArrowUp");
    t.ok("the same in a list on a settings page", a !== b && (await at()) === a, [a, b, await at()]);
  },
  "less motion: what is measured right after a change": async (t) => {
    const r = await t.ev("alice", `const root = document.documentElement, d = document.createElement("div"); root.classList.add("reduce-motion"); d.style.cssText = "position:fixed;left:0;top:0;width:10px;height:10px"; document.body.append(d);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); d.style.width = "200px"; const w = d.offsetWidth; d.remove(); root.classList.remove("reduce-motion"); return w`);
    t.ok("is the new size (menus and the top bar are placed by that)", r === 200, r);
  },
  "facts: a sentence beside a name": async (t) => {
    const r = await t.ev("alice", `const w = dialogBox({ title: "x", body: fmFacts([{ label: "Type", value: "Text" }, { label: "Who can read it", value: "Encrypted, but anyone with the server's invite link can read it, AI included. Protect the server to choose." }]) });
      const got = [...w.el.querySelectorAll(".fm-facts > div")].map((x) => { const [n, v] = [...x.children].map((e) => e.getBoundingClientRect()); return { under: v.top >= n.bottom - 1, wide: v.width / x.getBoundingClientRect().width }; }); w.close(); return got`);
    t.ok("a short one stands beside it", !r[0].under, r); t.ok("a long one under it, over the whole width", r[1].under && r[1].wide > .8, r);
  },
  "a drop-down with a lot to read beside it (a plugin's permission)": async (t) => {
    const r = await t.ev("alice", `const o = [["ask", "Ask every time"], ["no", "Denied"]], long = "Messages, names and times in the channel or DM you are looking at, while it is open. Not other channels, not files, not view-once messages.";
      const w = dialogBox({ title: "x", size: "md", body: fmGroup({}, fmSelect({ icon: "file", title: "Read the channel", desc: long, value: "ask", options: o }), fmSelect({ icon: "file", title: "Short", value: "ask", options: o })) });
      const got = [...w.el.querySelectorAll(".fm-row")].map((x) => { const [n, v] = [x.querySelector(".fm-text"), x.querySelector(".fm-ctl")].map((e) => e.getBoundingClientRect()); return { under: v.top >= n.bottom - 1, words: Math.round(n.width) }; }); w.close(); return got`);
    t.ok("its words have the width, the drop-down stands under them", r[0].under && r[0].words > 300, r); t.ok("with little to read it stays beside", !r[1].under, r);
  },
  "the longest names stay inside": longNames,
  "the longest names stay inside (phone)": longNames,
  "a low screen (a phone on its side, a page at 200 %): a window's buttons stay in sight": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), foot = `const d = [...document.querySelectorAll("dialog[open]")].pop(), f = d.querySelector(".dlg-foot"), b = f.getBoundingClientRect(), a = document.activeElement.getBoundingClientRect(); return { below: Math.round(b.bottom - innerHeight), line: getComputedStyle(f).borderTopColor !== "rgba(0, 0, 0, 0)", under: d.querySelector(".dlg-body").contains(document.activeElement) && a.bottom > b.top + 1 }`;
    for (const [w, h] of [[844, 390], [640, 400]]) {
      await p.setViewportSize({ width: w, height: h }); await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); openPollDialog("main"); await new Promise((r) => setTimeout(r, 300))`);
      const r = await t.ev("alice", foot); t.ok(`${w} by ${h}: Post poll is there at once, with a line that says there is more`, r.below <= 0 && r.line, r);
      let under = 0; await p.locator(`${top} input`).first().focus(); for (let i = 0; i < 14; i++) { await p.keyboard.press("Tab"); if ((await t.ev("alice", foot)).under) under++; }
      t.ok("what has the focus is never behind them", !under, under);
    }
    await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); renameChannel(s, s.current); await new Promise((r) => setTimeout(r, 300))`); const r = await t.ev("alice", foot);
    t.ok("a small window has no line", !r.line && r.below <= 0, r);
  },
  "a small low screen (a small phone on its side, a page at 200 %): nothing covers the pen sizes or is cut at the edge": async (t) => {
    await t.server({ people: [] });
    const { alice } = t.p, box = (q) => t.ev("alice", `const l = [...document.querySelectorAll("dialog[open] " + ${JSON.stringify(q)})].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect()); return l.length ? { l: Math.min(...l.map((r) => r.left)), r: Math.max(...l.map((r) => r.right)) } : null`);
    await t.ev("alice", `const id = (n) => b64u(crypto.getRandomValues(new Uint8Array(n))); wbOpen(s, s.current, null, { id: id(12), k: id(32) })`);
    for (const [w, h] of [[667, 375], [568, 320]]) {
      await alice.setViewportSize({ width: w, height: h }); await t.wait(120);
      const pens = await box(".dr-size"), post = await box(".dlg-foot button"), cols = await box(".dr-col");
      t.ok(`the whiteboard at ${w} by ${h}`, pens && post && pens.r <= post.l + 1 && cols.l >= 0, [cols, pens, post]);
    }
    await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); quickSwitcher()`); await alice.setViewportSize({ width: 640, height: 400 }); await t.wait(120);
    const foot = await t.text("alice", "dialog[open] .dlg-foot"), keys = await box(".qs-keys");
    t.ok("the quick switcher says nothing about two chats side by side, which don't fit there", foot.length === 1 && !keys, [foot, keys]);
  },
  "a tablet: a long menu is as high as it needs, where the screen has the room (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"); await p.setViewportSize({ width: 820, height: 1180 });
    for (const [what, open] of [["a channel's", "channelMenu(s, s.current, { x: 160, y: 120 })"], ["the server's", "serverMenuAt(s, { x: 60, y: 90 })"]]) {
      await t.ev("alice", `closeMenu(); ${open}`); await t.wait(250);
      const r = await t.ev("alice", `const l = document.querySelector(".ctx .mn-list"), last = l && [...l.querySelectorAll(".mn-i")].pop(); return l && { hidden: l.scrollHeight - l.clientHeight, last: last.innerText, room: innerHeight - l.getBoundingClientRect().bottom }`);
      t.ok(what, r && r.hidden <= 1 && r.room >= 0, r);
    }
  },
  "cutting a picture: Enter takes it as it is": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `const c = document.createElement("canvas"); c.width = 300; c.height = 200; c.getContext("2d").fillRect(20, 20, 90, 90); window.cut = "open"; c.toBlob((b) => cropImage(b, { w: 128, h: 128, title: "Crop the emoji" }).then((x) => { window.cut = x ? "taken" : "called off"; }))`);
    await t.until("alice", `return !!document.activeElement?.matches(".crop-cv")`); await p.keyboard.press("ArrowLeft"); await p.keyboard.press("Enter"); await t.wait(400);
    t.ok("the window closes with the picture", (await t.ev("alice", `return window.cut`)) === "taken", await t.ev("alice", `return window.cut`));
  },
  // (Android's back is a request of the browser's own to close what is on top; Escape is one too when Hive doesn't take the key first)
  "a phone's back closes what covers the chat, then goes to the place before (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "Trip" })`); await t.until("alice", `return boxFor(s, s.current).rows.length`);
    await t.ev("alice", `await sendEvent(s, s.current, { k: "thread", id: "thr111111111", ref: boxFor(s, s.current).rows[0].id, name: "The trip" })`); await t.until("alice", `return !!s.thr.byId.get("thr111111111")`);
    await p.evaluate(() => addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopImmediatePropagation(); }, true));
    const open = () => t.ev("alice", `const a = $("app").classList; return [a.contains("show-side") && "channels", a.contains("show-members") && "members", !$("threadPane").hidden && "thread", $("mfPanel") && "panel", $("viewer") && "picture", topDialog() && "window"].filter(Boolean).join(" ")`);
    const back = async () => { await p.keyboard.press("Shift"); await p.keyboard.press("Escape"); await t.wait(250); return open(); };
    for (const [code, was] of [[`toggleSide()`, "channels"], [`toggleMemberList()`, "members"], [`sidePanel("test", { title: "A panel", draw: () => [] })`, "panel"], [`openViewer(s, { name: "a.png", size: 1 })`, "picture"], [`openThread(s, "thr111111111")`, "thread"]]) {
      await t.ev("alice", code); await t.wait(80);
      const got = [await open(), await back()]; t.ok(was, got.join() === was + ",", got);
    }
    await t.ev("alice", `sidePanel("test", { title: "A panel", draw: () => [] }); openInviteDialog(s)`); await t.wait(80);
    const got = [await open(), await back(), await back()]; t.ok("a window over a panel: one at a time", got.join() === "panel window,panel,", got);
  },
  // (an iPhone's browser tells nobody: its swipe goes to the place before at once. So does a mouse's side button on a computer)
  "back where the browser only goes to the place before: what is open closes, the chat stays (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"); await p.evaluate(() => { window.CloseWatcher = undefined; });
    await t.ev("alice", `openChannel(s, chan("design").id)`); await t.until("alice", `return s.current === chan("design").id`); await t.wait(150);
    const at = () => t.ev("alice", `const a = $("app").classList, d = topDialog(), l = d && d.querySelector(".us-wrap"); return [s.channels.get(s.current).name, a.contains("show-side") && "channels", a.contains("show-members") && "members", $("mfPanel") && "panel", $("viewer") && "picture", d && (l ? (l.classList.contains("in-section") ? "page" : "pages") : "window")].filter(Boolean).join(" ")`);
    const back = async () => { await p.evaluate(() => history.back()); await t.wait(250); return at(); };
    for (const [code, was, then] of [[`openInviteDialog(s)`, "window", ""], [`openUserSettings("appearance")`, "page", " pages"], ["0", "pages", ""], [`toggleSide()`, "channels", ""], [`toggleMemberList()`, "members", ""], [`sidePanel("test", { title: "A panel", draw: () => [] })`, "panel", ""], [`openViewer(s, { name: "a.png", size: 1 })`, "picture", ""]]) {
      await t.ev("alice", `if (s.current !== chan("design").id) openChannel(s, chan("design").id); await 0; ${code}`); await t.wait(100);
      const got = [await at(), await back()]; t.ok(was, got.join() === `design ${was},design${then}`, got);
    }
    t.ok("with nothing open it goes to the place before", (await back()) === "general", await at());
  },
  "a mouse's side button closes the window or the picture on top, the ← over the chat goes to the place before": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), at = () => t.ev("alice", `return s.channels.get(s.current).name + (topDialog() ? " window" : "") + ($("viewer") ? " picture" : "")`);
    for (const [code, was] of [[`openUserSettings("privacy")`, "window"], [`openViewer(s, { name: "a.png", size: 1 })`, "picture"]]) {
      await t.ev("alice", `if (s.current !== chan("design").id) openChannel(s, chan("design").id); await 0; ${code}`); await t.wait(150); const got = [await at()];
      await p.evaluate(() => history.back()); await t.wait(250); got.push(await at()); t.ok(was, got.join() === `design ${was},design`, got);
    }
    await p.locator("#navBack").click(); await t.wait(250); t.ok("the ←", (await at()) === "general", await at());
  },
  "a notice stays as long as it takes to read it": async (t) => {
    await t.server({ people: [] }); const up = () => t.ev("alice", `return $("toast").classList.contains("show")`);
    await t.ev("alice", `toast("Copied")`); await t.wait(2450); const short = await up();
    await t.ev("alice", `toast("Hive may not use your microphone. Allow it in the browser's address bar, then press the button again.")`); await t.wait(2450); const long = await up();
    t.ok("a word is gone after two seconds, two sentences aren't", !short && long, { short, long });
  },
};
