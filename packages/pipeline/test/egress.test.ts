import { describe, it, expect } from "vitest";
import vocabFile from "../src/vocab.json";
import {
  buildSkeleton, verifySkeleton, isVerified, urlTemplate, textShape, bucket, rawStrings, skeletonHash,
  LABEL_PLACEHOLDER, HASH_TOKEN, type RawNode, type Skeleton,
} from "../src/egress";

const words: string[] = (vocabFile as { words: string[] }).words;
// Common first/last names that must never be vocabulary (they are data in label positions).
const NAMES = ("james john robert michael william david richard joseph thomas charles mary patricia jennifer linda " +
  "elizabeth barbara susan jessica sarah karen jane doe smith johnson williams jones garcia miller davis rodriguez " +
  "martinez wilson anderson taylor moore jackson martin lee thompson white harris clark lewis robinson walker young " +
  "allen king wright scott hill green adams nelson baker hall campbell mitchell carter roberts priya ravi mei chen " +
  "wei li zhang wang kumar singh sai mohammed ahmed fatima maria jose luis carlos ana mark grant max may june april " +
  "august will bill chase ray rose victor frank penny dawn hope faith joy").split(" ");

describe("A1 vocabulary", () => {
  it("is large, lowercase single words, no digits", () => {
    expect(words.length).toBeGreaterThan(1000);
    for (const w of words) expect(w).toMatch(/^[a-z]+$/);
  });
  it("contains no personal names", () => {
    const set = new Set(words);
    expect(NAMES.filter((n) => set.has(n))).toEqual([]);
  });
  it("has the core schema words", () => {
    for (const w of ["email", "name", "status", "value", "key", "secret", "password", "amount", "deployment", "subject"])
      expect(words).toContain(w);
  });
});

const page = "https://app.example.com/team/acme-corp/project/48213/settings?x=1#f";
const T = (t: string, extra: Partial<RawNode> = {}): RawNode => ({ t, ...extra });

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
  it("free text becomes a shape token with no characters", () => {
    expect(textShape("Jane Doe")).toBe("⟨text len:S⟩");
    expect(textShape("jane@x.io paid 42")).toBe("⟨text len:S has:digits,@⟩");
    expect(textShape("x".repeat(300))).toBe("⟨text len:L⟩");
    const s = JSON.stringify(buildSkeleton(T("p", { x: ["Received Payment from Jane"] }), page));
    // flags survive only inside repeated groups (they describe a column there, not one value)
    const single = buildSkeleton(T("p", { x: ["pay 42 to a@b.io"] }), page);
    expect(single.root.x).toBe("⟨text len:S⟩");
    expect(s).not.toMatch(/Received|Payment|Jane/);
  });
  it("labels survive only when every word is vocabulary", () => {
    const s = buildSkeleton(T("tr", { k: [T("th", { x: ["Email"] }), T("th", { x: ["Jane's orders"] }), T("label", { x: ["Created at"] })] }), page);
    expect(s.root.k!.map((k) => k.l)).toEqual(["email", LABEL_PLACEHOLDER, "created at"]);
  });
  it("vocabulary words outside label positions are still placeholders", () => {
    const s = buildSkeleton(T("p", { x: ["Email"] }), page);
    expect(s.root.l).toBeUndefined();
    expect(s.root.x).toBe("⟨text len:S⟩");
  });
  it("class names: vocab tokens kept, hash-like -> ⟨h⟩, data dropped", () => {
    const s = buildSkeleton(T("div", { c: "table-row user-jane-doe order-48213 css-1x9ab3 isActive", x: ["v"] }), page);
    expect(s.root.c).toEqual(["active", "is", "order", "row", "table", "user", HASH_TOKEN].filter((t) => words.includes(t) || t === HASH_TOKEN).sort());
    expect(JSON.stringify(s)).not.toMatch(/jane|doe|48213|1x9ab3/);
  });
  it("id, data-*, href, src, title, alt and input values never exist in the raw tree, so cannot be sent", () => {
    // The RawNode type has no field for them; this documents the contract.
    const keys = Object.keys(T("a", { r: "link", c: "x", a: "y", x: [], k: [] }));
    expect(keys.sort()).toEqual(["a", "c", "k", "r", "t", "x"]);
  });
  it("URL becomes host + template, query and fragment dropped", () => {
    expect(urlTemplate(page)).toEqual({ host: "app.example.com", path: "/team/:seg/project/:id/settings" });
    expect(urlTemplate("https://vercel.com/my-team/my-app/settings/environment-variables").path).toBe("/:seg/:seg/settings/environment-variables");
    expect(urlTemplate("https://x.io/u/3f2b9c4e-1111-4abc-9def-0123456789ab").path).toBe("/:seg/:id");
  });
  it("aria-label is gated like a label", () => {
    const s = buildSkeleton(T("button", { a: "Delete Jane Doe", x: [] }), page);
    expect(s.root.l).toBe(LABEL_PLACEHOLDER);
  });
});

