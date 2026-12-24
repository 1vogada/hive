// who can open and read a channel, and what its pages do with that. What changes a right is checked in the app of the one who
// gets in and in the app of the one who must not
const D = 'chan("design").id', SAVE = "#dlgChannel .save-bar button.primary", PAGE = "#dlgChannel .us-content";
const perms = (who, a, d) => `await sendGov(s, { k: "channel-perms", id: ${D}, t: "${who === "everyone" || who.startsWith("rid(") ? "r" : "m"}", tid: ${who === "everyone" ? '"everyone"' : who}, a: ${a}, d: ${d} });`;
const SHUT = perms("everyone", 0, "P.VIEW_CHANNEL"), page = (t, who, tab, sub = "") => t.ev(who, `await openServer(s.id, ${D}); openChannelSettings(s, ${D}, "${tab}", ${sub || '""'})`);
const sees = (t, who, yes) => t.until(who, `return canSee(s, ${D}) === ${yes}`, 2500); // true: so it is, in that person's own app
const still = async (t, who, yes) => { await t.wait(400); return (await t.ev(who, `return canSee(s, ${D})`)) === yes; };
// a role that may do only that, for one person
const boss = (t, who = "Bob", what = "P.MANAGE_CHANNELS") => t.ev("alice", `await sendGov(s, { k: "role", rid: "bossrole0001", name: "Boss", perms: ${what}, pv: 1, pn: 1, color: "#aa2266" }); await sendGov(s, { k: "member-roles", uid: uid("${who}"), roles: ["bossrole0001"] })`);
const tri = (t, who, line, v) => t.p[who].locator(`${PAGE} .fm-row.tri`).filter({ hasText: line }).locator(`label[data-v="${v}"]`).click();
const flip = (t, who, row) => t.p[who].locator(`${PAGE} .fm-row.sw`).filter({ hasText: row }).locator(".sw-box, .switch, input").first().click({ force: true });
const pick = async (t, who, row, words) => { await t.p[who].locator(`${PAGE} .fm-row`).filter({ hasText: row }).locator(".fm-chip-add").last().click(); await t.p[who].locator(".mn-pick [role=option]").filter({ hasText: words }).first().click(); await t.p[who].keyboard.press("Escape"); await t.wait(80); };
const meant = (t, re) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); }; // (an error the case itself made)
const asked = async (t, who) => (await t.text(who, "#dlgConfirm[open]")).join(" ");
// someone without internet for a while: off(true / false), write into the box, what stands under the messages that wait or failed, and what the others have
const away = (t, who) => ({ off: (on) => t.ev(who, on ? 'store.set("hive-offline-demo", "1"); return 0' : 'store.del("hive-offline-demo"); obFlush(s); return 0'),
  write: async (words) => { await t.p[who].locator("#text").fill(words); await t.p[who].keyboard.press("Enter"); await t.wait(150); },
  waits: (re) => t.until(who, `const l = [...document.querySelectorAll("#log .local-status")].map((e) => e.innerText.replace(/\\s+/g, " ").trim()).join(" | "); return ${re}.test(l) && l`, 4000),
  here: () => t.ev("alice", 'return boxFor(s, chan("general").id).rows.filter((m) => m.n === "Bob" && m.v).map((m) => m.t).join()') });
// asking to join a protected server of Alice's: a link, somebody who opens it, how many requests wait, who is in, and her page Invites
const joins = (t) => ({ link: () => t.ev("alice", "return createInvite(s, 3600, 5)"), ask: (who, l) => t.ev(who, `for (const d of document.querySelectorAll("dialog[open]")) d.close(); joinInvite(inviteFrom(${JSON.stringify(l)})).catch(console.error)`),
  waiting: (n) => t.until("alice", `return openJoins(s).length === ${n}`, 6000), isIn: (who) => t.ev(who, `return S.servers.has(${JSON.stringify(t.srv)})`), invites: () => t.ev("alice", 'openServerSettings(s, "invites")') });
