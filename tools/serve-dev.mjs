#!/usr/bin/env node
// A local server for trying Hive with its plugins, laid out like GitHub Pages (both on one origin):
//   node tools/serve-dev.mjs [port] [plugins folder]   (this machine only; HOST=0.0.0.0 to open it to the network)
//     http://localhost:<port>/               this Hive checkout (open ?demo=alice, ?demo=bob)
//     http://localhost:<port>/hive-plugins/  a hive-plugins checkout (default: ../hive-plugins next to this one)
// Hive only takes plugins from its own origin (index.html's connect-src 'self', and plSourceCheck in app.js), which is
// why the plugins are served under the same port instead of a second one. The default plugin source,
// "/hive-plugins/", then finds them as it does live. To try another folder, serve it here and, in a demo tab's
// console, hivePlugins.setSource("/other-path/") (hivePlugins.setSource(null) goes back to the default).
// app.js and style.css are built from src/ on every request (tools/build.mjs), so a reload shows what src/ has now;
// a module that doesn't build shows its error in the page instead.
// STRIP=1 serves app.js, theme.js, qr.js and style.css without comments and indentation, as the deploy does
// (tools/strip.mjs), to try what the live site runs.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, join, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, buildStyle } from "./build.mjs";
import { SITE_FILES, stripJs, stripCss } from "./strip.mjs";

const hive = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = Number(process.argv[2]) || 8788;
const plugins = resolve(process.argv[3] || join(hive, "..", "hive-plugins"));
const STRIP = process.env.STRIP ? new Set(SITE_FILES.map((f) => "/" + f)) : null;
const strip = (p, text) => (STRIP && STRIP.has(p) ? (p.endsWith(".css") ? stripCss(text) : stripJs(text)) : text);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".md": "text/plain", ".sql": "text/plain", ".txt": "text/plain" };

createServer(async (req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400); return res.end(); }
  let root = hive;
  if (p === "/hive-plugins" || p.startsWith("/hive-plugins/")) { root = plugins; p = p.slice("/hive-plugins".length) || "/"; }
  if (p.endsWith("/")) p += "index.html";
  const f = resolve(join(root, p));
  if (f !== root && !f.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
  if (root === hive && (p === "/app.js" || p === "/style.css")) {
    let body;
    try { body = strip(p, p === "/app.js" ? buildApp(hive) : buildStyle(hive)); }
    catch (e) {
      console.error("build: " + e.message);
      body = p === "/app.js" ? `document.body.textContent = ${JSON.stringify("Hive didn't build: " + e.message)}; throw new Error(${JSON.stringify(e.message)});` : "";
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(p)] + "; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(body);
  }
  try {
    let data = await readFile(f);
    if (root === hive && STRIP && STRIP.has(p)) data = strip(p, data.toString("utf8"));
    res.writeHead(200, { "Content-Type": (TYPES[extname(f)] || "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(port, process.env.HOST || "127.0.0.1", () => console.log(`Hive ${hive}${STRIP ? " (stripped like the deploy)" : ""}\nplugins ${plugins} at /hive-plugins/\nhttp://localhost:${port}/?demo=alice`));
