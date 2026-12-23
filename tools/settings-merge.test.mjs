// Settings on several devices (src/settings/merge.js): what was changed here counts, for that one thing, and everything
// else is as the account has it. node tools/settings-merge.test.mjs
import { editList, mergeEntries, mergeSettings, sameSettings } from "../src/settings/merge.js";

let bad = 0, n = 0;
const is = (what, got, want) => { n++; const ok = sameSettings(got, want); if (!ok) bad++; console.log(ok ? "  ok  " : "  FAIL", what, ok ? "" : JSON.stringify(got) + " instead of " + JSON.stringify(want)); };
const start = () => ({ v: 1, theme: "dark", sound: true, prefs: { status: "online", custom: null, notif: { s: {}, c: { a: "mentions" }, d: "all", u: {} }, keywords: ["hive"], folders: [], dmFrom: "servers",
  chat: { md: true, typing: true, pv: { s1: 1 } }, bg: { k: "none", c: "#112233", g: "dusk", img: "", dim: 40, blur: 0 }, qr: { mode: "hive", picks: ["1", "2"] }, quiet: { on: false, from: "22:00", to: "08:00" }, keys: { quick: "Mod+J" } } });
// a copy of the start with something changed: with((v) => { v.theme = "light"; })
const like = (change) => { const v = start(); change(v); return v; };
const merge = (here, there) => mergeSettings(start(), like(here), like(there));
const nothing = () => {};

is("nothing changed here: the account's", merge(nothing, (v) => { v.theme = "forest"; v.prefs.dmFrom = "none"; }), like((v) => { v.theme = "forest"; v.prefs.dmFrom = "none"; }));
is("one thing here, others there", merge((v) => { v.theme = "paper"; }, (v) => { v.sound = false; v.prefs.keywords = ["pizza"]; }), like((v) => { v.theme = "paper"; v.sound = false; v.prefs.keywords = ["pizza"]; }));
is("the same thing on both: as here", merge((v) => { v.theme = "paper"; }, (v) => { v.theme = "forest"; }), like((v) => { v.theme = "paper"; }));
is("two entries of one group", merge((v) => { v.prefs.chat.typing = false; v.prefs.keys.side = "Alt+S"; }, (v) => { v.prefs.chat.md = false; v.prefs.chat.pv.s2 = 1; delete v.prefs.keys.quick; }),
  like((v) => { v.prefs.chat.typing = v.prefs.chat.md = false; v.prefs.chat.pv.s2 = 1; v.prefs.keys = { side: "Alt+S" }; }));
is("an entry taken away here stays away", merge((v) => { delete v.prefs.chat.pv.s1; delete v.prefs.notif.c.a; }, (v) => { v.prefs.notif.c.b = "all"; }), like((v) => { v.prefs.chat.pv = {}; v.prefs.notif.c = { b: "all" }; }));
is("a list is one thing", [merge((v) => { v.prefs.keywords = ["hive", "mine"]; }, (v) => { v.prefs.keywords = ["hive", "theirs"]; }).prefs.keywords, merge(nothing, (v) => { v.prefs.keywords = []; }).prefs.keywords], [["hive", "mine"], []]);

const lunch = { t: "Lunch", e: "🍕", until: 1000 }, call = { t: "Call", e: "", until: 2000 };
is("a custom status is never put together from two", mergeSettings(like((v) => { v.prefs.custom = lunch; }), like((v) => { v.prefs.custom = { ...lunch, until: 5000 }; }), like((v) => { v.prefs.custom = call; })).prefs.custom, { ...lunch, until: 5000 });
is("a status cleared here is gone", mergeSettings(like((v) => { v.prefs.custom = lunch; }), start(), like((v) => { v.prefs.custom = lunch; v.theme = "forest"; })), like((v) => { v.theme = "forest"; }));
is("the quick reactions are one thing", merge((v) => { v.prefs.qr.picks = ["3", "2"]; }, (v) => { v.prefs.qr.mode = "used"; }).prefs.qr, { mode: "hive", picks: ["3", "2"] });
is("what the background shows is one thing, its sliders aren't", merge((v) => { v.prefs.bg.c = "#ff0000"; }, (v) => { v.prefs.bg.k = "grad"; v.prefs.bg.dim = 70; }).prefs.bg, { ...start().prefs.bg, c: "#ff0000", dim: 70 });

