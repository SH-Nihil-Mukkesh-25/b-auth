import { describe, it, expect } from "vitest";
import {
  buildSkeleton, verifySkeleton, isVerified, urlTemplate, textShape, bucket, rawStrings, skeletonHash,
  LABEL_PLACEHOLDER, HASH_TOKEN, type RawNode, type Skeleton,
} from "../src/egress";
import { valueType, phraseKey, siteCandidates, makeGate, type SiteVocab } from "../src/site-vocab";

const page = "https://app.example.com/team/acme-corp/project/48213/settings?x=1#f";
const T = (t: string, extra: Partial<RawNode> = {}): RawNode => ({ t, ...extra });
/** What the site's public files confirmed (in the extension this comes from public-text.ts). */
const site = (phrases: string[] = [], classes: string[] = [], segments: string[] = []): { site: SiteVocab } =>
  ({ site: { phrases: phrases.map(phraseKey), classes, segments } });

describe("A1 site vocabulary (replaces the hand-curated word list)", () => {
  it("a label survives only as a WHOLE phrase confirmed in the site's public files", () => {
    const tree = T("tr", { k: [T("th", { x: ["Email"] }), T("th", { x: ["Jane's orders"] }), T("label", { x: ["Created at"] }), T("th", { x: ["Billing dashboard"] })] });
    const s = buildSkeleton(tree, page, site(["Email", "Created at", "Billing", "Dashboard"]));
    // "Billing dashboard" is made of two confirmed words, but is not itself a confirmed phrase: a name a user chose.
    expect(s.root.k!.map((k) => k.l)).toEqual(["email", LABEL_PLACEHOLDER, "created at", LABEL_PLACEHOLDER]);
  });
  it("with no confirmation every label is withheld (safe default: unreadable files, server-rendered pages)", () => {
    const s = buildSkeleton(T("tr", { k: [T("th", { x: ["Email"] }), T("th", { x: ["Status"] })] }), page);
    expect(s.root.k!.map((k) => k.l)).toEqual([LABEL_PLACEHOLDER, LABEL_PLACEHOLDER]);
  });
  it("numbers are wildcards: '3 comments' is template + a count", () => {
    expect(phraseKey("3 comments")).toBe("# comments");
    const s = buildSkeleton(T("h3", { x: ["3 comments"] }), page, { site: { phrases: ["# comments"], classes: [], segments: [] } });
    expect(s.root.l).toBe("# comments");
  });
  it("organisation allowlist words still work for internal apps", () => {
    const s = buildSkeleton(T("th", { x: ["Counterparty"] }), page, { extraVocab: ["counterparty"] });
    expect(s.root.l).toBe("counterparty");
  });
  it("candidates are collected from labels, aria-labels, class names and the path only", () => {
    const c = siteCandidates(T("body", { k: [T("th", { x: ["Due Date"] }), T("p", { x: ["Hello Jane"], c: "intro card" }), T("button", { a: "Delete row 3" })] }), page);
    expect(c.phrases.sort()).toEqual(["delete row #", "due date"]);
    expect(c.classes.sort()).toEqual(["card", "intro"]);
    expect(c.segments).toEqual(["team", "acme-corp", "project", "48213", "settings"]);
  });
});

