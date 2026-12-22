#!/usr/bin/env node
// Checks src/composer/strip-meta.js (location and camera details out of photos): node tools/strip-meta.test.mjs
// The files are made here, byte by byte: a TIFF block with a turn and a GPS part, inside each kind of file.
import { stripMeta } from "../src/composer/strip-meta.js";

let bad = 0;
const ok = (name, cond) => { if (!cond) bad++; console.log((cond ? "ok   " : "FAIL ") + name); };
const T = (s) => [...s].map((c) => c.charCodeAt(0));
const be32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], le32 = (n) => be32(n).reverse();
const text = (b) => Buffer.from(b).toString("latin1");
const SECRET = "52-22-12"; // stands for the coordinates
// little endian TIFF: orientation 6, a camera name, GPS IFD with one value stored outside the entry
function tiff() {
  const e = (tag, type, n, v) => [tag & 255, tag >> 8, type, 0, ...le32(n), ...le32(v)];
  const gps = 8 + 2 + 3 * 12 + 4, val = gps + 2 + 12 + 4, cam = val + SECRET.length + 1;
  return [...T("II"), 42, 0, ...le32(8), 3, 0, ...e(0x010f, 2, 8, cam), ...e(0x0112, 3, 1, 6), ...e(0x8825, 4, 1, gps), 0, 0, 0, 0,
    1, 0, ...e(0x001d, 2, SECRET.length + 1, val), 0, 0, 0, 0, ...T(SECRET), 0, ...T("PhoneCo"), 0];
}
const seg = (m, body) => [0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const EXIF = [...T("Exif"), 0, 0], XMP = T('http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude="52,22.2N"/>');
const file = (bytes, name, type) => new File([new Uint8Array(bytes)], name, { type });
const run = async (f) => { const o = await stripMeta(f); return o && new Uint8Array(await o.arrayBuffer()); };

// --- JPEG: progressive (two scans), an FF D9 inside a table, a second picture after the end
const scan = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 0xff, 0, 0xff, 0xd3, 7], table = seg(0xc4, [9, 0xff, 0xd9, 9]);
const pic = [...seg(0xdb, [1, 2, 3]), ...scan, ...table, ...scan, 0xff, 0xd9];
const jpg = [0xff, 0xd8, ...seg(0xe0, T("JFIF\0")), ...seg(0xe1, [...EXIF, ...tiff()]), ...seg(0xe1, XMP), ...seg(0xe2, T("ICC_PROFILE\0abc")), ...seg(0xe2, T("MPF\0")), ...seg(0xed, T("Photoshop")), ...seg(0xfe, T("a comment")), ...pic];
let o = await run(file([...jpg, ...jpg], "a.jpg", "image/jpeg"));
let t = text(o);
ok("JPEG: no GPS, XMP, IPTC, comment, camera", ![SECRET, "exif:GPS", "Photoshop", "a comment", "PhoneCo", "MPF"].some((x) => t.includes(x)));
ok("JPEG: JFIF and the colour profile stay", t.includes("JFIF") && t.includes("ICC_PROFILE"));
ok("JPEG: the picture is the same, nothing after it", t.endsWith(text(pic)) && t.split(text(pic)).length === 2);
ok("JPEG: still turned the right way", t.includes(text([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])));
ok("JPEG: a second pass finds only the turn", text(await run(file(o, "a.jpg", "image/jpeg"))) === t);
const clean = file([0xff, 0xd8, ...seg(0xe0, T("JFIF\0")), ...pic], "b.jpg", "image/jpeg");
ok("JPEG without any: the same file", (await stripMeta(clean)) === clean);
ok("JPEG cut short: refused (drawn again by the app)", (await stripMeta(file(jpg.slice(0, 60), "c.jpg", "image/jpeg"))) === null);
ok("JPEG called .png: still stripped", !text(await run(file(jpg, "d.png", "image/png"))).includes(SECRET));

// --- PNG
const crcless = (type, body) => [...be32(body.length), ...T(type), ...body, 0, 0, 0, 0];
const png = [0x89, ...T("PNG\r\n\x1a\n"), ...crcless("IHDR", [1]), ...crcless("eXIf", tiff()), ...crcless("tEXt", T("GPS " + SECRET)), ...crcless("iTXt", XMP), ...crcless("IDAT", T("pixels")), ...crcless("IEND", [])];
t = text(await run(file(png, "a.png", "image/png")));
ok("PNG: no Exif place or text", !t.includes(SECRET) && !t.includes("exif:GPS") && !t.includes("PhoneCo"));
ok("PNG: picture and turn stay", t.includes("IDATpixels") && t.includes("eXIfMM"));

// --- WebP
const chunk = (type, body) => [...T(type), ...le32(body.length), ...body, ...(body.length & 1 ? [0] : [])];
const wb = [...chunk("VP8X", [0x2c, 0, 0, 0, 1, 0, 0, 1, 0, 0]), ...chunk("ICCP", T("prof")), ...chunk("VP8 ", T("frame")), ...chunk("EXIF", tiff()), ...chunk("XMP ", XMP)];
o = await run(file([...T("RIFF"), ...le32(wb.length + 4), ...T("WEBP"), ...wb], "a.webp", "image/webp")); t = text(o);
ok("WebP: no place", !t.includes(SECRET) && !t.includes("exif:GPS"));
ok("WebP: length, flags and picture are right", o.length === 8 + (o[4] | (o[5] << 8)) && o[20] === 0x28 && t.includes("frame") && t.includes("prof"));

// --- HEIC and videos: same length, the place gone
const box = (type, body) => [...be32(body.length + 8), ...T(type), ...body];
const heic = [...box("ftyp", T("heic")), ...box("meta", T("iloc")), ...box("mdat", [...T("coded"), 0, 0, 0, 6, ...EXIF, ...tiff(), ...XMP])];
o = await run(file(heic, "a.heic", "image/heic")); t = text(o);
ok("HEIC: no place, nothing moved", !t.includes(SECRET) && !t.includes("52,22.2N") && o.length === heic.length && t.includes("coded"));
ok("HEIC: the turn stays", t.includes("PhoneCo"));
const place = "+52.3702+004.8952+012.345/", frames = [...T("frames" + place), ...new Array(3e6).fill(5)];
for (const [name, first] of [["MP4", box("ftyp", T("isom"))], ["old MOV", box("wide", [])]]) {
  const mp4 = [...first, ...box("mdat", frames), ...box("moov", [...box("mvhd", T("time")), ...box("udta", [...box("\xa9xyz", [0, 26, 0x15, 0xc7, ...T(place)]), ...box("loci", [0, 0, 0, 0, ...T("home" + SECRET)])])])];
  o = await run(file(mp4, "a.mov", "video/quicktime")); t = text(o);
  ok(name + ": place gone, frames untouched", t.split("52.3702").length === 2 && t.includes("frames" + place) && !t.includes(SECRET) && t.includes("+00.0000+000.0000") && o.length === mp4.length);
}
const other = file(T("%PDF-1.7 whatever it says here"), "a.pdf", "application/pdf");
ok("other files: the same file", (await stripMeta(other)) === other);
console.log(bad ? `${bad} failed` : "all passed");
process.exitCode = bad ? 1 : 0;
