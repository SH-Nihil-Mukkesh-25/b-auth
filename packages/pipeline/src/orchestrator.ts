import type { AccessBundle, SiteResult, CaptureResult, Receipt } from "@bauth/shared";
import { stripHtml } from "./strip";
import { chunkSegments } from "./chunk";
import { selectForJudging } from "./select";
import { judgeChunk, type NanoEngine, type Label } from "./judge";
import { enforce, rescan, type CleanedText } from "./enforce";

export interface Deps {
  nano: NanoEngine;
  inputQuota: number;
  maxChars: number;
  /** Either visible-text lines from the live-DOM extractor (preferred) or raw html (fallback/tests). */
  capture: (tabId: number) => Promise<{ html?: string; lines?: string[]; url: string }>;
  /** Total characters the on-device judge may read across the whole bundle (it is slow). */
  judgeBudgetChars?: number;
  stash: (handles: Map<string, string>) => void;
  log?: (msg: string) => void;
}

/** T2.7 Orchestrator. Any Nano failure rejects the whole read. No cloud model is ever called here (plan v3). */
export async function runBundle(b: AccessBundle, purpose: string, d: Deps): Promise<CaptureResult> {
  const sites: SiteResult[] = [];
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
      text = (text.slice(0, d.maxChars) + "\n[truncated]") as CleanedText;
      r.receipt.notes.push("truncated");
    }
    // Tab titles carry personal data too (e.g. "Inbox - you@mail.com"), so they get the same code-level redaction.
    sites.push({ host: tab.host, title: rescan(tab.title), markdown: text, receipt: { host: tab.host, ...r.receipt, steps } });
  }
  return { code: b.code, sites };
}
