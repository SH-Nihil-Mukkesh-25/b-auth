/**
 * extension/src/sessions.ts: one code per tab, pages captured as you browse, recipes queued with rate-limit backoff,
 * and a read that returns the whole pathway. Browser, capture and cloud parts are mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---- mocks (vi.mock is hoisted; shared state goes through vi.hoisted) ----
const h = vi.hoisted(() => ({
  page: { url: "https://ag.example.com/analytics/dashboard", title: "Receivables", view: "receivables" },
  recipeCalls: 0,
  stored: null as null | Record<string, unknown>,
  failFirst: 0,
  egress: [] as unknown[],
  sent: [] as unknown[],
}));
const TREES: Record<string, { lines: string[]; head: string }> = {
  receivables: { head: "Receivables", lines: ["# Receivables", "INV-3337 | test@test.com | Open | 31/01/2026", "NF-2025-0104-7212 | billing@global-freight-example.com | Open"] },
  ledger: { head: "Ledger", lines: ["# Cash & payouts", "12/11/2026 22:30 | T0006 | Success | invoices@eurotech-example.com"] },
};
vi.mock("../../extension/src/capture", () => ({
  captureTab: async () => {
    const t = TREES[h.page.view];
    return { url: h.page.url, title: h.page.title, lines: t.lines, parts: t.lines.map(() => null),
      tree: { t: "body", k: [{ t: "h1", x: [t.head] }, { t: "div", r: "grid", k: [{ t: "div", r: "row", x: ["x"] }] }] } };
  },
}));
vi.mock("../../extension/src/site-vocab", () => ({ siteVocabFor: async () => ({ phrases: [], classes: [], segments: [], files: 0, stats: {} }) }));
vi.mock("../../extension/src/recipe-lookup", () => ({
  // Like the real lookup: once a recipe was stored for the layout, it is found (and applied).
  lookupRecipe: async () => (h.stored ? { recipe: h.stored, fingerprint: "f", extraVocab: [] } : { recipe: null, fingerprint: "f", extraVocab: [], why: "no recipe for this page yet" }),
  markStale: async () => {},
}));
// The cloud door runs in the offscreen document; the background passes it in through configure().
const requestRecipe = async () => {
  h.recipeCalls++;
  if (h.failFirst-- > 0) throw new Error("Recipe request failed: [429] RESOURCE_EXHAUSTED");
  return { text: JSON.stringify({ regions: [{ match: { tag: "h1" }, action: "keep" }], fields: [] }), model: "m", ms: 5, bytesSent: 100 };
};
vi.mock("../../extension/src/recipes", () => ({
  logEgress: async (e: unknown) => { h.egress.push(e); }, putRecipe: async (r: Record<string, unknown>) => { h.stored = r; }, load: async () => ({ egress: [] }),
}));
vi.mock("../../extension/src/firebase.config", () => ({ firebaseConfigured: true }));
vi.mock("../../extension/src/watch", () => ({ watchPage: () => true }));
vi.mock("../../extension/src/bridge", () => ({
  bridge: {
    policy: { source: "test", values: { allow_cloud_recipes: "on", never_send_hosts: [], vocab_allowlist: [], spotcheck_rate: 0.05, recipe_model: "m", recipe_model_fallback: "m2", pii_mode: "tokenize" } },
    send: (m: unknown) => h.sent.push(m),
    recipeRpc: async () => ({}),
  },
}));

const listeners: Record<string, ((...a: any[]) => void)[]> = {};
const ev = (name: string) => ({ addListener: (f: any) => { (listeners[name] ??= []).push(f); }, removeListener: () => {} });
const sessionStore: Record<string, unknown> = {};
const tabUpdates: unknown[] = [];
vi.stubGlobal("chrome", {
  storage: { session: { get: async (k: string) => ({ [k]: sessionStore[k] }), set: async (o: Record<string, unknown>) => Object.assign(sessionStore, JSON.parse(JSON.stringify(o))) } },
  windows: { update: async () => ({}) },
  permissions: { request: async () => true },
  scripting: { executeScript: async () => [] },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  tabs: { onUpdated: ev("updated"), onRemoved: ev("removed"), get: async (id: number) => ({ id, windowId: 1, url: h.page.url }), update: async (id: number, u: unknown) => { tabUpdates.push([id, u]); }, create: async () => ({}) },
  runtime: { onMessage: ev("message") },
});

const S = await import("../../extension/src/sessions");
const quiet = async () => JSON.stringify({ drop: [], injection: [], secret: [], pii: [] });
S.configure({ nano: quiet, quota: () => 9000, log: () => {}, requestRecipe });
S.wireTabEvents();
const TAB = { id: 7, url: h.page.url, title: "Dashboard", host: "ag.example.com" };
// Real async work (WebCrypto hashing) runs on the real event loop: let it run between fake-clock steps.
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 40; i++) { await vi.advanceTimersByTimeAsync(250); for (let j = 0; j < 20; j++) await tick(); } };
const navigate = async (view: "receivables" | "ledger", title: string) => {
  h.page.view = view; h.page.title = title;
  listeners.message.forEach((f) => f({ type: "bauth:changed" }, { tab: { id: TAB.id } }));
  await settle();
};

describe("shared-tab sessions", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("one code per tab; each view is captured as you browse; a revisit updates the same row", async () => {
    const s = await S.share(TAB, 60);
    await settle();
    expect(s.code).toBe("a#1");
    expect((await S.share(TAB, 60)).code).toBe("a#1"); // sharing the same tab again reuses its code
    expect(s.visits).toHaveLength(1);
    expect(s.visits[0].status).toBe("done");
    const first = s.visits[0].fingerprint;

    await navigate("ledger", "Cash & payouts");
    expect(s.visits).toHaveLength(2);
    // These two views are built from the same widgets: same layout fingerprint (same colour chip), but they are
    // different pages (title/headings), so each keeps its own row and content.
    expect(s.visits[1].fingerprint).toBe(first);
    expect(s.visits[1].key).not.toBe(s.visits[0].key);

    await navigate("receivables", "Receivables");
    expect(s.visits).toHaveLength(2); // same layout as before: no new row
    expect(s.visits[0].count).toBe(2);
    expect(s.currentKey).toBe(s.visits[0].key);
    expect(h.sent.some((m: any) => m.type === "bundle_upsert" && m.bundle.code === "a#1" && !("maxReads" in m.bundle))).toBe(true);
  });

  it("recipes are requested once per layout, spaced out, and retried after a rate limit", async () => {
    h.recipeCalls = 0;
    h.failFirst = 1;
    const s = S.active().find((x) => x.code === "a#1")!;
    const v = s.visits[1];
    // The first layout's recipe already went through; the second hit a 429 and waits.
    S.sendLayout("a#1", v.key);
    await vi.advanceTimersByTimeAsync(1000);
    expect(v.recipe.state).toBe("waiting"); // 429 -> backs off instead of failing
    expect(v.recipe.until).toBeGreaterThan(Date.now());
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await settle();
    expect(["ready", "applied"]).toContain(v.recipe.state);
    expect(h.egress.some((e: any) => !e.ok && /429/.test(e.note))).toBe(true);
    expect(h.recipeCalls).toBe(2); // one 429, one retry: no request storm
  });

  it("a layout is not re-requested in a loop when pages are processed again", async () => {
    const calls = h.recipeCalls;
    const s = S.active().find((x) => x.code === "a#1")!;
    s.visits.forEach((v) => S.reread("a#1", v.key));
    await settle();
    expect(h.recipeCalls).toBe(calls);
  });

  it("an agent read returns every page of the tab, in visiting order, revealing only the value it names", async () => {
    const r = await (async () => { const p = S.answerRead("a#1", "invoice number for test@test.com"); await settle(); return p; })();
    expect(r.sites.map((x) => x.title)).toEqual(["Receivables", "Cash & payouts"]);
    expect(r.sites[0].markdown).toContain("INV-3337 | test@test.com | Open");
    expect(r.sites[0].markdown).not.toContain("billing@global-freight-example.com");
    expect(r.sites[1].markdown).not.toContain("eurotech");
    expect(r.sites[0].layout).toMatch(/^[0-9a-f]{12}$/);
    expect(r.notes).toContain("1 value(s) you named in the request are shown as is (already known to the agent)");
  });

  it("the panel sees an agent read: waiting while pages are processed, then reading, then off", async () => {
    const s = S.active().find((x) => x.code === "a#1")!;
    const seen: (string | undefined)[] = [];
    const off = S.subscribe(() => { if (seen.at(-1) !== s.reading) seen.push(s.reading); });
    h.page.view = "ledger"; h.page.title = "Ledger (changed)"; // the current page changed: the read must wait for it
    const p = S.answerRead("a#1", ""); await settle(); await p;
    // blue while it waited for the changed page, green while returning, then off a moment later
    expect(seen.filter(Boolean)).toEqual(["waiting", "reading"]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(s.reading).toBeUndefined();
    expect(S.views().find((v) => v.code === "a#1")).toHaveProperty("reading", undefined);
    off();
  });

  it("no read cap: only the timer ends a code", async () => {
    for (let i = 0; i < 3; i++) { const p = S.answerRead("a#1", ""); await settle(); await p; }
    S.extend("a#1", -10_000);
    await expect(S.answerRead("a#1", "")).rejects.toThrow("EXPIRED");
  });

  it("clicking a page row takes you to that page's tab", async () => {
    const s = S.all().find((x) => x.code === "a#1")!; // expired by the previous test; its rows still exist
    await S.goto("a#1", s.visits[1].key);
    expect(tabUpdates.at(-1)).toEqual([TAB.id, { active: true }]); // same URL: just focus the tab
  });

  it("re-sharing a tab keeps its processed pages and placeholders: unchanged pages are not processed again", async () => {
    let judged = 0;
    S.configure({ nano: async (p) => { judged++; return quiet(); }, quota: () => 9000, log: () => {}, requestRecipe });
    const before = S.all().find((x) => x.code === "a#1")!;
    const pages = before.visits.length, pz = before.pz;
    S.revoke("a#1");
    const s2 = await S.share(TAB, 60);
    await settle();
    expect(s2.code).toBe("a#2");
    expect(s2.visits).toHaveLength(pages);
    expect(s2.pz).toBe(pz);
    expect(judged).toBe(0); // the page on screen has the same content as when it was processed
    S.configure({ nano: quiet, quota: () => 9000, log: () => {}, requestRecipe });
  });

  it("sessions survive the background worker restarting (closing the panel changes nothing)", async () => {
    await S.flush();
    vi.resetModules();
    const fresh = await import("../../extension/src/sessions");
    await fresh.restore();
    const s = fresh.active().find((x) => x.code === "a#2")!;
    expect(s.visits.length).toBeGreaterThan(0);
    expect(s.visits.every((v) => v.cap === undefined)).toBe(true); // raw snapshots are memory-only
    expect([...s.pz.values].map(([, v]) => v)).toContain("test@test.com");
    const views = fresh.views();
    expect(views[0].visits[0]).not.toHaveProperty("cap");
  });
});
