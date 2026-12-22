# What's new

After an update that brought something, a line above your name says "What's new" with a number. It goes once opened or
put away (on your other devices too). The list is always at the bottom left of Settings, and in the menu you get by
right-clicking ⚙.

What you haven't seen is on top under **New for you**, then the rest day by day, with a search box. A line with **Show me**
opens the setting it is about: for something in Server settings, in the server you have open, or else in the first of your
servers where you can see that page.

**Every pull request that adds something people can use adds an entry at the top of `src/features/whats-new-list.js`.**
The comment there explains the fields. "Show me" jumps to a heading or row title, like the settings search does. The icon in
front is the entry's own (`icon`, a name from `src/ui/icons.js`), else the one of the page "Show me" opens, else ✨.
