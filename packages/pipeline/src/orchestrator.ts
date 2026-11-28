import type { AccessBundle, SiteResult, CaptureResult, Receipt, TabRef } from "@bauth/shared";
import { stripHtml, type Segment } from "./strip";
import { chunkSegments } from "./chunk";
import { selectForJudging } from "./select";
import { judgeChunk, type NanoEngine, type Label } from "./judge";
import { enforce, rescan, scrub, type CleanedText } from "./enforce";
import type { RawNode } from "./egress";
import type { SiteVocab } from "./site-vocab";
import type { Recipe } from "./recipe";
import { Pseudonymizer, type PiiMode } from "./pseudonym";
import { applyRecipe, nodeContexts, spotSample, type LinePart, type AppliedLine } from "./recipe-engine";

export interface Capture {
  html?: string;
  lines?: string[];
  /** Per line: node ids + text pieces of the top frame (null for embedded-frame lines). Needed for recipes. */
  parts?: (LinePart[] | null)[];
  /** Top-frame visible structure (contains real values; local only). Needed for recipes. */
  tree?: RawNode;
  url: string;
  title?: string;
}

/** What the extension found for this page: a recipe for this exact layout, or why there is none. */
export interface RecipeLookup {
  recipe: Recipe | null;
  fingerprint: string;
  /** Organisation allowlist words (the skeleton was built with them, so contexts must be too). */
  extraVocab: string[];
  /** Site vocabulary confirmed from the page's public app files (same reason). */
  site?: SiteVocab;
  /** Human-readable reason when recipe is null, e.g. "layout changed since the recipe was made". */
  why?: string;
  /**
   * Set when the recipe was made for a slightly different layout (dashboards change counters, tooltips, row counts)
   * but every term its rules refer to is still on this page. Applied with a doubled spot check.
   */
  driftedFrom?: string;
}

export interface Deps {
  nano: NanoEngine;
  inputQuota: number;
  maxChars: number;
  /** Either visible-text lines from the live-DOM extractor (preferred) or raw html (fallback/tests). */
  capture: (tabId: number) => Promise<Capture>;
  /** Total characters the on-device judge may read across the whole bundle (it is slow). */
  judgeBudgetChars?: number;
  stash: (handles: Map<string, string>) => void;
  log?: (msg: string) => void;
  /** "tokenize" (default): personal values become stable {{pii:kind_n}} placeholders. "redact": [redacted:kind]. */
  piiMode?: PiiMode;
  /** Receives placeholder -> real value (kept in the extension; shown only in the side panel). */
  stashPii?: (values: Map<string, string>) => void;
  /** Site recipes (CLOUD_RECIPE_PLAN §3.3). Absent: every read takes the full on-device path. */
  recipes?: {
    lookup: (tab: TabRef, cap: Capture) => Promise<RecipeLookup>;
    markStale: (recipe: Recipe, reason: string) => Promise<void>;
    spotcheckRate: number;
    rand?: () => number;
  };
}

const UNTRUSTED = "[untrusted] ";

