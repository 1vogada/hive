// tools/bench/windows.mjs: every window of Hive and how to open it, for menus.mjs `boxes` (and for whoever wants pictures of
// them all). A new window gets a line here. The code runs inside the app with these at hand: s the open server, c its open
// channel's id, chan that channel, me, m the last message, bob someone else, BK what is in a small backup.
export const NEEDS = `const s = cur(), c = s.current, chan = s.channels.get(c), me = s.me, m = boxFor(s, c).rows.filter((x) => x.t && x.kind !== "poll").slice(-1)[0], bob = ([...s.g.roster.values()].find((r) => r.uid !== me) || { uid: "b0b".padEnd(64, "0") }).uid,
  BK = { v: 1, at: Date.now() - 3e8, name: "Erin", keys: {}, chats: [{ where: "Home", ch: "general", m: [{ at: Date.now() - 4e8, n: "Bob", t: "Hello" }] }] };`;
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
  "clone a channel": "cloneChannelFlow(s, c)",
  "new post": "newPostDialog(s, chan)", "new media post": "newPostDialog(s, { ...chan, type: 'media' })",
  "who can open or do more here": "(openChannelSettings(s, c, 'perms'), chPermsAdd(s, chan))", "let AI read a channel": "aiSwitch(s, chan, 'members')", "a channel for people only": "aiSwitch(s, chan, 'none')",
  "encrypt a channel": "encryptChannelFlow(Object.assign(Object.create(s), { channels: new Map([[c, { ...chan, plain: true }]]), ks: { m: {}, o: null }, g: Object.assign(Object.create(s.g), { prot: {} }) }), c)", "files from before": "encFilesDialog(s, chan, [{ p: s.id.slice(0, 8) + '/aa11bb22.bin', name: 'plan.pdf' }])",
  "edit history": "(s.eh = true, s.ehLog = [{ id: 0, on: true }], ehOpen(s, { ...m, t0: 'Hello', t: 'Hello again', eds: [{ rid: 9e9, at: m.at, t: 'Hello again' }] }))", "show edit history": "ehConfirm(s)",
  "folder": "folderDialog({ id: 'x', name: 'Work', color: '', ids: [s.id] })", "what's new": "openNews()", "install": "installHelp()", "shortcuts": "shortcutSheet()",
  "new category": "addCategoryFlow(s)", "channel topic": "setTopic(s, c)", "rename server": "renameServer(s)", "new folder": "folderDialog(null, [s.id])",
  "block someone": "friendBlock('b0b'.padEnd(22, '0'), 'Bob')", "remove a friend": "(Object.assign(peerOf('b0b'.padEnd(22, '0'), true), { st: 'friend' }), friendDrop('b0b'.padEnd(22, '0')))",
  // the message box
  "poll": "openPollDialog('main')", "checklist": "openChecklistDialog('main')", "add items": "openChecklistAdd(s, { ...m, cl: { t: 'Shopping', i: ['Milk'] } }, 12)", "event": "openEventDialog('main')", "time": "timeDialog('main')", "table": "tableDialog('main')", "maths": "mathsDialog('main')", "video message": "vmsgOpen('main')",
  "send later": "laterCustom('Send later')", "scheduled messages": "laterList('main')", "check before sending": "sendCheckDialog(s, 'main', { chId: c, box: boxFor(s, c), payload: { k: 'msg', t: 'Hello everyone' } }, true)",
  "picture editor": "(async () => { const cv = document.createElement('canvas'); cv.width = 800; cv.height = 500; cv.getContext('2d').fillRect(80, 60, 400, 300); const f = new File([await new Promise((r) => cv.toBlob(r))], 'drawing.png', { type: 'image/png' }), a = { file: f, name: f.name, type: f.type, size: f.size, w: 800, h: 500 }; openImageEditor(a, $('tray'), [a]); })()",
  "whiteboard": "wbOpen(s, c, null, { id: b64u(crypto.getRandomValues(new Uint8Array(12))), k: b64u(crypto.getRandomValues(new Uint8Array(32))) })", "task": "taskDialog(s, { m, key: null, text: 'Fix the build', task: null })",
  // people
  "profile": "openProfile(s, me, 'Erin')", "edit profile": "editProfileDialog()", "custom status": "customStatusDialog()",
  "ban": "modFlow(s, bob, 'Bob', 'ban')", "kick": "modFlow(s, bob, 'Bob', 'kick')", "timeout": "modFlow(s, bob, 'Bob', 'timeout')", "warn": "warnFlow(s, bob, 'Bob')", "role for a while": "roleForDialog(s, me)",
  "you were warned": "(s.g.warns.set(me, [{ wid: 'w1', by: bob, at: new Date().toISOString(), id: 9e9, reason: 'Off topic' }]), store.set('hive-warn-seen-' + s.id, '0'), warnNotice(s), s.g.warns.delete(me))",
  "ban someone": "banWhom(s)", "lift a ban": "unbanFlow(s, bob, 'Bob')", "nickname": "nickFlow(s, bob)", "private nickname": "myNickFlow(bob, 'Bob')",
  // the server
  "invite people": "openInviteDialog(s)", "invite as a QR code": "qrDialog(s, 'https://hive.example/#join=abc', 'Works for 7 days')", "a link from outside": "inviteConfirm(true)", "asking to join": "joinDialog({ pid: 'x', g: 'y', n: 'Weekend sailors', at: Date.now() - 125000 })", "not let in": "cantJoin(new Error('This invite has expired.'), () => {})", "everyone who asks at once": "(s.joinReqs = new Map(['Gina', 'Henry'].map((n) => [n, { req: n, uid: n, n, inv: '' }])), joinsAll(s, [...s.joinReqs.values()], () => {}))", "welcome": "openWelcome(s)", "roles to pick": "openRolePicker(s)", "post the role picker": "rpPostDialog(s)",
  "a new server's note": "madeBox({ s, part: 'Its picture isn\\'t saved: couldn\\'t reach the server. You can add it in Server settings → Overview.', rest: null })", "a new server, half copied": "madeBox({ s, part: 'Only a part of the layout is copied: couldn\\'t reach the server.', rest: { skipped: 0 } })",
  "new role": "createRoleFlow(s)", "give a role": "giveRole(s, s.g.roleOrder[0])", "delete a role": "deleteRoleFlow(s, s.g.roleOrder[0])",
  "command": "scmdDialog(s)", "read a command": "scmdLook(s, { c: 'rules', d: 'The rules in short', t: 'Be kind.' })", "badge": "badgeEdit(s)", "give a badge": "badgeGive(s, badgeList(s)[0])", "delete server": "deleteServerFlow(s)",
  // the account
  "sign in": "accountDialog('signin')", "sign up": "accountDialog('signup')", "recovery code": "accountDialog('recover')", "change password": "accountDialog('change')", "setup": "setupWizard({ again: true })",
  "trust this device": "trustDialog()", "sign out": "usLogout()", "sign out a device": "outFlow({ id: 'x', name: 'Chrome on Windows', at: 1, seen: Date.now() })",
  "sign out other devices": "(DEV.list = ['This one', 'Chrome on Windows', 'Safari on iPhone'].map((name, i) => ({ id: 'd' + i, name, me: !i, at: 1, seen: 1 })), outAllFlow())", "delete account": "deleteAccountFlow()", "clear local data": "clearLocalFlow()",
  "backup": "backupFlow()", "backup made": "exportedBox(12345, { chats: [{ m: [1, 2] }], bad: ['Home › #general'] })", "a backup's contents": "backupInside(BK)", "restore a backup": "backupRestore(BK)", "read a backup": "backupRead(BK)",
  "Hive was reset": "resetNotice({ at: Date.now(), note: 'Moved to a new database.', scope: 'all', user: 'alice', servers: 3 })",
  "cut a picture": "(async () => { const cv = document.createElement('canvas'); cv.width = 900; cv.height = 600; cv.getContext('2d').fillRect(0, 0, 900, 600); cropImage(await new Promise((r) => cv.toBlob(r)), { w: 256, h: 256, round: true, title: 'Your profile picture' }); })()",
  // how Hive looks
  "theme code": "addThemeCode()",
  // plugins
  "plugin gallery": "plGallery()", "plugin in the gallery": "plGallery({ s, id: 'dice' })", "plugin permissions": "plPermManager({})", "server plugins": "splDialog(s)",
  "add a plugin": "plRegistryReady().then(() => plSetOn('ai-helper', true))", "add a plugin to a server": "splTurnOnFlow(s, 'dice')", "plugins from outside": "plDevFlow(true)", "plugin from a link": "plUrlFlow()",
  "a plugin asks": `plAskPerm(${PLUG}, { surface: "background" }, "messages:read:current", "To count them", 1)`, "a plugin sends": `plAskSend(${PLUG}, { surface: "background" }, s, chan, "Hello everyone", null)`,
  // bots
  "bot without approval": "(() => { const p = botDirect(botDefaults(), 'Claude', () => {}); document.body.append(p); [...p.querySelectorAll('input')].pop().click(); p.remove(); })()",
};
