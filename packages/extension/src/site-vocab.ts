/**
 * Site vocabulary for one tab: the page's label phrases, class names and URL segments that its own public app files
 * confirm as template (see public-text.ts and pipeline/site-vocab.ts). Top frame only, like captureStructure.
 * Cached for two minutes per tab + URL + candidate set, so a preview followed by a read does not rescan.
 */
import { siteCandidates, type RawNode, type SiteVocab } from "@bauth/pipeline";
import { publicText, type PublicTextResult } from "./public-text";

export type SiteVocabInfo = SiteVocab & { stats: Omit<PublicTextResult, "phrases" | "classes" | "segments"> };
const cache = new Map<string, { at: number; v: SiteVocabInfo }>();

function hashOf(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export async function siteVocabFor(tabId: number, tree: RawNode, url: string): Promise<SiteVocabInfo> {
  const cands = siteCandidates(tree, url);
  const k = `${tabId}|${url}|${hashOf(JSON.stringify(cands))}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < 120_000) return hit.v;
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: publicText, args: [cands, {}] });
  const res = r?.result as PublicTextResult | undefined;
  const v: SiteVocabInfo = res
    ? { phrases: res.phrases, classes: res.classes, segments: res.segments, files: res.files,
        stats: { files: res.files, skipped: res.skipped, failed: res.failed, bytes: res.bytes, ms: res.ms } }
    : { phrases: [], classes: [], segments: [], files: 0, stats: { files: 0, skipped: 0, failed: 0, bytes: 0, ms: 0 } };
  cache.set(k, { at: Date.now(), v });
  if (cache.size > 50) cache.delete(cache.keys().next().value!);
  return v;
}
