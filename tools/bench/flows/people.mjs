// Server settings and what they are about: roles, members, bans, the audit log, badges, commands, emoji, a new server; and the profile card

// Carol may do anything too, from a role above the others
const boss = (t) => t.ev("alice", `const r = rand(9); await sendGov(s, { k: "role", rid: r, name: "Boss", color: null, perms: P.ADMIN, pv: 1, pn: 1, hoist: false, mentionable: false });
  await sendGov(s, { k: "role-order", ids: [r, ...s.g.roleOrder.filter((x) => x !== r)] }); await sendGov(s, { k: "member-roles", uid: uid("Carol"), roles: [r] });`);
// n people more, on Alice's side alone (nobody has to open so many apps)
const crowd = (t, n, more) => t.ev("alice", `const a = s.g.roster.get(s.me); for (let i = 1; i <= ${n}; i++) { const u = s.me.slice(0, -4) + String(1000 + i), name = "Person " + i; s.g.roster.set(u, { ...a, uid: u, name }); ${more} }`);
const page = "#dlgServer .us-content", title = "#dlgServer .us-head h2", save = "#dlgServer .save-bar button.primary", bar = "#dlgServer .save-bar.dirty .save-note";
// failures that a case makes on purpose are written to the console: not a fault then
const meant = (t, re) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };

export const cases = {
  "saving a role keeps what someone else changed in it meanwhile": async (t) => {
    await t.server({ people: ["carol"] }); await boss(t);
    await t.ev("alice", `roleTabGo("perms"); openServerSettings(s, "roles", rid("Artist"))`);
    await t.click("alice", `${page} label.fm-row`, "Kick members");
    await t.until("carol", `return (s.g.memberRoles.get(s.me) || []).length > 0`);
    await t.ev("carol", `await sendGov(s, { k: "role", rid: rid("Artist"), name: "Painter", color: "#00aa55", perms: P.TIMEOUT, pv: 1, pn: 1, hoist: true, mentionable: false })`);
    await t.until("alice", `return !!rid("Painter")`);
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
  "times in Server settings go by the 24-hour setting": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `prefs.clock = "24"; await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [rid("Artist")], ends: { [rid("Artist")]: Math.round(nowSrv()) + 864e5 } }); openServerSettings(s, "members")`);
    const chip = await t.ev("alice", `return document.querySelector("#dlgServer .role-chip[title]").title`);
    await t.ev("alice", `srvGo("audit")`);
    const log = await t.ev("alice", `return [...document.querySelectorAll("#dlgServer .aud")].slice(0, 2).map((x) => x.textContent + " " + x.querySelector("time").title)`);
    t.ok("no am or pm", [chip, ...log].every((x) => /\d\d:\d\d/.test(x) && !/[ap]\.?m\b/i.test(x)), [chip, ...log]);
  },
};
