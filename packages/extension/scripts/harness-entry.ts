import { pageExtractor } from "../src/extract";
import { buildSkeleton, verifySkeleton, isVerified, skeletonHash, rawStrings, siteCandidates } from "@bauth/pipeline";
import { publicText } from "../src/public-text";

/** Same path a read would take before any cloud send: extract -> skeleton -> verify -> hash. */
async function run() {
  const ex = pageExtractor();
  const pt = await publicText(siteCandidates(ex.tree, ex.url));
  const guard = { site: { phrases: pt.phrases, classes: pt.classes, segments: pt.segments } };
  const skel = buildSkeleton(ex.tree, ex.url, guard);
  const pageTexts = [...rawStrings(ex.tree), ...ex.lines, ex.url, ex.title, document.title];
  const v = verifySkeleton(skel, pageTexts, guard);
  return {
    hash: await skeletonHash(skel),
    verified: isVerified(v),
    reason: isVerified(v) ? "" : v.reason,
    json: JSON.stringify(skel),
    vocab: { ...pt, phrases: pt.phrases.length, classes: pt.classes.length, segments: pt.segments },
  };
}
(window as any).__skelRun = run;