describe("A2 buildSkeleton: one test per §2.3 row", () => {
  it("keeps tags and known ARIA roles, drops unknown roles and custom tag names", () => {
    const s = buildSkeleton(T("body", { k: [T("nav", { r: "navigation", x: ["Home"] }), T("acme-widget", { r: "jane", x: ["hi"] })] }), page);
    const kids = s.root.k!;
    expect(kids[0]).toMatchObject({ t: "nav", r: "navigation" });
    expect(kids[1].t).toBe("x-custom");
    expect(kids[1].r).toBeUndefined();
  });
  it("buckets repetition and does not reveal the exact count", () => {
    const row = (name: string) => T("tr", { k: [T("td", { x: [name] }), T("td", { x: [`${name}@example.com`] })] });
    const make = (n: number) => buildSkeleton(T("table", { k: [T("tbody", { k: Array.from({ length: n }, (_, i) => row(`Person${"x".repeat(i % 3)}`)) })] }), page);
    const a = JSON.stringify(make(23)), b = JSON.stringify(make(87));
    expect(a).toBe(b);
    expect(a).toContain('"n":"21-100"');
    expect(bucket(1)).toBeUndefined();
    expect(bucket(5)).toBe("2-5");
    expect(bucket(101)).toBe("100+");
  });
  it("never merges table cells (they are columns with a position)", () => {
    const s = buildSkeleton(T("tr", { k: [T("td", { x: ["+1 415"] }), T("td", { x: ["12 Elm St"] }), T("td", { x: ["4242"] })] }), page);
    expect(s.root.k).toHaveLength(3);
  });
  it("free text becomes a shape token with a value type and no characters", () => {
    expect(textShape("Jane Doe")).toBe("⟨text len:S type:name⟩");
    expect(textShape("jane@x.io")).toBe("⟨text len:S has:@ type:email⟩");
    expect(textShape("x".repeat(300))).toBe("⟨text len:L type:text⟩");
    const s = JSON.stringify(buildSkeleton(T("p", { x: ["Received Payment from Jane"] }), page));
    // has-flags survive only inside repeated groups (they describe a column there, not one value)
    const single = buildSkeleton(T("p", { x: ["pay 42 to a@b.io"] }), page);
    expect(single.root.x).toBe("⟨text len:S type:text⟩");
    expect(s).not.toMatch(/Received|Payment|Jane/);
  });
  it("words outside label positions are always placeholders, even when confirmed", () => {
    const s = buildSkeleton(T("p", { x: ["Email"] }), page, site(["Email"]));
    expect(s.root.l).toBeUndefined();
    expect(s.root.x).toBe("⟨text len:S type:word⟩");
  });
  it("class names: confirmed names kept as tokens, hash-like -> ⟨h⟩, data dropped", () => {
    const s = buildSkeleton(T("div", { c: "table-row user-jane-doe order-48213 css-1x9ab3 isActive", x: ["v"] }), page, site([], ["table-row", "isActive"]));
    expect(s.root.c).toEqual(["active", "row", "table", HASH_TOKEN].sort()); // "is" (2 letters) is dropped as noise
    expect(JSON.stringify(s)).not.toMatch(/jane|doe|48213|1x9ab3|user|order/);
  });
  it("id, data-*, href, src, title, alt and input values never exist in the raw tree, so cannot be sent", () => {
    const keys = Object.keys(T("a", { r: "link", c: "x", a: "y", x: [], k: [] }));
    expect(keys.sort()).toEqual(["a", "c", "k", "r", "t", "x"]);
  });
  it("URL becomes host + template; a segment survives if it is a route word or confirmed in public files", () => {
    expect(urlTemplate(page)).toEqual({ host: "app.example.com", path: "/team/:seg/project/:id/settings" });
    expect(urlTemplate("https://vercel.com/my-team/my-app/settings/environment-variables").path).toBe("/:seg/:seg/settings/environment-variables");
    expect(urlTemplate("https://x.io/u/3f2b9c4e-1111-4abc-9def-0123456789ab").path).toBe("/:seg/:id");
    expect(urlTemplate("https://x.io/receivables/aging", { site: { phrases: [], classes: [], segments: ["receivables"] } }).path).toBe("/receivables/:seg");
  });
  it("aria-label is gated like a label", () => {
    const s = buildSkeleton(T("button", { a: "Delete Jane Doe", x: [] }), page, site(["Delete"]));
    expect(s.root.l).toBe(LABEL_PLACEHOLDER);
  });
});

