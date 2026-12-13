// Step 6 check: the moved code draws the same as on main. Base and branch side by side (seed state, alice), the same
// clicks on both, then the menus / dialogs / log they draw are compared:
//   emoji picker (openEmojiPicker), a channel's menu by right-click and by its ⚙ (channelMenu), a message's menu
//   (msgMenuExtras), a member's menu (nickItems), the ⚙ quick menu (comfortMenuItems), Server settings Overview
//   (protCard) and Invites (srvInvites), User settings on a phone-sized window (phoneLayout for usNarrow), the log with
//   markdown off (fillPlain), the message box grip (growTa / setBoxH), a member's card from an @mention (memberByName).
//   NODE_PATH=... HIVE_SB=... node docs/reports/2026-12-13-tidy/ui.mjs <base url> <branch url> <state.json> (tools/bench/seed.mjs)
import { launch, context, open, settle, realErrors } from "../../../tools/bench/env.mjs";

const [BASE, BRANCH, STATE] = process.argv.slice(2);
const errors = { base: [], branch: [] };
const browser = await launch();
async function side(name, url) {
  const ctx = await context(browser, { state: STATE, errors: errors[name] });
  const { page } = await open(ctx, url, "alice");
  await page.waitForFunction(() => document.querySelectorAll("#log .msg").length > 50, null, { timeout: 60000 });
  await settle(page, 500);
  await page.evaluate(() => {
    window.__norm = (h) => h.replace(/\b\d+[mhd] ago\b|\bjust now\b/g, "<ago>")
      .replace(/title="\d+\/\d+\/\d+, [^"]*"/g, 'title="<when>"').replace(/(class="(?:time|side-time|mb-time)"[^>]*>)[^<]*/g, "$1<t>")
      .replace(/\s*--fx-new-d:[^;"]*;?/g, "").replace(/ style=""/g, "");
    window.__dump = (sel) => [...document.querySelectorAll(sel)].map((e) => __norm(e.outerHTML)).join("\n");
    window.__closeAll = () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); for (const d of document.querySelectorAll("dialog[open]")) d.close(); for (const m of document.querySelectorAll(".ctx")) m.remove(); };
  });
  return { name, ctx, page };
}
const sides = [await side("base", BASE), await side("branch", BRANCH)];
let allOk = true;
async function step(name, act, sel) {
  const out = [];
  for (const x of sides) {
    await act(x.page);
    await settle(x.page, 400);
    out.push(typeof sel === "function" ? await sel(x.page) : await x.page.evaluate((s) => __dump(s), sel));
    await x.page.evaluate(() => __closeAll());
    await settle(x.page, 200);
  }
  const [a, b] = out, ok = a === b && a.length > 0;
  allOk = allOk && ok;
  console.log(`${ok ? "same" : a === b ? "EMPTY" : "DIFF"}  ${name} (${a.length} / ${b.length} chars)`);
  if (a !== b) { let k = 0; while (a[k] === b[k]) k++; console.log("   base:   " + a.slice(Math.max(0, k - 200), k + 300) + "\n   branch: " + b.slice(Math.max(0, k - 200), k + 300)); }
}
const rclick = (sel) => async (p) => { const h = await p.$(sel); const r = await h.boundingBox(); await p.mouse.click(r.x + 5, r.y + 5, { button: "right" }); };

