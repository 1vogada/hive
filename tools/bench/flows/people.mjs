// Server settings and what they are about: roles, members, bans, the audit log, badges, commands, emoji, a new server; and the profile card

// Carol may do anything too, from a role above the others
const boss = (t) => t.ev("alice", `const r = rand(9); await sendGov(s, { k: "role", rid: r, name: "Boss", color: null, perms: P.ADMIN, pv: 1, pn: 1, hoist: false, mentionable: false });
  await sendGov(s, { k: "role-order", ids: [r, ...s.g.roleOrder.filter((x) => x !== r)] }); await sendGov(s, { k: "member-roles", uid: uid("Carol"), roles: [r] });`);
const page = "#dlgServer .us-content", title = "#dlgServer .us-head h2", save = "#dlgServer .save-bar button.primary", bar = "#dlgServer .save-bar.dirty .save-note";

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
};
