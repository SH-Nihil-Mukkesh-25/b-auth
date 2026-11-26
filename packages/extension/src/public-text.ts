/**
 * Site vocabulary confirmation. Runs INSIDE the page (chrome.scripting.executeScript), so it must stay
 * self-contained: no imports, no outside helpers.
 *
 * Given the page's own candidates (label phrases, class names, URL segments), it re-reads the page's public app files
 * (external JS and CSS the page loaded) WITHOUT cookies and returns the candidates that appear in them. Text that
 * anyone can download without logging in is app template, not one user's data. Nothing leaves the page here: the
 * files come from the site itself (normally straight from the browser cache) and only the matched candidates are
 * returned to the extension.
 *
 * What counts as a public app file (code, not trust):
 *   - an http(s) script or stylesheet the page loaded (performance entries, <script src>, <link rel=stylesheet>)
 *   - fetched with credentials: "omit" and a JavaScript or CSS content type (a login redirect returns HTML: skipped)
 *   - not an API path, and no long token in the query string (signed or per-user URLs are skipped)
 */
export interface PublicTextResult {
  phrases: string[];
  classes: string[];
  segments: string[];
  files: number;
  skipped: number;
  failed: number;
  bytes: number;
  ms: number;
}

export async function publicText(
  cands: { phrases: string[]; classes: string[]; segments: string[] },
  limits: { maxFiles?: number; maxBytes?: number } = {},
): Promise<PublicTextResult> {
  const t0 = performance.now();
  const maxFiles = limits.maxFiles ?? 250, maxBytes = limits.maxBytes ?? 40_000_000;
  // Same normalisation as pipeline/site-vocab phraseKey; numbers are wildcards ("3 comments" -> "comments").
  const key = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((t) => (/^\d+$/.test(t) ? "#" : t)).join(" ");
  const bare = (k: string) => k.split(" ").filter((t) => t !== "#").join(" ");

  const wantPhrase = new Map<string, string[]>(); // bare key -> candidate keys
  for (const p of cands.phrases) { const b = bare(p); if (b) { const l = wantPhrase.get(b) ?? []; l.push(p); wantPhrase.set(b, l); } }
  const wantClass = new Set(cands.classes);
  const wantSeg = new Set(cands.segments.map((s) => s.toLowerCase()));
  const phrases = new Set<string>(), classes = new Set<string>(), segments = new Set<string>();

  const urls = new Set<string>();
  for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    if (e.initiatorType === "script" || e.initiatorType === "link" || e.initiatorType === "css") urls.add(e.name);
  }
  document.querySelectorAll("script[src]").forEach((s) => urls.add((s as HTMLScriptElement).src));
  document.querySelectorAll("link[rel~=stylesheet][href]").forEach((l) => urls.add((l as HTMLLinkElement).href));

  const publicUrl = (u: string) => {
    try {
      const x = new URL(u);
      if (x.protocol !== "https:" && x.protocol !== "http:") return false;
      if (/\/(api|graphql|rpc|trpc)(\/|$)/i.test(x.pathname)) return false;
      for (const v of x.searchParams.values()) if (/^[A-Za-z0-9_\-.~%]{16,}$/.test(v) && !/^\d+$/.test(v) && !/^[0-9a-f]{6,}$/i.test(v)) return false;
      return true;
    } catch { return false; }
  };

  const LIT = /"((?:[^"\\\n]|\\.){1,160})"|'((?:[^'\\\n]|\\.){1,160})'|`([^`$\\\n]{1,160})`/g;
  const CSS_CLASS = /\.(-?[_a-zA-Z][\w-]*)/g;
  const scanLiteral = (raw: string) => {
    const s = raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const b = bare(key(s));
    const hit = b && wantPhrase.get(b);
    if (hit) hit.forEach((p) => phrases.add(p));
    if (/^[\w\s-]+$/.test(s)) for (const c of s.split(/\s+/)) if (wantClass.has(c)) classes.add(c);
    // URL segments are often names people chose (teams, projects, repos), and a bundle contains countless words
    // ("react" is in GitHub's code), so a segment counts only inside a route-like string: "/settings/:id".
    if (wantSeg.size && /^\/[\w:/.-]*$/.test(s)) for (const seg of s.toLowerCase().split(/[/?#]+/)) if (wantSeg.has(seg)) segments.add(seg);
  };

  let files = 0, skipped = 0, failed = 0, bytes = 0;
  for (const u of urls) {
    if (files >= maxFiles || bytes >= maxBytes) { skipped++; continue; }
    if (!publicUrl(u)) { skipped++; continue; }
    try {
      const r = await fetch(u, { credentials: "omit", cache: "force-cache", redirect: "follow" });
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      const isCss = ct.includes("css"), isJs = /javascript|ecmascript/.test(ct);
      if (!r.ok || (!isCss && !isJs)) { skipped++; continue; }
      const text = await r.text();
      files++; bytes += text.length;
      if (isCss) { for (const m of text.matchAll(CSS_CLASS)) if (wantClass.has(m[1])) classes.add(m[1]); continue; }
      for (const m of text.matchAll(LIT)) scanLiteral(m[1] ?? m[2] ?? m[3]);
    } catch { failed++; }
  }
  // Stylesheets the browser already parsed and that the page may read (same-origin or CORS-enabled).
  for (const sh of Array.from(document.styleSheets)) {
    if (!sh.href || !publicUrl(sh.href)) continue; // inline <style> is part of the (per-user) document: not counted
    try { for (const rule of Array.from(sh.cssRules)) for (const m of ((rule as CSSStyleRule).selectorText || "").matchAll(CSS_CLASS)) if (wantClass.has(m[1])) classes.add(m[1]); } catch { /* cross-origin */ }
  }
  return { phrases: [...phrases], classes: [...classes], segments: [...segments], files, skipped, failed, bytes, ms: Math.round(performance.now() - t0) };
}