describe("value types (computed locally; only the type name leaves)", () => {
  it.each([
    ["jane@acme.io", "email"], ["+1 555 123 4567", "phone"], ["4111 1111 1111 1111", "card"], ["sk_live_abcdefghijklmnop1234", "secret"],
    ["https://acme.io/x", "url"], ["06/12/2025", "date"], ["12/11/2026 22:30", "date"], ["Nov 12, 2026", "date"], ["22:30", "time"],
    ["$5,567.22", "money"], ["2,276.32", "money"], ["12%", "percent"], ["355", "number"], ["NF-2025-0104-7212", "id"], ["INV-3337", "id"],
    ["Jane Doe", "name"], ["Global Freight Ltd", "name"], ["Open", "word"], ["Reproduced on staging", "text"],
  ])("%s -> %s", (v, t) => expect(valueType(v)).toBe(t));
  it("repeated cells merge to one type per column, or mixed", () => {
    const rows = (vals: string[]) => T("ul", { k: vals.map((v) => T("li", { x: [v] })) });
    expect(buildSkeleton(rows(["a@b.io", "c@d.io", "e@f.io"]), page).root.k![0].x).toContain("type:email");
    expect(buildSkeleton(rows(["a@b.io", "Jane Doe", "e@f.io"]), page).root.k![0].x).toContain("type:mixed");
  });
  it("the layout fingerprint ignores value types (a column may read word today and name tomorrow)", async () => {
    const a = await skeletonHash(buildSkeleton(T("p", { x: ["Open"] }), page));
    const b = await skeletonHash(buildSkeleton(T("p", { x: ["Jane Doe"] }), page));
    expect(a).toBe(b);
  });
});