const muted = (until, after = "mentions") => (v) => { v.prefs.notif.c.a = "none"; if (until != null) v.prefs.notif.u["c-a"] = [until, after]; };
const notif = (here, there, base = start()) => mergeSettings(base, like(here), like(there)).prefs.notif;
is("muted for longer here, unmuted there: muted as here", notif(muted(9000), nothing, like(muted(5000))), like(muted(9000)).prefs.notif);
is("unmuted here, muted for longer there: unmuted", notif(nothing, muted(9000), like(muted(5000))), start().prefs.notif);
is("muted for good here, for a while there: for good", notif(muted(null), muted(5000)), like(muted(null)).prefs.notif);
is("a mute in one channel, a level in another", notif(muted(5000), (v) => { v.prefs.notif.c.b = "all"; v.prefs.notif.s.z = "mentions"; }), like((v) => { muted(5000)(v); v.prefs.notif.c.b = "all"; v.prefs.notif.s.z = "mentions"; }).prefs.notif);

is("a list changed on a page that shows an older one: only that change is made", [editList(["a"], ["a", "b"], ["a", "c"]), editList(["a", "b"], ["b"], ["a", "b", "c"]), editList(["a"], ["a", "b"], ["b"]), editList(["a"], [], ["a"])], [["a", "c", "b"], ["b", "c"], ["b"], []]);

const own = (id, name, more = {}) => ({ id, name, c: { bg: "#112233" }, ...more }), fold = (id, ids, more = {}) => ({ id, name: "", color: "#aabbcc", open: false, ids, ...more });
const lists = (k, base, mine, theirs) => mergeSettings(like((v) => { v.prefs[k] = base; }), like((v) => { v.prefs[k] = mine; }), like((v) => { v.prefs[k] = theirs; v.theme = "forest"; })).prefs[k];
is("a theme of my own made on each device: both", lists("themes", [own("a", "A")], [own("a", "A"), own("b", "Here")], [own("a", "A"), own("c", "There")]), [own("a", "A"), own("b", "Here"), own("c", "There")]);
is("... one changed here, another there; the same one on both: as here", [lists("themes", [own("a", "A"), own("b", "B")], [own("a", "Here"), own("b", "B")], [own("a", "A"), own("b", "There")]), lists("themes", [own("a", "A")], [own("a", "Here")], [own("a", "There", { fx: 1 })])],
  [[own("a", "Here"), own("b", "There")], [own("a", "Here")]]);
is("... deleted here or there: gone. Changed here and deleted there: stays", [lists("themes", [own("a", "A"), own("b", "B"), own("c", "C")], [own("b", "B"), own("c", "C")], [own("a", "A"), own("c", "C")]), lists("themes", [own("a", "A")], [own("a", "Here")], [])], [[own("c", "C")], [own("a", "Here")]]);
is("a folder opened here, another made there: both", lists("folders", [fold("a", ["1"])], [fold("a", ["1"], { open: true })], [fold("a", ["1"]), fold("b", ["2", "3"])]), [fold("a", ["1"], { open: true }), fold("b", ["2", "3"])]);
is("... opened here, a new name and a server there: all of it", lists("folders", [fold("a", ["1"])], [fold("a", ["1"], { open: true })], [fold("a", ["1", "2"], { name: "Work" })]), [fold("a", ["1", "2"], { name: "Work", open: true })]);
is("... opened here, taken apart there: gone. The other way round too", [lists("folders", [fold("a", ["1"])], [fold("a", ["1"], { open: true })], []), lists("folders", [fold("a", ["1"])], [], [fold("a", ["1"], { open: true })])], [[], []]);
const entries = (base, mine, theirs) => mergeEntries(base, mine, theirs, (x) => x.id).sort((a, b) => a.id - b.id), one = { id: 1 }, two = { id: 2 }, rung = { id: 1, rem: 5 };
is("a list that every device saves whole: added here and there", entries([], [one], [two]), [one, two]);
is("... taken out here, added there; taken out there, untouched here", [entries([one], [], [one, two]), entries([one, two], [one, two], [two])], [[two], [two]]);
is("... changed here, untouched there; the other way round", [entries([one], [rung], [one, two]), entries([one], [one], [rung])], [[rung, two], [rung]]);
is("... nothing known from before: all of both, as here", entries([], [rung], [one, two]), [rung, two]);

