// The ui:overlay (Pip) and activity:read tests, part of plugins/tests/run.js (run() calls runOverlay). Demo mode only.
// On their own, in a ?demo tab with a channel open:
//   const t = await import("./plugins/tests/overlay.js"); await t.runOverlay();
// The probe is plugins/tests/ov.js. The frames are driven here (hivePlugins.plOvStep), so this also works in a tab the
// browser isn't drawing (a background tab gets no requestAnimationFrame, and so no frames: that's tested too).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runOverlay({ check = null, until = null, log = true } = {}) {
  const rows = [];
  check = check || ((name, ok, detail = "", from = "host") => rows.push({ from, name, ok: !!ok, detail: String(detail) }));
  until = until || (async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(50); } return false; });
  const H = window.hivePlugins, ck = (name, ok, detail = "") => check(name, ok, detail, "overlay");
  const code = await (await fetch(new URL("ov.js", import.meta.url), { cache: "no-store" })).text();
  const man = (id, permissions) => ({ id, name: "Overlay " + id, version: "1.0.0", api: 1, permissions, entry: "plugin.js", description: "overlay tests" });
  const reps = new Map(), prev = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prev) prev(key, text);
    const m = /^O\|([^|]*)\|(.*)$/s.exec(text);
    if (!m) return;
    let v = null; try { v = JSON.parse(m[2]); } catch {}
    reps.set(key + "|" + m[1], v);
  };
  let seq = 0;
  const ask = async (id, what, j) => {
    const tag = "o" + (++seq), r = H.PL.run.get(id);
    if (!r) return { missing: id };
    for (const fr of r.frames) if (fr.surface === "background" && fr.port) fr.port.postMessage({ ev: "t", d: { tag, what, j } });
    await until(() => reps.has(id + "|" + tag), 8000);
    return reps.get(id + "|" + tag);
  };
  const call = (id, m, a) => ask(id, "call", { m, a });
  const tick = async (id) => {
    const r = H.PL.run.get(id);
    if (!r || !r.ov) return false;
    const count = async () => { const s = await ask(id, "seen"); return s && typeof s.drawsN === "number" ? s.drawsN : -1; };
    const n = await count();
    r.ov.at = 0; r.ov.wait = false;
    H.plOvStep(performance.now());
    for (let i = 0; i < 40; i++) { if ((await count()) > n) return true; await wait(50); } // until the answer to its draw is back in the probe
    return false;
  };
  const draw = async (id, j) => {
    await ask(id, "next", j); await tick(id);
    for (let i = 0; i < 40; i++) { const s = await ask(id, "seen"); if (s && s.asked) return s.asked; await wait(50); }
    return { missing: "no answer" };
  };
  const SECRET = "hmm my SECRET-" + Math.random().toString(36).slice(2, 8);
  const sent = [], realPost = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (m, ...rest) { try { sent.push(JSON.stringify(m)); } catch { sent.push("?"); } return realPost.call(this, m, ...rest); };
  const ta = document.getElementById("text"), taBefore = ta ? ta.value : "";
  try {
    if (!document.querySelector("#log:not([hidden])") || !ta || document.getElementById("composer").hidden) { ck("needs a channel open with its message box", false, ""); return finish(); }
    for (const dl of document.querySelectorAll("dialog[open]")) dl.close(); // a notice left open by an earlier test (say, "The AI helper is a plugin now") would cover the layer

    // 1. nothing without the permissions
    await H.testInstall(man("ov-none", []), code, []);
    await until(() => reps.has("ov-none|ready"));
    let x = await call("ov-none", "ui.overlay.open", {});
    const y = await call("ov-none", "activity.watch", { words: ["think"] });
    const z0 = await call("ov-none", "ui.overlay.sheet", { id: "a", png: "data:image/png;base64,iVBORw0KGgo=" });
    ck("without ui:overlay / activity:read: open, sheets and the watch are denied", x && x.code === "denied" && y && y.code === "denied" && z0 && z0.code === "denied", JSON.stringify([x, y, z0]));

    // 2. the layer: inside the chat, under everything else, pointer-events none
    await H.testInstall(man("ov-probe", ["ui:overlay", "activity:read"]), code, ["ui:overlay", "activity:read"]);
    await until(() => reps.has("ov-probe|ready"));
    x = await call("ov-probe", "ui.overlay.open", {});
    const r = H.PL.run.get("ov-probe"), ov = r && r.ov;
    ck("open: Hive's layer in #main, shown, with its size and the message box's x range", x && x.ok && x.v.shown && x.v.w > 100 && x.v.h > 100 && !!ov && ov.el.parentNode === document.getElementById("main"),
      JSON.stringify(x && x.v && { w: x.v.w, h: x.v.h, floor: x.v.floor, why: x.v.why }));
    const lr = ov.el.getBoundingClientRect(), cr = document.getElementById("composer").getBoundingClientRect(), hr = document.querySelector(".chan-head").getBoundingClientRect();
    ck("the layer ends where the message box starts and begins under the header", lr.bottom <= cr.top + 1 && lr.top >= hr.bottom - 1, JSON.stringify([lr.top, lr.bottom, hr.bottom, cr.top]));
    const cs = getComputedStyle(ov.el);
    ck("the layer takes no pointer and sits at z-index 4 (popups 40, menus 100, toasts 150, dialogs in the top layer)", cs.pointerEvents === "none" && cs.zIndex === "4" && getComputedStyle(ov.cv).pointerEvents === "none", cs.pointerEvents + " " + cs.zIndex);

    // 3. a frame only as the answer to a tick
    x = await call("ov-probe", "ui.overlay.draw", { ops: [["r", "#ff0000", 0, 0, 10, 10]] });
    ck("a frame Hive didn't ask for is refused", x && x.code === "rate_limited", JSON.stringify(x));
    const sh = await ask("ov-probe", "png", { id: "sq", w: 32, h: 32 });
    ck("a PNG sheet is decoded by Hive", sh && sh.ok && sh.v.w === 32, JSON.stringify(sh));
    let d = await draw("ov-probe", { ops: [["s", "sq", 0, 0, 32, 32, 40, 40, 4, 0], ["a", 0.5], ["r", "#5865f2", 10, 10, 20, 20], ["g", 100, 100, 200, "255,92,92", 0.2], ["T", 50, 50, 30], ["T"]],
      hit: [{ id: "body", x: 40, y: 40, w: 128, h: 128, cursor: "grab" }] });
    ck("a frame answering a tick is drawn (sheet, rect, alpha, glow, turn) with its hit area", d && d.ok && ov.frame && ov.frame.ops.length === 6 && ov.hits.has("body"), JSON.stringify(d));

    // 4. what a frame may hold
    const bad = async (name, j, want) => { const z = await draw("ov-probe", j); ck(name, z && !z.ok && (!want || z.code === want), JSON.stringify(z)); };
    await bad("a rectangle over 320 px is refused", { ops: [["r", "#000", 0, 0, 400, 10]] }, "bad_args");
    await bad("more than 60,000 px² of rectangles in a frame is refused (no fake dialogs)", { ops: Array.from({ length: 8 }, (_, i) => ["r", "#000", i * 10, 0, 300, 30]) }, "too_big");
    await bad("more than 160,000 px² of sheets in a frame is refused", { ops: Array.from({ length: 4 }, () => ["s", "sq", 0, 0, 32, 32, 0, 0, 8, 0]) }, "too_big");
    await bad("a sheet drawn wider than 320 px is refused", { ops: [["s", "sq", 0, 0, 32, 32, 0, 0, 10.5, 0]] }, "bad_args");
    await bad("a sheet that isn't registered is refused", { ops: [["s", "nope", 0, 0, 32, 32, 0, 0, 1, 0]] }, "bad_args");
    await bad("cutting outside a sheet is refused", { ops: [["s", "sq", 16, 0, 32, 32, 0, 0, 1, 0]] }, "bad_args");
    await bad("a glow brighter than 0.22 is refused", { ops: [["g", 0, 0, 100, "255,0,0", 0.9]] }, "bad_args");
    await bad("more than 4 glows are refused", { ops: Array.from({ length: 5 }, () => ["g", 0, 0, 100, "255,0,0", 0.1]) }, "bad_args");
    await bad("a colour that isn't a colour is refused", { ops: [["r", "red;background:url(https://x)", 0, 0, 5, 5]] }, "bad_args");
    await bad("an unknown op (text, say) is refused", { ops: [["text", "Enter your password", 0, 0]] }, "bad_args");
    await bad("more than 4 hit areas are refused", { ops: [], hit: Array.from({ length: 5 }, (_, i) => ({ id: "h" + i, x: 0, y: 0, w: 10, h: 10 })) }, "bad_args");
    await bad("a hit area over 256 px is refused", { ops: [], hit: [{ id: "big", x: 0, y: 0, w: 300, h: 100 }] }, "bad_args");
    await bad("hit areas over 80,000 px² in all are refused", { ops: [], hit: [0, 1].map((i) => ({ id: "w" + i, x: 0, y: i * 250, w: 250, h: 250 })) }, "too_big");
    for (const [name, png] of [["an SVG", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="], ["a GIF named PNG", "data:image/png;base64,R0lGODlhAQABAAAAACw="], ["a link", "https://example.com/x.png"]]) {
      const z = await call("ov-probe", "ui.overlay.sheet", { id: "bad", png });
      ck(`${name} isn't taken as a sheet`, z && !z.ok && z.code === "bad_args", JSON.stringify(z));
    }
    const big = await ask("ov-probe", "png", { id: "big", w: 4097, h: 1 });
    ck("a sheet wider than 4096 px is refused", big && !big.ok && big.code === "too_big", JSON.stringify(big));

    // 5. clicks: only on the hit areas, never outside them; hit areas end at the layer's edges
    d = await draw("ov-probe", { ops: [["s", "sq", 0, 0, 32, 32, 20, 20, 2, 0]], hit: [{ id: "body", x: 20, y: 20, w: 64, h: 64 }, { id: "low", x: 100, y: ov.h - 20, w: 50, h: 200 }] });
    const hb = ov.hits.get("body").getBoundingClientRect(), low = ov.hits.get("low").getBoundingClientRect();
    ck("a hit area is cut at the layer's bottom (it can't reach the message box)", d && d.ok && Math.round(low.bottom) <= Math.round(lr.bottom) && low.height <= 21, JSON.stringify([low.top, low.bottom, lr.bottom]));
    const inside = document.elementFromPoint(hb.left + 30, hb.top + 30), outside = document.elementFromPoint(hb.right + 60, hb.top + 30), onBox = document.elementFromPoint(cr.left + cr.width / 2, cr.top + 10);
    ck("the hit area takes the pointer", inside === ov.hits.get("body"), inside && inside.className);
    ck("anywhere else on the layer, the pointer reaches Hive (not the layer)", !!outside && !ov.el.contains(outside), outside && (outside.tagName + "#" + outside.id + "." + outside.className));
    ck("the message box is never under the layer", !!onBox && !ov.el.contains(onBox) && document.getElementById("composer").contains(onBox), onBox && (onBox.id || onBox.className));
    await ask("ov-probe", "clear");
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: hb.right + 60, clientY: hb.top + 30, button: 0, pointerId: 7 }));
    outside.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: hb.right + 60, clientY: hb.top + 30 }));
    ov.hits.get("body").dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: hb.left + 10, clientY: hb.top + 12 }));
    await wait(200);
    let sn = await ask("ov-probe", "seen");
    ck("a click outside the hit areas never reaches the plugin; one on it does, in layer coordinates", sn.input.length === 1 && sn.input[0].type === "click" && sn.input[0].target === "body" && sn.input[0].x === Math.round(hb.left + 10 - lr.left),
      JSON.stringify(sn.input));

    // 6. menus and dialogs are above the layer
    x = await call("ov-probe", "ui.overlay.menu", { items: [{ id: "a", label: "A" }] });
    ck("its menu only right after a right-click on it", x && x.code === "needs_click", JSON.stringify(x));
    ov.hits.get("body").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: hb.left + 20, clientY: hb.top + 20 }));
    x = await call("ov-probe", "ui.overlay.menu", { items: [{ title: "<b id=ovinj>Hi</b>" }, { id: "a", label: "<img src=x id=ovinj2>", checked: true }, "-", { id: "b", label: "Off", disabled: true }] });
    const menu = document.querySelector(".ctx");
    const mi = menu && [...menu.querySelectorAll("button")].find((b) => b.textContent.includes("<img src=x"));
    ck("after a right-click: Hive's menu, the plugin's labels as text, Hive's Hide and Plugin settings at the end",
      x && x.ok && !!mi && !document.getElementById("ovinj") && !document.getElementById("ovinj2") && /Hide Overlay ov-probe/.test(menu.textContent) && /Plugin settings/.test(menu.textContent),
      menu ? menu.textContent.slice(0, 140) : JSON.stringify(x));
    if (mi) {
      const mr = mi.getBoundingClientRect(), top = document.elementFromPoint(mr.left + 5, mr.top + mr.height / 2);
      ck("the menu is drawn over the layer", !!top && menu.contains(top), top && top.className);
      mi.click();
      await wait(200);
      sn = await ask("ov-probe", "seen");
      ck("picking its entry tells the plugin which", sn.menu.length === 1 && sn.menu[0].id === "a", JSON.stringify(sn.menu));
    }
    const dlg = document.createElement("dialog");
    dlg.textContent = "A Hive dialog";
    dlg.style.cssText = "width:95vw;height:95vh;max-width:none;max-height:none";
    document.body.append(dlg);
    dlg.showModal();
    const over = document.elementFromPoint(hb.left + 30, hb.top + 30);
    ck("a dialog covers the layer: the pointer reaches the dialog, not the plugin", over === dlg || dlg.contains(over), over && over.tagName + "." + over.className);
    dlg.close(); dlg.remove();
    const lbl = await call("ov-probe", "ui.overlay.set", { label: "<b>mellow</b>‮" });
    ck("its label (for screen readers) is text, named after the plugin", lbl && lbl.ok && ov.hits.get("body").getAttribute("aria-label") === "Overlay ov-probe (plugin): <b>mellow</b>", ov.hits.get("body").getAttribute("aria-label"));

    // 7. frames only while shown: a hidden tab, the person hiding it
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    H.plOvPlace();
    let t0 = ov.ticks;
    H.plOvStep(performance.now() + 5000);
    await wait(150);
    sn = await ask("ov-probe", "seen");
    let lastSt = sn.overlay[sn.overlay.length - 1];
    const late = await call("ov-probe", "ui.overlay.draw", {});
    ck("a hidden tab: the plugin is told (shown: false, why: tab), gets no frames and can't draw", ov.ticks === t0 && lastSt && lastSt.shown === false && lastSt.why === "tab" && ov.el.hidden && late && late.code === "rate_limited",
      JSON.stringify(lastSt && { shown: lastSt.shown, why: lastSt.why }) + " ticks +" + (ov.ticks - t0));
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    H.plOvPlace();
    ck("back in view: shown again, frames again", ov.shown && (await tick("ov-probe")), ov.why);
    H.plOvSetOff("ov-probe", true);
    t0 = ov.ticks;
    H.plOvStep(performance.now() + 9000);
    await wait(100);
    sn = await ask("ov-probe", "seen");
    lastSt = sn.overlay[sn.overlay.length - 1];
    ck("hidden by the person (its menu's Hide, Settings → Plugins): not shown (why: off), no frames, remembered", !ov.shown && lastSt.why === "off" && ov.ticks === t0 && H.plReg().list["ov-probe"].ovOff === true, ov.why);
    H.plOvSetOff("ov-probe", false);
    ck("shown again (Settings → Plugins → Show on the chat)", ov.shown, ov.why);

    // 8. activity: what happens, never what it says
    const w1 = await call("ov-probe", "activity.watch", { words: ["think", "h+m+"] });
    const w2 = await call("ov-probe", "activity.watch", { words: ["think"] });
    await H.testInstall(man("ov-words", ["activity:read"]), code, ["activity:read"]);
    await until(() => reps.has("ov-words|ready"));
    const w3 = await call("ov-words", "activity.watch", { words: ["a.*", "(x)"] });
    const w4 = await call("ov-words", "activity.watch", { words: Array.from({ length: 41 }, (_, i) => "word" + "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq"[i]) });
    ck("watch words: once per start, letters only (a letter + means one or more), 40 at most", w1 && w1.ok && w2 && w2.code === "too_many" && w3 && w3.code === "bad_args" && w4 && w4.code === "bad_args",
      JSON.stringify([w1, w2, w3, w4].map((z) => z && (z.ok || z.code))));
    H.plActTyping(0);
    await ask("ov-probe", "clear");
    ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.value = SECRET; ta.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(150);
    H.plActTyping(2); H.plActErr(); H.plActSent(SECRET); H.plActTyping(0);
    const S = window.hiveTest.S, s = S.servers.get(S.current);
    H.pluginMsgLive(s, s.current, { id: "ov-test-1", at: new Date().toISOString(), s: "someone-else", n: "Bob", t: "hello from bob", files: [] });
    await wait(300);
    sn = await ask("ov-probe", "seen");
    const kinds = sn.activity.map((a) => a.kind + (a.beat ? ":" + a.beat : "") + (a.state ? ":" + a.state : ""));
    ck("activity: others typing, me composing, the thinking beats, a failed send, sent, a message here", ["compose:typing", "thinking:start", "typing", "error", "sent", "thinking:reward", "message"].every((k) => kinds.includes(k)), kinds.join(" "));
    ck("activity carries no text, names or ids", sn.activity.every((a) => Object.keys(a).every((k) => ["kind", "beat", "state", "n", "here", "forMe"].includes(k))), JSON.stringify(sn.activity.slice(0, 3)));
    const leak = sent.filter((t) => t.includes("SECRET"));
    ck(`the message box's text is in none of the ${sent.length} messages Hive sent to plugin frames (no read permission)`, sent.length > 10 && !leak.length, leak.length ? leak[0].slice(0, 120) : "");
    const sw = await ask("ov-none", "seen");
    ck("a plugin without activity:read hears nothing of it", sw && sw.activity.length === 0, JSON.stringify(sw && sw.activity));

    // 9. never for a server plugin
    let refused = "";
    try { H.PLUGIN_RPC["ui.overlay.open"].run({ sid: "x", man: { id: "x" } }, null); } catch (e) { refused = e.plCode || String(e); }
    ck("a server plugin never gets a layer", refused === "denied", refused);
  } catch (e) {
    ck("overlay tests ran", false, String((e && e.stack) || e));
  } finally {
    MessagePort.prototype.postMessage = realPost;
    if (Object.getOwnPropertyDescriptor(document, "hidden")) delete document.hidden;
    for (const id of ["ov-none", "ov-probe", "ov-words"]) H.testRemove(id);
    H.PL.testLog = prev;
    if (ta) { ta.value = taBefore; ta.dispatchEvent(new Event("input", { bubbles: true })); }
  }
  return finish();
  function finish() {
    if (log && rows.length) { const f = rows.filter((x) => !x.ok); console.table(rows); console.log(`overlay tests: ${rows.length - f.length} passed, ${f.length} failed`); }
    return { passed: rows.filter((x) => x.ok).length, failed: rows.filter((x) => !x.ok).length, rows };
  }
}
