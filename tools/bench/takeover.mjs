// tools/bench/takeover.mjs: one device, two accounts. alice (signed in, with a friend, settings, an AI key and a draft)
// signs out, then carol signs in there. Nothing of alice's may stay on the device or land in carol's account.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/takeover.mjs <hive url> <state.json>
//   state.json from `ACCOUNT=1 node tools/bench/seed.mjs <hive url> <state.json>`. Demo mode only, about 20 s.
//   Exit code 1 if something of alice's is left.
import { launch, context, open, settle, realErrors } from "./env.mjs";

const [URL_, STATE] = process.argv.slice(2);
if (!URL_ || !STATE) { console.error("usage: node tools/bench/takeover.mjs <hive url> <state.json>"); process.exit(2); }
const PRE = "hive-as-alice:", errors = [];
const browser = await launch();
const ctx = await context(browser, { state: STATE, errors, users: ["alice", "carol"] });

async function account(page, mode, user, password) {
  await page.evaluate((m) => { hiveTest.accountDialog(m); }, mode);
  const f = page.locator("#dlgAccount input");
  await f.first().waitFor();
  await f.nth(0).fill(user);
  for (let i = 1, n = await f.count(); i < n; i++) await f.nth(i).fill(password);
  await page.locator("#dlgAccount button[type=submit]").click();
  if (mode !== "signup") return;
  await page.locator("#accSaved").check({ timeout: 20000 });
  await page.getByRole("button", { name: "Done" }).click();
}

// carol makes her account on a device of her own
const c = (await open(ctx, URL_, "carol")).page;
await settle(c);
await account(c, "signup", "carolx", "correct horse 1");
await c.waitForTimeout(3000);
await c.evaluate(() => { hiveIcons.setTheme("forest"); return hiveTest.settingsSync.flush(); });
await c.close();

// alice's device, with things only she should have
const p = (await open(ctx, URL_, "alice")).page;
await settle(p);
const friends = await p.evaluate((pre) => {
  hiveTest.prefs.keywords = ["alices-secret-word"];
  hiveTest.setStatus("dnd");
  localStorage.setItem(pre + "hive-ai", JSON.stringify({ p: "anthropic", keys: { anthropic: "sk-ant-alice" }, models: {} }));
  localStorage.setItem(pre + "hive-draft-zz", "alice's draft");
  return hiveTest.settingsSync.flush().then(() => Object.keys(JSON.parse(localStorage.getItem(pre + "hive-social")).p).length);
}, PRE);
if (!friends) { console.error("alice knows nobody in this state: seed with ACCOUNT=1"); process.exit(2); }
await p.evaluate(() => hiveSettings.openUserSettings("account"));
await p.getByRole("button", { name: "Sign out…", exact: true }).click();
await p.locator("#dlgConfirmOk").click();
await p.waitForFunction(() => !hiveTest.account.token);
await p.evaluate(() => hiveSettings.closeUserSettings());
await p.evaluate(() => { window.__before = true; });
await account(p, "signin", "carolx", "correct horse 1");
await p.waitForFunction(() => !window.__before && window.hiveTest && window.hiveTest.settingsSync, null, { timeout: 30000 }); // (the page reloads)
await p.waitForTimeout(3500);
const got = await p.evaluate(async (pre) => {
  const T = hiveTest, get = (k) => localStorage.getItem(pre + k);
  const acc = (k) => T.accountRpc("hive_get", { p_token: T.account.token, p_key: k });
  const social = await T.idVault.unseal("social", await acc("social")), settings = await acc("settings");
  return {
    identity: JSON.parse(get("hive-identity")).acct, theme: get("hive-theme"), friendsHere: Object.keys((JSON.parse(get("hive-social")) || { p: {} }).p).length,
    friendsInAccount: social ? Object.keys(social.p).length : 0, keywordsHere: T.prefs.keywords.length, keywordsInAccount: settings.prefs.keywords.length,
    status: T.prefs.status, aiKey: !!get("hive-ai"), draft: !!get("hive-draft-zz"), name: get("hive-name"),
  };
}, PRE);
await browser.close();
const want = { identity: "carolx", theme: "forest", friendsHere: 0, friendsInAccount: 0, keywordsHere: 0, keywordsInAccount: 0, status: "online", aiKey: false, draft: false, name: "carolx" };
let bad = 0;
for (const [k, v] of Object.entries(want)) { const ok = got[k] === v; if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${k}: ${got[k]}${ok ? "" : ` (should be ${v})`}`); }
const errs = realErrors(errors);
if (errs.length) { bad++; console.log("page errors:", errs); }
process.exitCode = bad ? 1 : 0;
