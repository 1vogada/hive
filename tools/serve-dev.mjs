#!/usr/bin/env node
// A local server for trying Hive with its plugins, laid out like GitHub Pages (both on one origin):
//   node tools/serve-dev.mjs [port] [plugins folder]   (this machine only; HOST=0.0.0.0 to open it to the network)
//     http://localhost:<port>/               this Hive checkout (open ?demo=alice, ?demo=bob)
//     http://localhost:<port>/hive-plugins/  a hive-plugins checkout (default: ../hive-plugins next to this one)
// Hive only takes plugins from its own origin (index.html's connect-src 'self', and plSourceCheck in app.js), which is
// why the plugins are served under the same port instead of a second one. The default plugin source,
// "/hive-plugins/", then finds them as it does live. To try another folder, serve it here and, in a demo tab's
// console, hivePlugins.setSource("/other-path/") (hivePlugins.setSource(null) goes back to the default).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, join, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const hive = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = Number(process.argv[2]) || 8788;
const plugins = resolve(process.argv[3] || join(hive, "..", "hive-plugins"));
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
  try {
    const data = await readFile(f);
    res.writeHead(200, { "Content-Type": (TYPES[extname(f)] || "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(port, process.env.HOST || "127.0.0.1", () => console.log(`Hive ${hive}\nplugins ${plugins} at /hive-plugins/\nhttp://localhost:${port}/?demo=alice`));
