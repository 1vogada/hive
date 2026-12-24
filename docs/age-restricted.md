# Age-restricted channels

A channel can ask people to confirm that they are 18 or older before it shows them anything.

Turn it on with a right-click on the channel → **Settings** → Type & options → **Age-restricted** (needs Manage channels). In a
group: ⋯ → Chat settings → Options.

- **The warning** stands in place of the messages until you click **Continue**, also for the person who turned it on. Hive
  remembers that for the channel, in this browser. **Go back** leads to where you were before. With the keyboard, Tab goes from the
  warning to its two buttons. A small 18 beside a channel's name says that it is age-restricted.
- **Before Continue its words are nowhere else either.** Notifications, the Inbox, My tasks, the calendar and Home say who wrote
  and where, and "Age-restricted: open the channel to read it" instead of the words. So do your saved messages and a reminder. What
  its threads are called isn't shown, also not above a message that was forwarded from one. Search leaves the channel out and says so.
- **Its pins, its threads and its archived issues** open after Continue when you asked for them at the warning. **Export
  messages…** asks the same question first.
- **It stays unread.** New messages there are counted as everywhere, and looking at the warning doesn't mark them as read.
- **A link to a message in it, an item of the Inbox or one of its threads** brings you to the warning first. Continue goes on to it.
- Click Continue in one tab and the others follow. When a channel becomes age-restricted while you are in it, the warning comes up
  there, and what you were writing or had attached is still there after Continue. When the restriction is taken off, the messages come by themselves.
- Plugins get none of its messages before Continue.

It is a warning and not a lock: nobody checks how old somebody is. Who can open a channel at all is on its page
[Access](servers-and-channels.md#who-can-open-a-channel).

Code: `src/channels/age-warning.js`. Whatever lists messages of several channels (`src/chat/all-chats.js` goes through them) asks its
`wordsFrom` for the words and `threadName` for a thread's name, or leaves a channel out with `nsfwBlocked`. The checks are in
`tools/bench/flows/age.mjs`.