await step("emoji picker (composer button)", async (p) => { await p.click("#emojiBtn"); await p.waitForSelector(".ctx.picker"); await p.waitForTimeout(1500); }, ".ctx.picker");
await step("channel menu (right-click)", rclick("#channelList li[data-channel]"), ".ctx");
await step("channel menu (⚙ on the row)", (p) => p.evaluate(() => document.querySelector("#channelList li[data-channel] .gear").click()), ".ctx");
await step("message menu (right-click)", async (p) => {
  const t = await p.evaluate(async () => { const rows = [...document.querySelectorAll("#log > .msg[data-id]")], r = rows[rows.length - 4]; r.scrollIntoView({ block: "center" }); await __frame(); const b = r.getBoundingClientRect(); return { x: b.left + Math.min(300, b.width / 2), y: b.top + 12 }; });
  await p.mouse.click(t.x, t.y, { button: "right" });
}, ".ctx");
await step("member menu (right-click)", rclick("#memberList li[data-member]"), ".ctx");
await step("⚙ quick menu (right-click)", rclick("#editMe"), ".ctx");
await step("Server settings: Overview", (p) => p.evaluate(() => hiveSettings.openServerSettings(hiveSettings.cur())), "dialog[open]");
await step("Server settings: Invites", (p) => p.evaluate(() => { hiveSettings.openServerSettings(hiveSettings.cur()); hiveSettings.SD.tab = "invites"; hiveSettings.renderServerSettings(); }), "dialog[open]");
for (const w of [400, 1280]) {
  await step(`User settings, ${w} px wide`, async (p) => { await p.setViewportSize({ width: w, height: 800 }); await p.evaluate(() => hiveSettings.openUserSettings()); },
    async (p) => p.evaluate(() => __dump("dialog[open]") + "\nfocus: " + (document.activeElement && document.activeElement.outerHTML.slice(0, 200)) + "\ninSection: " + hiveSettings.US.inSection));
  await step(`User settings → Appearance, ${w} px wide`, async (p) => { await p.evaluate(() => { hiveSettings.openUserSettings(); hiveSettings.usGo("appearance"); }); },
    async (p) => p.evaluate(() => __dump("dialog[open]") + "\nfocus: " + (document.activeElement && document.activeElement.outerHTML.slice(0, 200)) + "\ninSection: " + hiveSettings.US.inSection));
}
await sides[0].page.setViewportSize({ width: 1280, height: 800 }); await sides[1].page.setViewportSize({ width: 1280, height: 800 });
await step("log with markdown off", async (p) => { await p.evaluate(async () => { hiveSettings.prefs.chat.md = false; hiveIcons.setEmojiStyle(hiveGov.S.emoji); await __frame(); }); },
  async (p) => p.evaluate(async () => { const h = __dump("#log > *"); hiveSettings.prefs.chat.md = true; hiveIcons.setEmojiStyle(hiveGov.S.emoji); await __frame(); return h; }));
await step("message box grip: 3× ArrowUp, then Enter", async (p) => { await p.focus('.box-grip[data-for="text"]'); for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowUp"); },
  async (p) => {
    const read = () => p.evaluate(() => { const ta = document.getElementById("text"), g = document.querySelector('.box-grip[data-for="text"]'); return [ta.style.height, ta.style.maxHeight, localStorage.getItem(Object.keys(localStorage).find((k) => /hive-box-h-text$/.test(k)) || "-"), g.getAttribute("aria-valuenow"), g.getAttribute("aria-valuemin")].join(" | "); });
    const up = await read(); await p.keyboard.press("Enter"); await settle(p, 200); return up + " || after Enter: " + await read();
  });
await step("@mention opens the member's card", async (p) => {
  await p.evaluate(() => {
    const log = document.getElementById("log"), at = [...log.querySelectorAll(".text .at, .text .mention")].find((e) => e.offsetParent);
    window.__at = at ? at.textContent : "none";
    if (at) at.click();
  });
}, async (p) => p.evaluate(() => "mention " + __at + ": " + __dump(".profile-card, .pc-pop, dialog[open]")));

for (const x of sides) await x.ctx.close();
await browser.close();
for (const k of ["base", "branch"]) { const e = realErrors(errors[k]); console.log(`${k}: ${e.length} page errors`); for (const x of e.slice(0, 10)) console.log("   " + x); }
console.log(allOk ? "ALL SAME" : "SOMETHING DIFFERS");
process.exit(allOk && !realErrors(errors.base).length && !realErrors(errors.branch).length ? 0 : 1);
