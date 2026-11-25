/** Local recipe store, per-host consent decisions, per-host approved words and the egress log (chrome.storage). */
import type { Recipe } from "@bauth/pipeline";

export interface Egress { at: number; host: string; path: string; hash: string; bytes: number; model: string; ok: boolean; note: string }
interface Store {
  recipes: Record<string, Recipe>; // key: host|path|fingerprint
  decisions: Record<string, "send" | "local">; // per host
  words: Record<string, string[]>; // per-host words the user approved for label positions
  egress: Egress[];
}
const EMPTY: Store = { recipes: {}, decisions: {}, words: {}, egress: [] };

export async function load(): Promise<Store> {
  try {
    const r = await chrome.storage.local.get("bauthCloud");
    return { ...EMPTY, ...(r.bauthCloud ?? {}) };
  } catch {
    return { ...EMPTY };
  }
}
async function save(s: Store) { await chrome.storage.local.set({ bauthCloud: s }); }

export const recipeKey = (host: string, path: string, fp: string) => `${host}|${path}|${fp}`;

export async function putRecipe(r: Recipe) { const s = await load(); s.recipes[recipeKey(r.site, r.pathTemplate, r.fingerprint)] = r; await save(s); }
export async function decide(host: string, d: "send" | "local") { const s = await load(); s.decisions[host] = d; await save(s); }
export async function approveWords(host: string, words: string[]) {
  const s = await load();
  s.words[host] = [...new Set([...(s.words[host] ?? []), ...words])].sort();
  await save(s);
}
export async function markStaleLocal(r: Recipe, reason: string) {
  const s = await load();
  const k = recipeKey(r.site, r.pathTemplate, r.fingerprint);
  s.recipes[k] = { ...r, stale: reason };
  await save(s);
}
export async function logEgress(e: Egress) { const s = await load(); s.egress = [e, ...s.egress].slice(0, 200); await save(s); }
