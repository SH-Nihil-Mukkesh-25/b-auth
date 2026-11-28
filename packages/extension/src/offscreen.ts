/**
 * Offscreen document: a hidden extension page that lives independently of the side panel. It hosts the two things
 * that need a page context: Gemini Nano (on-device) and the Firebase cloud door (verified skeletons only).
 * The background service worker sends it work; App Check tokens are fetched from the background, which holds the
 * paired connection to the local server.
 */
import { probeNano, warmUpNano, nanoEngineWithSource, getHybridMode, setHybridMode } from "./ai";
import { requestRecipe } from "./cloud-door";
import { setAppCheckTokenSource } from "./firebase";
import type { VerifiedSkeleton } from "@bauth/pipeline";

setAppCheckTokenSource(async (appId) => {
  const r = await chrome.runtime.sendMessage({ target: "background", type: "appcheck", appId });
  if (!r?.token) throw new Error(`APP_CHECK_FAILED: ${r?.error ?? "no token"}`);
  return r;
});

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.target !== "offscreen") return;
  const run = async () => {
    switch (m.type) {
      case "probe": return probeNano();
      case "warm": return { ms: await warmUpNano() };
      case "nano": {
        const r = await nanoEngineWithSource(m.prompt, m.schema);
        return { text: r.text, source: r.source };
      }
      case "recipe": return requestRecipe(m.verified as VerifiedSkeleton, m.models);
      case "getHybrid": return { hybrid: await getHybridMode() };
      case "setHybrid": { await setHybridMode(!!m.on); return { ok: true }; }
      default: throw new Error(`unknown offscreen request ${m.type}`);
    }
  };
  run().then((r) => reply({ ok: true, r }), (e) => reply({ ok: false, error: String(e?.message ?? e), code: e?.code }));
  return true; // async reply
});
