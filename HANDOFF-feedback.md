# Handoff: save feedback (branch `feedback`)

## Done
- `withFeedback(btn, fn, {busy, done, fail})` (top of app.js, "feedback" section): disables the button, shows a busy label, then "✓ Saved" (or Created/Deleted/...) for 1.5 s, or the reason in red next to the button (inputs kept). Without a visible button it falls back to a toast. State is kept per `data-fb` key, so dialogs that redraw show it on the new button.
- `sendGov(s, ev)`: sends a settings event and waits (8 s) until the replay applied it (audit) or refused it (ignoredList). Refusals are turned into words (`refusalText`, e.g. "Not saved: you can't give a permission you don't have").
- `ask()` / `confirmBox()` take `run` + `fb`: the work runs with the dialog open; it closes only after success.
- Applied to: Roles (save, create, delete, reorder, hand out), Overview, Welcome (settings + welcome dialog roles), Bans (unban), transfer, delete server, claim, kick/ban/timeout/untimeout, nicknames, channel Overview and Permissions (save, remove, read-only), channel/category create/rename/topic/delete, rename server, notification type, receipts, moving channels/categories, threads (start/rename/close), pins, message delete, Edit profile, settings sync failures, forward, vote, react, custom sound storage, join/create server errors.
- Toasts shown inside a dialog that redraws no longer vanish.
- Demo test hook: `localStorage.setItem("hive-demo-fail-meta-once", "1")` makes the next `sendGov` fail like a network error.

## Left / not verified
- Not tested in the browser: Edit profile save, thread rename/close, forward, transfer, role drag reorder, settings-sync failure toast, custom sound storage check.
- Account dialogs (sign in/up, change password) already had their own busy/error handling; left as they were.
- Poll creation goes through the optimistic send (delivery status shows the outcome); unchanged.

## How to test
`node <scratchpad>/serve.js <worktree> 8771`, open `?demo=alice` and `?demo=bob` tabs. As alice create a server, invite bob, make a role with Manage roles and give it to bob. Save roles as alice: "✓ Saved". In bob's tab edit a role he can edit, keep a text box focused, have alice take away a permission or move the role above bob's, then save in bob's tab: a red "Not saved: ..." with the draft kept. Set the fail hook, then save anything: "Not saved: couldn't reach the server...".
