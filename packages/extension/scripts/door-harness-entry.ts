/**
 * Live test harness for the REAL cloud door (plan B1/B3/D4 style). Runs the shipped extractor, egress guard and
 * cloud-door.ts in a browser page. The App Check token comes from a local, git-ignored file the local server minted;
 * in the extension the same token comes over the paired WebSocket instead.
 */
import { pageExtractor } from "../src/extract";
import { bridge } from "../src/bridge";
import { requestRecipe } from "../src/cloud-door";
import { publicText } from "../src/public-text";
import {
  buildSkeleton, verifySkeleton, isVerified, rawStrings, parseRecipe, skeletonHash, recipePrompt, tokensOf, siteCandidates, makeGate,
  runBundle, type VerifiedSkeleton, type Recipe, type NanoEngine,
} from "@bauth/pipeline";

let tokenOverride: "file" | "invalid" = "file";

// Record every request body sent to a Google AI host, so the test checks what actually left the page.
const sent: { url: string; body: string; status?: number }[] = [];
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const rec = /googleapis\.com/.test(url) ? { url: url.replace(/key=[^&]+/, "key=…"), body: String(init?.body ?? "") } : null;
  if (rec) sent.push(rec);
  const res = await realFetch(input, init);
  if (rec) (rec as any).status = res.status;
  return res;
};
(bridge as any).state = "paired";
bridge.appCheckToken = async () => {
  if (tokenOverride === "invalid") return { token: "not-a-real-token", expireTimeMillis: Date.now() + 60_000 };
  const r = await fetch("/.appcheck-test-token.json", { cache: "no-store" });
  return r.json();
};

async function prepare() {
  const ex = pageExtractor();
  const pt = await publicText(siteCandidates(ex.tree, ex.url));
  const site = { phrases: pt.phrases, classes: pt.classes, segments: pt.segments };
  const skel = buildSkeleton(ex.tree, ex.url, { site });
  const pageTexts = [...rawStrings(ex.tree), ...ex.lines, ex.url, ex.title, document.title];
  const v = verifySkeleton(skel, pageTexts, { site });
  return { ex, skel, v, pageTexts, site };
}

