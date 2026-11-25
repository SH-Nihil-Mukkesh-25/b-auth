/**
 * Live test harness for the REAL cloud door (plan B1/B3/D4 style). Runs the shipped extractor, egress guard and
 * cloud-door.ts in a browser page. The App Check token comes from a local, git-ignored file the local server minted;
 * in the extension the same token comes over the paired WebSocket instead.
 */
import { pageExtractor } from "../src/extract";
import { bridge } from "../src/bridge";
import { requestRecipe } from "../src/cloud-door";
import {
  buildSkeleton, verifySkeleton, isVerified, rawStrings, parseRecipe, skeletonHash, recipePrompt, tokensOf, isVocab,
  type VerifiedSkeleton,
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
  const skel = buildSkeleton(ex.tree, ex.url);
  const pageTexts = [...rawStrings(ex.tree), ...ex.lines, ex.url, ex.title, document.title];
  const v = verifySkeleton(skel, pageTexts);
  return { ex, skel, v, pageTexts };
}

(window as any).__door = {
  async recipe(models: string[]) {
    const { skel, v, pageTexts } = await prepare();
    if (!isVerified(v)) return { error: `guard rejected: ${v.reason}` };
    const prompt = recipePrompt(v as VerifiedSkeleton);
    const r = await requestRecipe(v as VerifiedSkeleton, models);
    const parsed = parseRecipe(r.text, skel);
    // Independent leak check on what was sent: any page token (3+ chars, not vocabulary) inside the prompt?
    // The host is the one page-derived thing the plan allows (site identity), so its tokens are exempt.
    const hostTok = new Set(tokensOf(skel.host));
    const pageTok = new Set(pageTexts.flatMap(tokensOf).filter((t) => t.length >= 3 && !isVocab(t) && !hostTok.has(t)));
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
