import { pageExtractor } from "../src/extract";
import { buildSkeleton, verifySkeleton, isVerified, skeletonHash, rawStrings } from "@bauth/pipeline";

/** Same path a read would take before any cloud send: extract -> skeleton -> verify -> hash. */
async function run() {
  const ex = pageExtractor();
  const skel = buildSkeleton(ex.tree, ex.url);
  const pageTexts = [...rawStrings(ex.tree), ...ex.lines, ex.url, ex.title, document.title];
  const v = verifySkeleton(skel, pageTexts);
  return {
    hash: await skeletonHash(skel),
    verified: isVerified(v),
    reason: isVerified(v) ? "" : v.reason,
    json: JSON.stringify(skel),
  };
}
(window as any).__skelRun = run;
