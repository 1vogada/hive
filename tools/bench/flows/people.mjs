// Server settings and what they are about: roles, members, bans, the audit log, badges, commands, emoji, a new server; and the profile card

// Carol may do anything too, from a role above the others
const boss = (t) => t.ev("alice", `const r = rand(9); await sendGov(s, { k: "role", rid: r, name: "Boss", color: null, perms: P.ADMIN, pv: 1, pn: 1, hoist: false, mentionable: false });
  await sendGov(s, { k: "role-order", ids: [r, ...s.g.roleOrder.filter((x) => x !== r)] }); await sendGov(s, { k: "member-roles", uid: uid("Carol"), roles: [r] });`);
// n people more, on Alice's side alone (nobody has to open so many apps)
const crowd = (t, n, more) => t.ev("alice", `const a = s.g.roster.get(s.me); for (let i = 1; i <= ${n}; i++) { const u = s.me.slice(0, -4) + String(1000 + i), name = "Person " + i; s.g.roster.set(u, { ...a, uid: u, name }); ${more} }`);
const page = "#dlgServer .us-content", title = "#dlgServer .us-head h2", save = "#dlgServer .save-bar button.primary", bar = "#dlgServer .save-bar.dirty .save-note";
// the database takes only so many at once: here n in every ms, the rest is refused as it does it. Hive's own pace doesn't come in
// between (it has a case of its own), and its waits after a refusal are shorter
const brake = (t, n, ms) => t.ev("alice", `if (typeof MANY === "object") { MANY.open = MANY.prot = [[100, 1e4]]; MANY.again = MANY.again.map(() => 150); }
  const real = s.conn.send; let win = 0, k = 0; s.conn.send = async (...a) => { const w = Math.floor(Date.now() / ${ms}); if (w !== win) { win = w; k = 0; } if (++k > ${n}) throw new Error("Too many messages from your network. Wait a few minutes and try again."); return real.apply(s.conn, a); };`);
// failures that a case makes on purpose are written to the console: not a fault then
const meant = (t, re) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };

