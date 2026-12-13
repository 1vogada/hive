
// A cached index.html from before theme.js existed can load this newer app.js (GitHub Pages caches
// for a while, file by file). Without theme.js nothing below works, so load the page once more
// past the cache (?fresh=...), and drop that marker again once everything is there.
{
  const u = new URL(location.href);
  if (!window.HiveTheme) {
    let again = false;
    try { again = sessionStorage.getItem("hive-fresh") === "1"; sessionStorage.setItem("hive-fresh", "1"); } catch {}
    if (!again) { u.searchParams.set("fresh", Date.now()); location.replace(u.href); }
    else document.body.textContent = "Hive was just updated. Please reload this page.";
    throw new Error("theme.js missing: an old cached page");
  }
  try { sessionStorage.removeItem("hive-fresh"); } catch {}
  if (u.searchParams.has("fresh")) { u.searchParams.delete("fresh"); history.replaceState(history.state, "", u.href); }
}
// Never inside someone else's frame (clickjacking: a page that shows Hive under a decoy and gets clicks on
// "Join", "Let in" or a plugin's Allow). GitHub Pages can't send frame-ancestors / X-Frame-Options, and a <meta>
// CSP can't hold frame-ancestors, so the app checks itself: framed, it only offers a link that opens it in a tab.
{
  let framed = true;
  try { framed = window.self !== window.top; } catch {}
  if (framed) {
    document.documentElement.replaceChildren(document.createElement("body"));
    const a = document.createElement("a");
    a.href = location.origin + location.pathname; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.textContent = "Open Hive in its own tab";
    document.body.append(a);
    throw new Error("Hive doesn't run inside a frame");
  }
}
