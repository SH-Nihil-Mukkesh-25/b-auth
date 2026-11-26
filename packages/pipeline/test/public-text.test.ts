/**
 * The in-page collector (extension/src/public-text.ts) decides what counts as public app text. Its safety rules,
 * tested with stubbed browser globals.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicText } from "../../extension/src/public-text";

type Res = { status?: number; type: string; body: string };
function stubPage(files: Record<string, Res>, opts: { scripts?: string[]; sheets?: { href: string | null; selectors: string[] }[] } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("performance", {
    now: () => 0,
    getEntriesByType: () => Object.keys(files).map((name) => ({ name, initiatorType: name.endsWith(".css") ? "link" : "script" })),
  });
  vi.stubGlobal("document", {
    querySelectorAll: (sel: string) => (sel.startsWith("script") ? (opts.scripts ?? []).map((src) => ({ src })) : []),
    styleSheets: (opts.sheets ?? []).map((s) => ({ href: s.href, cssRules: s.selectors.map((selectorText) => ({ selectorText })) })),
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const f = files[url];
    if (!f) throw new Error("network");
    return { ok: (f.status ?? 200) < 400, headers: { get: () => f.type }, text: async () => f.body };
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const JS = "application/javascript";
const want = (phrases: string[], classes: string[] = [], segments: string[] = []) => ({ phrases, classes, segments });

describe("public app text (site vocabulary source)", () => {
  it("confirms whole phrases found as string literals, with numbers as wildcards", async () => {
    stubPage({ "https://app.test/main.js": { type: JS, body: `h("th",null,"Due Date");t("Invoice Total");x=n+" comments";` } });
    const r = await publicText(want(["due date", "invoice total", "# comments", "invoice total sum"]));
    expect(r.phrases.sort()).toEqual(["# comments", "due date", "invoice total"]);
  });
  it("never confirms a phrase from separate words: 'Jane' and 'Doe' as literals do not make 'jane doe'", async () => {
    stubPage({ "https://app.test/main.js": { type: JS, body: `a="Jane";b='Doe';c="Billing";d="Dashboard"` } });
    const r = await publicText(want(["jane doe", "billing dashboard", "jane"]));
    expect(r.phrases).toEqual(["jane"]);
  });
  it("fetches without cookies, and skips login redirects (HTML), API paths and per-user signed URLs", async () => {
    const calls = stubPage({
      "https://app.test/main.js": { type: JS, body: `"Status"` },
      "https://app.test/after-login.js": { type: "text/html", body: `"Jane Doe"` },
      "https://app.test/api/me.js": { type: JS, body: `"Jane Doe"` },
      "https://cdn.test/user.js?token=eyJhbGciOiJIUzI1NiJ9abc": { type: JS, body: `"Jane Doe"` },
      "https://cdn.test/chunk.js?v=3f2a91bc": { type: JS, body: `"Owner"` },
    });
    const r = await publicText(want(["status", "jane doe", "owner"]));
    expect(r.phrases.sort()).toEqual(["owner", "status"]);
    expect(calls.every((c) => c.init.credentials === "omit")).toBe(true);
    expect(calls.map((c) => c.url)).not.toContain("https://app.test/api/me.js");
    expect(r.files).toBe(2);
  });
  it("class names come from public CSS and JS class strings; inline <style> does not count", async () => {
    stubPage(
      { "https://app.test/app.css": { type: "text/css", body: ".ag-header-cell{}.ag-row .cell-value:hover{}" },
        "https://app.test/main.js": { type: JS, body: `className:"card is-active"` } },
      { sheets: [{ href: null, selectors: [".comment-by-jane-doe"] }, { href: "https://app.test/app.css", selectors: [".ag-row"] }] },
    );
    const r = await publicText(want([], ["ag-header-cell", "cell-value", "is-active", "comment-by-jane-doe", "ag-row"]));
    expect(r.classes.sort()).toEqual(["ag-header-cell", "ag-row", "cell-value", "is-active"]);
  });
  it("route segments come only from route-like strings, not from any word in the code", async () => {
    // Seen live: "react" is a word in GitHub's code, so the repo path /react/react would have been confirmed.
    stubPage({ "https://app.test/main.js": { type: JS, body: `{path:"/settings/environment-variables"},{path:"/:team/:project"},lib="react",x="acme react"` } });
    const r = await publicText(want([], [], ["react", "my-team", "settings", "environment-variables"]));
    expect(r.segments.sort()).toEqual(["environment-variables", "settings"]);
  });
  it("respects the size limits and counts failures", async () => {
    stubPage({ "https://app.test/a.js": { type: JS, body: `"A"` }, "https://app.test/b.js": { type: JS, body: `"B"` }, "https://app.test/c.js": { status: 404, type: JS, body: "" } });
    const r = await publicText(want(["a", "b"]), { maxFiles: 1 });
    expect(r.files).toBe(1);
    expect(r.phrases).toHaveLength(1);
  });
});
