// ---------- location and camera details out of photos ----------
// Phones write where a photo was taken (GPS), when, and with which device into the file. Files are encrypted here, but
// everyone in the channel can save them and read that. stripMeta(file) gives the same picture without it, bit for bit
// (nothing is compressed again): JPEG, PNG and WebP lose their Exif, XMP, IPTC and text parts and keep the colour profile
// and which way up they are. HEIC, AVIF and videos can't be cut without moving everything after the cut, so in those
// the location itself is overwritten in place. Every way a file gets into a message comes through here (addFiles,
// forum posts, notes). A picture this can't read is drawn again instead (addFiles), which leaves everything behind.
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le32 = (b, i) => ((b[i + 3] << 24) | (b[i + 2] << 16) | (b[i + 1] << 8) | b[i]) >>> 0;
const tag4 = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const starts = (b, i, text) => { for (let k = 0; k < text.length; k++) if (b[i + k] !== text.charCodeAt(k)) return false; return true; };
function joinParts(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// --- the TIFF block inside Exif. at: where it starts ("II*\0" or "MM\0*")
function tiffAt(b, at) {
  const le = b[at] === 0x49 && b[at + 1] === 0x49, be = b[at] === 0x4d && b[at + 1] === 0x4d;
  if (!le && !be) return null;
  const n16 = (i) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]), n32 = (i) => (le ? le32(b, i) : u32(b, i));
  if (n16(at + 2) !== 42) return null;
  const ifd = (off) => {
    const i = at + off, out = [];
    if (off < 8 || i + 2 > b.length) return out;
    const n = n16(i);
    for (let k = 0; k < n && k < 500; k++) { const e = i + 2 + k * 12; if (e + 12 > b.length) break; out.push({ e, tag: n16(e), type: n16(e + 2), n: n32(e + 4), v16: n16(e + 8), v32: n32(e + 8) }); }
    return out;
  };
  return { ifd, first: n32(at + 4) };
}
// 1 to 8: how the picture has to be turned to stand up (1: as it is)
function orientationOf(b, at) {
  const t = tiffAt(b, at), e = t && t.ifd(t.first).find((x) => x.tag === 0x0112);
  return e && e.v16 >= 1 && e.v16 <= 8 ? e.v16 : 1;
}
// a TIFF block that says only which way up
const turnTiff = (o) => new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);
const EXIF = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
// the GPS part of a TIFF block overwritten with zeros, in place
function wipeGps(b, at) {
  const t = tiffAt(b, at);
  const gps = t && t.ifd(t.first).find((x) => x.tag === 0x8825);
  if (!gps) return false;
  for (const x of t.ifd(gps.v32)) {
    const size = (TYPE_SIZE[x.type] || 1) * x.n;
    if (size > 4 && size < 65536) b.fill(0, at + x.v32, Math.min(b.length, at + x.v32 + size));
    b.fill(0, x.e, x.e + 12);
  }
  b.fill(0, gps.e, gps.e + 12);
  return true;
}

