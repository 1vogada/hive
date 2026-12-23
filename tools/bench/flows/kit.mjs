// the shared parts (src/kit/) as people meet them
export const cases = {
  "a role two people change at the same time": async (t) => {
    await t.server({ people: ["bob"] });
    t.ok("Bob is in, with both roles", (await t.until("bob", "return (s.g.memberRoles.get(s.me) || []).length === 2")) === true, await t.ev("bob", "return [...s.g.memberRoles]"));
  },
};
