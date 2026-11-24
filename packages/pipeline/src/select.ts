import type { Segment } from "./strip";

const STOP = new Set("the and for with that this from what why how are was were has have not you your why does did into about when which who whom their there them then than but can could would should".split(" "));

export const purposeTokens = (purpose: string): string[] =>
  [...new Set(purpose.toLowerCase().split(/[^a-z0-9_#.-]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];

/**
 * Shrink a big page to what the slow on-device judge can handle. Cheap keyword scoring only; no model.
 * Lines that are not selected are never shown to the agent (they stay DROPped), so this only narrows output.
 * Secret/PII/injection code checks still run on everything that IS shown.
 */
export function selectForJudging(segs: Segment[], purpose: string, budgetChars: number): { selected: Segment[]; skipped: number } {
  const total = segs.reduce((n, s) => n + s.text.length + 8, 0);
  if (total <= budgetChars) return { selected: segs, skipped: 0 };
  const toks = purposeTokens(purpose);
  const score = segs.map((s, i) => {
    const low = s.text.toLowerCase();
    let sc = 0;
    for (const t of toks) if (low.includes(t)) sc += 3;
    if (s.text.startsWith("#")) sc += 2; // headings give structure
    if (s.text.length > 25) sc += 0.5; // prefer real sentences over menu crumbs
    if (i < 12) sc += 0.5; // page top usually states what the page is
    return sc;
  });
  // neighbours of strong hits give context (e.g. the line after "Error:")
  const boosted = score.map((sc, i) => sc + ((score[i - 1] ?? 0) >= 3 ? 1 : 0) + ((score[i + 1] ?? 0) >= 3 ? 1 : 0));
  const order = boosted.map((sc, i) => [sc, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const picked = new Set<number>();
  let used = 0;
  for (const [, i] of order) {
    const len = segs[i].text.length + 8;
    if (used + len > budgetChars) continue;
    picked.add(i);
    used += len;
  }
  const selected = segs.filter((_, i) => picked.has(i));
  return { selected, skipped: segs.length - selected.length };
}
