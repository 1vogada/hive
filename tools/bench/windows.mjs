// tools/bench/windows.mjs: every window of Hive and how to open it, for menus.mjs `boxes` (and for whoever wants pictures of
// them all). A new window gets a line here. The code runs inside the app with these at hand: s the open server, c its open
// channel's id, chan that channel, me, m the last message, bob someone else.
export const NEEDS = `const s = cur(), c = s.current, chan = s.channels.get(c), me = s.me, m = boxFor(s, c).rows.filter((x) => x.t && x.kind !== "poll").slice(-1)[0], bob = ([...s.g.roster.values()].find((r) => r.uid !== me) || { uid: "b0b".padEnd(64, "0") }).uid;`;
// what some of them need to be there first: roles (one group to pick from), a badge, a role that ends, a call-less channel
export const SETUP = `(async () => {
  const s = cur(), rids = [rand(9), rand(9), rand(9)];
  for (const [i, n] of ["Moderator", "Artist", "Early bird"].entries()) await sendGov(s, { k: "role", rid: rids[i], name: n, color: ["#3498db", "#e91e63", "#2ecc71"][i], perms: 0, pv: 1, pn: 1, hoist: !i, mentionable: true });
  await sendGov(s, { k: "role-pick", groups: [{ id: rand(9), name: "Interests", max: 0, roles: rids.slice(1) }] });
  await sendGov(s, { k: "server-setting", key: "badge", value: { id: rand(6), e: "\u{1F3C6}", n: "Champion" } });
})()`;
const PLUG = `{ key: "counter", sid: null, rec: { src: "url" }, man: { id: "counter", name: "Word counter", reasons: {} }, frames: new Set() }`; // (as much of a running plugin as Hive's questions need)
export const WINDOWS = {
  // chat
  "new channel": "addChannelFlow(s)", "rename channel": "renameChannel(s, c)", "delete channel": "deleteChannel(s, c)", "clear channel": "clearChannelFlow(s, c)",
  "export channel": "exportChannelFlow(s, c)", "new server": "createFlow()", "join a server": "joinFlow()", "leave server": "leaveFlow(s)", "new group": "groupCreateFlow()",
  "forward": "forwardFlow(s, m)", "jump to a date": "jumpDateDialog()", "remind me": "remindDialog(s, m)", "quick switcher": "quickSwitcher()",
  "folder": "folderDialog({ id: 'x', name: 'Work', color: '', ids: [s.id] })", "what's new": "openNews()", "install": "installHelp()", "shortcuts": "shortcutSheet()",
  // the message box
  "poll": "openPollDialog('main')", "checklist": "openChecklistDialog('main')", "event": "openEventDialog('main')", "time": "timeDialog('main')", "table": "tableDialog('main')", "maths": "mathsDialog('main')",
  "send later": "laterCustom('Send later')", "scheduled messages": "laterList('main')", "check before sending": "sendCheckDialog(s, 'main', { chId: c, box: boxFor(s, c), payload: { k: 'msg', t: 'Hello everyone' } }, true)",
  "whiteboard": "wbOpen(s, c, null, { id: b64u(crypto.getRandomValues(new Uint8Array(12))), k: b64u(crypto.getRandomValues(new Uint8Array(32))) })", "task": "taskDialog(s, { m, key: null, text: 'Fix the build', task: null })",
  // people
  "profile": "openProfile(s, me, 'Erin')", "edit profile": "editProfileDialog()", "custom status": "customStatusDialog()",
  "ban": "modFlow(s, bob, 'Bob', 'ban')", "kick": "modFlow(s, bob, 'Bob', 'kick')", "timeout": "modFlow(s, bob, 'Bob', 'timeout')", "warn": "warnFlow(s, bob, 'Bob')", "role for a while": "roleForDialog(s, me)",
  // the server
  "invite people": "openInviteDialog(s)", "invite as a QR code": "qrDialog(s, 'https://hive.example/#join=abc', 'Works for 7 days')", "welcome": "openWelcome(s)", "roles to pick": "openRolePicker(s)", "post the role picker": "rpPostDialog(s)",
  "command": "scmdDialog(s)", "badge": "badgeEdit(s)", "delete server": "deleteServerFlow(s)",
  // the account
  "sign in": "accountDialog('signin')", "sign up": "accountDialog('signup')", "recovery code": "accountDialog('recover')", "change password": "accountDialog('change')", "setup": "setupWizard({ again: true })",
  "trust this device": "trustDialog()", "backup": "backupFlow()", "backup made": "exportedBox(12345, { chats: [{ m: [1, 2] }], bad: ['Home › #general'] })", "sign out": "usLogout()",
  // plugins
  "plugin gallery": "plGallery()", "plugin in the gallery": "plGallery({ s, id: 'dice' })", "plugin permissions": "plPermManager({})", "server plugins": "splDialog(s)",
  "add a plugin": "plSetOn('ai-helper', true)", "add a plugin to a server": "splTurnOnFlow(s, 'dice')", "plugins from outside": "plDevFlow(true)", "plugin from a link": "plUrlFlow()",
  "a plugin asks": `plAskPerm(${PLUG}, { surface: "background" }, "messages:read:current", "To count them", 1)`, "a plugin sends": `plAskSend(${PLUG}, { surface: "background" }, s, chan, "Hello everyone", null)`,
  // bots
  "bot without approval": "(() => { const p = botDirect(botDefaults(), 'Claude', () => {}); document.body.append(p); [...p.querySelectorAll('input')].pop().click(); p.remove(); })()",
};