is("what only a newer Hive knows stays", merge((v) => { v.theme = "paper"; v.prefs.chat.md = false; }, (v) => { v.extra = { a: 1 }; v.prefs.newer = [1]; v.prefs.chat.newer = "x"; v.prefs.chat.typing = false; }),
  like((v) => { v.theme = "paper"; v.extra = { a: 1 }; v.prefs.newer = [1]; v.prefs.chat = { ...v.prefs.chat, md: false, typing: false, newer: "x" }; }));
is("nothing known from before: all of here, and what only the account has", mergeSettings(undefined, { theme: "dark", prefs: { a: 1 } }, { theme: "light", prefs: { b: 2 } }), { theme: "dark", prefs: { a: 1, b: 2 } });
const odd = JSON.parse('{"theme":"x","prefs":{"notif":{"s":{},"c":{"constructor":"all","__proto__":"none"},"u":{}}}}');
is("names every object has are names like others", mergeSettings({ prefs: { notif: { s: {}, c: {}, u: {} } } }, { prefs: { notif: { s: {}, c: { toString: "none" }, u: {} } } }, odd).prefs.notif.c, { constructor: "all", toString: "none" });
is("... and none gets into the prototype", ({}).none, undefined);

// saving again changes nothing, and two devices that save one after the other end up with the same settings
const pick = (l) => l[Math.floor(rnd() * l.length)];
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const CHANGES = [(v) => { v.theme = pick(["paper", "forest", "dark"]); }, (v) => { v.sound = !v.sound; }, (v) => { v.prefs.dmFrom = pick(["none", "friends"]); }, (v) => { v.prefs.keywords = [pick(["a", "b"])]; }, (v) => { v.prefs.custom = pick([null, lunch, call]); },
  (v) => { v.prefs.chat.md = !v.prefs.chat.md; }, (v) => { v.prefs.chat.pv[pick(["s1", "s2"])] = 1; }, (v) => { delete v.prefs.chat.pv.s1; }, (v) => { v.prefs.bg.k = pick(["grad", "img"]); }, (v) => { v.prefs.bg.dim = pick([10, 20]); },
  (v) => { v.prefs.themes = [...(v.prefs.themes || []), own(pick(["a", "b", "c"]), pick(["x", "y"]))].filter((x, i, l) => l.findIndex((y) => y.id === x.id) === i); }, (v) => { v.prefs.folders = [fold(pick(["a", "b"]), [pick(["1", "2"])], { open: rnd() > 0.5 })]; },
  muted(5000), muted(null), (v) => { v.prefs.notif.c.a = "all"; delete v.prefs.notif.u["c-a"]; }, (v) => { v.prefs.quiet.on = !v.prefs.quiet.on; }];
let twice = 0, apart = 0;
for (let i = 0; i < 2000; i++) {
  const some = (v) => { for (let k = 0; k < 3; k++) pick(CHANGES)(v); }, a = like(some), b = like(some);
  const one = mergeSettings(start(), a, start()), two = mergeSettings(start(), b, one); // a saves, then b
  if (!sameSettings(mergeSettings(start(), b, two), two)) twice++;
  if (!sameSettings(mergeSettings(one, one, two), two)) apart++; // a, up to date with what it saved, loads
}
is("saving twice is saving once (2000 random pairs)", twice, 0);
is("both devices end up the same", apart, 0);
console.log(bad ? `\n${bad} of ${n} failed` : `\nall ${n} passed`);
process.exit(bad ? 1 : 0);