async function judgeAll(d: Deps, segs: Segment[], purpose: string, labels: Map<number, Label>, L: (m: string) => void, what = "chunk") {
  const chunks = chunkSegments(segs, d.inputQuota);
  let i = 0;
  for (const chunk of chunks) {
    const t0 = Date.now();
    for (const [k, v] of await judgeChunk(d.nano, chunk, purpose)) labels.set(k, v);
    L(`on-device Nano judged ${what} ${++i}/${chunks.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}

interface TabOut { text: CleanedText; handles: Map<string, string>; receipt: Omit<Receipt, "host">; stale?: string }

/** The full on-device path: Nano judges (a budgeted selection of) every line; code enforces. */
async function nanoPath(segs: Segment[], host: string, purpose: string, perTab: number, d: Deps, L: (m: string) => void, pz: Pseudonymizer): Promise<TabOut> {
  const sc = scrub(segs, host, pz); // code replaces detector hits first; Nano judges what is left
  const { selected, skipped } = selectForJudging(sc.judge, purpose, perTab);
  const notes: string[] = [];
  if (skipped) notes.push(`page is large: judged the ${selected.length} most relevant of ${segs.length} lines; ${skipped} others were left out`);
  L(`${segs.length} lines, judging ${selected.length}`);
  const labels = new Map<number, Label>();
  await judgeAll(d, selected, purpose, labels, L);
  const r = enforce(sc.share, labels, host, pz);
  const handles = new Map(sc.handles);
  for (const [k, v] of r.handles) handles.set(handles.has(k) ? `${k}_d` : k, v);
  return {
    text: r.text, handles,
    receipt: { ...r.receipt, redacted: r.receipt.redacted + sc.redacted, handles: handles.size, notes: [...notes, ...r.receipt.notes], steps: [
      { step: "strip+detect", engine: "Code" }, { step: "judge", engine: "On-device" }, { step: "enforce", engine: "Code" },
    ] },
  };
}

/**
 * Recipe path (§3.3): code applies the recipe (drop/redact/handle/untrusted), structured `keep` lines skip the
 * relevance pass, everything else goes to Nano, a random sample of kept lines is spot-checked by Nano, and
 * enforce() (detectors + injection check) runs on every line that is shared.
 */
async function recipePath(
  lines: string[], parts: (LinePart[] | null)[], tree: RawNode, look: RecipeLookup & { recipe: Recipe },
  host: string, purpose: string, perTab: number, d: Deps, L: (m: string) => void, pz: Pseudonymizer,
): Promise<TabOut> {
  const ctxs = nodeContexts(tree, { site: look.site, extraVocab: look.extraVocab });
  const a = applyRecipe(lines, parts, ctxs, look.recipe, host, pz);
  const kept = a.lines.filter((l) => l.cls !== "dropped");
  // Code replaces detector hits first; Nano judges what is left (judgeText), the agent gets shareText.
  const sc = scrub(kept.map((l) => ({ n: l.n, text: l.text })), host, pz);
  const shareText = new Map(sc.share.map((x) => [x.n, x.text]));
  const judgeText = new Map(sc.judge.map((x) => [x.n, x.text]));
  const toNano = kept.filter((l) => l.cls === "nano" || l.cls === "untrusted").map((l) => ({ n: l.n, text: judgeText.get(l.n)! }));
  // A drifted layout gets a doubled spot check (rate x2, at least 5 lines).
  const sample = look.driftedFrom
    ? spotSample(kept, Math.min(1, d.recipes!.spotcheckRate * 2), 5, d.recipes!.rand)
    : spotSample(kept, d.recipes!.spotcheckRate, 3, d.recipes!.rand);
  L(`recipe: ${a.counts.structured} structured, ${a.counts.dropped} dropped, ${toNano.length} to Nano, spot-checking ${sample.length}`);

  // Spot check first: if Nano finds personal data or a secret in what the recipe would share as plain data, the
  // recipe no longer fits this page. It is marked stale and the read takes the full on-device path instead.
  const spot = new Map<number, Label>();
  if (sample.length) await judgeAll(d, sample.map((l) => ({ n: l.n, text: judgeText.get(l.n)! })), purpose, spot, L, "spot-check");
  const flagged = sample.filter((l) => { const x = spot.get(l.n); return x && x.risk !== "NONE"; });
  if (flagged.length) {
    return { stale: `spot check: Nano flagged ${flagged.length} of ${sample.length} sampled kept line(s) as ${[...new Set(flagged.map((l) => spot.get(l.n)!.risk.toLowerCase()))].join("/")}` } as TabOut;
  }

  const { selected, skipped } = selectForJudging(toNano, purpose, perTab);
  const labels = new Map<number, Label>(spot);
  if (selected.length) await judgeAll(d, selected, purpose, labels, L);
  for (const l of kept) if (l.cls === "structured" && !labels.has(l.n)) labels.set(l.n, { n: l.n, relevance: "KEEP", risk: "NONE" });

  const segs: Segment[] = kept.map((l: AppliedLine) => ({ n: l.n, text: (l.cls === "untrusted" ? UNTRUSTED : "") + shareText.get(l.n)! }));
  const r = enforce(segs, labels, host, pz);
  const handles = new Map(a.handles);
  for (const [k, v] of sc.handles) handles.set(handles.has(k) ? `${k}_d` : k, v);
  for (const [k, v] of r.handles) handles.set(handles.has(k) ? `${k}_d` : k, v);
  const notes = [
    `recipe applied (layout ${look.fingerprint.slice(0, 12)}${look.driftedFrom ? `, drifted from ${look.driftedFrom.slice(0, 12)}: all ${look.recipe.regions.length} rules still match` : ""}, ${look.recipe.model}): ${a.counts.structured} structured line(s) skipped the relevance pass, ` +
      `${a.counts.dropped} dropped, ${a.counts.untrusted} marked untrusted, ${a.redacted} value(s) protected by the recipe; spot check ${sample.length}/${sample.length} clean`,
  ];
  if (a.ignoredRules) notes.push(`${a.ignoredRules} over-broad keep rule(s) ignored`);
  if (skipped) notes.push(`page is large: Nano judged ${selected.length} of ${toNano.length} free-text lines; ${skipped} others were left out`);
  return {
    text: r.text, handles,
    receipt: {
      ...r.receipt, redacted: r.receipt.redacted + a.redacted + sc.redacted, handles: handles.size, notes: [...notes, ...r.receipt.notes],
      steps: [
        { step: "strip+detect", engine: "Code" }, { step: "recipe", engine: "Code" },
        { step: "judge+spot-check", engine: "On-device" }, { step: "enforce", engine: "Code" },
      ],
    },
  };
}

export interface PageOutcome {
  site: SiteResult;
  handles: Map<string, string>;
  /** What the recipe lookup found (for the extension's recipe queue): null when recipes are not in use. */
  lookup: RecipeLookup | null;
  recipeState: "applied" | "stale" | "none" | "off";
}

/**
 * One page, already captured. Used by the extension's per-tab queue (each navigation is captured at once and
 * processed here in order) and by runBundle. Any Nano failure rejects. No cloud model is ever called here.
 */
export async function processCapture(
  tab: TabRef, cap: Capture, purpose: string, d: Deps, pz: Pseudonymizer, perTab = d.judgeBudgetChars ?? 10000,
): Promise<PageOutcome> {
  const L = d.log ?? (() => {});
  const echoedBefore = pz.echoed;
  const segs = cap.lines ? cap.lines.map((text, i) => ({ n: i + 1, text })) : stripHtml(cap.html ?? "");
  let out: TabOut | null = null;
  let recipeNote = "";
  let lookup: RecipeLookup | null = null;
  let recipeState: PageOutcome["recipeState"] = "off";
  if (d.recipes && cap.lines && cap.parts && cap.tree) {
    lookup = await d.recipes.lookup(tab, cap);
    if (lookup.recipe) {
      const r = await recipePath(cap.lines, cap.parts, cap.tree, lookup as RecipeLookup & { recipe: Recipe }, tab.host, purpose, perTab, d, L, pz);
      if (r.stale) {
        await d.recipes.markStale(lookup.recipe, r.stale);
        recipeNote = `recipe stale (${r.stale}); marked stale and fell back to the full on-device path`;
        recipeState = "stale";
        L(recipeNote);
      } else { out = r; recipeState = "applied"; }
    } else {
      recipeNote = `recipe not available: ${lookup.why ?? "none for this layout"}; full on-device path used`;
      recipeState = "none";
    }
  }
  if (!out) {
    out = await nanoPath(segs, tab.host, purpose, perTab, d, L, pz);
    if (recipeNote) out.receipt.notes.unshift(recipeNote);
  }
  let text = out.text;
  if (text.length > d.maxChars) {
    text = (text.slice(0, d.maxChars) + "\n[truncated]") as CleanedText;
    out.receipt.notes.push("truncated");
  }
  // Tab titles carry personal data too (e.g. "Inbox - you@mail.com"), so they get the same code-level redaction.
  const title = rescan(cap.title ?? tab.title, pz);
  if (pz.echoed > echoedBefore) out.receipt.notes.push(`${pz.echoed - echoedBefore} value(s) you named in the purpose shown as is (already known to the agent)`);
  return { site: { host: tab.host, title, markdown: text, receipt: { host: tab.host, ...out.receipt } }, handles: out.handles, lookup, recipeState };
}

/** T2.7 Orchestrator: capture and process every tab of a bundle now (tests, one-shot reads). */
export async function runBundle(b: AccessBundle, purpose: string, d: Deps): Promise<CaptureResult> {
  const sites: SiteResult[] = [];
  const pz = new Pseudonymizer(d.piiMode ?? "tokenize", purpose);
  for (const tab of b.tabs) {
    const L = d.log ?? (() => {});
    L(`${tab.host}${tab.url.slice(tab.url.indexOf("/", 8))}: capturing`);
    const cap = await d.capture(tab.tabId);
    const u = new URL(cap.url), snap = new URL(tab.url);
    if (u.host !== snap.host || u.pathname !== snap.pathname) throw new Error(`TAB_MOVED: ${tab.host}`);
    const perTab = Math.max(2500, Math.floor((d.judgeBudgetChars ?? 10000) / b.tabs.length));
    const o = await processCapture({ ...tab, title: tab.title }, { ...cap, title: tab.title }, purpose, d, pz, perTab);
    d.stash(o.handles);
    sites.push(o.site);
  }
  d.stashPii?.(pz.values);
  return { code: b.code, sites };
}
