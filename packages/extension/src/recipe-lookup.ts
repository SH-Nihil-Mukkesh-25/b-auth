/**
 * Recipe lookup on a read (CLOUD_RECIPE_PLAN §3.3 step 2, task C3): local cache first, then the shared Firestore
 * store through the paired local server. Lookup sends only host, path template and fingerprint (the same
 * value-free identifiers a recipe is stored under); nothing goes to a model here.
 */
import type { Policy, TabRef } from "@bauth/shared";
import { buildSkeleton, skeletonHash, parseRecipe, compatibleRecipe, type Capture, type Recipe, type RecipeLookup, type Skeleton } from "@bauth/pipeline";
import { bridge } from "./bridge";
import * as store from "./recipes";
import { siteVocabFor } from "./site-vocab";

/** Everything stored (locally or in Firestore) is untrusted: re-parse it against the CURRENT page's skeleton. */
function revalidate(r: Recipe, skel: Skeleton): Recipe | null {
  const p = parseRecipe(JSON.stringify({ regions: r.regions, fields: r.fields }), skel);
  return p.ok ? { ...r, regions: p.recipe.regions, fields: p.recipe.fields } : null;
}

export async function lookupRecipe(tab: TabRef, cap: Capture, policy: Policy | null): Promise<RecipeLookup> {
  const s = await store.load();
  const host = new URL(cap.url).hostname.toLowerCase();
  const extraVocab = [...(policy?.vocab_allowlist ?? [])];
  if (!cap.tree) return { recipe: null, fingerprint: "", extraVocab, why: "no page structure captured" };
  // Same site vocabulary as the consent screen used, so the layout fingerprint matches the recipe's.
  const sv = await siteVocabFor(tab.tabId, cap.tree, cap.url).catch(() => undefined);
  const site = sv ? { phrases: sv.phrases, classes: sv.classes, segments: sv.segments } : undefined;
  const skel = buildSkeleton(cap.tree, cap.url, { site, extraVocab });
  const fingerprint = await skeletonHash(skel);
  const base = { fingerprint, extraVocab, site };

  const local = s.recipes[store.recipeKey(skel.host, skel.path, fingerprint)];
  if (local?.stale) return { ...base, recipe: null, why: `the recipe for this layout is marked stale (${local.stale})` };
  if (local) {
    const r = revalidate(local, skel);
    return r ? { ...base, recipe: r } : { ...base, recipe: null, why: "the stored recipe did not validate against this page" };
  }

  let sharedOthers = 0;
  let storeError = "";
  const candidates: Recipe[] = Object.values(s.recipes)
    .filter((r) => r.site === skel.host && r.pathTemplate === skel.path && r.fingerprint !== fingerprint && !r.stale)
    .sort((a, b) => b.createdAt - a.createdAt);
  const sharedAllowed = policy && policy.allow_cloud_recipes !== "off" && !policy.never_send_hosts.includes(host) && bridge.state === "paired";
  if (sharedAllowed) {
    try {
      const res = await bridge.recipeRpc({ type: "recipe_get", host: skel.host, path: skel.path, fingerprint });
      if (res.recipe && res.stale) return { ...base, recipe: null, why: `the shared recipe for this layout is marked stale (${res.stale})` };
      if (res.recipe) {
        const shared: Recipe = {
          regions: res.recipe.regions as Recipe["regions"], fields: res.recipe.fields as string[],
          site: skel.host, pathTemplate: skel.path, fingerprint, model: res.recipe.model, createdAt: res.recipe.createdAt,
        };
        const r = revalidate(shared, skel);
        if (r) { await store.putRecipe(r); return { ...base, recipe: r }; }
        return { ...base, recipe: null, why: "the shared recipe did not validate against this page" };
      }
      sharedOthers = res.others ?? 0;
      for (const c of res.candidates ?? []) {
        if (candidates.some((x) => x.fingerprint === c.fingerprint)) continue;
        candidates.push({ regions: c.regions as Recipe["regions"], fields: c.fields as string[], site: skel.host, pathTemplate: skel.path, fingerprint: c.fingerprint, model: c.model, createdAt: c.createdAt });
      }
    } catch (e: any) {
      storeError = `shared recipe store unreachable (${String(e?.message ?? e).slice(0, 60)})`;
    }
  }
  for (const c of candidates) {
    const r = compatibleRecipe(c, skel);
    if (r) return { ...base, recipe: r, driftedFrom: c.fingerprint };
  }
  if (storeError) return { ...base, recipe: null, why: storeError };
  const localOthers = Object.keys(s.recipes).filter((k) => k.startsWith(`${skel.host}|${skel.path}|`)).length;
  if (localOthers || sharedOthers) return { ...base, recipe: null, why: "the page layout changed since its recipe was made, and its rules no longer all match this page" };
  return { ...base, recipe: null, why: "no recipe for this page yet" };
}

/** Spot check failed: never apply this recipe again until it is rebuilt. Local first, then the shared store. */
export async function markStale(r: Recipe, reason: string): Promise<void> {
  await store.markStaleLocal(r, reason);
  if (bridge.state === "paired") {
    await bridge.recipeRpc({ type: "recipe_stale", host: r.site, path: r.pathTemplate, fingerprint: r.fingerprint, reason }).catch(() => {});
  }
}