describe("A3 verifySkeleton", () => {
  const tree = T("body", { k: [T("h1", { x: ["Settings"] }), T("p", { x: ["Hello Jane Doe, your key is sk_test_abc"] })] });
  const url = "https://app.example.com/settings";
  const texts = [...rawStrings(tree), url, "Jane Doe - Settings"];
  const g = site(["Settings"]);
  it("accepts a skeleton built by buildSkeleton", () => {
    expect(isVerified(verifySkeleton(buildSkeleton(tree, url, g), texts, g))).toBe(true);
  });
  it("rejects a hand-made skeleton carrying a page token anywhere", () => {
    const bad = (mut: (s: Skeleton) => void) => {
      const s: Skeleton = JSON.parse(JSON.stringify(buildSkeleton(tree, url, g)));
      mut(s);
      return verifySkeleton(s, texts, g);
    };
    expect(isVerified(bad((s) => (s.root.k![1].x = "Jane")))).toBe(false);
    expect(isVerified(bad((s) => (s.root.k![0].l = "jane")))).toBe(false);
    expect(isVerified(bad((s) => (s.root.c = ["doe"])))).toBe(false);
    expect(isVerified(bad((s) => (s.root.t = "jane")))).toBe(false);
    expect(isVerified(bad((s) => (s.path = "/jane")))).toBe(false);
    expect(isVerified(bad((s) => ((s.root as any).extra = "x")))).toBe(false);
    expect(isVerified(bad((s) => (s.root.k![1].x = "⟨text len:S type:jane⟩")))).toBe(false);
  });
  it("a label is accepted only with the same confirmation the builder had", () => {
    const s = buildSkeleton(tree, url, g);
    expect(s.root.k![0].l).toBe("settings");
    expect(isVerified(verifySkeleton(s, texts))).toBe(false); // verifier without the confirmation rejects it
  });
  it("cross-check catches a page token even if it happens to fit the grammar", () => {
    const s = buildSkeleton(tree, url, g);
    (s.root.k![0] as any).l = "jane";
    expect(isVerified(verifySkeleton(s, texts, { ...g, extraVocab: ["jane"] }))).toBe(true); // org allow-listed it
    expect(isVerified(verifySkeleton(s, texts, g))).toBe(false);
  });
  it("enforces a size cap", () => {
    const big = T("body", { k: Array.from({ length: 4000 }, (_, i) => T(i % 2 ? "p" : "div", { x: ["t"], k: [T("span", { c: "row" })] })) });
    // the builder would shrink it (fitSkeleton); the guard's own cap is tested on an unshrunk skeleton
    expect(isVerified(verifySkeleton(buildSkeleton(big, url, { fitBytes: 1e9 }), rawStrings(big), { maxBytes: 2000 }))).toBe(false);
  });
  it("hash is stable", async () => {
    const a = await skeletonHash(buildSkeleton(tree, url, g));
    const b = await skeletonHash(buildSkeleton(tree, url, g));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("A5 canary (browser-free part; the in-browser run covers the extractor and public files too)", () => {
  it("no canary in any RawNode position reaches the skeleton, even with generous site confirmation", () => {
    let i = 0;
    const C = () => `CNRY${(i++).toString(36)}q`;
    const deep = (d: number): RawNode =>
      d === 0
        ? T("span", { c: `${C()} row`, a: C(), x: [C()] })
        : T(d % 2 ? "div" : "section", { r: C(), c: `table ${C()} x${C()}`, a: C(), x: [C(), `Email ${C()}`],
            k: [T("th", { x: [C()] }), T("label", { x: ["Name"], k: [T("b", { x: [C()] })] }), T("h2", { x: [C()] }), T(C().toLowerCase()), deep(d - 1), deep(d - 1)] });
    const tree = deep(5);
    const url = `https://app.example.com/${C()}/settings/${C()}?q=${C()}#${C()}`;
    // The site confirms its real template text; canaries are data, so they are never in its public files.
    const g = site(["Name", "Email"], ["table", "row"], ["settings"]);
    const s = buildSkeleton(tree, url, g);
    expect(i).toBeGreaterThan(200);
    expect(JSON.stringify(s)).not.toMatch(/cnry/i);
    expect(isVerified(verifySkeleton(s, [...rawStrings(tree), url], g))).toBe(true);
  });
  it("the gate's token set holds only confirmed text", () => {
    const g = makeGate({ phrases: ["due date"], classes: ["ag-cell"], segments: ["receivables"] });
    expect([...g.tokens].sort()).toEqual(["ag", "cell", "date", "due", "receivables"]);
  });
});

describe("deep real-world DOMs (AG Grid dashboard: 39 levels)", () => {
  it("buildSkeleton handles 60 nested levels with repeated siblings without blowing up", () => {
    const mk = (d: number): RawNode =>
      d === 0 ? { t: "span", c: "cell value", x: ["42"] }
        : { t: "div", c: `panel level wrapper`, k: [mk(d - 1), mk(0), { t: "div", c: "row", k: [mk(0)] }, { t: "div", c: "row", k: [mk(0)] }] };
    const t0 = Date.now();
    const skel = buildSkeleton({ t: "body", k: [mk(60)] }, "https://example.com/analytics/dashboard");
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(JSON.stringify(skel).length).toBeGreaterThan(100);
  });
});

describe("large layouts are shrunk, not rejected (seen live: 49,692 bytes)", () => {
  // A dashboard-like page: deep unlabeled wrappers with many classes around many distinct widgets.
  const widget = (i: number): RawNode => ({ t: "div", c: `w${"abcdefgh"[i % 8]}widget panel card shadow rounded border padded flex`, k: [
    { t: "div", c: "inner wrapper layout container", k: [{ t: "div", c: "deep wrapper", k: [
      { t: "span", c: "title label text bold", x: [`Widget ${i}`] },
      { t: i % 2 ? "p" : "section", r: i % 3 ? "region" : "group", k: [{ t: "span", c: "value number big", x: [String(i * 7)] }, { t: "em", x: ["note"] }, { t: "b", c: `b${i % 5}`, x: ["x"] }] },
    ] }] }] });
  const tree: RawNode = { t: "body", k: Array.from({ length: 260 }, (_, i) => widget(i)) };
  const site = { phrases: [], classes: [...new Set(Array.from({ length: 260 }, (_, i) => widget(i).c!.split(" ")).flat()), "inner", "wrapper", "layout", "container", "deep", "title", "label", "text", "bold", "value", "number", "big"], segments: [] };
  const url = "https://dash.example.com/analytics";

  it("fits under the target size and still passes the guard", () => {
    const s = buildSkeleton(tree, url, { site });
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(24_500);
    expect(isVerified(verifySkeleton(s, rawStrings(tree), { site }))).toBe(true);
  });
  it("is deterministic: same layout, same fingerprint", async () => {
    expect(await skeletonHash(buildSkeleton(tree, url, { site }))).toBe(await skeletonHash(buildSkeleton(tree, url, { site })));
  });
  it("small layouts are untouched", () => {
    const small: RawNode = { t: "body", k: [{ t: "div", c: "inner wrapper", k: [{ t: "h1", x: ["Hi"] }] }] };
    expect(buildSkeleton(small, url, { site })).toEqual(buildSkeleton(small, url, { site, fitBytes: 1e9 }));
  });
});
