import type { Segment } from "./strip";

/** T2.4 Chunk segments to ~70% of the model input quota (approx 4 chars per token). */
export function chunkSegments(segs: Segment[], inputQuotaTokens: number, maxChars = 2500): Segment[][] {
  const budget = Math.min(maxChars, Math.max(200, Math.floor(inputQuotaTokens * 0.7)) * 4);
  const out: Segment[][] = [];
  let cur: Segment[] = [], size = 0;
  for (const s of segs) {
    const seg = s.text.length > budget ? { ...s, text: s.text.slice(0, budget) } : s;
    if (size + seg.text.length > budget && cur.length) { out.push(cur); cur = []; size = 0; }
    cur.push(seg); size += seg.text.length + 8;
  }
  if (cur.length) out.push(cur);
  return out;
}