// --- each kind of file: the bytes without it, or null when it isn't what it says it is
function stripJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts = [b.subarray(0, 2)];
  let i = 2, turn = 1, cut = false;
  for (;;) {
    if (i + 4 > b.length || b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; } // padding
    if (m === 0xda) break; // the picture itself from here on
    if (m === 0xd9) return null;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { parts.push(b.subarray(i, i + 2)); i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3], end = i + 2 + len;
    if (len < 2 || end > b.length) return null;
    if (m === 0xe1 && starts(b, i + 4, "Exif\0")) turn = orientationOf(b, i + 10);
    // kept: JFIF (APP0), the colour profile (APP2 "ICC_PROFILE"), Adobe's colour flag (APP14) and what draws the picture
    const keep = m === 0xe0 || m === 0xee || (m === 0xe2 && starts(b, i + 4, "ICC_PROFILE")) || !((m >= 0xe1 && m <= 0xef) || m === 0xfe);
    if (keep) parts.push(b.subarray(i, end)); else cut = true;
    i = end;
  }
  // where the picture ends. After it some phones add more pictures or a video (motion photos), each with its own details
  let e = i;
  while (e + 1 < b.length) {
    if (b[e] !== 0xff || b[e + 1] === 0 || b[e + 1] === 0xff || (b[e + 1] >= 0xd0 && b[e + 1] <= 0xd7)) { e++; continue; }
    if (b[e + 1] === 0xd9) { e += 2; break; }
    e += e + 4 <= b.length ? 2 + Math.max(2, (b[e + 2] << 8) | b[e + 3]) : 2; // the next scan, its tables
  }
  if (e + 1 >= b.length) e = b.length;
  if (e < b.length) cut = true;
  if (!cut) return b;
  if (turn !== 1) { const t = turnTiff(turn), n = 2 + EXIF.length + t.length; parts.splice(1, 0, new Uint8Array([0xff, 0xe1, n >> 8, n & 255, ...EXIF, ...t])); }
  parts.push(b.subarray(i, e));
  return joinParts(parts);
}
let CRC = null;
function crc32(b) {
  if (!CRC) CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function stripPng(b) {
  if (u32(b, 0) !== 0x89504e47 || u32(b, 4) !== 0x0d0a1a0a) return null;
  const parts = [b.subarray(0, 8)], drop = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
  let i = 8, cut = false;
  while (i + 12 <= b.length) {
    const end = i + 12 + u32(b, i), t = tag4(b, i + 4);
    if (end > b.length) return null;
    if (drop.has(t)) {
      cut = true;
      const turn = t === "eXIf" ? orientationOf(b, i + 8) : 1;
      if (turn !== 1) {
        const body = new Uint8Array([...[..."eXIf"].map((c) => c.charCodeAt(0)), ...turnTiff(turn)]), n = body.length - 4, c = crc32(body);
        parts.push(new Uint8Array([0, 0, 0, n, ...body, c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]));
      }
    } else parts.push(b.subarray(i, end));
    i = end;
    if (t === "IEND") return cut || i < b.length ? joinParts(parts) : b;
  }
  return null;
}
function stripWebp(b) {
  if (tag4(b, 0) !== "RIFF" || tag4(b, 8) !== "WEBP") return null;
  const parts = [], stop = Math.min(b.length, 8 + le32(b, 4));
  let i = 12, cut = b.length > stop, x = null, turn = 1;
  while (i + 8 <= stop) {
    const t = tag4(b, i), n = le32(b, i + 4), end = i + 8 + n + (n & 1);
    if (i + 8 + n > b.length) return null;
    if (t === "EXIF") { cut = true; turn = orientationOf(b, starts(b, i + 8, "Exif\0") ? i + 14 : i + 8); }
    else if (t === "XMP ") cut = true;
    else { const p = b.slice(i, Math.min(end, b.length)); if (t === "VP8X") x = p; parts.push(p); }
    i = end;
  }
  if (!cut) return b;
  if (x) x[8] &= ~0x0c; // its flags for "there is Exif / XMP"
  if (turn !== 1 && x) { const t = turnTiff(turn); x[8] |= 0x08; parts.push(new Uint8Array([0x45, 0x58, 0x49, 0x46, t.length, 0, 0, 0, ...t])); }
  const body = joinParts(parts), n = body.length + 4;
  return joinParts([new Uint8Array([0x52, 0x49, 0x46, 0x46, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24, 0x57, 0x45, 0x42, 0x50]), body]);
}
// HEIC, AVIF, MP4, MOV: boxes that point at each other by position, so nothing moves; the location is overwritten.
// A photo's Exif sits in mdat, among the picture, so a photo is searched whole; a video only outside mdat (its frames).
function wipeBoxes(b, photo) {
  const spans = [];
  if (photo) spans.push([0, b.length]);
  else for (let i = 0; i + 8 <= b.length;) {
    let n = u32(b, i);
    if (n === 1 && i + 16 <= b.length) n = u32(b, i + 8) * 2 ** 32 + u32(b, i + 12); else if (n === 0) n = b.length - i;
    if (n < 8) break;
    if (tag4(b, i + 4) !== "mdat") spans.push([i, Math.min(b.length, i + n)]);
    i += n;
  }
  const out = b.slice();
  let hit = false;
  for (const [from, to] of spans) for (let o = from; o < to; o += 0x100000) {
    // a megabyte at a time (with some of the next one, for what lies across the edge), each byte one character
    const t = new TextDecoder("latin1").decode(b.subarray(o, Math.min(to, o + 0x100000 + 4096)));
    for (const m of t.matchAll(/Exif\0\0(?=II\*\0|MM\0\*)/g)) if (wipeGps(out, o + m.index + 6)) hit = true;
    for (const m of t.matchAll(/loci\0{4}/g)) { // 3GP's own place box: an empty one instead
      const at = o + m.index, n = u32(b, at - 4);
      if (n > 12 && n < 4096) { hit = true; out.set([0x66, 0x72, 0x65, 0x65], at); out.fill(0, at + 4, Math.min(b.length, at - 4 + n)); }
    }
    // "+52.3702+004.8952+012.3/" (ISO 6709: how phones write a video's place), and XMP's exif:GPS…="…" / <exif:GPS…>…<
    for (const m of t.matchAll(/[+-]\d{2,6}(?:\.\d+)?[+-]\d{3,7}(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?(?:CRS[\w:]*)?\//g)) { hit = true; for (let k = 0; k < m[0].length; k++) if (/\d/.test(m[0][k])) out[o + m.index + k] = 0x30; }
    for (const m of t.matchAll(/(exif:GPS\w+(?:="|>))([^"<]{1,200})/g)) { hit = true; out.fill(0x20, o + m.index + m[1].length, o + m.index + m[0].length); }
  }
  return hit ? out : b;
}
const BOXES = new Set(["ftyp", "moov", "mdat", "wide", "free", "skip"]);
function wipeTiff(b) { const out = b.slice(); return wipeGps(out, 0) ? out : b; }
const metaKind = (b) => (b[0] === 0xff && b[1] === 0xd8 ? "jpeg" : u32(b, 0) === 0x89504e47 ? "png" : tag4(b, 0) === "RIFF" && tag4(b, 8) === "WEBP" ? "webp" : BOXES.has(tag4(b, 4)) ? "boxes" : tiffAt(b, 0) ? "tiff" : "");
// the file without it: the same file when there was nothing in it, null when it's a picture this can't read
export async function stripMeta(file) {
  const type = file.type || "", name = file.name || "";
  if (!/^(image|video)\//.test(type) && !/\.(jpe?g|png|webp|hei[cf]|avif|tiff?|dng|mp4|m4v|mov|3gp)$/i.test(name)) return file;
  const b = new Uint8Array(await file.arrayBuffer());
  if (b.length < 16) return file;
  const kind = metaKind(b); // what it is, whatever it's called
  if (!kind) return file;
  const out = kind === "jpeg" ? stripJpeg(b) : kind === "png" ? stripPng(b) : kind === "webp" ? stripWebp(b) : kind === "tiff" ? wipeTiff(b)
    : wipeBoxes(b, /^(hei|mif|msf|avi|hev)/.test(tag4(b, 8)));
  if (!out) return null;
  return out === b ? file : new File([out], name, { type, lastModified: Date.now() });
}