export const cases = {
  "saving a role keeps what someone else changed in it meanwhile": async (t) => {
    await t.server({ people: ["carol"] }); await boss(t);
    await t.ev("alice", `roleTabGo("perms"); openServerSettings(s, "roles", rid("Artist"))`);
    await t.click("alice", `${page} label.fm-row`, "Kick members");
    await t.until("carol", `return (s.g.memberRoles.get(s.me) || []).length > 0`);
    await t.ev("carol", `await sendGov(s, { k: "role", rid: rid("Artist"), name: "Painter", color: "#00aa55", perms: P.TIMEOUT, pv: 1, pn: 1, hoist: true, mentionable: false })`);
    await t.until("alice", `return !!rid("Painter") && [...document.querySelectorAll(${JSON.stringify(bar)})].some((e) => e.innerText.trim())`, 2000); // (the page draws itself again with it)
    t.ok("Alice's change still waits", (await t.text("alice", bar)).join() === "Unsaved changes", await t.text("alice", "#dlgServer .save-bar"));
    await t.click("alice", save);
    await t.until("alice", `return !SD.draft || !document.querySelector("#dlgServer .save-bar.dirty")`);
    const r = await t.ev("alice", `const r = [...s.g.roles.values()].find((r) => /Painter|Artist/.test(r.name)); return { name: r.name, color: r.color, hoist: r.hoist, kick: !!(r.perms & P.KICK), timeout: !!(r.perms & P.TIMEOUT) }`);
    t.ok("both people's changes are there", JSON.stringify(r) === JSON.stringify({ name: "Painter", color: "#00aa55", hoist: true, kick: true, timeout: true }), r);
  },
  "saving a role that someone deleted meanwhile doesn't make it again": async (t) => {
    await t.server({ people: ["carol"] }); await boss(t);
    await t.ev("alice", `roleTabGo("look"); openServerSettings(s, "roles", rid("Artist"))`);
    await (await t.page("alice")).locator(`${page} input`).first().fill("Painter");
    await t.until("carol", `return (s.g.memberRoles.get(s.me) || []).length > 0`);
    await t.ev("carol", `await sendGov(s, { k: "role-delete", rid: rid("Artist") })`);
    await t.until("alice", `return !rid("Artist")`);
    await t.click("alice", save); await t.wait(500);
    t.ok("no role comes back", (await t.ev("alice", `return s.g.roleOrder.map((r) => s.g.roles.get(r).name).join()`)) === "Boss,Moderator", await t.ev("alice", `return s.g.roleOrder.map((r) => s.g.roles.get(r).name)`));
    t.ok("it says so, on the list of roles", (await t.text("alice", title)).join() === "Roles" && /deleted meanwhile/.test(await t.text("alice", "#toast.show")), [await t.text("alice", title), await t.text("alice", "#toast.show")]);
  },
  "two people with the same name in the audit log": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("bob", `await setName("Alice")`); await t.until("alice", `return [...s.g.roster.values()].every((r) => r.name === "Alice")`);
    const [mine, theirs] = await t.ev("alice", `return [uidTag(s.me), uidTag([...s.g.roster.keys()].find((x) => x !== s.me))]`);
    await t.ev("alice", `openServerSettings(s, "audit")`);
    const rows = await t.text("alice", `${page} .aud .ls-t`);
    t.ok("each line says which of them", rows.length > 4 && rows.every((x) => x.includes(mine) !== x.includes(theirs)) && rows.some((x) => x.includes(theirs)), rows.slice(0, 4));
    if (await (await t.page("alice")).locator(`${page} .ls-find input`).count()) {
      await (await t.page("alice")).locator(`${page} .ls-find input`).first().fill(theirs);
      const found = await t.text("alice", `${page} .aud .ls-t`);
      t.ok("the tag can be searched for", found.length > 0 && found.every((x) => x.includes(theirs)), found);
    }
  },
  "what a button says stays with the person, or the badge, it is about": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.until("alice", "return !!DM.social");
    await t.ev("alice", `const r = s.g.roster.get(uid("Bob")), q = peerOf(r.uid); r.ek = null; if (q) delete q.ek; openProfile(s, r.uid, "Bob", null)`); // (Bob's Hive is too old to be asked)
    await t.click("alice", "#dlgProfile .pc-acts button", "Add friend");
    await t.until("alice", `return !!document.querySelector("#dlgProfile .fb-status")`);
    t.ok("Bob's card says why it can't", /newer Hive/.test(await t.text("alice", "#dlgProfile .pc-acts")), await t.text("alice", "#dlgProfile .pc-acts"));
    await t.ev("alice", `openProfile(s, uid("Carol"), "Carol", null)`); await t.wait(150);
    t.ok("Carol's card doesn't", !/newer Hive/.test(await t.text("alice", "#dlgProfile .pc-acts")), await t.text("alice", "#dlgProfile .pc-acts"));
    await t.ev("alice", `closeProfile(); for (const [id, n] of [["badge-one", "One"], ["badge-two", "Two"]]) await sendGov(s, { k: "server-setting", key: "badge", value: { id, e: "🏆", n } }); openServerSettings(s, "badges", "badge-one")`);
    const name = (await t.page("alice")).locator(`${page} input[type=text]`).first();
    await name.fill("First"); await t.ev("alice", `store.set("hive-demo-fail-meta-once", "1")`); await t.click("alice", save);
    await t.until("alice", `return !!document.querySelector("#dlgServer .fb-status.err")`);
    await t.click("alice", "#dlgServer .save-bar button", "Discard");
    await t.ev("alice", `srvGo("badges", "badge-two")`); await name.fill("Second"); await t.wait(100);
    t.ok("one badge's failed Save isn't on another's page", !/Not saved/.test(await t.text("alice", "#dlgServer .save-bar")), await t.text("alice", "#dlgServer .save-bar"));
    meant(t, /newer Hive|Simulated network failure/);
  },
  "unsaved changes to a role ask before the page is left": async (t) => {
    await t.server({ people: ["bob"] });
    const p = await t.page("alice"), box = p.locator(`${page} input[type=text]`).first();
    const kept = async (how) => t.ok(how, (await t.text("alice", title)).join() === "Artist" && (await t.ev("alice", "return SD.draft && SD.draft.name")) === "Painter" && /Save or discard/.test(await t.text("alice", bar)), [await t.text("alice", title), await t.text("alice", bar)]);
    await t.ev("alice", `roleTabGo("look"); openServerSettings(s, "roles", rid("Artist"))`); await box.fill("Painter");
    await t.click("alice", "#dlgServer .role-more"); await t.click("alice", "[role^=menuitem]", "Duplicate"); await t.wait(300);
    await kept("⋯, Duplicate");
    t.ok("nothing was made yet", (await t.ev("alice", "return s.g.roleOrder.length")) === 2);
    await t.ev("alice", `roleTabGo("people"); srvGo("roles", rid("Artist"))`);
    await t.click("alice", `${page} .ls-main`, "Bob"); await t.click("alice", "#dlgProfile button[aria-label=More]");
    await t.click("alice", "[role^=menuitem][data-id=roles]"); await t.click("alice", "[role^=menuitem]", "Open in Server settings"); await t.wait(300);
    await kept("someone's card, Open in Server settings");
    await t.ev("alice", "SD.draft = null");
  },
  "one person of a small server in Server settings, and back to everyone": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `openMemberRoles(s, uid("Bob")); closeMenu()`);
    t.ok("only Bob", (await t.text("alice", `${page} .ls-row`)).length === 1);
    await t.click("alice", `${page} .ls-find button`);
    t.ok("everyone after the search is cleared", (await t.text("alice", `${page} .ls-row`)).length === 2, await t.text("alice", page));
  },
  "what is typed in a search box stays when the page is drawn again": async (t) => {
    await t.server({ people: ["bob"] });
    await crowd(t, 12, `s.g.memberRoles.set(u, [rid("Artist")]); s.g.bans.set(u + "b", { name, at: new Date().toISOString(), by: s.me, reason: "", until: 0 });`);
    const box = (await t.page("alice")).locator(`${page} .ls-find input`).first(), rows = async () => (await t.text("alice", `${page} .ls-long .ls-row .ls-t`));
    const look = async (what, word, n) => { t.ok(what, (await box.count()) && (await box.inputValue()) === word && (await rows()).length === n, [await box.count() && await box.inputValue(), await rows()]); };
    await t.ev("alice", `roleTabGo("people"); openServerSettings(s, "roles", rid("Artist"))`); await box.fill("Person 1");
    await (await t.page("alice")).locator(`${page} .ls-act.danger`).first().click(); await t.until("alice", `return roleHolders(s, rid("Artist")).length === 12`); await t.wait(150);
    await look("a role's people, after one was taken out", "Person 1", 3);
    await t.ev("alice", `srvGo("bans")`); await box.fill("Person 3"); await t.click("alice", title);
    await t.ev("bob", `await setName("Bobby")`); await t.until("alice", `return !!uid("Bobby")`); await t.wait(150);
    await look("Bans, after someone changed their name", "Person 3", 1);
    await t.ev("alice", `srvGo("audit")`); await box.fill("bob"); await t.click("alice", title);
    const n = (await rows()).length;
    await t.ev("bob", `await setName("Bob")`); await t.until("alice", `return !!uid("Bob")`); await t.wait(150);
    await look("the audit log, after they did it again", "bob", n + 1);
  },
  "someone who has a role for a while, on its page (phone)": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("bob", `await setName("Bartholomew Longname")`); await t.until("alice", `return !!uid("Bartholomew Longname")`);
    await t.ev("alice", `await sendGov(s, { k: "member-roles", uid: uid("Bartholomew Longname"), roles: [rid("Artist")], ends: { [rid("Artist")]: Math.round(nowSrv()) + 40 * 864e5 } }); roleTabGo("people"); openServerSettings(s, "roles", rid("Artist"))`);
    const h = await t.ev("alice", `const r = document.querySelector("#dlgServer .role-part .ls-row"); return [r.querySelector(".ls-t").getClientRects()[0].height, r.offsetHeight]`);
    t.ok("their name has its room", h[0] < 45 && h[1] < 120, h);
  },
  "Members, while things change": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 1800 }); openServerSettings(s, "members")`);
    const bob = async () => (await t.text("alice", `${page} .ls-row`)).find((x) => x.includes("Bob")) || "";
    t.ok("it says that Bob is timed out", /Timed out/.test(await bob()), await bob());
    t.ok("and, for who can't see the dot, that he is online", /Online/.test(await t.ev("alice", `return document.querySelector('#dlgServer .ls-row[data-id="' + uid("Bob") + '"] .ls-s').textContent`)));
    await t.wait(2300);
    t.ok("not any more once it is over", !/Timed out/.test(await bob()), await bob());
    t.ok("a group has no invite links to offer", (await t.ev("alice", "return memberTools(s).length + memberTools(Object.assign(Object.create(s), { dm: { kind: 'group' } })).length")) === 1);
  },
  "Members on a device whose clock is a month behind": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 36e5 }); window.clockNow = Date.now; const now = Date.now.bind(Date); Date.now = () => now() - 30 * 864e5;
      window.drawn = 0; openServerSettings(s, "members"); new MutationObserver(() => { window.drawn++; }).observe(document.querySelector("#dlgServer"), { childList: true, subtree: true })`);
    await t.wait(500);
    const n = await t.ev("alice", `Date.now = window.clockNow; return window.drawn`);
    t.ok("the page isn't drawn again and again (a wait that long is over at once)", n < 5, n);
  },
  "times in Server settings go by the 24-hour setting": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `prefs.clock = "24"; await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [rid("Artist")], ends: { [rid("Artist")]: Math.round(nowSrv()) + 864e5 } }); openServerSettings(s, "members")`);
    const chip = await t.ev("alice", `return document.querySelector("#dlgServer .role-chip[title]").title`);
    await t.ev("alice", `srvGo("audit")`);
    const log = await t.ev("alice", `return [...document.querySelectorAll("#dlgServer .aud")].slice(0, 2).map((x) => x.textContent + " " + x.querySelector("time").title)`);
    t.ok("no am or pm", [chip, ...log].every((x) => /\d\d:\d\d/.test(x) && !/[ap]\.?m\b/i.test(x)), [chip, ...log]);
  },
  "giving a role works with the server as it is now, not as it was when the window opened": async (t) => {
    await t.server({ people: ["bob", "carol"] }); await boss(t);
    await t.ev("alice", `await sendGov(s, { k: "role", rid: rand(9), name: "Helper", color: null, perms: 0, pv: 1, pn: 1, hoist: false, mentionable: false })`);
    await t.until("carol", `return (s.g.memberRoles.get(s.me) || []).length > 0 && !!rid("Helper")`);
    const roles = `(s.g.memberRoles.get(uid("Bob")) || []).map((r) => s.g.roles.get(r).name).sort().join()`;
    for (const [id, open] of [["#dlgGiveRole", `giveRole(s, rid("Helper"))`], ["#dlgRoleFor", `roleForDialog(s, uid("Bob"), rid("Helper"))`]]) {
      await t.ev("alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [rid("Artist"), rid("Moderator")] }); ${open}; await rebuildMeta(s)`); // (as when a settings event comes in late)
      await t.until("carol", `return ${roles} === "Artist,Moderator"`);
      await t.ev("carol", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [rid("Artist")] })`);
      await t.until("alice", `return ${roles} === "Artist"`);
      if (id === "#dlgGiveRole") await t.click("alice", `${id} .ls-o`, "Bob");
      await t.click("alice", `${id} button.primary`); await t.until("alice", `return !document.querySelector("${id}")`);
      t.ok(`${id}: Bob doesn't get back what was taken from him`, (await t.ev("alice", `return ${roles}`)) === "Artist,Helper", await t.ev("alice", `return ${roles}`));
      await t.wait(420); // (a click on the same spot any sooner is the second half of a double click)
    }
    for (const [id, name, open] of [["#dlgGiveRole", "Moderator", `giveRole(s, rid("Moderator"))`], ["#dlgRoleFor", "Helper", `roleForDialog(s, uid("Bob"), rid("Helper"))`]]) {
      await t.ev("alice", `${open}`);
      if (id === "#dlgGiveRole") await t.click("alice", `${id} .ls-o`, "Bob");
      await t.ev("carol", `await sendGov(s, { k: "role-delete", rid: rid("${name}") })`); await t.until("alice", `return !rid("${name}")`);
      await t.click("alice", `${id} button.primary`); await t.wait(250);
      t.ok(`${id}: it says that the role is gone`, /Not (given|saved): the role was deleted meanwhile/.test(await t.text("alice", id)), await t.text("alice", id));
      await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close()`);
    }
  },
  "a badge or a role for more people than the database takes at once": async (t) => {
    await t.server({ people: [] }); await crowd(t, 11, "");
    await t.ev("alice", `await sendGov(s, { k: "server-setting", key: "badge", value: { id: "badge-many", e: "🌱", n: "From the start" } })`); await brake(t, 5, 600);
    for (const [id, open, have] of [["#dlgBadgeGive", `badgeGive(s, s.g.badges.get("badge-many"))`, `badgeHas(s, "badge-many").length`], ["#dlgGiveRole", `giveRole(s, rid("Artist"))`, `roleHolders(s, rid("Artist")).length`]]) {
      await t.ev("alice", `${open}; const said = window.__said = [], look = () => { const d = document.querySelector("${id}"); if (d) { said.push(d.innerText.replace(/\\s+/g, " ")); setTimeout(look, 60); } }; for (const o of document.querySelectorAll("${id} .ls-o")) o.click(); look();`);
      await t.click("alice", `${id} button.primary`);
      await t.until("alice", `return !document.querySelector("${id}") || !!document.querySelector("${id} .fb-status.err")`, 9000);
      const said = await t.ev("alice", "return window.__said");
      t.ok(`${id}: all twelve have it`, (await t.ev("alice", `return ${have}`)) === 12, [await t.ev("alice", `return ${have}`), said.slice(-1)]);
      t.ok(`${id}: it said how far it was`, said.some((x) => /Given to \d+ of 12/.test(x)), said.slice(-2));
    }
    meant(t, /Too many messages/);
  },
  "giving a badge to many can be stopped": async (t) => {
    await t.server({ people: [] }); await crowd(t, 11, "");
    await t.ev("alice", `await sendGov(s, { k: "server-setting", key: "badge", value: { id: "badge-many", e: "🌱", n: "From the start" } })`); await brake(t, 4, 700);
    await t.ev("alice", `badgeGive(s, s.g.badges.get("badge-many")); for (const o of document.querySelectorAll("#dlgBadgeGive .ls-o")) o.click();`);
    await t.click("alice", "#dlgBadgeGive button.primary"); await t.until("alice", `return badgeHas(s, "badge-many").length >= 3`);
    await t.click("alice", "#dlgBadgeGive button", "Cancel"); await t.wait(300);
    const n = await t.ev("alice", `return badgeHas(s, "badge-many").length`), says = await t.text("alice", "#toast.show");
    t.ok("it says what is done", says.join() === `Stopped: given to ${n} of 12`, [n, says]);
    await t.wait(900);
    t.ok("and nobody gets it after that", (await t.ev("alice", `return badgeHas(s, "badge-many").length`)) === n);
    meant(t, /Too many messages/);
  },
  "many settings go out no faster than the database takes them": async (t) => {
    await t.ev("alice", "return 1");
    const at = await t.ev("alice", `MANY.open = [[3, 400], [100, 6e4]]; const at = [], fake = { g: {} }; await sendMany(fake, [1, 2, 3, 4, 5, 6, 7, 8], (x) => x !== 5 && Promise.resolve(at.push(Date.now()))); return at`);
    t.ok("three at once, then a wait", at.length === 7 && at.slice(3).every((x, i) => x - at[i] >= 395) && at[2] - at[0] < 200, at);
  },
  "lifting the panic button turns down everyone who asked, however many": async (t) => {
    await t.server({ protect: true, people: [] });
    await t.ev("alice", `await sendGov(s, { k: "server-setting", key: "panic", value: "on" }); for (let i = 9001; i <= 9009; i++) s.joinReqs.set(String(i), { req: String(i), uid: s.me.slice(0, -4) + String(i), n: "Raider " + i, at: new Date(Date.now() + 1000).toISOString(), inv: "none", ek: ID.ek });`);
    await brake(t, 5, 600);
    await t.ev("alice", "panicOff(s)"); await t.click("alice", "#dlgConfirm button.primary");
    await t.until("alice", `return !document.querySelector("#dlgConfirm") || !!document.querySelector("#dlgConfirm .fb-status.err")`, 9000);
    t.ok("nobody waits any more, and it is lifted", (await t.ev("alice", "return [openJoins(s).length, !!s.g.panic].join()")) === "0,false", [await t.ev("alice", "return [openJoins(s).length, !!s.g.panic]"), await t.text("alice", "#dlgConfirm")]);
    // two more, and the message after theirs, the lift itself, is the one too many
    await t.ev("alice", `await sendGov(s, { k: "server-setting", key: "panic", value: "on" }); for (const i of [21, 22]) s.joinReqs.set("req-raider-" + i, { req: "req-raider-" + i, uid: s.me.slice(0, -4) + String(1000 + i), n: "Raider " + i, at: new Date(Date.now() + 1000).toISOString(), inv: "none", ek: ID.ek });
      await new Promise((r) => setTimeout(r, 650)); const real = s.conn.send; let once = false; s.conn.send = async (...a) => { if (!once && !panicJoins(s).length) { once = true; throw new Error("Too many messages from your network. Wait a few minutes and try again."); } return real.apply(s.conn, a); }; panicOff(s)`);
    await t.click("alice", "#dlgConfirm button.primary"); await t.until("alice", `return !document.querySelector("#dlgConfirm") || !!document.querySelector("#dlgConfirm .fb-status.err")`, 4000);
    t.ok("also when the lift itself has to wait", (await t.ev("alice", "return [openJoins(s).length, !!s.g.panic].join()")) === "0,false", [await t.ev("alice", "return [openJoins(s).length, !!s.g.panic]"), await t.text("alice", "#dlgConfirm")]);
    meant(t, /Too many messages/);
  },
  "the welcome screen after a role of its older list was deleted": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "welcome", on: true, rules: "Be kind", roles: [rid("Artist"), rid("Moderator")] }); await sendGov(s, { k: "role-delete", rid: rid("Artist") });
      await sendGov(s, { k: "role", rid: rid("Moderator"), name: "Moderator", color: null, perms: P.KICK, pv: 1, pn: 1, hoist: false, mentionable: false }); openServerSettings(s, "welcome")`);
    await (await t.page("alice")).locator(`${page} textarea`).fill("Be very kind"); await t.click("alice", save); await t.wait(250);
    t.ok("the rules can be saved", (await t.ev("alice", "return s.g.welcome.rules")) === "Be very kind", [await t.ev("alice", "return s.g.welcome.rules"), await t.text("alice", "#dlgServer .save-bar")]);
    await t.click("alice", `${page} label.fm-row`, "Show it to new people"); await t.until("alice", "return !s.g.welcome.on", 1500);
    t.ok("and it can be turned off", (await t.ev("alice", "return s.g.welcome.on")) === false);
    meant(t, /self-assignable/);
  },
  "leaving a server without protection gives its link only to who may invite": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("bob", "leaveFlow(s)");
    t.ok("Bob may invite: it is offered", (await t.text("bob", "#dlgConfirm")).join().includes("Copy its invite link"), await t.text("bob", "#dlgConfirm"));
    await t.ev("bob", `document.querySelector("#dlgConfirm")._w.close()`);
    await t.ev("alice", `await sendGov(s, { k: "role", rid: "everyone", name: "@everyone", color: null, perms: s.g.roles.get("everyone").perms & ~P.CREATE_INVITE, pv: 1, pn: 1, hoist: false, mentionable: false })`);
    await t.until("bob", "return !iCan(s, P.CREATE_INVITE)"); await t.ev("bob", "leaveFlow(s)");
    t.ok("he may not any more: it isn't", !(await t.text("bob", "#dlgConfirm")).join().includes("invite link") || !(await t.text("bob", "#dlgConfirm .ls-row")).length, await t.text("bob", "#dlgConfirm"));
  },
  "Cancel while a new server is being made": async (t) => {
    await t.server({ people: [] });
    const names = () => t.ev("alice", "return S.order.map((id) => S.servers.get(id).name).join()"), start = async () => {
      await t.ev("alice", "createFlow(s)"); await t.wait(420); await t.click("alice", "#dlgNewServer button.primary"); await t.until("alice", "return S.order.length === 2");
      await t.click("alice", "#dlgNewServer button", "Cancel");
    };
    await t.ev("alice", "const old = sendMeta; sendMeta = async (...a) => { await sleep(130); return old(...a); };"); // (as slow as a real database)
    await start(); await t.wait(1500);
    t.ok("nothing opens and no server is left", (await names()) === "Bench" && (await t.ev("alice", "return S.current === s.id && !document.querySelector('dialog[open]')")), [await names(), await t.text("alice", "dialog[open]")]);
    t.ok("nor in the database", (await t.ev("alice", "return Object.values(demoDb().servers).filter((v) => !v.deleted_at).length")) === 0);
    await t.ev("alice", `const old = serverRpc; serverRpc = async (fn, ...a) => { if (fn === "hive_server_delete") throw new Error("Failed to fetch"); return old(fn, ...a); };`);
    await start(); await t.until("alice", `return /still in your server list/.test((document.querySelector("#toast.show") || {}).textContent)`, 2500);
    t.ok("it says so when it can't be taken back", (await names()) === "Bench,Bench 2" && /Bench 2 is still in your server list: couldn't reach/.test(await t.text("alice", "#toast.show")), [await names(), await t.text("alice", "#toast.show")]);
    meant(t, /Failed to fetch/);
  },
  "a new server that got only a part of another one's layout": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "topic", id: chan("design").id, topic: "Drafts" }); let n = 0; const old = sendMeta; sendMeta = async (...a) => { if (++n === 8) throw new Error("Failed to fetch"); return old(...a); }; createFlow(s)`);
    await t.click("alice", "#dlgNewServer button.primary"); await t.until("alice", `return !!document.querySelector("dialog[open]:not(#dlgNewServer)")`);
    const box = await t.text("alice", "dialog[open]:last-of-type");
    t.ok("it can be opened as it is, or the rest tried again", /Only a part/.test(box) && /Open it as it is/.test(box) && /Try the rest again/.test(box), box);
    await t.click("alice", "dialog[open] button.primary"); await t.until("alice", `return !!document.querySelector("#dlgInvite")`);
    const made = await t.ev("alice", `const v = cur(); return [v.name, v.g.roleOrder.length, v.chOrder.map((c) => v.channels.get(c).name).join(), v.chOrder.some((c) => v.channels.get(c).topic === "Drafts")].join(" | ")`);
    t.ok("then everything is there", made === "Bench 2 | 2 | general,design | true", made);
    meant(t, /Failed to fetch/);
  },
  // not in the log that was on its way, and the live feed came a moment later: that Hive had other roles, members or keys than everybody else until it was opened again
  "a setting that changes while someone's Hive is opening the server": async (t) => {
    const made = await t.server({ people: ["bob"] });
    await t.ev("alice", 'await sendGov(s, { k: "topic", id: chan("design").id, topic: "Changed just then" })');
    await t.ev("bob", `leaveServer(s); const old = demoConn; demoConn = (...a) => { const c = old(...a), read = c.history; let first = true; c.history = async (...b) => { const l = await read(...b); if (!first) return l; first = false; await sleep(80); return l.slice(0, -1); }; return c; };
      await addServer(${JSON.stringify(made.secret)}); demoConn = old; return 0`);
    t.ok("he has it too", (await t.until("bob", 'return (chan("design") || {}).topic === "Changed just then"', 2500)) === true);
  },
  // its first row was refused, and there it was: a server that nobody owns
  "a new server on a computer whose clock is an hour off": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", "const real = Date.now.bind(Date); Date.now = () => real() + 36e5; CLOCK.off = 0; createFlow(); return 0"); await t.wait(420);
    await t.click("alice", "#dlgNewServer button.primary"); await t.wait(700);
    const says = (await t.text("alice", "#dlgNewServer")).join();
    t.ok("it says what is wrong, and there is no server yet", /Not created: the clock of this device is wrong/.test(says) && (await t.ev("alice", "return S.order.length")) === 1, says.slice(-200));
    await t.click("alice", "#dlgNewServer button.primary").catch(() => {}); await t.until("alice", 'return !!document.querySelector("#dlgInvite")');
    t.ok("again, and it is there and mine", (await t.ev("alice", "return S.order.length === 2 && cur().g.owner === cur().me && !!cur().g.prot")) === true, await t.ev("alice", "return cur().g.ignoredList"));
  },
  "a badge's page while someone else changes the badge": async (t) => {
    await t.server({ people: ["carol"] }); await boss(t);
    const set = (e, n) => `await sendGov(s, { k: "server-setting", key: "badge", value: { id: "badge-one", e: "${e}", n: "${n}" } })`, is = () => t.ev("alice", `const b = s.g.badges.get("badge-one"); return b ? b.e + " " + b.n : "gone"`);
    await t.ev("alice", `${set("🏆", "Winner")}; openServerSettings(s, "badges", "badge-one")`);
    const name = (await t.page("alice")).locator(`${page} input[type=text]`).first();
    await t.until("carol", `return (s.g.memberRoles.get(s.me) || []).length > 0 && !!s.g.badges`); await t.ev("carol", set("🏆", "Champion"));
    await t.until("alice", `return s.g.badges.get("badge-one").n === "Champion"`); await t.wait(150);
    t.ok("Carol's new name shows, and nothing waits to be saved", (await name.inputValue()) === "Champion" && !(await t.text("alice", bar)).length, [await name.inputValue(), await t.text("alice", bar)]);
    await name.fill("Best of all"); await t.ev("carol", set("🥇", "Champion")); await t.until("alice", `return s.g.badges.get("badge-one").e === "🥇"`);
    await (await t.page("alice")).locator(save).dispatchEvent("click"); await t.wait(300); // (the cursor stays in the box, as when a phone's keyboard is up)
    t.ok("saving my name keeps her emoji", (await is()) === "🥇 Best of all", await is());
    t.ok("and the page's title has it at once", (await t.text("alice", title)).join() === "Best of all", await t.text("alice", title));
    await name.fill("Once more"); await t.ev("carol", set("🥇", "")); await t.until("alice", `return !s.g.badges.has("badge-one")`);
    await t.click("alice", save); await t.wait(300);
    t.ok("one that was deleted isn't made again", (await is()) === "gone" && (await t.text("alice", title)).join() === "Badges", [await is(), await t.text("alice", title)]);
  },
  "Overview while the database can't be reached": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `window.__asked = 0; const real = demoServerRpc; demoServerRpc = async (...a) => { window.__asked++; await sleep(20); if (window.__back) return real(...a); throw new Error("TypeError: Failed to fetch"); }; PROT.sql = null; PROT.probe = null; openServerSettings(s, "overview")`);
    await t.wait(700);
    t.ok("it asks once, not without end", (await t.ev("alice", "return window.__asked")) <= 2, await t.ev("alice", "return window.__asked"));
    t.ok("and says that it can't", (await t.text("alice", page)).join().includes("Hive can't reach its database"));
    await t.ev("alice", "window.__back = true"); await t.click("alice", `${page} button`, "Try again"); await t.wait(200);
    t.ok("until it can", !(await t.text("alice", page)).join().includes("can't reach") && (await (await t.page("alice")).locator(`${page} button`, { hasText: "Protect it" }).isEnabled()));
    meant(t, /Failed to fetch/);
  },
  "a new icon for the server, while something else in it changes": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `openServerSettings(s, "overview")`);
    const p = await t.page("alice"), png = Buffer.from(await t.ev("alice", `const c = mkEl("canvas", { width: 40, height: 30 }); c.getContext("2d").fillRect(5, 5, 20, 20); const b = await new Promise((r) => c.toBlob(r, "image/png")); return [...new Uint8Array(await b.arrayBuffer())]`));
    const [box] = await Promise.all([p.waitForEvent("filechooser"), t.click("alice", `${page} .srv-hero-i button`)]);
    await box.setFiles({ name: "icon.png", mimeType: "image/png", buffer: png }); await p.locator("dialog[open] button", { hasText: "Use this picture" }).waitFor();
    await t.ev("bob", `await setName("Bobby")`); await t.until("alice", `return !!uid("Bobby")`); await t.wait(150);
    await t.click("alice", "dialog[open] button", "Use this picture"); await t.wait(300);
    t.ok("it shows, and waits to be saved", (await p.locator(`${page} .srv-hero-i img`).count()) === 1 && (await t.text("alice", bar)).join() === "Unsaved changes", [await p.locator(`${page} .srv-hero-i img`).count(), await t.text("alice", bar)]);
  },
  "a command takes the emoji of its own server, not those of the chat behind it": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), f = p.locator("#dlgCommand"), box = f.locator("textarea");
    await t.ev("alice", `const c = document.createElement("canvas"); c.width = c.height = 32; c.getContext("2d").fillRect(4, 4, 24, 24); const b = new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer());
      const add = async (s, id, name) => sendGov(s, { k: "emoji", id, name, img: await uploadImage(s, b, false) }), first = s;
      await add(s, "emoji-party", "party"); await createServer("Behind", false); const o = [...S.servers.values()].find((x) => x.name === "Behind"); await add(o, "emoji-other", "other"); await add(o, "emoji-wrong", "party"); await openServer(o.id);
      openServerSettings(first, "commands"); scmdDialog(first)`);
    await f.locator("input").first().fill("hey"); await box.fill("Now :party: and :other:"); await box.press("End");
    await t.click("alice", "#dlgCommand button[aria-label^='Add an emoji']"); await t.wait(200);
    const own = await p.locator(".pk-cell[title*=':'], .pk-sec").first().innerHTML();
    t.ok("the picker has this server's emoji, not the other one's", /emoji-party/.test(own) && !/emoji-other|emoji-wrong/.test(own), own.slice(0, 300));
    await p.keyboard.press("Escape"); await t.wait(420);
    await p.locator("#dlgCommand footer button.primary").click(); await t.until("alice", `return s.g.cmds && s.g.cmds.has("hey")`);
    t.ok("the answer has it", (await t.ev("alice", `return s.g.cmds.get("hey").t`)) === "Now <:party:emoji-party> and :other:", await t.ev("alice", `return s.g.cmds.get("hey").t`));
    await t.until("alice", `return !document.querySelector("#dlgCommand")`); await t.wait(420);
    await t.click("alice", `${page} .ls-main`, "/hey");
    t.ok("changing it shows the name, not a code", (await box.inputValue()) === "Now :party: and :other:", await box.inputValue());
    await box.fill("Now :party: or hi:party:"); await p.locator("#dlgCommand footer button.primary").click(); await t.until("alice", `return / or /.test(s.g.cmds.get("hey").t)`);
    t.ok("and saves the emoji again", (await t.ev("alice", `return s.g.cmds.get("hey").t`)) === "Now <:party:emoji-party> or hi:party:", await t.ev("alice", `return s.g.cmds.get("hey").t`));
    meant(t, /loadEmojiData/); // (the names of all emoji come from the net)
  },
  "a command's window while someone else changes, deletes or adds commands": async (t) => {
    await t.server({ people: ["carol"] }); await boss(t); const p = await t.page("alice"), f = p.locator("#dlgCommand"), go = f.locator("footer button.primary");
    const cmd = (who, c, text, d) => t.ev(who, `await sendGov(s, ${JSON.stringify({ k: "server-setting", key: "cmd", value: { c, t: text, d } })})`);
    await cmd("alice", "wifi", "Old answer", "Old words"); await t.until("carol", `return !!s.g.cmds && s.g.cmds.has("wifi") && iCan(s, P.MANAGE_SERVER)`);
    await t.ev("alice", `openServerSettings(s, "commands"); scmdDialog(s, scmdList(s)[0])`);
    await cmd("carol", "wifi", "New answer", "Old words"); await t.until("alice", `return s.g.cmds.get("wifi").t === "New answer"`);
    await f.locator("input").nth(1).fill("How to get online"); await go.click(); await t.until("alice", `return s.g.cmds.get("wifi").d === "How to get online"`);
    t.ok("saving another description leaves the new answer alone", (await t.ev("alice", `return s.g.cmds.get("wifi").t`)) === "New answer", await t.ev("alice", `return s.g.cmds.get("wifi")`));
    await t.until("alice", `return !document.querySelector("#dlgCommand")`); await t.ev("alice", `scmdDialog(s, scmdList(s)[0])`);
    await cmd("carol", "wifi", ""); await t.until("alice", `return !s.g.cmds.has("wifi")`); await f.locator("textarea").fill("Mine"); await t.wait(420); await go.click(); await t.wait(400);
    t.ok("one that was deleted doesn't come back, and the window says so", !(await t.ev("alice", `return s.g.cmds.has("wifi")`)) && /was deleted meanwhile/.test(await t.text("alice", "#dlgCommand footer")), await t.text("alice", "#dlgCommand footer"));
    await t.ev("alice", `document.querySelector("#dlgCommand")._w.close(); scmdDialog(s)`); await f.locator("input").first().fill("abcdefghijklmnopq");
    t.ok("17 letters are one too many, and it counts to 16", /17\/16/.test(await t.text("alice", "#dlgCommand .fm-count")) && /up to 16/.test(await t.text("alice", "#dlgCommand .fm-field.bad")), await t.text("alice", "#dlgCommand .fm-count"));
    await f.locator("input").first().fill("last"); await f.locator("textarea").fill("One too many"); await t.ev("alice", `for (let i = 0; i < 50; i++) s.g.cmds.set("c" + i, { c: "c" + i, t: "x", d: "" })`); await go.click(); await t.wait(400);
    t.ok("a 51st isn't made, and the window says why", /All 50 places are taken/.test(await t.text("alice", "#dlgCommand footer")) && !(await t.ev("alice", `return s.g.audit.some((a) => / \\/last$/.test(a.desc))`)), await t.text("alice", "#dlgCommand footer"));
  },
  "a new badge when someone else has just made the last one that fits": async (t) => {
    await t.server({ people: [] }); await t.ev("alice", `openServerSettings(s, "badges"); badgeEdit(s)`);
    await (await t.page("alice")).getByPlaceholder("Winner 2026").fill("One too many"); await t.wait(420);
    await t.ev("alice", `s.g.badges = new Map(Array.from({ length: 40 }, (_, i) => ["badge-no" + i, { id: "badge-no" + i, e: "🏆", n: "No " + i }]))`);
    await t.click("alice", "#dlgBadge footer button.primary"); await t.wait(400);
    t.ok("it isn't made, and the window says why", /All 40 places are taken/.test(await t.text("alice", "#dlgBadge footer")) && !(await t.ev("alice", `return s.g.audit.some((a) => /One too many/.test(a.desc))`)), await t.text("alice", "#dlgBadge footer"));
  },
  "who asks to join shows up on the open panic page, and beside Invites": async (t) => {
    await t.server({ protect: true, people: [] });
    await t.ev("alice", `await createInvite(s, 604800, 0); await sendGov(s, { k: "server-setting", key: "approval", value: "manual" }); await sendGov(s, { k: "server-setting", key: "panic", value: "on" }); protSoon(s, 0); openServerSettings(s, "panic")`); await t.wait(700);
    // (as a request arrives: lobbyRow. Its id is its row's)
    await t.ev("alice", `s.joinReqs.set("9001", { req: "9001", uid: s.me.slice(0, -4) + "1001", n: "Zoe", at: new Date(Date.now() + 1000).toISOString(), inv: [...s.g.invites.keys()][0], ek: ID.ek }); protSoon(s, 0)`);
    await t.wait(500);
    t.ok("the panic page counts her", /One person asked to join/.test(await t.text("alice", `${page} .pan-now`)), await t.text("alice", `${page} .pan-now`));
    await t.ev("alice", `await sendGov(s, { k: "server-setting", key: "panic", value: "off" }); srvGo("overview")`); await t.wait(700);
    const tab = async () => (await t.text("alice", "#dlgServer .us-tab")).find((x) => /^Invites/.test(x));
    const one = await tab(); await t.ev("alice", `s.joinReqs.set("9002", { ...s.joinReqs.get("9001"), req: "9002", uid: s.me.slice(0, -4) + "1002", n: "Yan" }); protSoon(s, 0)`); await t.wait(500);
    t.ok("the menu counts the next one too", /1/.test(one) && /2/.test(await tab()), [one, await tab()]);
  },
  "an emoji that has finished uploading leaves the name someone is typing alone": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), box = p.locator("#dlgServer .own-edit input");
    const png = await t.ev("alice", `const c = document.createElement("canvas"); c.width = c.height = 32; c.getContext("2d").fillRect(4, 4, 24, 24); const b = new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer());
      await sendGov(s, { k: "emoji", id: "emoji-party", name: "party", img: await uploadImage(s, b, false) }); const real = s.conn.upload; s.conn.upload = async (...a) => { await new Promise((r) => setTimeout(r, 600)); return real.apply(s.conn, a); }; openServerSettings(s, "emoji"); return [...b]`);
    await p.locator("#dlgServer .own-file").setInputFiles({ name: "new one.png", mimeType: "image/png", buffer: Buffer.from(png) });
    await t.click("alice", `${page} .ls-main`, ":party:"); await box.fill("confetti");
    await t.until("alice", `return s.g.emoji.size === 2`); await t.wait(300);
    t.ok("the box still has what was typed", (await box.count()) === 1 && (await box.inputValue()) === "confetti", (await box.count()) && (await box.inputValue()));
    await box.press("Enter"); await t.until("alice", `return s.g.emoji.get("emoji-party").name === "confetti"`);
  },
  "a channel deleted while the statistics are counted doesn't stop them": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `for (const n of ["one", "two", "three"]) await sendGov(s, { k: "channel", id: rand(9), name: n }); const real = s.conn.history; s.conn.history = async (...a) => { await new Promise((r) => setTimeout(r, 150)); return real.apply(s.conn, a); }; openServerSettings(s, "stats")`);
    await t.click("alice", `${page} .ls-empty button`, "Count"); await t.wait(50);
    await t.ev("alice", `await sendGov(s, { k: "delete-channel", id: chan("three").id })`); await t.wait(1300);
    t.ok("it gets to the end", !(await t.ev("alice", "return ST.busy")) && !/Stop/.test((await t.text("alice", `${page} .st-run:not(.done)`)).join()), await t.text("alice", `${page} .st-run`));
  },
  "whom a role may rename is asked once, also with Administrator on": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "role", rid: rid("Artist"), name: "Artist", color: null, perms: P.ADMIN | P.MANAGE_NICKNAMES, pv: 1, pn: 1, hoist: false, mentionable: false }); roleTabGo("perms"); openServerSettings(s, "roles", rid("Artist"))`);
    const n = async () => (await t.text("alice", `${page} label.fm-row`)).filter((x) => /^Also rename people with the same/.test(x)).length;
    await t.click("alice", `${page} .fm-fold > summary`, "One by one"); const both = await n(); await t.click("alice", `${page} label.fm-row`, "Administrator"); const nick = await n(); await t.click("alice", `${page} label.fm-row`, "Manage nicknames");
    t.ok("once with both on, once with Manage nicknames alone, not without it", [both, nick, await n()].join() === "1,1,0", [both, nick, await n()]);
  },
  "taking trust away says nothing before it is answered": async (t) => {
    await t.ev("alice", `accountRpc = async (fn, a) => (fn === "hive_mgr_users" ? [{ username: "bee", trusted: true, by: "queen", at: "2026-12-01T10:00:00Z" }] : { trusted: a.p_on }); trustDialog()`);
    const says = async () => (await t.text("alice", "#dlgTrust .trust-found .ls-acts")).join();
    await t.click("alice", "#dlgTrust .trust-found button", "Take away"); await t.wait(420);
    t.ok("nothing is saved while the question is open", (await says()) === "Take away…", await says());
    await t.click("alice", "#dlgConfirm button", "Cancel"); await t.wait(300);
    t.ok("nor after Cancel", (await says()) === "Take away…", await says());
  },
  "a group of roles keeps its name, also when it starts like one of Hive's icons": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "role-pick", groups: [{ id: "grp-club", name: "🔒 Club", one: false, roles: [rid("Artist")] }, { id: "grp-music", name: "music fans", one: false, roles: [rid("Moderator")] }] })`);
    for (const tab of ["welcome", "roles"]) {
      await t.ev("alice", `openServerSettings(s, "${tab}")`);
      const r = await t.ev("alice", `return [...document.querySelectorAll("#dlgServer .us-content .fm-row .fm-t")].filter((x) => /Club|fans/.test(x.textContent)).map((x) => x.textContent + (x.querySelector(".ui-ico") ? " (an icon)" : ""))`);
      t.ok("on the page " + tab, r.join() === "🔒 Club,music fans", r);
    }
  },
  "deleting a role that is the lowest one of a channel": async (t) => {
    await t.server({ people: ["bob"] });
    const asks = async (role) => { await t.ev("alice", `deleteRoleFlow(s, rid("${role}")); return 0`); const says = (await t.text("alice", "#dlgConfirm")).join(); await t.ev("alice", 'document.querySelector("#dlgConfirm")._w.close(); return 0'); return says; };
    await t.ev("alice", 'await sendGov(s, { k: "channel-settings", id: chan("design").id, minRole: rid("Artist") })');
    const says = await asks("Artist"), other = await asks("Moderator");
    t.ok("the question says that the channel closes, also for Bob, whose top role is higher", /1 person loses it, and what it lets them do\. It is the lowest role of #design: after that only the owner and administrators can open it/.test(says), says);
    t.ok("and nothing of it for another role", !/lowest role/.test(other), other);
    await t.ev("alice", 'await sendGov(s, { k: "role-delete", rid: rid("Artist") })');
    t.ok("so it is", (await t.until("bob", 'return !canSee(s, chan("design").id)', 2500)) === true && (await t.ev("alice", 'return canSee(s, chan("design").id)')) === true);
  },
  "one more group of roles than a server can have": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `const l = []; for (let i = 0; i < 10; i++) { const r = rand(9); await sendGov(s, { k: "role", rid: r, name: "Colour " + i, color: null, perms: 0, pv: 1, pn: 1 }); l.push({ id: "group-" + i, name: "Group " + i, one: false, roles: [r] }); }
      await sendGov(s, { k: "role-pick", groups: l }); roleTabGo("pick"); openServerSettings(s, "roles", rid("Artist"))`);
    await t.click("alice", `${page} label.fm-row`, "People can pick it themselves"); await t.click("alice", `${page} .fm-pick button, ${page} .fm-opt, ${page} .chip`, "New group");
    await (await t.page("alice")).locator(`${page} input[type=text]`).first().fill("One more"); await t.click("alice", save); await t.wait(400);
    const says = (await t.text("alice", "#dlgServer .save-bar")).join(), on = await t.ev("alice", `return document.querySelector("${page} .us-switch").checked`);
    t.ok("it says why it isn't saved, and what was chosen stays", /Not saved: there are 10 groups already/.test(says) && on, [says, on]);
  },
  "a new picture for an emoji that someone renames or deletes meanwhile": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    const png = await t.ev("alice", `const c = document.createElement("canvas"); c.width = 300; c.height = 200; const g = c.getContext("2d"); g.fillStyle = "#3a6"; g.fillRect(20, 20, 200, 120); const b = new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer());
      await sendGov(s, { k: "emoji", id: "emoji-party", name: "party", img: await uploadImage(s, b, false) }); return [...b]`);
    const swap = async (meanwhile) => { // (their event arrives while the picture is being cut)
      const [file] = await Promise.all([p.waitForEvent("filechooser"), t.ev("alice", `window.__was = s.g.emoji.get("emoji-party").img.p; cemoSwap(s, s.g.emoji.get("emoji-party")); return 1`)]);
      await file.setFiles({ name: "new.png", mimeType: "image/png", buffer: Buffer.from(png) }); await t.until("alice", `return !!document.querySelector("#dlgCrop")`);
      await t.ev("alice", `await sendGov(s, ${JSON.stringify(meanwhile)})`); await t.wait(420); await t.click("alice", "#dlgCrop button.primary"); await t.wait(700);
      return t.ev("alice", `const e = s.g.emoji.get("emoji-party"); return e ? e.name + (e.img.p !== window.__was ? ", new picture" : "") : "gone"`);
    };
    const one = await swap({ k: "emoji", id: "emoji-party", name: "confetti" }); t.ok("the new name stays", one === "confetti, new picture", one);
    const two = await swap({ k: "emoji-delete", id: "emoji-party" }), said = await t.text("alice", "#toast.show"); t.ok("a deleted one stays away, and it says so", two === "gone" && /was deleted meanwhile/.test(said), [two, said]);
  },
  "a list with nothing in it has its button in the middle, any other at the top": async (t) => {
    await t.server({ people: ["bob"] }); await t.ev("alice", `for (const r of s.g.roleOrder.slice()) await sendGov(s, { k: "role-delete", rid: r })`);
    const at = (id) => t.ev("alice", `document.querySelector("#dlgServer[open]") ? srvGo("${id}") : openServerSettings(s, "${id}"); const d = document.querySelector("#dlgServer"); return [d.querySelectorAll(".us-head-b button").length, [...d.querySelectorAll(".us-content .ls-empty button")].map((b) => b.classList.contains("primary")).join()].join("|")`);
    for (const [id, primary, add] of [["roles", true, `{ k: "role", rid: rand(9), name: "First", color: null, perms: 0, pv: 1, pn: 1, hoist: false, mentionable: false }`], ["bans", false, `{ k: "ban", uid: uid("Bob") }`],
      ["badges", true, `{ k: "server-setting", key: "badge", value: { id: "badge-first", e: "🏆", n: "First" } }`], ["commands", true, `{ k: "server-setting", key: "cmd", value: { c: "first", t: "Hello", d: "" } }`]]) {
      const none = await at(id); await t.ev("alice", `await sendGov(s, ${add})`); const one = await at(id);
      t.ok(id, none === `0|${primary}` && one === "1|", [none, one]);
    }
    t.ok("a badge nobody has, too", (await t.ev("alice", `srvGo("badges", "badge-first"); const d = document.querySelector("#dlgServer"); return [d.querySelectorAll(".us-head-b button").length, d.querySelectorAll(".bdg-who .ls-empty button.primary").length].join()`)) === "0,1");
  },
  "a window that is only there to be read has no button at the bottom": async (t) => {
    await t.server({ people: [] });
    const foot = (id) => t.ev("alice", `const f = document.querySelector("${id} footer"); return [f.hidden, f.querySelectorAll("button").length, !!document.querySelector("${id} .dlg-x")].join()`);
    await t.ev("alice", `openWelcome(s)`); t.ok("Welcome, with nothing to pick", (await foot("#dlgWelcome")) === "true,0,true", await foot("#dlgWelcome"));
    await t.ev("alice", `document.querySelector("#dlgWelcome")._w.close(); madeBox({ s, part: "Its picture isn't saved.", rest: null })`); t.ok("what is missing in a new server", (await foot("#dlgMade")) === "true,0,true", await foot("#dlgMade"));
  },
  "what is changed while a role or the overview is being saved waits for the next Save": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), first = p.locator(`${page} input[type=text]`).first();
    await t.ev("alice", `const real = s.conn.send; s.conn.send = async (...a) => { await new Promise((r) => setTimeout(r, 400)); return real.apply(s.conn, a); }; roleTabGo("look"); openServerSettings(s, "roles", rid("Artist"))`);
    await first.fill("Painter"); await t.click("alice", save); await t.click("alice", `${page} label.fm-row`, "Anyone can @mention it");
    await t.until("alice", `return !!rid("Painter")`); await t.wait(250);
    t.ok("a role", (await t.ev("alice", `return !!SD.draft && SD.draft.mentionable !== s.g.roles.get(rid("Painter")).mentionable`)) && (await t.text("alice", bar)).join() === "Unsaved changes" && (await t.text("alice", title)).join() === "Painter", [await t.text("alice", title), await t.text("alice", "#dlgServer .save-bar")]);
    await t.ev("alice", `SD.draft = null; srvGo("overview", "", { sure: true })`);
    await p.locator(`${page} textarea`).first().fill("For sailors"); await t.click("alice", save); await first.fill("Bench two");
    await t.until("alice", `return s.g.profile.desc === "For sailors"`); await t.wait(250); await first.press("Tab"); await t.wait(100);
    t.ok("the overview", (await first.inputValue()) === "Bench two" && (await t.text("alice", bar)).join() === "Unsaved changes", [await first.inputValue(), await t.text("alice", "#dlgServer .save-bar")]);
  },
  "picking roles while a moderator takes one away": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await sendGov(s, { k: "role-pick", groups: [{ id: rand(9), name: "Interests", one: false, roles: [rid("Artist"), rid("Moderator")] }] })`);
    await t.until("bob", `return rpHeld(s).size === 2`); await t.ev("bob", `openRolePicker(s)`);
    await t.ev("alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [rid("Moderator")] })`); await t.until("bob", `return rpHeld(s).size === 1`);
    await t.click("bob", "#dlgRolePick label", "Moderator"); await t.click("bob", "#dlgRolePick footer button.primary");
    await t.until("bob", `return !rpHeld(s).has(rid("Moderator"))`); await t.wait(200);
    t.ok("what was taken doesn't come back with Save", (await t.ev("bob", `return rpHeld(s).size`)) === 0, await t.ev("bob", `return [...rpHeld(s)].map((r) => s.g.roles.get(r).name)`));
  },
  "every way to a server's Protection has one name and ends at its button": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), clear = `for (const d of document.querySelectorAll("dialog[open]")) d.close(); await new Promise((r) => setTimeout(r, 60));`;
    for (const [from, open, name] of [["the page Invites", `openServerSettings(s, "invites")`, "Go to Protection"], ["the page Panic button", `openServerSettings(s, "panic")`, "Go to Protection"], ["a channel's page AI", `openChannelSettings(s, s.current, "ai")`, "Go to Protection"], ["the window Invite people", "openInviteDialog(s)", "Protect…"]]) {
      await t.ev("alice", `${clear} ${open}`); const b = p.locator("dialog[open]").last().getByRole("button", { name, exact: true }); const there = await b.waitFor({ timeout: 1500 }).then(() => true, () => false); if (there) { await b.click(); await t.wait(250); }
      const at = await t.ev("alice", `const a = document.activeElement, r = a.getBoundingClientRect(); return [a.textContent, r.top > 0 && r.bottom < innerHeight]`); t.ok("from " + from, there && at[0] === "Protect it…" && at[1], [there, at]);
    }
  },
  "the list of members is in the order of the names that it shows": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await t.ev("alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [] }); await sendGov(s, { k: "nick", uid: uid("Bob"), nick: "Guest 10" }); await sendGov(s, { k: "nick", uid: uid("Carol"), nick: "Guest 9" })`);
    await t.until("alice", `return /Guest 9/.test($("memberList").innerText) && /Guest 10/.test($("memberList").innerText)`); await t.wait(150);
    await t.until("alice", `return !(s.g.memberRoles.get(uid("Bob")) || []).length`);
    const l = await t.ev("alice", `return [...document.querySelectorAll("#memberList li:not(.mgroup)")].map((e) => (/alice|Guest \\d+/i.exec(e.innerText) || [""])[0])`);
    t.ok("Guest 9 comes before Guest 10, whatever they are called behind their nicknames", JSON.stringify(l.slice(-2)) === JSON.stringify(["Guest 9", "Guest 10"]), l);
  },
};
