#!/usr/bin/env node
// A channel's name (src/shared/basics.js channelSlug), the one rule that the app and the MCP server both run:
//   node tools/names.test.mjs
import assert from "node:assert/strict";
import { channelSlug as slug } from "../src/shared/basics.js";

let n = 0;
const is = (from, to, why) => { n++; assert.equal(slug(from), to, why); };

// any alphabet
is("General", "general"); is("Общи приказки", "общи-приказки"); is("ελληνικά", "ελληνικά"); is("日本語 チャンネル", "日本語-チャンネル"); is("عام للجميع", "عام-للجميع");
is("हिन्दी", "हिन्दी"); is("ไทยแลนด์", "ไทยแลนด์"); is("한국어", "한국어"); is("Straße", "straße"); is("İstanbul", "istanbul"); is("လျှော်ဖွပ်", "လျှော်ဖွပ်", "five marks on one letter are a word");
// signs, spaces, nothing left
is("rock & roll", "rock-roll"); is("  !! hello !!  ", "hello"); is("don't panic", "dont-panic"); is("chat 💬️", "chat"); is("snake_case-2", "snake_case-2"); is("🎉🎉", "channel"); is("", "channel"); is(null, "channel"); is("a".repeat(60), "a".repeat(40));
// a dash of any kind, and the dot between two Tibetan syllables, is a dash; a box or a circle around a letter goes
for (const x of "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\uFE58\uFE63\uFF0D\u05BE\u0F0B\u0F0C") is(`general${x}chat`, "general-chat", "U+" + x.codePointAt(0).toString(16));
is("general – chat", "general---chat", 'like "general - chat"'); is("འཛམ་གླིང", "འཛམ-གླིང"); is("1️⃣ first", "1-first"); is("a\u20DDb\u0489c", "abc");
// what a name is looked up by: "" when nothing is left of it, so that it isn't taken for #channel
for (const [from, to] of [["🎉", ""], ["", ""], [null, ""], ["\u3164", ""], ["!!!", ""], ["Big Plans", "big-plans"], ["channel", "channel"]]) { n++; assert.equal(slug(from, ""), to); }
// two that look the same are the same
is("ＧＥＮＥＲＡＬ", "general"); is("𝓰𝓮𝓷𝓮𝓻𝓪𝓵", "general"); is("gen\u200beral\u2060", "general"); is("gen\u3164eral", "general"); is("e\u0301te\u0301", "été"); is("e\u200d\u0301te\u0301", "été"); is("\u202egeneral", "general"); is("i!\u0307", "i"); is("İ\u0307x", "ix");
// marks don't pile up, and none stands without its letter
is("a" + "\u0337".repeat(30) + "b", "a" + "\u0337".repeat(5) + "b"); is("\u0301abc -\u0301def", "abc--def");
// a name that went through it stays as it is: every Hive runs the rule on what it is sent, also on every name there was before
let r = 7;
const rnd = (m) => (r = (r * 1103515245 + 12345) & 0x7fffffff) % m, from = (...ranges) => { const [a, b] = ranges[rnd(ranges.length)]; return String.fromCodePoint(a + rnd(b - a)); };
const HARD = [..."iIİ\u0307\u0301\u20dd\u0489\u200d\u3164-_ –−\u0f0b!🎉aßΣςﬁ①½ㄱ각가कै\u0f71\u0f73\u1025\u102e\u0344\u0345ᾳﷺｶﾞ"]; // (what the steps of the rule could do to one another)
for (let i = 0; i < 80000; i++) {
  let t = ""; for (let k = rnd(i % 2 ? 60 : 8); k >= 0; k--) t += i % 2 ? from([32, 127], [0xa0, 0x5ff], [0x600, 0x1fff], [0x2000, 0x30ff], [0x3100, 0xd7ff], [0xf900, 0xffff], [0x1d400, 0x1d7ff], [0x300, 0x36f]) : HARD[rnd(HARD.length)];
  const a = slug(t); assert.equal(slug(a), a, "twice: " + JSON.stringify(t)); assert.ok([...a].length <= 40 && !/\s|\p{DI}/u.test(a), a); n++;
}
for (let i = 0; i < 20000; i++) { let t = ""; for (let k = rnd(40); k >= 0; k--) t += "abcdefghijklmnopqrstuvwxyz0123456789-_"[rnd(38)]; t = t.slice(0, 40); assert.equal(slug(t), t); n++; }
console.log(`all ${n} fine`);
