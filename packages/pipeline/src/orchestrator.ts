import type { AccessBundle, SiteResult, CaptureResult, Receipt } from "@bauth/shared";
import { stripHtml } from "./strip";
import { chunkSegments } from "./chunk";
import { selectForJudging } from "./select";
import { judgeChunk, type NanoEngine, type Label } from "./judge";
import { enforce, rescan, type CleanedText } from "./enforce";
import { cloudCondense, cloudMerge, type CloudEngine } from "./cloud";

export interface Deps {
  nano: NanoEngine;
  cloud?: CloudEngine;
  allowCloud: boolean;
  inputQuota: number;
  maxChars: number;
  /** Either visible-text lines from the live-DOM extractor (preferred) or raw html (fallback/tests). */
  capture: (tabId: number) => Promise<{ html?: string; lines?: string[]; url: string }>;
  /** Total characters the on-device judge may read across the whole bundle (it is slow). */
  judgeBudgetChars?: number;
  stash: (handles: Map<string, string>) => void;
  log?: (msg: string) => void;
}

/** T2.7 Orchestrator. Any Nano failure rejects the whole read before any cloud call. */
export async function runBundle(b: AccessBundle, purpose: string, d: Deps): Promise<CaptureResult> {
  const sites: SiteResult[] = [];
  const cleaned: { host: string; text: CleanedText }[] = [];
  for (const tab of b.tabs) {
    const L = d.log ?? (() => {});
    L(`${tab.host}${tab.url.slice(tab.url.indexOf("/", 8))}: capturing`);
    const cap = await d.capture(tab.tabId);
    const u = new URL(cap.url), snap = new URL(tab.url);
    if (u.host !== snap.host || u.pathname !== snap.pathname) throw new Error(`TAB_MOVED: ${tab.host}`);
    const segs = cap.lines
      ? cap.lines.map((text, i) => ({ n: i + 1, text }))
      : stripHtml(cap.html ?? "");
    const perTab = Math.max(2500, Math.floor((d.judgeBudgetChars ?? 10000) / b.tabs.length));
    const { selected, skipped } = selectForJudging(segs, purpose, perTab);
    const notes: string[] = [];
    if (skipped) notes.push(`page is large: judged the ${selected.length} most relevant of ${segs.length} lines; ${skipped} others were left out`);
    L(`${segs.length} lines, judging ${selected.length}`);
    const labels = new Map<number, Label>();
    const chunks = chunkSegments(selected, d.inputQuota);
    L(`${chunks.length} chunk(s); Nano judging`);
    let i = 0;
    for (const chunk of chunks) {
      const t0 = Date.now();
      for (const [k, v] of await judgeChunk(d.nano, chunk, purpose)) labels.set(k, v);
      L(`on-device Nano judged chunk ${++i}/${chunks.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
    const r = enforce(segs, labels, tab.host);
    r.receipt.notes.push(...notes);
    d.stash(r.handles);
    let text = r.text;
    const steps: Receipt["steps"] = [
      { step: "strip+detect", engine: "Code" },
      { step: "judge", engine: "On-device" },
      { step: "enforce", engine: "Code" },
    ];
    if (text.length > d.maxChars) {
      let condensed = false;
      if (d.allowCloud && d.cloud) {
        try {
          text = await cloudCondense(d.cloud, text, d.maxChars);
          steps.push({ step: "condense", engine: "Cloud" });
          condensed = true;
        } catch (e) {
          r.receipt.notes.push(`cloud condense failed: ${(e as Error).message}`);
        }
      }
      if (!condensed && text.length > d.maxChars) {
        text = (text.slice(0, d.maxChars) + "\n[truncated]") as CleanedText;
        r.receipt.notes.push("truncated");
      }
    }
    cleaned.push({ host: tab.host, text });
    // Tab titles carry personal data too (e.g. "Inbox - you@mail.com"), so they get the same code-level redaction.
    sites.push({ host: tab.host, title: rescan(tab.title), markdown: text, receipt: { host: tab.host, ...r.receipt, steps } });
  }
  let merged: string | undefined;
  if (d.allowCloud && d.cloud && sites.length > 1) {
    try {
      (d.log ?? (() => {}))("cloud merge (cleaned text only)");
      merged = await cloudMerge(d.cloud, cleaned);
    } catch (e) {
      // The cloud is optional: per-site cleaned results are already safe to return.
      sites.forEach((s) => s.receipt.notes.push(`cloud merge skipped: ${(e as Error).message.slice(0, 120)}`));
    }
  }
  return { code: b.code, sites, merged };
}