// n links that end in ms from now, all at once; how many links work, as the database sees it
const many = (t, n, ms) => t.ev("alice", `const r32 = () => crypto.getRandomValues(new Uint8Array(32)), rows = await Promise.all(Array.from({ length: ${n} }, () => sendMeta(s, { k: "invite", id: hex(r32()), i: b64u(r32()), g: b64u(r32()), exp: Math.round(nowSrv() + ${ms}), max: null }))); return rows.length`, 60000);
const openLinks = (t) => t.ev("alice", "const now = +new Date(); return Object.values(demoDb().invites).filter((i) => i.server === s.pid && !i.revoked && (!i.expires_at || i.expires_at > now)).length"); // (some cases change Date.now)
const GEN = 'chan("general").id';
// Bob, new in a protected server of Alice's: her Hive lets people in, and hands no channel key over until key()
const newcomer = async (t) => {
  await t.server({ protect: true, people: [] });
  const link = await t.ev("alice", "s.ckBusy = true; return createInvite(s, 3600, 5)");
  await t.ev("alice", `sendOptimistic(s, { chId: ${GEN} }, { k: "msg", t: "written before" }); return 0`);
  await t.ev("bob", `joinInvite(inviteFrom(${JSON.stringify(link)})).catch(console.error); return 0`);
  await t.until("bob", `const v = S.servers.get(${JSON.stringify(t.srv)}); return !!(v && v.g && v.current && hasKey(v, v.g.epoch))`, 20000);
  await t.ev("bob", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); if (S.current !== s.id) await openServer(s.id); return 0`);
  return { log: async (who) => (await t.text(who, "#log")).join(" "), write: async (words) => { await t.p.bob.locator("#text").fill(words); await t.p.bob.keyboard.press("Enter"); },
    key: () => t.ev("alice", "s.ckBusy = false; s.ckTry = new Map(); await ckTick(s); return 0") };
};
// in with the server's current key and in the member list; out of it
const inAndOut = (t, who, id = JSON.stringify(t.srv)) => ({ in: () => t.until(who, `const v = S.servers.get(${id}); return !!v && !!v.g && !locked(v) && inRoster(v)`), out: () => t.until(who, `return !S.servers.has(${id})`) });

export const cases = {
  "Clear all on a private channel's Everyone": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", SHUT);
    t.ok("to begin with Bob can't open it", await sees(t, "bob", false));
    await page(t, "alice", "perms", '"r:everyone"');
    await t.click("alice", "#dlgChannel .us-head-b button", "Clear all");
    t.ok("the click alone opens it to nobody", await still(t, "bob", false));
    await t.click("alice", SAVE);
    await t.wait(150);
    const says = await asked(t, "alice");
    t.ok("Save asks first, and says who will read back", /Open #design to everyone\?/.test(says) && /Everyone will be able to read back/.test(says) && /Bob/.test(says), says);
    await t.click("alice", "#dlgConfirmCancel");
    t.ok("Cancel: Bob still can't open it", await still(t, "bob", false));
    await t.click("alice", SAVE);
    await t.click("alice", "#dlgConfirmOk");
    t.ok("Yes: now he can", await sees(t, "bob", true));
  },
  "Enter twice on Save": async (t) => {
    await t.server({ people: ["bob"] });
    await page(t, "alice", "perms", '"r:everyone"');
    await tri(t, "alice", "View channel", -1);
    await t.p.alice.locator(SAVE).waitFor(); // (it comes with the first change, and can't have the focus in its very first moment)
    await t.p.alice.locator(SAVE).focus();
    await t.p.alice.keyboard.press("Enter");
    t.ok("Saved: Bob can't open it any more", await sees(t, "bob", false));
    await t.wait(250);
    await t.p.alice.keyboard.press("Enter");
    t.ok("Enter once more: it stays private", await still(t, "bob", false));
  },
  "Access in a server where nobody sees channels": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `const e = s.g.roles.get("everyone"); await sendGov(s, { k: "role", rid: "everyone", name: "@everyone", perms: e.perms & ~P.VIEW_CHANNEL, pv: 1, pn: 1 }); ${perms("everyone", "P.VIEW_CHANNEL", 0)}`);
    t.ok("the channel lets everyone in: Bob can open it", await sees(t, "bob", true));
    await page(t, "alice", "access");
    const now = await t.text("alice", `${PAGE} .fm-row.sw`);
    t.ok("Access says so", /Everyone in the server can open it/.test(now.join()) && !(await t.p.alice.locator(`${PAGE} .fm-row.sw input`).first().isChecked()), now);
    await flip(t, "alice", "Private channel");
    await t.click("alice", SAVE);
    t.ok("Private on: he can't", await sees(t, "bob", false));
    await t.wait(200);
    await flip(t, "alice", "Private channel");
    await t.click("alice", SAVE);
    t.ok("Private off asks first", /Open #design to everyone\?/.test((await t.wait(150), await asked(t, "alice"))));
    await t.click("alice", "#dlgConfirmOk");
    t.ok("and lets him in again", await sees(t, "bob", true));
  },
  "a server where a role lets people see the channels": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", `const e = s.g.roles.get("everyone"); await sendGov(s, { k: "role", rid: "everyone", name: "@everyone", perms: e.perms & ~P.VIEW_CHANNEL, pv: 1, pn: 1 }); await sendGov(s, { k: "role", rid: rid("Artist"), name: "Artist", perms: P.VIEW_CHANNEL, pv: 1, pn: 1, color: "#e91e63" })`);
    t.ok("Bob, an Artist, can open the channel, Carol can't", (await sees(t, "carol", false)) && (await still(t, "bob", true)));
    t.ev("alice", "addChannelFlow(s)").catch(() => {});
    await t.p.alice.locator("#dlgNewChannel").waitFor();
    t.ok("New channel says who will open it", /Only people with a role that sees every channel can open it: Artist\./.test((await t.text("alice", "#dlgNewChannel")).join()), await t.text("alice", "#dlgNewChannel .fm-row.sw"));
    await t.ev("alice", 'document.querySelector("#dlgNewChannel").close()');
    await page(t, "alice", "access");
    const words = async () => (await t.text("alice", PAGE)).join();
    t.ok("Access names the role that opens it, though nobody let it in here", /Only some can open it: who you let in, and whoever has a role that sees every channel\./.test(await words()) && /Artist \| Sees every channel, so this one too/.test(await words()), await words());
    await t.p.alice.locator(`${PAGE} .fm-row`).filter({ hasText: "Sees every channel" }).locator("button").last().click();
    await t.wait(100);
    t.ok("taken out: only who is let in", /Only people you let in can open it\./.test(await words()) && !/Sees every channel/.test(await words()), await words());
    await t.click("alice", SAVE);
    t.ok("saved: Bob can't open it any more", await sees(t, "bob", false));
    t.ok("nor can Carol", await still(t, "carol", false));
  },
  "Keep out": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", `${SHUT} ${perms('rid("Artist")', "P.VIEW_CHANNEL", 0)} ${perms('rid("Moderator")', 0, "P.VIEW_CHANNEL")} ${perms('uid("Carol")', "P.VIEW_CHANNEL", 0)}`);
    t.ok("one role of Bob's is denied, another lets him in: he can open it", await sees(t, "bob", true));
    await page(t, "alice", "access");
    const row = (await t.text("alice", `${PAGE} .fm-sub .fm-row, ${PAGE} .fm-row`)).filter((x) => /Unless another role lets them in/.test(x));
    t.ok("the denied role stands there with what that means", row.some((x) => /^Moderator/.test(x)), row);
    await t.p.alice.locator(`${PAGE} .fm-row`).filter({ hasText: "Can't open it, also when a role of theirs could." }).locator(".fm-chip-add").last().click();
    const offers = await t.text("alice", ".mn-pick [role=option]");
    t.ok("it offers people, and no role", offers.some((x) => /Bob/.test(x)) && !offers.some((x) => /^(Artist|Moderator)/.test(x)), offers);
    await t.p.alice.locator(".mn-pick [role=option]").filter({ hasText: "Bob" }).first().click();
    await t.p.alice.keyboard.press("Escape");
    await t.click("alice", SAVE);
    t.ok("kept out himself, Bob can't open it, whatever his roles may", await sees(t, "bob", false));
    t.ok("Carol, let in by name, still can", await still(t, "carol", true));
  },
  "Access while another manager lets people in and out": async (t) => {
    await t.server();
    await boss(t);
    await t.ev("alice", `${SHUT} ${perms('uid("Bob")', "P.VIEW_CHANNEL", 0)} ${perms('uid("Carol")', "P.VIEW_CHANNEL", 0)}`);
    t.ok("Carol is in, Dave is not", (await sees(t, "carol", true)) && (await sees(t, "dave", false)));
    await page(t, "alice", "access");
    await pick(t, "alice", "Besides the owner and administrators", "Artist");
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D})`);
    await t.ev("bob", `${perms('uid("Dave")', "P.VIEW_CHANNEL", 0)} ${perms('uid("Carol")', 0, 0)}`);
    await t.until("alice", `return canSee(s, ${D}, uid("Dave")) && !canSee(s, ${D}, uid("Carol"))`);
    await t.click("alice", SAVE);
    t.ok("Alice's own change is saved", await t.until("alice", `return !!((chanOf(s.g, ${D}).ow.r.get(rid("Artist")) || [0])[0] & P.VIEW_CHANNEL)`, 2500));
    t.ok("Dave, whom Bob let in meanwhile, is still in", await still(t, "dave", true));
    t.ok("Carol, whom he took out, is still out", await still(t, "carol", false));
  },
  "words typed on Overview, and a click on a row under them": async (t) => {
    await t.server({ people: [] });
    await page(t, "alice", "overview");
    await t.p.alice.locator(`${PAGE} .fm-field, ${PAGE} label`).filter({ hasText: "Topic" }).locator("input").first().fill("Sketches of the week");
    await t.click("alice", `${PAGE} .fm-row`, "Who can open it");
    await t.wait(150);
    const at = await t.ev("alice", `return { tab: CS.tab, there: [...document.querySelectorAll("#dlgChannel input")].some((i) => i.value === "Sketches of the week") }`);
    t.ok("the page stays, with what was typed", at.tab === "overview" && at.there, at);
    await t.click("alice", SAVE);
    t.ok("and it can still be saved", await t.until("alice", `return s.channels.get(${D}).topic === "Sketches of the week"`, 2500));
    await t.wait(150);
    await t.click("alice", `${PAGE} .fm-row`, "Who can open it");
    t.ok("then the row goes where it says", (await t.until("alice", 'return CS.tab === "access"', 1500)) === true);
  },
  "a manager who takes View channel away from everyone": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await boss(t);
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D})`);
    await page(t, "bob", "perms", '"r:everyone"');
    await tri(t, "bob", "View channel", -1);
    await t.wait(100);
    t.ok("the page says that he stays in", /You stay on the list/.test((await t.text("bob", PAGE)).join()));
    await t.click("bob", SAVE);
    t.ok("Carol can't open it any more", await sees(t, "carol", false));
    t.ok("Bob, who did it, still can, and can change it back", (await still(t, "bob", true)) && (await t.ev("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D})`)) === true);
  },
  "a manager, and something set for everyone that he isn't allowed himself": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await boss(t);
    await t.ev("alice", perms("everyone", 0, "P.MANAGE_THREADS"));
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D}) && !!chanOf(s.g, ${D}).ow.r.get("everyone")`);
    await page(t, "bob", "access");
    const priv = t.p.bob.locator(`${PAGE} .fm-row.sw`).filter({ hasText: "Private channel" }).first();
    t.ok("Access: he can't make it private, and reads why", (await priv.locator("input").isDisabled()) && /Something is set for everyone in Permissions that your own roles don't allow/.test(await priv.evaluate((r) => r.innerText + [...r.querySelectorAll("[title]")].map((x) => x.title).join() + r.title)), await priv.innerText());
    await page(t, "bob", "perms", '"r:everyone"');
    const lines = () => t.p.bob.locator(`${PAGE} .fm-row.tri input:not(:disabled)`).count();
    t.ok("Permissions: no single line either, and it says what he can do", !(await lines()) && /Something is set here that your own roles don't allow.*Clear all first/.test((await t.text("bob", PAGE)).join()), await lines());
    await t.click("bob", "#dlgChannel .us-head-b button", "Clear all");
    await t.until("bob", `return !!document.querySelector("${PAGE} .fm-row.tri input:not(:disabled)")`);
    await tri(t, "bob", "View channel", -1);
    t.ok("until he saves nothing changes", await still(t, "carol", true));
    await t.click("bob", SAVE);
    t.ok("cleared, and View channel denied: Carol can't open it any more", await sees(t, "carol", false));
    t.ok("Bob still can", await still(t, "bob", true));
  },
  "a manager who may not write himself": async (t) => {
    await t.server({ people: ["bob"] });
    await boss(t);
    await t.ev("alice", 'const e = s.g.roles.get("everyone"); await sendGov(s, { k: "role", rid: "everyone", name: "@everyone", perms: e.perms & ~P.SEND, pv: 1, pn: 1 })');
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D}) && !iCan(s, P.SEND, ${D})`);
    await page(t, "bob", "perms");
    const says = (await t.text("bob", PAGE)).join();
    t.ok("Read only is no switch for him, and says why", !(await t.p.bob.locator(`${PAGE} .fm-row.sw`).count()) && /You aren't allowed to send messages in this server yourself, so you can't set this/.test(says), says);
    await page(t, "bob", "perms", '"r:everyone"');
    const row = t.p.bob.locator(`${PAGE} .fm-row.tri`).filter({ hasText: "Send messages" });
    t.ok("nor is the line on Everyone's page", (await row.locator("input:not(:disabled)").count()) === 0 && /Your own roles don't allow this/.test(await row.innerText()), await row.innerText());
  },
  "two people change different lines of one role": async (t) => {
    await t.server({ people: ["bob"] });
    await boss(t);
    await t.ev("alice", 'await sendGov(s, { k: "role-order", ids: ["bossrole0001", rid("Moderator"), rid("Artist")] })');
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D}) && s.g.roleOrder[0] === "bossrole0001"`);
    await page(t, "alice", "perms", '"r:" + rid("Artist")');
    await tri(t, "alice", "Attach files", -1);
    await t.ev("bob", perms('rid("Artist")', 0, "P.REACT"));
    await t.until("alice", `return !!((chanOf(s.g, ${D}).ow.r.get(rid("Artist")) || [0, 0])[1] & P.REACT)`);
    await t.wait(100);
    await t.click("alice", SAVE);
    const now = 'const [a, d] = (chanOf(s.g, ' + D + ').ow.r.get(rid("Artist")) || [0, 0]);';
    t.ok("both stay", (await t.until("bob", `${now} return !a && d === (P.REACT | P.ATTACH)`, 2500)) === true, await t.ev("bob", `${now} return [a, d]`));
  },
  "a manager who can't be put on the list": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await boss(t);
    await t.ev("alice", perms('uid("Bob")', "P.MANAGE_MESSAGES", 0));
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D}) && chanOf(s.g, ${D}).ow.m.has(s.me)`);
    await page(t, "bob", "access");
    await flip(t, "bob", "Private channel");
    await t.wait(150);
    t.ok("Private stays off, and he reads why", !(await t.p.bob.locator(`${PAGE} .fm-row.sw input`).first().isChecked()) && /You couldn't open it any more yourself: something is set for you in Permissions/.test((await t.text("bob", "#toasts, #toast, .toast")).join()), await t.text("bob", "#toasts, #toast, .toast"));
    t.ok("with nothing to save", !(await t.p.bob.locator(SAVE).isVisible()));
    await page(t, "bob", "perms", '"r:everyone"');
    await tri(t, "bob", "View channel", -1);
    await t.wait(150);
    t.ok("nor does Permissions let him shut himself out", !(await t.p.bob.locator(SAVE).isVisible()) && (await still(t, "carol", true)) && (await still(t, "bob", true)));
  },
  "what the pages say when someone is kept out of an open channel": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const glance = async () => { await page(t, "alice", "overview"); return (await t.text("alice", `${PAGE} .fm-row`)).filter((x) => /^Who can/.test(x)).join(" | "); };
    t.ok("nobody is yet", /Who can open it \| Everyone \| Who can write \| Everyone$/.test(await glance()), await glance());
    await t.ev("alice", `${perms('rid("Artist")', 0, "P.VIEW_CHANNEL")} ${perms('uid("Carol")', 0, "P.SEND")} return 0`); await sees(t, "bob", false); // (Bob is an Artist)
    t.ok("a role that can't open it, and a person who can't write: Overview", /Who can open it \| Everyone except one person \| Who can write \| Only some$/.test(await glance()), await glance());
    await page(t, "alice", "access"); const line = (await t.text("alice", `${PAGE} .fm-row.sw`)).join(" | ");
    t.ok("Access", /Everyone in the server can open it, except who is kept out\./.test(line), line);
    await t.ev("alice", `closeChannelSettings(); openChanInfo(); return 0`); await t.wait(150); const info = (await t.text("alice", "#mfPanel")).join(" | ");
    t.ok("and Channel info", /Who can open it \| Everyone except one person/.test(info), info);
  },
  "someone who is kept out of an open channel, let in again": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", perms('uid("Bob")', 0, "P.VIEW_CHANNEL"));
    t.ok("to begin with Bob can't open it, Carol can", (await sees(t, "bob", false)) && (await still(t, "carol", true)));
    await page(t, "alice", "access");
    await t.p.alice.locator(`${PAGE} .fm-row`).filter({ hasText: "Can't open it, also when a role of theirs could." }).locator(".fm-chip-x").first().click();
    await t.click("alice", SAVE);
    await t.wait(150);
    t.ok("Save asks, by name", /Let Bob into #design\?.*Bob will be able to read back/.test(await asked(t, "alice")), await asked(t, "alice"));
    await t.click("alice", "#dlgConfirmCancel");
    t.ok("Cancel: he stays out", await still(t, "bob", false));
    await t.click("alice", SAVE);
    await t.click("alice", "#dlgConfirmOk");
    t.ok("Yes: he is in", await sees(t, "bob", true));
  },
  "someone gets the role while the question about it is open": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", SHUT);
    t.ok("nobody is in", (await sees(t, "bob", false)) && (await sees(t, "carol", false)));
    await page(t, "alice", "access");
    await pick(t, "alice", "Besides the owner and administrators", "Artist");
    await t.click("alice", SAVE);
    await t.wait(150);
    t.ok("the question is about Bob, the only Artist", /Let Bob into #design\?/.test(await asked(t, "alice")), await asked(t, "alice"));
    await t.ev("alice", 'await sendGov(s, { k: "member-roles", uid: uid("Carol"), roles: [rid("Artist")] })'); // (by another manager, or on another device)
    await t.click("alice", "#dlgConfirmOk");
    await t.wait(250);
    t.ok("Carol is an Artist by now: it asks about her too", /Let 2 more people into #design\?.*Carol/.test(await asked(t, "alice")), await asked(t, "alice"));
    t.ok("and until then neither is in", (await still(t, "bob", false)) && (await still(t, "carol", false)));
    await t.click("alice", "#dlgConfirmOk");
    t.ok("Yes: both are", (await sees(t, "bob", true)) && (await sees(t, "carol", true)));
  },
  "Who still writes: someone put in and taken out again": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", perms("everyone", 0, "P.SEND"));
    await page(t, "alice", "perms");
    await t.click("alice", `${PAGE} .fm-chip-add`);
    const opt = t.p.alice.locator(".mn-pick [role=option]").filter({ hasText: "Artist" }).first(), writes = `return !!(permsIn(s.g, s.me, ${D}) & P.SEND)`;
    await opt.click();
    t.ok("put in: Bob, an Artist, writes", (await t.until("bob", writes, 2500)) === true);
    await opt.click();
    t.ok("clicked again with the list still open: he doesn't", (await t.until("bob", `return !(permsIn(s.g, s.me, ${D}) & P.SEND)`, 2500)) === true);
    await opt.click();
    t.ok("and once more: he does", (await t.until("bob", writes, 2500)) === true);
  },
  "a role that is deleted while it is chosen": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await page(t, "alice", "access");
    await flip(t, "alice", "Private channel");
    await pick(t, "alice", "Besides the owner and administrators", "Artist");
    await pick(t, "alice", "Besides the owner and administrators", "Carol");
    await t.ev("alice", 'await sendGov(s, { k: "role-delete", rid: rid("Artist") })');
    await t.wait(150);
    await t.click("alice", SAVE);
    t.ok("Access saves the rest: Carol is in", (await sees(t, "bob", false)) && (await still(t, "carol", true)), await t.text("alice", "#dlgChannel .save-bar"));
  },
  "a lowest role that is deleted while it is chosen": async (t) => {
    await t.server({ people: ["bob"] });
    await page(t, "alice", "access");
    await t.click("alice", `${PAGE} summary`, "Limit it further");
    await t.p.alice.locator(`${PAGE} .fm-row`).filter({ hasText: "Lowest role" }).locator(".fm-choose").click();
    await t.p.alice.locator(".mn-pick [role=option]").filter({ hasText: "Artist" }).first().click();
    await t.ev("alice", 'await sendGov(s, { k: "role-delete", rid: rid("Artist") })');
    await t.wait(150);
    await t.click("alice", SAVE);
    await t.wait(400);
    const bar = (await t.text("alice", "#dlgChannel .save-bar")).join();
    t.ok("Save says it in words", /Not saved/.test(bar) && /deleted/.test(bar) && !/bad /.test(bar), bar);
    t.ok("and nothing was half saved", await still(t, "bob", true));
  },
  "Private switched on and off again": async (t) => {
    await t.server({ people: ["bob"] });
    await boss(t);
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D})`);
    await page(t, "bob", "access");
    await flip(t, "bob", "Private channel");
    const bar = (await t.until("bob", `const b = document.querySelector("#dlgChannel .save-bar"); return !!b && b.getClientRects().length > 0`, 3000)) === true, who = (await t.text("bob", `${PAGE} .fm-chip`)).join();
    t.ok("on: there is something to save", bar && /You|Bob/.test(who), [bar, who]);
    await flip(t, "bob", "Private channel");
    await t.wait(300);
    t.ok("off again: there isn't", !(await t.p.bob.locator("#dlgChannel .save-bar").isVisible()), await t.text("bob", "#dlgChannel .save-bar"));
  },
  "a copy of a private channel, made by someone who may not set everything": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await boss(t);
    await t.ev("alice", `${perms("everyone", 0, "P.VIEW_CHANNEL | P.MANAGE_THREADS")} ${perms('uid("Bob")', "P.VIEW_CHANNEL", 0)}`);
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D})`);
    t.ev("bob", `return cloneChannelFlow(s, ${D})`).catch(() => {});
    await t.click("bob", "dialog[open] button.primary", "Clone");
    const made = await t.until("bob", 'const c = chan("design-copy"); return !!(c && S.servers.get(s.id).current === c.id)', 4000);
    t.ok("it is made", made === true);
    await t.until("carol", 'return !!chan("design-copy")');
    await t.wait(200);
    t.ok("Carol can't open the copy either", (await t.ev("carol", 'return canSee(s, chan("design-copy").id)')) === false);
    t.ok("Bob can", (await t.ev("bob", 'return canSee(s, chan("design-copy").id)')) === true);
  },
  "a copy that isn't as private as the channel": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await boss(t);
    await t.ev("alice", `await sendGov(s, { k: "role-order", ids: [rid("Moderator"), "bossrole0001", rid("Artist")] }); await sendGov(s, { k: "member-roles", uid: uid("Carol"), roles: [rid("Moderator")] }); ${perms('uid("Carol")', 0, "P.VIEW_CHANNEL")}`);
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D}) && !canSee(s, ${D}, uid("Carol"))`);
    t.ev("bob", `return cloneChannelFlow(s, ${D})`).catch(() => {});
    await t.click("bob", "dialog[open] button.primary", "Clone");
    await t.until("bob", 'return !!chan("design-copy") && !document.querySelector("dialog[open]")', 4000);
    const says = (await t.text("bob", "#toast")).join();
    t.ok("Bob may not keep Carol out, who is above him, and reads that", /#design-copy made, but Carol can open it, and can't open #design/.test(says), says);
    await t.wait(300);
    t.ok("(she can)", (await t.ev("carol", 'return canSee(s, chan("design-copy").id)')) === true);
  },
  // who may speak on a stage was sent along as a setting: refused, and all the others with it
  "a copy of a stage with speakers, and of a channel whose lowest role was deleted": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", `const id = rand(12); await sendGov(s, { k: "channel", id, name: "talks", type: "stage" }); await sendGov(s, { k: "channel-settings", id, slow: 30, minRole: rid("Moderator") }); await sendGov(s, { k: "channel-settings", id, spk: { uid: uid("Bob"), on: true } });
      await sendGov(s, { k: "channel-settings", id: ${D}, minRole: rid("Artist") }); await sendGov(s, { k: "role-delete", rid: rid("Artist") }); cloneChannelFlow(s, id); return 0`);
    await t.click("alice", "dialog[open] button.primary", "Clone"); await t.until("alice", 'return !!chan("talks-copy") && !document.querySelector("dialog[open]")');
    const is = await t.ev("alice", 'const id = chan("talks-copy").id, c = chanOf(s.g, id); return [canSee(s, id, uid("Carol")), canSee(s, id, uid("Bob")), c.slow, (c.spk || []).length]'), says = (await t.text("alice", "#toast")).join();
    t.ok("the stage's copy: for moderators only, with its slowmode, and nobody may speak yet", is.join() === "false,true,30,0" && says === "#talks-copy made", [is, says]);
    await t.ev("alice", "createFlow(s); return 0"); await t.click("alice", "#dlgNewServer button.primary"); await t.until("alice", 'return !!document.querySelector("#dlgInvite")');
    const made = await t.ev("alice", 'const v = cur(), p = (n) => { const c = [...v.channels.values()].find((x) => x.name === n), x = chanOf(v.g, c.id); return [n, chanPrivate(v.g, c.id) ? "private" : "open", x.slow].join(" "); }; return [v.id !== s.id, p("talks"), p("design"), p("general")].join()');
    t.ok("the server's copy: both are as private as they were", made === "true,talks private 30,design private 0,general open 0", made);
  },
  "a copy that stops halfway": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `${SHUT} await sendGov(s, { k: "channel-settings", id: ${D}, slow: 30 })`);
    t.ok("Bob can't open the channel", await sees(t, "bob", false));
    await t.ev("alice", `const real = sendGov; let n = 0; sendGov = (s, m) => (m.k === "channel-perms" && !n++ ? Promise.reject(new TypeError("Failed to fetch")) : real(s, m))`);
    t.ev("alice", `return cloneChannelFlow(s, ${D})`).catch(() => {});
    await t.click("alice", "dialog[open] button.primary", "Clone");
    await t.until("alice", 'return /is made/.test(document.querySelector("dialog[open]").innerText)', 3000);
    const says = (await t.text("alice", "dialog[open]")).join();
    t.ok("the window says what the copy is so far", /#design-copy is made, but everyone can open it so far: couldn't reach the server/.test(says), says);
    await t.click("alice", "dialog[open] button.primary", "Clone");
    await t.until("alice", 'return !document.querySelector("dialog[open]")', 4000);
    t.ok("another press makes the rest: Bob can't open it, and slowmode is there", (await t.until("bob", 'const c = chan("design-copy"); return !!c && !canSee(s, c.id) && (chanOf(s.g, c.id) || {}).slow === 30', 3000)) === true);
    meant(t, /Failed to fetch|is made, but everyone/);
  },
  "an emptied channel name": async (t) => {
    await t.server({ people: [] });
    await page(t, "alice", "overview");
    await t.p.alice.locator(`${PAGE} .fm-field`).filter({ hasText: "Small letters and numbers" }).locator("input:not([type=hidden])").first().fill("  ");
    await t.click("alice", SAVE);
    await t.wait(250);
    const says = (await t.text("alice", PAGE)).join();
    t.ok("isn't saved, and the field says why", (await t.ev("alice", 'return !!chan("design") && !chan("channel")')) && /Give it a name/.test(says), says.slice(0, 200));
  },
  "a name that looks the same as another channel's": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), fake = "а\u200bnnоuncеments", like = (x) => `It looks the same as #${x}, which is there already.`; // (Cyrillic а, о and е)
    await t.ev("alice", `for (const name of ["announcements", "новини", "общи", "news", "сор", "list"]) await sendGov(s, { k: "channel", id: rand(12), name }); return 0`);
    await t.ev("alice", `addChannelFlow(s).catch(console.error); return 0`); const box = p.locator("#dlgNewChannel .fm-field input").first(), says = async (x) => { await box.fill(x); await t.wait(60); return (await t.text("alice", "#dlgNewChannel .fm-field .fm-hint"))[0] || ""; };
    t.ok("the window for a new channel says so", (await says(fake)) === like("announcements"), await says(fake));
    t.ok("whatever it is written with", (await says("Аnnouncements")) === like("announcements") && (await says("αnnουncements")) === like("announcements") && (await says("cop")) === like("сор"), [await says("Аnnouncements"), await says("αnnουncements"), await says("cop")]);
    for (const x of ["обща", "нови", "новина", "new", "1ist", "iist", "|ist", "copy", "announcement"]) t.ok(`not of ${x}`, !/looks the same/.test(await says(x)), await says(x));
    t.ok("one with the very same name is said as before", /^There is a #news already/.test(await says("News")), await says("News"));
    const twice = await t.ev("alice", `const out = []; for (const [a, z] of [[0x61, 0x250], [0x370, 0x400], [0x400, 0x530]]) { const had = new Map(); for (let c = a; c < z; c++) { const x = String.fromCodePoint(c); if (channelSlug(x, "") !== x) continue; const k = lookOf(x); if (had.has(k)) out.push(had.get(k) + x); had.set(k, x); } } return out.join()`);
    t.ok("no two letters of one alphabet are taken for the same", twice === "", twice);
    await says("plans-2"); await p.keyboard.press("Enter"); await t.until("alice", `return !!chan("plans-2") && !document.querySelector("dialog[open]")`);
    await t.ev("alice", `renameChannel(s, chan("plans-2").id).catch(console.error); return 0`); await p.locator("dialog[open] .fm-field input").fill(fake); await t.wait(60); t.ok("Rename says it", (await t.text("alice", "dialog[open] .fm-field .fm-hint")).join() === like("announcements"), await t.text("alice", "dialog[open] .fm-field .fm-hint"));
    await p.keyboard.press("Enter"); await t.until("alice", `return !document.querySelector("dialog[open]")`); await t.ev("alice", `openChannelSettings(s, [...s.channels.values()].at(-1).id, "overview"); return 0`); await t.wait(200);
    t.ok("and the channel's Overview, for as long as it is so", (await t.text("alice", `${PAGE} .fm-field .fm-hint`))[0] === like("announcements"), await t.text("alice", `${PAGE} .fm-field .fm-hint`));
  },
  "Announcements, then Forum": async (t) => {
    await t.server({ people: ["bob"] });
    await page(t, "alice", "options");
    const card = (words) => t.p.alice.locator(`${PAGE} .fm-opt`).filter({ hasText: words }).first().click(), post = `return !!(permsIn(s.g, s.me, ${D}) & P.SEND)`;
    await card("Announcements");
    t.ok("Bob only reads", (await t.until("bob", `return !(permsIn(s.g, s.me, ${D}) & P.SEND)`, 2500)) === true);
    await t.wait(150);
    await card("Forum");
    t.ok("in a forum he writes again", (await t.until("bob", `return chanOf(s.g, ${D}).type === "forum" && !!(permsIn(s.g, s.me, ${D}) & P.SEND)`, 2500)) === true, await t.ev("bob", post));
  },
  "a forum's tags, changed by two people at once": async (t) => {
    await t.server({ people: ["bob"] });
    await boss(t);
    await t.ev("alice", `await sendGov(s, { k: "channel-settings", id: ${D}, type: "forum", tags: [{ id: "aaaaaaaa", n: "Bug", e: null }, { id: "bbbbbbbb", n: "Idea", e: null }] })`);
    await page(t, "alice", "options");
    const box = t.p.alice.locator(".ch-tags input[type=text], .ch-tags input:not([type=hidden])");
    await box.nth(0).fill("Fault");
    await t.until("bob", `return iCan(s, P.MANAGE_CHANNELS, ${D})`);
    await t.ev("bob", `await sendGov(s, { k: "channel-settings", id: ${D}, tags: [{ id: "aaaaaaaa", n: "Bug", e: null }, { id: "cccccccc", n: "Question", e: null }] })`);
    await t.until("alice", `return chanOf(s.g, ${D}).tags.some((x) => x.n === "Question")`);
    await t.click("alice", SAVE);
    const now = await t.until("alice", `const l = chanOf(s.g, ${D}).tags.map((x) => x.n); return l.includes("Fault") && l.join()`, 2500);
    t.ok("both changes are there, and what Bob took away stays away", now === "Fault,Question", now || (await t.ev("alice", `return chanOf(s.g, ${D}).tags`)));
  },
  "a new forum post": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "channel-settings", id: ${D}, type: "forum" }); await openServer(s.id, ${D}); newPostDialog(s, s.channels.get(${D}))`);
    await t.p.alice.locator("#dlgNewPost input:not([type=hidden]), #dlgPost input:not([type=hidden]), dialog[open] input[type=text]").first().fill("Which colours?");
    await t.p.alice.locator("dialog[open] textarea, dialog[open] [contenteditable]").first().fill("For the poster.");
    // every word that the button shows, while it is sent
    await t.ev("alice", 'const b = [...document.querySelectorAll("dialog[open] button.primary")].pop(); window.__said = []; new MutationObserver(() => window.__said.push(b.innerText)).observe(b, { childList: true, subtree: true, characterData: true, attributes: true })');
    await t.p.alice.locator("dialog[open] button.primary").last().click();
    t.ok("it opens", (await t.until("alice", 'return !!(s.thr && [...s.thr.byId.values()].some((x) => x.name === "Which colours?")) && !document.querySelector("dialog[open]")', 5000)) === true);
    const said = await t.ev("alice", "return window.__said");
    t.ok("and the button never shows its id", !said.some((x) => /[A-Za-z0-9_-]{16}/.test(x)), [...new Set(said)]);
  },
  "a new post with a link while the panic button is on": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await sendGov(s, { k: "channel-settings", id: ${D}, type: "forum" }); await sendGov(s, { k: "server-setting", key: "panic", value: "on" }); return 0`); await t.until("bob", "return !!s.g.panic");
    await t.ev("bob", `await openServer(s.id, ${D}); newPostDialog(s, s.channels.get(${D})); return 0`);
    await t.p.bob.locator("#dlgNewPost input[type=text]").first().fill("A find"); await t.p.bob.locator("#dlgNewPost textarea").first().fill("Look: https://example.com/x");
    const posts = (who) => t.ev(who, `return [...(s.thr ? s.thr.byId.values() : [])].map((x) => x.name + ": " + ((x.box && boxFor(s, x.chId).byId.get(x.ref)) || {}).t).join()`);
    await t.click("bob", "#dlgNewPostOk"); await t.wait(500);
    t.ok("nothing is posted, and the window says why", /Not posted: the panic button is on/.test((await t.text("bob", "#dlgNewPost")).join()) && !(await posts("alice")), [await t.text("bob", "#dlgNewPost"), await posts("alice")]);
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "panic", value: "off" }); return 0'); await t.until("bob", "return !s.g.panic");
    await t.click("bob", "#dlgNewPostOk");
    t.ok("lifted: it goes out whole", (await t.until("alice", "return !!(s.thr && s.thr.byId.size)", 4000)) === true && (await posts("alice")) === "A find: Look: https://example.com/x", await posts("alice"));
  },
  "a group that an older Hive made announcements only": async (t) => {
    await t.server({ people: ["bob"] });
    t.srv = await t.ev("alice", `const b = uid("Bob"); Object.assign(peerOf(b, true), { st: "friend", ek: new Map(keyMembers(s)).get(b) }); await groupCreate([b], "Weekend trip"); return S.current`);
    await t.ev("alice", 'const ch = dmChan(s); await sendGov(s, { k: "channel-settings", id: ch, ann: true }); await sendGov(s, { k: "topic", id: ch, topic: "Old topic" }); openChannelSettings(s, ch, "overview")');
    await t.p.alice.locator(`${PAGE} .fm-field`).filter({ hasText: "Topic" }).locator("input").first().fill("Hut from Friday");
    await t.click("alice", SAVE);
    t.ok("its topic can be changed", await t.until("alice", 'return s.channels.get(dmChan(s)).topic === "Hut from Friday"', 2500));
    await t.ev("alice", 'openChannelSettings(s, dmChan(s), "options")');
    await flip(t, "alice", "Only managers write");
    t.ok("and everyone can write in it again", await t.until("alice", "return chanOf(s.g, dmChan(s)).ann === false", 2500));
    await t.ev("alice", 'await sendGov(s, { k: "channel-settings", id: dmChan(s), slow: 30 }); openChannelSettings(s, dmChan(s), "options")');
    const now = (await t.text("alice", PAGE)).join();
    t.ok("with slowmode it doesn't ask for roles, which a group hasn't got", /Slowmode/.test(now) && !/Roles that don't wait/.test(now));
  },
  "an invite for one person, and the window opened again": async (t) => {
    await t.server({ protect: true, people: [] });
    const link = () => t.ev("alice", 'const i = document.querySelector("#dlgInvite input[readonly]"); return (i && i.value) || ""'), make = async () => { await t.click("alice", "#dlgInviteOk", "Create link"); return t.until("alice", 'const i = document.querySelector("#dlgInvite input[readonly]"); return i && i.value'); };
    const again = async () => { await t.wait(400); await t.p.alice.keyboard.press("Escape"); await t.ev("alice", "openInviteDialog(s)"); await t.wait(100); return link(); };
    await t.ev("alice", "openInviteDialog(s)");
    await t.p.alice.locator("#dlgInvite label").filter({ hasText: /^1$/ }).first().click();
    const one = await make();
    t.ok("it is made", /#i\./.test(one), one);
    const next = await again();
    t.ok("the link that somebody has by now isn't shown again", next === "", next);
    const many = await make();
    t.ok("a new one is another one", /#i\./.test(many) && many !== one);
    t.ok("one for any number of people is shown again", (await again()) === many);
  },
  "the page Invites": async (t) => {
    await t.server({ protect: true, people: [] });
    await t.ev("alice", 'for (const x of [...s.g.invites.values()]) await revokeInvite(s, x); openServerSettings(s, "invites")'); // (the bench made one)
    const head = () => t.text("alice", "#dlgServer .us-head-b button"), list = () => t.text("alice", "#dlgServer .ls-empty button");
    t.ok("without a link only the empty list has the button for one", !(await head()).length && (await list()).join() === "New invite", [await head(), await list()]);
    await t.ev("alice", "await createInvite(s, 3600, 0); await createInvite(s, 3600, 0); renderServerSettings()");
    t.ok("with one only the page's header", (await head()).join() === "New invite" && !(await list()).length, [await head(), await list()]);
    const all = t.p.alice.locator("#dlgServer .us-content button").filter({ hasText: /Revoke all/ }).first();
    await t.ev("alice", 'const b = [...document.querySelectorAll("#dlgServer .us-content button")].find((x) => /Revoke all/.test(x.innerText)); window.__said = []; new MutationObserver(() => window.__said.push(b.innerText)).observe(b, { childList: true, subtree: true, characterData: true })');
    await all.click();
    await t.click("alice", "#dlgConfirmCancel");
    await t.wait(300);
    const said = await t.ev("alice", "return window.__said");
    t.ok("Revoke all, then Cancel: the button says nothing, and has the focus", !said.length && (await t.ev("alice", "return document.activeElement.innerText")) === "Revoke all…", [said, await t.ev("alice", "return document.activeElement.innerText")]);
    t.ok("both links still work", (await t.ev("alice", "return [...s.g.invites.values()].filter((x) => !x.revoked).length")) === 2);
    await all.click();
    await t.click("alice", "#dlgConfirmOk");
    t.ok("Revoke all: none does", await t.until("alice", "return [...s.g.invites.values()].every((x) => x.revoked)", 4000));
  },
  // (any member may make a link, and a changed app can say anything about when it ends)
  "links that end in a time there is no date for": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    await t.ev("bob", `for (const [i, exp] of [1e300, 8.65e15, -1e300].entries()) {
      const { iv, ct } = await rowFor(s, s.metaRoom, await signEvent(s, s.metaRoom, { k: "invite", id: String(i).repeat(64), i: "A".repeat(43), g: "A".repeat(43), exp, max: 5, label: "link " + i, by: s.lme, n: S.name }));
      await s.conn.send(s.metaRoom, iv, ct);
    }`);
    await t.until("alice", 'return s.g.invites.has("2".repeat(64))');
    for (const at of ["invites", "audit"]) {
      await t.ev("alice", `closeServerSettings(); openServerSettings(s, "${at}"); return 0`);
      const said = await t.until("alice", 'const d = document.querySelector("#dlgServer .us-content"); return d && /link 0/.test(d.textContent) && d.innerText.replace(/\\s+/g, " ")', 3000);
      t.ok(`the page ${at === "audit" ? "Audit log" : "Invites"} has them, and nothing says "Invalid Date"`, !!said && !/Invalid Date/i.test(said), said);
    }
  },
  "a link for one person that was opened and given up, and a clock that is an hour off": async (t) => {
    await t.server({ protect: true, people: ["carol"] });
    const { ask, waiting, invites } = joins(t), page = async () => { await invites(); await t.wait(400); return (await t.text("alice", "#dlgServer .us-content")).join(); };
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "approval", value: "manual" })');
    await ask("bob", await t.ev("alice", 'return createInvite(s, 3600, 1, null, null, { label: "Only for Bob" })')); await waiting(1);
    const said = await page(), at = said.indexOf("Links that work");
    t.ok("the link is used up: it doesn't stand under the ones that work", at >= 0 && !said.slice(at).split("Links that stopped working")[0].includes("Only for Bob") && /Links that stopped working \| 1/.test(said), said);
    // (new Date() is what the demo's database goes by)
    const clock = (ms, x) => `const real = Date.now.bind(Date); Date.now = () => real() + ${ms}; await sendGov(s, { k: "topic", id: s.current, topic: "${x}" }).catch(() => {})`; // (the first thing sent is how Hive notices the clock)
    await t.ev("alice", `closeServerSettings(); ${clock(-36e5, "x")}; modFlow(s, uid("Carol"), "Carol", "timeout"); return 0`);
    await t.click("alice", "#dlgMod button", /^Time out$/);
    const left = await t.until("carol", "const x = myTimeout(s); return x && (x.until - Date.now()) / 6e4", 4000);
    t.ok("an hour behind: ten minutes are ten minutes", left > 9 && left < 11, left);
    const before = await t.ev("alice", `await createInvite(s, 1800, 0); ${clock(72e5, "y")}; return 0`) || (await openLinks(t));
    await t.ev("alice", `modFlow(s, uid("Carol"), "Carol", "ban"); return 0`); await t.click("alice", "#dlgMod button", /^Ban$/);
    t.ok("a clock an hour ahead: a ban still revokes the links that end within the hour", before > 0 && (await t.until("alice", `const now = +new Date(); return !Object.values(demoDb().invites).some((i) => i.server === s.pid && !i.revoked && (!i.expires_at || i.expires_at > now))`, 5000)) === true, [before, await openLinks(t)]);
    meant(t, /signature stale/);
  },
  // links that ended stay in the settings log for good
  "a ban, and somebody who asks to join, in a server that has had hundreds of links": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    await many(t, 205, 400); // (they end right away)
    await t.wait(500);
    const link = await t.ev("alice", "return createInvite(s, 3600, 0)");
    await t.ev("alice", "for (let i = 0; i < 3; i++) await createInvite(s, 3600, i); return 0");
    t.ok("to begin with the new links work", (await openLinks(t)) === 5, await openLinks(t)); // (the bench made one too)
    // everything that is asked takes a moment, like on a phone
    await t.p.alice.reload(); await t.until("alice", "return !!(s.g && s.g.prot && s.current && hasKey(s, s.g.epoch) && !s.lobbyBusy)", 15000);
    await t.ev("alice", `await sendGov(s, { k: "server-setting", key: "approval", value: "manual" }); s.lobbyLast.clear(); s.lobbySeen.clear(); s.joinReqs.clear();
      const h = s.conn.history; s.conn.history = async (...a) => { await new Promise((r) => setTimeout(r, 60)); return h.apply(s.conn, a); }; return 0`);
    await joins(t).ask("carol", link); await joins(t).waiting(1);
    const took = await t.ev("alice", "s.lobbyLast.clear(); s.lobbySeen.clear(); s.joinReqs.clear(); const at = performance.now(); lobbyCatchUp(s); while (!openJoins(s).length && performance.now() - at < 9000) await new Promise((r) => setTimeout(r, 10)); return Math.round(performance.now() - at)", 20000);
    t.ok("who asks to join is there at once, not after the links that ended", took < 700, took);
    await t.ev("alice", 'modFlow(s, uid("Bob"), "Bob", "ban"); return 0');
    await t.click("alice", "#dlgMod button", /^Ban/);
    const said = await t.until("alice", 'const x = document.getElementById("toast").innerText; return /server key/.test(x) && x', 20000);
    t.ok("Bob is banned: every link he could read ends", (await openLinks(t)) === 0 && /5 open invites were revoked too/.test(said), [said, await openLinks(t)]);
    t.ok("and the settings log says so", (await t.until("alice", "return [...s.g.invites.values()].slice(-4).every((x) => x.revoked)", 6000)) === true);
    await t.ev("dave", `joinInvite(inviteFrom(${JSON.stringify(link)})).catch(() => {}); return 0`);
    t.ok("nobody gets in with one any more", !!(await t.until("dave", 'return [...document.querySelectorAll("dialog[open]")].some((d) => /revoked/i.test(d.innerText))', 5000)), await t.text("dave", "dialog[open]"));
  },
  // (a changed app can write into the settings log that a link is used up, or put another link there than the one it hands out)
  "a ban, and links that somebody got ready before it": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    const dave = await t.ev("dave", "return ID.uid"), put = (x) => t.ev("bob", x);
    const spent = await put(`const l = await createInvite(s, 0, 1), inv = [...s.g.invites.values()].at(-1); await sendMeta(s, { k: "keys", e: s.g.epoch, epk: "x", w: [], admit: { u: ${JSON.stringify(dave)}, inv: inv.id } }); return l`);
    const other = await put(`const real = sendGov; sendGov = (v, m, ...r) => real(v, m.k === "invite" ? { ...m, i: b64u(crypto.getRandomValues(new Uint8Array(32))) } : m, ...r); try { return await createInvite(s, 0, 0); } finally { sendGov = real; }`);
    await t.until("alice", "return s.g.invites.size >= 3"); await t.ev("alice", `modFlow(s, uid("Bob"), "Bob", "ban"); return 0`); await t.click("alice", "#dlgMod button", /^Ban$/);
    await t.until("alice", "return s.g.epoch > 1 && /server key/.test(document.getElementById('toast').innerText)", 12000);
    t.ok("in the settings log every one is over", (await t.ev("alice", "return [...s.g.invites.values()].every((x) => x.revoked)")) === true);
    t.ok("and in the database", (await t.until("alice", "return Object.values(demoDb().invites).filter((i) => i.server === s.pid && !i.revoked).length === 0", 4000)) === true, await openLinks(t));
    for (const [who, l, what] of [["dave", spent, "one that the log has as used up"], ["carol", other, "one whose link in the log is another one"]]) {
      await t.ev(who, `joinInvite(inviteFrom(${JSON.stringify(l)})).catch(() => {}); return 0`);
      t.ok(`nobody gets in with ${what}`, !!(await t.until(who, 'return [...document.querySelectorAll("dialog[open], .toast, #toast")].some((d) => /revoked/i.test(d.innerText))', 6000)) && !(await joins(t).isIn(who)), await t.text(who, "dialog[open], #toast"));
    }
    meant(t, /./);
  },
  // the ban's own event ends them, so it doesn't matter what became of the rest: Hive closed right after it, no connection
  "a ban, and Hive is closed before the rest is done": async (t) => {
    await t.server({ protect: true, people: ["bob", "carol"] });
    const link = await t.ev("alice", "return createInvite(s, 0, 0)"); await t.until("carol", "return s.g.invites.size >= 2");
    await t.ev("alice", 'await sendGov(s, { k: "ban", uid: uid("Bob"), ...BAN_ENDS }); return 0'); await (await t.page("alice")).goto("about:blank");
    t.ok("everybody's Hive has them as over", (await t.until("carol", "return [...s.g.invites.values()].every((x) => x.revoked)", 4000)) === true);
    await joins(t).ask("dave", link); await t.wait(2500);
    t.ok("so nobody lets anyone in with one, though the database still takes it", !(await joins(t).isIn("dave")) && (await t.ev("carol", "return openJoins(s).map((r) => joinWhy(s, r)).join()")) === "the invite was revoked", await t.text("dave", "dialog[open]"));
    // who has waited for over a week is told so, and can open another link as it is
    await t.ev("dave", 'const l = JSON.parse(store.get("hive-joins")); l[0].at -= 8 * 864e5; store.set("hive-joins", JSON.stringify(l)); return 0'); await t.p.dave.reload(); await t.until("dave", 'return !!document.querySelector(".pending-join")', 15000);
    await t.click("dave", ".pending-join"); const said = (await t.text("dave", "#dlgJoinWait")).join();
    t.ok("nobody has answered for over a week: the window says so", /You asked .*\| Nobody has answered for over a week \|/.test(said) && !/Waiting for someone/.test(said), said);
    const next = await t.ev("carol", "return createInvite(s, 3600, 5)"); await joins(t).ask("dave", next);
    t.ok("and with a new link they get in", (await t.until("dave", `const v = S.servers.get(${JSON.stringify(t.srv)}); return !!(v && v.g && hasKey(v, v.g.epoch))`, 9000)) === true, await t.text("dave", "dialog[open]"));
    meant(t, /./);
  },
  // (any member's app can write there, and a changed one can put anything into it)
  "invites and keys in the settings log with a list where text belongs": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    const link = await t.ev("alice", "return createInvite(s, 3600, 5)"), r32 = "b64u(crypto.getRandomValues(new Uint8Array(32)))";
    await t.ev("bob", `const I = ${r32}, G = ${r32}, id = async (x) => sha256hex(x + Math.random());
      await sendMeta(s, { k: "invite", id: await id("a"), i: [I], g: [G], exp: null, max: null }); await sendMeta(s, { k: "invite", id: [await id("b")], i: I, g: G, exp: null, max: null });
      await sendMeta(s, { k: "invite", id: await id("c"), i: I, g: [G], exp: null, max: null }); await sendMeta(s, { k: "keys", e: s.g.epoch, epk: [G], w: [{ u: [s.me], iv: [I], ct: [G] }] }); await sendMeta(s, { k: "invite-revoke", id: [[...s.g.invites.keys()][0]] }); return 0`);
    await t.wait(400); await joins(t).ask("dave", link);
    t.ok("whoever has a good link still gets in", (await t.until("dave", `const v = S.servers.get(${JSON.stringify(t.srv)}); return !!(v && v.g && hasKey(v, v.g.epoch))`, 9000)) === true, await t.text("dave", "dialog[open]"));
    t.ok("every invite there can be revoked", (await t.ev("alice", "for (const x of [...s.g.invites.values()]) if (!x.revoked) await revokeInvite(s, x); await new Promise((r) => setTimeout(r, 200)); return [...s.g.invites.values()].every((x) => x.revoked)")) === true);
    await t.ev("alice", "await rotateKey(s); return 0");
    t.ok("and a new server key reaches everyone", (await t.until("bob", "return s.g.epoch === 1 && hasKey(s, 1)", 5000)) === true && (await t.until("dave", "return s.g.epoch === 1 && hasKey(s, 1)", 5000)) === true);
  },
  // nobody takes a signature from another time, so the first thing such a computer sent was lost, a request to join for good
  "joining and writing on a computer whose clock is an hour ahead": async (t) => {
    await t.server({ protect: true, people: ["carol"] });
    await t.ev("dave", "const real = Date.now.bind(Date); Date.now = () => real() + 36e5; return 0");
    await joins(t).ask("dave", await t.ev("alice", "return createInvite(s, 864e3, 5)"));
    t.ok("he gets in", (await t.until("dave", `const v = S.servers.get(${JSON.stringify(t.srv)}); return !!(v && v.g && v.current && hasKey(v, v.g.epoch))`)) === true, await t.text("dave", "dialog[open]"));
    await t.ev("alice", "s.ckTry = new Map(); await ckTick(s); return 0"); await t.ev("dave", "CLOCK.off = 0; return 0"); // (the channel's key now, not in a few seconds; and as after a reload)
    await t.p.dave.locator("#text").fill("hello", { timeout: 1500 }).catch(() => {}); await t.p.dave.keyboard.press("Enter");
    t.ok("and the first thing he writes gets there, once", (await t.until("alice", `return boxFor(s, ${GEN}).rows.filter((m) => m.t === "hello").length`, 12000)) === 1, await t.text("dave", "#log")); // (when his Hive wasn't looked at just then: with the next round)
  },
  // so far off that Hive doesn't put it right by itself (noteClock): then it says that it is the clock
  "joining and writing on a computer whose clock is a month behind": async (t) => {
    await t.server({ protect: true, people: ["bob", "carol"] });
    const clock = (who) => t.ev(who, "const real = Date.now.bind(Date); Date.now = () => real() - 30 * 864e5; CLOCK.off = 0; return 0"), wrong = /the clock of this device is wrong/i;
    await t.ev("alice", "s.ckTry = new Map(); await ckTick(s); return 0"); await t.until("bob", `return !lockNo(s, null, ${GEN})`); // (the channel's key now, not in a few seconds)
    await clock("bob"); await t.p.bob.locator("#text").fill("hello"); await t.p.bob.keyboard.press("Enter");
    t.ok("what he wrote stays, and says so", (await t.until("bob", `return ${wrong}.test(document.querySelector("#log").textContent)`, 2500)) === true, (await t.text("bob", "#log")).join().slice(-200));
    await t.ev("alice", `await sendEvent(s, ${GEN}, { k: "msg", t: "Poll", poll: { q: "Where?", a: ["Here", "There"], multi: false, end: null, anon: true } })`); await t.until("bob", 'return !!document.querySelector("#log .poll-opt")');
    await t.click("bob", "#log .poll-opt");
    t.ok("nor does an anonymous vote just do nothing", (await t.until("bob", `return ${wrong}.test(document.querySelector("#toast").textContent)`, 2500)) === true, await t.text("bob", "#toast"));
    await clock("dave"); await joins(t).ask("dave", await t.ev("alice", "return createInvite(s, 864e3, 5)"));
    t.ok("and a request to join that nobody there sees isn't waited for", (await t.until("dave", `return ${wrong}.test((document.querySelector("#dlgJoinWait") || document.body).innerText)`, 2500)) === true, await t.text("dave", "#dlgJoinWait"));
    meant(t, /The clock of this device is wrong/);
  },
  "a timeout on a computer whose clock is an hour off": async (t) => {
    await t.server({ people: ["bob"] });
    const clock = (h) => t.ev("bob", `const real = Date.now.bind(Date); Date.now = () => real() + ${h} * 36e5; await sendEvent(s, ${GEN}, { k: "msg", t: "hi" }).catch(() => {}); return 0`); // (his first message tells his Hive the time)
    const out = (ms) => t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: ${ms} && nowSrv() + ${ms} })`), box = (re) => t.until("bob", `const el = document.querySelector("#text"); return ${re}.test(el.placeholder) && (el.disabled ? "off" : "on")`, 2500);
    await clock(1); await out(6e5);
    t.ok("ahead: ten minutes aren't over at once", (await box("/timed out/")) === "off", await t.ev("bob", 'return document.querySelector("#text").placeholder'));
    await out(0); await clock(-2); await out(1000); await box("/timed out/");
    t.ok("behind: nor do they last an hour longer", (await box("/^Message/")) === "on", await t.ev("bob", 'return document.querySelector("#text").placeholder'));
  },
  "two people ask to join, and are turned down": async (t) => {
    await t.server({ protect: true, people: ["carol"] });
    const { link, ask, waiting, isIn, invites } = joins(t);
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "approval", value: "manual" })');
    const one = await link();
    await ask("bob", one); await ask("dave", one);
    t.ok("both wait for a moderator", (await waiting(2)) === true && !(await isIn("bob")) && !(await isIn("dave")));
    await invites();
    await t.click("alice", "#dlgServer .us-content button", "Answer all");
    const says = (await t.text("alice", "#dlgJoinAll")).join();
    t.ok("what turning them down comes to", /With a new link they can ask again/.test(says), says);
    await t.click("alice", "#dlgJoinAll button", "Turn all down");
    t.ok("nobody waits any more", (await waiting(0)) === true);
    await ask("dave", await link()); // (his Hive still waits for the first link: nobody told him)
    t.ok("with a new link one can ask again", (await waiting(1)) === true && !(await isIn("dave")));
    await invites();
    await t.click("alice", "#dlgServer .us-content button", "Let in");
    t.ok("let in: Dave is, Bob isn't", (await t.until("dave", `return S.servers.has(${JSON.stringify(t.srv)})`)) === true && !(await isIn("bob")));
  },
  "a link is revoked while someone waits with it": async (t) => {
    await t.server({ protect: true, people: ["carol"] });
    const { link, ask, waiting, isIn } = joins(t);
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "approval", value: "manual" })');
    await ask("dave", await link()); await waiting(1);
    await t.ev("alice", 'for (const i of [...s.g.invites.values()]) if (!i.revoked) await revokeInvite(s, i); await sendGov(s, { k: "server-setting", key: "approval", value: "auto" })');
    await t.wait(900);
    t.ok("it lets nobody in any more", !(await isIn("dave")));
    await ask("dave", await link());
    t.ok("a new one does, by itself", (await t.until("dave", `return S.servers.has(${JSON.stringify(t.srv)})`)) === true && (await t.ev("dave", "return pendingJoins().length")) === 0);
  },
  // a link's lobby still has the answer from the first time: that opened the server without its new key, and nobody was asked
  "the same invite link again after a kick": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    const { link, ask } = joins(t), { in: isIn, out } = inAndOut(t, "bob"), l = await link();
    await t.ev("bob", "await sendLeave(s); leaveServer(s)"); await out(); await ask("bob", l);
    t.ok("in with a link", await isIn());
    await t.ev("alice", 'await sendGov(s, { k: "kick", uid: uid("Bob") }); await rotateKey(s)'); await out(); await ask("bob", l);
    t.ok("kicked, and the same link again: he is in, with the new key", await isIn(), await t.text("bob", "#legacyBar, #toast"));
  },
  // the others still have him in their list, with the key: they didn't answer
  "an invite link after leaving without internet": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    const { link, ask } = joins(t), { in: isIn, out } = inAndOut(t, "bob");
    await t.ev("bob", 'store.set("hive-offline-demo", "1"); leaveFlow(s); return 0'); await t.click("bob", "#dlgConfirmOk"); await out(); await t.ev("bob", 'store.del("hive-offline-demo")');
    await ask("bob", await link());
    t.ok("he is let in again", await isIn(), await t.text("bob", "#dlgJoinWait")); meant(t, /Couldn't reach the server/);
  },
  "someone asks with a second link before the first was answered": async (t) => {
    await t.server({ protect: true, people: ["carol"] });
    const { link, ask, waiting, isIn, invites } = joins(t), rows = async (who) => (await t.text("alice", '#dlgServer .us-content [aria-label="Asking to join"] .ls-row')).filter((x) => x.includes(who));
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "approval", value: "manual" })');
    const twice = async (who) => { await ask(who, await link()); await waiting(1); await ask(who, await link()); return waiting(2); };
    t.ok("both links ask", (await twice("dave")) === true);
    await invites();
    t.ok("Alice sees him once", (await rows("Dave")).length === 1 && (await t.ev("alice", "return joinsWaiting(s)")) === 1, await rows("Dave"));
    await t.click("alice", "#dlgServer .us-content button", "Turn down");
    t.ok("and turns him down once", (await waiting(0)) === true && !(await isIn("dave")));
    await twice("dave");
    await t.ev("alice", "await grantJoin(s, openJoins(s).sort((x, y) => x.req - y.req)[0])");
    t.ok("an answer to the older one lets him in as well", (await t.until("dave", `return S.servers.has(${JSON.stringify(t.srv)})`)) === true && (await waiting(0)) === true);
    await twice("bob");
    await t.click("bob", "#dlgJoinWait button", "Cancel request"); // (as if he had closed Hive: nobody there hears the answer)
    await invites();
    await t.click("alice", "#dlgServer .us-content button", "Let in");
    t.ok("let in, he doesn't stand there any more", (await t.until("alice", 'return !/Bob/.test(document.querySelector("#dlgServer .us-content").innerText)', 3000)) === true, await rows("Bob"));
  },
  "someone new writes before the channel's key is theirs": async (t) => {
    const { log, write, key } = await newcomer(t);
    t.ok("the channel says why it is empty", /shows once you have this channel's key/.test(await log("bob")), await log("bob"));
    await write("hello, I am new"); await write("and a second one");
    const wait = await t.until("bob", 'const l = [...document.querySelectorAll("#log .local-status")].map((e) => e.innerText); return l.length > 1 && l.join(" | ")') || "";
    t.ok("what I write waits, and says for what", (wait.match(/Waiting for this channel's key, then it sends itself/g) || []).length === 2, wait);
    await key();
    t.ok("then it goes out by itself, in order", await t.until("alice", `const l = boxFor(s, ${GEN}).rows.filter((m) => m.v && !m.local && m.n === "Bob").map((m) => m.t).join(); return l === "hello, I am new,and a second one"`, 9000), await log("alice"));
    t.ok("and what was written before is there", await t.until("bob", 'const l = document.querySelector("#log"); return /written before/.test(l.innerText) && !l.querySelector(".local-status") && /This is the start of the channel/.test(l.innerText)'), await log("bob"));
  },
  "what waits for a channel's key, after a reload and in a second tab": async (t) => {
    const { write, key } = await newcomer(t), up = async (who) => { await t.p[who].waitForFunction(() => !!(window.hiveGov && window.__e)); await t.until(who, `const v = S.servers.get(${JSON.stringify(t.srv)}); return !!v && v.ready`); await t.ev(who, `await openServer(s.id, ${GEN})`); };
    const says = (who, n) => t.until(who, `const l = [...document.querySelectorAll("#log .local-status")].map((e) => e.innerText); return l.length === ${n} && l.every((x) => /this channel's key/.test(x))`, 4000), look = (who) => t.text(who, "#log .local-status");
    await write("one"); await write("two"); await t.p.bob.reload(); await up("bob");
    t.ok("after a reload both still wait, for the key", await says("bob", 2), await look("bob"));
    const p = t.p.bob2 = await t.p.bob.context().newPage(); p.setDefaultTimeout(6000); await p.goto(t.p.bob.url()); await up("bob2");
    t.ok("in a second tab too", await says("bob2", 2), await look("bob2"));
    await key();
    const got = (who) => t.ev(who, `return boxFor(s, ${GEN}).rows.filter((m) => m.n === "Bob").map((m) => m.t + (m.local ? " waits" : "")).join()`);
    await t.until("alice", `return boxFor(s, ${GEN}).rows.filter((m) => m.n === "Bob").length > 1`); await t.wait(700);
    const now = [await got("alice"), await got("bob"), await got("bob2")];
    t.ok("then each went out once, in order", now.every((x) => x === "one,two"), now);
  },
  "someone added to a private channel from the list of members": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", `${SHUT} await openChannel(s, ${D}); return 0`); await sees(t, "carol", false);
    const box = (who) => t.text(who, "#dlgConfirm label.fm-tick"), may = (what) => t.ev("carol", `return !!(permsIn(s.g, s.me, ${D}) & P.${what})`);
    await t.ev("alice", 'hiveChanAcc.chanAccFlow(s, uid("Carol")); return 0');
    t.ok("it asks what else they may do there", (await box("alice")).join() === "Also let them send messages,Also let them add reactions", await box("alice"));
    await t.click("alice", "#dlgConfirm label.fm-tick", "reactions"); await t.click("alice", "#dlgConfirm button", /^Add to #design$/);
    t.ok("they see it now, and may write", await sees(t, "carol", true) && await may("SEND"));
    t.ok("only what was ticked is written down", (await t.ev("alice", `const c = chanOf(s.g, ${D}); return c.ow.m.get(uid("Carol"))[0] === (P.VIEW_CHANNEL | P.SEND)`)) === true);
    // someone who may do this, but may not react himself
    await t.ev("alice", `await sendGov(s, { k: "channel-perms", id: ${D}, t: "m", tid: uid("Carol"), a: 0, d: 0 }); const e = s.g.roles.get("everyone"); await sendGov(s, { ...e, k: "role", rid: "everyone", perms: e.perms & ~P.REACT, pv: 1, pn: 1 }); return 0`);
    await boss(t, "Bob"); await t.ev("alice", `${perms("rid('Boss')", "P.VIEW_CHANNEL | P.SEND", 0)} return 0`); await sees(t, "bob", true); await sees(t, "carol", false);
    await t.ev("bob", `await openChannel(s, ${D}); hiveChanAcc.chanAccFlow(s, uid("Carol")); return 0`);
    t.ok("what he may not do himself can't be ticked, and says why", (await box("bob"))[1] === "Also let them add reactions | You don't have this permission yourself, so you can't give it" && await t.p.bob.locator("#dlgConfirm label.fm-tick input").nth(1).isDisabled(), await box("bob"));
    await t.click("bob", "#dlgConfirm button", /^Add to #design$/); t.ok("and it works without that", await sees(t, "carol", true));
  },
  "what I write without internet": async (t) => {
    await t.server({ people: ["bob"] });
    const write = async (words) => { await t.p.alice.locator("#text").fill(words); await t.p.alice.keyboard.press("Enter"); await t.wait(150); };
    await t.ev("alice", 'store.set("hive-offline-demo", "1"); return 0'); await write("first"); await write("second");
    const wait = await t.until("alice", 'const l = [...document.querySelectorAll("#log .local-status")].map((e) => e.innerText); return l.length > 1 && l.join(" | ")') || "";
    t.ok("both wait for the internet", (wait.match(/Waiting for the internet, then it sends itself/g) || []).length === 2, wait);
    await t.ev("alice", 'store.del("hive-offline-demo"); obFlush(s); return 0');
    t.ok("and go out in order, once each", await t.until("bob", 'return boxFor(s, chan("general").id).rows.filter((m) => m.n === "Alice" && m.v).map((m) => m.t).join() === "first,second"', 9000));
    t.ok("nothing is left waiting", await t.until("alice", 'return !document.querySelector("#log .local-status") && !store.get("hive-outbox")')); meant(t, /Failed to fetch/);
  },
  "what I wrote without internet, when I may not send it any more": async (t) => {
    await t.server({ people: ["bob"] });
    const { off, write, waits, here } = away(t, "bob");
    await off(true); await write("hello");
    await t.ev("alice", 'await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 6e5 }); return 0'); await off(false);
    const no = await waits("/^Couldn't send: you're timed out until \\S+ .*Retry/i");
    t.ok("timed out meanwhile: it says so, and keeps it", !!no, await waits("/./"));
    await t.click("bob", "#log .local-status button", "Retry"); await t.wait(500);
    t.ok("Retry says it again", !!(await waits("/^Couldn't send: you're timed out/i")) && (await here()) === "", [await waits("/./"), await here()]);
    await t.ev("alice", 'await sendGov(s, { k: "timeout", uid: uid("Bob"), until: 0 }); return 0'); await t.until("bob", "return !myTimeout(s)");
    await t.click("bob", "#log .local-status button", "Retry");
    t.ok("and sends it once he may", await t.until("alice", 'return boxFor(s, chan("general").id).rows.some((m) => m.n === "Bob" && m.t === "hello")', 4000));
    await off(true); await t.ev("bob", 'await addFiles([new File(["hello"], "a.txt", { type: "text/plain" })], $("text")); return 0'); await write("with a file");
    await t.ev("alice", 'const e = s.g.roles.get("everyone"); await sendGov(s, { ...e, k: "role", rid: "everyone", perms: e.perms & ~P.ATTACH, pv: 1, pn: 1 }); return 0'); await off(false);
    t.ok("the same for a file, when files aren't allowed any more", !!(await waits("/^Couldn't send: you don't have permission to attach files/i")) && (await here()) === "hello", [await waits("/./"), await here()]);
    meant(t, /Failed to fetch/);
  },
  "what waits while slowmode or the panic button is on": async (t) => {
    await t.server({ people: ["bob"] });
    const { off, write, waits, here } = away(t, "bob");
    const slow = async (n) => { await t.ev("alice", `await sendGov(s, { k: "channel-settings", id: chan("general").id, slow: ${n} }); return 0`); await t.until("bob", `return chanOf(s.g, chan("general").id).slow === ${n}`); };
    await slow(5); await off(true); for (const w of ["one", "two"]) await t.ev("bob", `await sendOptimistic(s, { chId: chan("general").id }, { k: "msg", t: "${w}" }); return 0`);
    await off(false);
    t.ok("the second one says that it waits its turn", !!(await waits("/^Waiting its turn \\(slowmode\\), then it sends itself . Delete$/")) && (await here()) === "one", await waits("/./"));
    await slow(0); await off(false);
    t.ok("and goes once it may", await t.until("alice", 'return boxFor(s, chan("general").id).rows.filter((m) => m.n === "Bob").map((m) => m.t).join() === "one,two"', 4000), await here());
    await off(true); await write("look: https://example.com/x"); await write("no link");
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "panic", value: "on" }); return 0'); await off(false);
    const l = await waits("/panic button is on.*Waiting its turn/");
    t.ok("the panic button: the link isn't sent and says why, the other one waits its turn", !!l && (await here()) === "one,two", [await waits("/./"), await here()]);
    meant(t, /Failed to fetch/);
  },
  "what waits for a channel that is deleted, or a server I am kicked from": async (t) => {
    await t.server({ people: ["bob"] });
    const { off } = away(t, "bob"), kept = () => t.ev("bob", 'return store.get("hive-outbox")');
    await t.ev("bob", `await openChannel(s, ${D}); return 0`); await off(true);
    await t.ev("bob", `await sendOptimistic(s, { chId: ${D} }, { k: "msg", t: "for #design" }); return 0`);
    await t.ev("alice", `await sendGov(s, { k: "delete-channel", id: ${D} }); return 0`); await t.until("bob", `return !(${D.replace(".id", "")})`); await off(false);
    const said = await t.until("bob", 'const x = $("toast"); return /^#design was deleted/.test(x.innerText) && x.innerText.replace(/\\s+/g, " ")', 4000);
    await t.ev("bob", "navigator.clipboard.writeText = async (x) => { window.__copied = x; }; return 0"); await t.click("bob", "#toast button"); const text = await t.ev("bob", "return window.__copied");
    t.ok("the channel is gone: said, with the text to copy, and it isn't tried for ever", /Copy what you wrote/.test(said || "") && text === "for #design" && !(await kept()), [said, text, await kept()]);
    await off(true); await t.ev("bob", 'await sendOptimistic(s, { chId: chan("general").id }, { k: "msg", t: "before the kick" }); return 0');
    t.ok("(one waits)", !!(await kept()));
    await t.ev("alice", 'await sendGov(s, { k: "kick", uid: uid("Bob") }); return 0');
    t.ok("kicked: nothing of it goes out when he is back one day", (await t.until("bob", 'return !S.servers.size')) === true && !(await kept()));
    await t.ev("bob", 'store.del("hive-offline-demo"); return 0'); meant(t, /Failed to fetch/);
  },
  "a private channel in a protected server: who gets its key": async (t) => {
    await t.server({ protect: true, people: ["bob", "carol"] });
    // (whose Hive hands a key out first, and when, is by chance: here Alice's looks again and again)
    const key = async (who, yes) => { for (let i = 0; i < 25; i++) { await t.ev("alice", "await ckTick(s)"); if ((await t.until(who, `const k = ckCur(s.g, ${D}); return !!(k && ckHave(s, ${D}, k.kid)) === ${yes}`, 200)) === true) return true; } return false; };
    await page(t, "alice", "access");
    await flip(t, "alice", "Private channel");
    await pick(t, "alice", "Besides the owner and administrators", "Carol");
    await t.click("alice", SAVE);
    t.ok("Carol, who is let in, has the key", (await key("alice", true)) && (await key("carol", true)));
    await t.ev("alice", `await sendEvent(s, ${D}, { t: "the safe code is 1234" })`);
    const reads = async (who) => { await t.ev(who, `await openServer(s.id, ${D})`); return t.until(who, 'return document.querySelector("#log").innerText.includes("the safe code")', 4000); };
    t.ok("and reads", (await reads("carol")) === true);
    await page(t, "alice", "perms", '"r:everyone"');
    await t.click("alice", "#dlgChannel .us-head-b button", "Clear all");
    await t.click("alice", SAVE);
    await t.click("alice", "#dlgConfirmCancel");
    await t.wait(700);
    t.ok("Clear all, and Cancel at the question: Bob has no key", (await key("bob", false)) && (await still(t, "bob", false)));
    await t.click("alice", "#dlgChannel .save-bar button", "Discard");
    await page(t, "alice", "access");
    await pick(t, "alice", "Besides the owner and administrators", "Bob");
    await t.click("alice", SAVE);
    await t.wait(150);
    t.ok("letting Bob in says that he reads back", /Let Bob into #design\?.*Bob will be able to read back/.test(await asked(t, "alice")), await asked(t, "alice"));
    await t.click("alice", "#dlgConfirmOk");
    t.ok("then he has the key", (await key("bob", true)) === true);
    t.ok("and reads what was written before", (await reads("bob")) === true);
  },
  // it was asked whether he may in the channel in the middle: the message was hidden, and stayed in the database without a word
  "a moderator deletes a message in the chat beside": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    await t.ev("alice", `const r = s.g.roles.get(rid("Moderator")), c = chan("design").id; await sendGov(s, { ...r, k: "role", rid: r.id, perms: P.MANAGE_MESSAGES, pv: 1, pn: 1 }); await sendGov(s, { k: "channel-perms", id: ${GEN}, t: "r", tid: r.id, a: 0, d: P.MANAGE_MESSAGES }); await sendEvent(s, c, { k: "msg", t: "rude" }); s.ckTry = new Map(); await ckTick(s); return 0`);
    await t.until("bob", "return !!s.ks.m[s.g.epoch]", 12000); await t.ev("bob", `await openServer(s.id, ${GEN}); openSplit(s, chan("design").id); return 0`);
    await t.until("bob", 'return boxFor(s, chan("design").id).rows.some((m) => m.t === "rude")', 12000);
    const id = await t.ev("bob", 'const m = boxFor(s, chan("design").id).rows.find((x) => x.t === "rude"); deleteMessage(s, m, true); return m.id');
    t.ok("it is gone from the database too", (await t.until("alice", `return !demoRows(s.pid).some((r) => String(r.id) === "${id}")`, 2500)) === true);
  },
  "Edit history of a message that a member edited over and over": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "edithist", value: "on" })');
    await t.until("bob", "return s.eh");
    // 2,000 signs, every one a word of its own, and every edit changes half of them; the last edit changes one word
    const id = await t.ev("bob", `const g = chan("general").id, text = (i) => Array.from({ length: 1000 }, (_, j) => String.fromCharCode(97 + (j % 26)) + ".,:;!?"[(i + j) % 6]).join("");
      const m = await sendEvent(s, g, { k: "msg", t: text(0) }); for (let i = 1; i <= 40; i++) await sendEvent(s, g, { k: "edit", ref: String(m.id), t: text(i) }); await sendEvent(s, g, { k: "edit", ref: String(m.id), t: "zebra" + text(40) }); return String(m.id)`);
    const link = `[...document.querySelectorAll("#log .msg")].find((x) => x.dataset.id === "${id}").querySelector(".eh-link")`, rows = () => t.ev("alice", 'return [...document.querySelectorAll("#dlgEditHist .eh-ver")].map((r) => (r.querySelector("ins, del") ? "marks" : /Too much changed to mark it/.test(r.innerText) ? "says so" : "plain"))');
    await t.until("alice", `return boxFor(s, chan("general").id).rows.find((m) => String(m.id) === "${id}").eds.length === 41 && !!${link}`);
    const took = await t.ev("alice", `const t0 = performance.now(); ${link}.click(); return performance.now() - t0`);
    t.ok("the window is there at once", took < 500, Math.round(took) + " ms");
    const first = await rows();
    t.ok("a small change is marked, what is too much says so", first[0] === "marks" && first.slice(1).every((x) => x === "says so"), first);
    for (let i = 0; i < 6 && (await rows()).length < 42; i++) { await t.ev("alice", '[...document.querySelectorAll("#dlgEditHist .eh-ver")].pop().scrollIntoView()'); await t.wait(120); }
    const all = await rows();
    t.ok("scrolling down brings all 42 versions, down to how it was sent", all.length === 42 && all[41] === "plain", [all.length, all[41]]);
  },
  "View-once: a time that couldn't be saved": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", 'await sendGov(s, { k: "server-setting", key: "viewonce", value: "on", grace: 30, max: 86400 }); openServerSettings(s, "viewonce")');
    const at = (row, words) => t.p.alice.locator("#dlgServer .fm-row", { hasText: row }).locator("label", { hasText: words }).first(), sample = () => t.text("alice", "#dlgServer .fm-preview .vostat");
    await t.ev("alice", 'store.set("hive-demo-fail-meta-once", "1")');
    await at("Goes away", "5 min").click();
    await t.until("alice", 'return !store.get("hive-demo-fail-meta-once") && !document.querySelector("#dlgServer .busy")');
    meant(t, /Simulated network failure/);
    t.ok("the page shows the time that holds", await at("Goes away", "30 s").locator("input").isChecked() && /disappears in 30 seconds/.test(await sample()), await sample());
    await at("At the latest", "7 days").click();
    t.ok("and the next change doesn't bring the other one along", await t.until("alice", "return s.vo.max === 604800") && (await t.ev("alice", "return s.vo.grace")) === 30, await t.ev("alice", "return s.vo"));
    await t.wait(200);
    await at("Goes away", "5 min").click(); await at("At the latest", "1 day").click();
    t.ok("two quick ones are both saved", await t.until("alice", "return s.vo.grace === 300 && s.vo.max === 86400"), await t.ev("alice", "return s.vo"));
  },
  "a new channel on the smallest phones: every kind's name stays in its tile (phone)": async (t) => {
    await t.server({ people: [] }); await (await t.page("alice")).setViewportSize({ width: 320, height: 568 }); await t.ev("alice", `addChannelFlow(s)`); await t.wait(250);
    const r = await t.ev("alice", `const g = document.createRange(); return [...document.querySelectorAll("dialog[open] .nc-kinds .fm-opt")].map((o) => { g.selectNodeContents(o.querySelector(".fm-t")); return Math.round(o.getBoundingClientRect().right - g.getBoundingClientRect().right); })`);
    t.ok("with room beside it", r.length === 4 && r.every((n) => n >= 6), r);
  },
  "a channel made on a phone is in front, not under the list of channels (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), ID = (name) => `([...s.channels.values()].find((x) => x.name === "${name}") || {}).id`;
    const there = async (name) => { await t.until("alice", `return ${ID(name)} && ${ID(name)} === s.current`); await t.wait(400); return t.ev("alice", `return $("app").classList.contains("show-side") ? "the list lies over it" : ""`); };
    await t.ev("alice", `toggleSide(); addChannelFlow(s)`); await t.wait(150); await p.locator("#dlgNewChannel input[type=text]").first().fill("just us"); await t.click("alice", "#dlgNewChannel button[type=submit]");
    let got = await there("just-us"); t.ok("a new one", got === "", got);
    await t.ev("alice", `toggleSide(); cloneChannelFlow(s, ${ID("just-us")})`); await t.wait(150); await p.locator("dialog[open] button[type=submit]").last().click();
    got = await there("just-us-copy"); t.ok("a copy", got === "", got);
  },
};