(window as any).__door = {
  async recipe(models: string[]) {
    const { skel, v, pageTexts, site } = await prepare();
    if (!isVerified(v)) return { error: `guard rejected: ${v.reason}` };
    const prompt = recipePrompt(v as VerifiedSkeleton);
    const r = await requestRecipe(v as VerifiedSkeleton, models);
    const parsed = parseRecipe(r.text, skel);
    // Independent leak check on what was sent: any page token (3+ chars, not vocabulary) inside the prompt?
    // The host is the one page-derived thing the plan allows (site identity), so its tokens are exempt.
    const hostTok = new Set(tokensOf(skel.host));
    const confirmed = makeGate(site).tokens; // tokens of text the site's public files confirmed as template
    const pageTok = new Set(pageTexts.flatMap(tokensOf).filter((t) => t.length >= 3 && !confirmed.has(t) && !hostTok.has(t)));
    const bodies = sent.splice(0);
    // What went over the wire = request framing + fixed prompt wording + the skeleton. Decode each body: its text
    // must equal the prompt and contain the verified skeleton; the skeleton is searched for page tokens; and the
    // framing (body with the text blanked) must be identical on every page, so it cannot carry page data.
    const decoded = bodies.map((b) => { try { return JSON.parse(b.body); } catch { return null; } });
    const carriesSkeleton = decoded.every((j) => typeof j?.contents?.[0]?.parts?.[0]?.text === "string" && j.contents[0].parts[0].text.includes(JSON.stringify(v)));
    const wireLeaks = carriesSkeleton ? [...new Set(tokensOf(JSON.stringify({ ...skel, host: "" })))].filter((t) => pageTok.has(t)) : ["<wire body did not carry the verified skeleton>"];
    const framing = decoded.map((j) => { if (!j) return "?"; const c = structuredClone(j); c.contents[0].parts[0].text = ""; return JSON.stringify(c); });
    const wireHasOnlyPrompt = bodies.every((b) => { try { return JSON.parse(b.body).contents?.[0]?.parts?.[0]?.text === prompt; } catch { return false; } });
    return { requests: bodies.map((b) => ({ url: b.url, status: (b as any).status, bytes: b.body.length })), wireLeaks, framing: framing[0], wireHasOnlyPrompt, model: r.model, ms: r.ms, bytesSent: r.bytesSent, hash: await skeletonHash(skel), skeleton: JSON.stringify(skel), parsed, raw: r.text.slice(0, 4000) };
  },
  /**
   * C2 live: get a real recipe from Gemini for this page, then run the real orchestrator on the same page with it.
   * This browser has no Gemini Nano, so the judge is a stand-in that flags NOTHING (the worst case: whatever is
   * protected below is protected by the recipe and the code detectors alone). It records what it was asked.
   */
  async read(models: string[], opts: { recipe?: Recipe; spotFlag?: boolean; purpose?: string } = {}) {
    const { ex, skel, v, site } = await prepare();
    let recipe = opts.recipe;
    let model = "given", ms = 0;
    if (!recipe) {
      if (!isVerified(v)) return { error: `guard rejected: ${v.reason}` };
      const r = await requestRecipe(v as VerifiedSkeleton, models);
      const parsed = parseRecipe(r.text, skel);
      if (!parsed.ok) return { error: parsed.reason, raw: r.text.slice(0, 2000) };
      model = r.model; ms = r.ms;
      recipe = { ...parsed.recipe, site: skel.host, pathTemplate: skel.path, fingerprint: await skeletonHash(skel), model, createdAt: Date.now() };
    }
    sent.splice(0);
    const judged: string[] = [];
    const nano: NanoEngine = async (prompt) => {
      const lines = prompt.split("\n\n").slice(1).join("\n\n").split("\n").filter((l) => /^\d+: /.test(l));
      judged.push(...lines);
      // spotFlag: pretend Nano finds personal data in every line it sees (to exercise the stale path).
      const ns = opts.spotFlag ? lines.map((l) => +l.split(":")[0]) : [];
      return JSON.stringify({ drop: [], injection: [], secret: [], pii: ns });
    };
    const handles = new Map<string, string>();
    let staleReason = "";
    let pii: [string, string][] = [];
    const tab = { tabId: 1, url: ex.url, title: ex.title, host: location.host };
    const t0 = performance.now();
    const res = await runBundle({ code: "a#1", tabs: [tab], createdAt: 0, expiresAt: Date.now() + 6e5, mode: "timed", maxReads: 3, readsUsed: 0, revoked: false }, opts.purpose ?? "", {
      nano, inputQuota: 9000, maxChars: 100000, judgeBudgetChars: 100000,
      capture: async () => ({ lines: ex.lines, parts: ex.parts, tree: ex.tree, url: ex.url }),
      stash: (h) => h.forEach((val, k) => handles.set(k, val)),
      stashPii: (m) => { pii = [...m]; },
      recipes: {
        lookup: async () => ({ recipe: recipe!, fingerprint: recipe!.fingerprint, extraVocab: [], site }),
        markStale: async (_r, why) => { staleReason = why; },
        spotcheckRate: 0.05,
      },
    });
    return {
      model, recipeMs: ms, readMs: Math.round(performance.now() - t0), recipe, staleReason,
      cloudRequestsDuringRead: sent.length,
      markdown: res.sites[0].markdown, title: res.sites[0].title, pii, receipt: res.sites[0].receipt, handleNames: [...handles.keys()],
      linesTotal: ex.lines.length, linesJudgedByNano: judged.length,
    };
  },
  async withInvalidToken(model: string) {
    tokenOverride = "invalid";
    try {
      const { v } = await prepare();
      await requestRecipe(v as VerifiedSkeleton, [model]);
      return { rejected: false };
    } catch (e) {
      return { rejected: true, message: String((e as Error).message).slice(0, 300) };
    } finally {
      tokenOverride = "file";
    }
  },
};