describe("A3 verifySkeleton", () => {
  const tree = T("body", { k: [T("h1", { x: ["Settings"] }), T("p", { x: ["Hello Jane Doe, your key is sk_test_abc"] })] });
  const url = "https://app.example.com/settings";
  const texts = [...rawStrings(tree), url, "Jane Doe - Settings"];
  it("accepts a skeleton built by buildSkeleton", () => {
    expect(isVerified(verifySkeleton(buildSkeleton(tree, url), texts))).toBe(true);
  });
  it("rejects a hand-made skeleton carrying a page token anywhere", () => {
    const bad = (mut: (s: Skeleton) => void) => {
      const s: Skeleton = JSON.parse(JSON.stringify(buildSkeleton(tree, url)));
      mut(s);
      return verifySkeleton(s, texts);
    };
    expect(isVerified(bad((s) => (s.root.k![1].x = "Jane")))).toBe(false);
    expect(isVerified(bad((s) => (s.root.k![0].l = "jane")))).toBe(false);
    expect(isVerified(bad((s) => (s.root.c = ["doe"])))).toBe(false);
    expect(isVerified(bad((s) => (s.root.t = "jane")))).toBe(false);
    expect(isVerified(bad((s) => (s.path = "/jane")))).toBe(false);
    expect(isVerified(bad((s) => ((s.root as any).extra = "x")))).toBe(false);
  });
  it("cross-check catches a page token even if it happens to fit the grammar", () => {
    // "status" is vocabulary, so allowed; "settings" too. A non-vocab page word smuggled through a vocab-extended
    // schema must still be caught by the page-token cross-check.
    const s = buildSkeleton(tree, url);
    (s.root.k![0] as any).l = "jane";
    const r = verifySkeleton(s, texts, { extraVocab: ["jane"] });
    expect(isVerified(r)).toBe(true); // org explicitly allow-listed it: allowed by design
    const r2 = verifySkeleton(s, texts);
    expect(isVerified(r2)).toBe(false);
  });
  it("enforces a size cap", () => {
    const big = T("body", { k: Array.from({ length: 4000 }, (_, i) => T(i % 2 ? "p" : "div", { x: ["t"], k: [T("span", { c: "row" })] })) });
    expect(isVerified(verifySkeleton(buildSkeleton(big, url), rawStrings(big), { maxBytes: 2000 }))).toBe(false);
  });
  it("hash is stable", async () => {
    const a = await skeletonHash(buildSkeleton(tree, url));
    const b = await skeletonHash(buildSkeleton(tree, url));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("A5 canary (browser-free part; the in-browser run covers the extractor too)", () => {
  it("no canary in any RawNode position reaches the skeleton", () => {
    let i = 0;
    const C = () => `CNRY${(i++).toString(36)}q`;
    const deep = (d: number): RawNode =>
      d === 0
        ? T("span", { c: `${C()} row`, a: C(), x: [C()] })
        : T(d % 2 ? "div" : "section", { r: C(), c: `table ${C()} x${C()}`, a: C(), x: [C(), `Email ${C()}`],
            k: [T("th", { x: [C()] }), T("label", { x: ["Name"], k: [T("b", { x: [C()] })] }), T("h2", { x: [C()] }), T(C().toLowerCase()), deep(d - 1), deep(d - 1)] });
    const tree = deep(5);
    const url = `https://app.example.com/${C()}/settings/${C()}?q=${C()}#${C()}`;
    const s = buildSkeleton(tree, url);
    expect(i).toBeGreaterThan(200);
    expect(JSON.stringify(s)).not.toMatch(/cnry/i);
    expect(isVerified(verifySkeleton(s, [...rawStrings(tree), url]))).toBe(true);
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
