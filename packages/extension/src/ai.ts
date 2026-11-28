import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import { NanoUnavailable, type NanoEngine } from "@bauth/pipeline";
import { firebaseApp } from "./firebase";

export type NanoState = "ready" | "downloadable" | "downloading" | "unavailable";
export type InferenceSource = "ON_DEVICE" | "IN_CLOUD";

/** T1.5 capability probe via the raw Prompt API. */
export async function probeNano(): Promise<{ state: NanoState; quota?: number }> {
  const LM = (globalThis as any).LanguageModel;
  if (!LM) return { state: "unavailable" };
  const a: string = await LM.availability();
  if (a === "available") {
    const s = await LM.create();
    const quota = s.inputQuota as number | undefined;
    s.destroy?.();
    return { state: "ready", quota };
  }
  if (a === "downloadable") return { state: "downloadable" };
  if (a === "downloading") return { state: "downloading" };
  return { state: "unavailable" };
}

let ai: ReturnType<typeof getAI> | null = null;
function getAi() {
  ai ??= getAI(firebaseApp(), { backend: new GoogleAIBackend() });
  return ai;
}

// ---------- hybrid mode setting ----------
const HYBRID_KEY = "bauthHybridMode";
export async function getHybridMode(): Promise<boolean> {
  const r = await chrome.storage.local.get(HYBRID_KEY);
  return r[HYBRID_KEY] === true;
}
export async function setHybridMode(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [HYBRID_KEY]: on });
}

let warmed = false;
/** Load the on-device model ahead of the first read. Returns how long it took (ms). */
export async function warmUpNano(): Promise<number> {
  const t0 = performance.now();
  await nanoEngine('Reply with JSON {"ok":true}', { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] });
  return Math.round(performance.now() - t0);
}

/**
 * On-device judge. In strict mode (default) uses ONLY_ON_DEVICE: never falls back.
 * In hybrid mode uses PREFER_ON_DEVICE: the SDK falls back to the cloud model if Nano is unavailable.
 * Returns raw JSON text; the inference source is returned separately via nanoEngineWithSource.
 */
export const nanoEngine: NanoEngine = async (prompt, schema) => {
  const r = await nanoEngineWithSource(prompt, schema);
  return r.text;
};

/** Like nanoEngine, but also returns whether the call ran on-device or in the cloud. */
export async function nanoEngineWithSource(prompt: string, schema: object): Promise<{ text: string; source: InferenceSource }> {
  const hybrid = await getHybridMode();
  const mode = hybrid ? InferenceMode.PREFER_ON_DEVICE : InferenceMode.ONLY_ON_DEVICE;

  if (!hybrid) {
    // Strict: fail if Nano is not ready (original behaviour).
    const probe = await probeNano();
    if (probe.state !== "ready") throw new NanoUnavailable(`Gemini Nano is ${probe.state}`);
  }

  try {
    const model = getGenerativeModel(getAi(), {
      mode,
      onDeviceParams: { promptOptions: { responseConstraint: schema } },
    } as any);
    const limit = warmed ? 60_000 : 180_000;
    const t0 = performance.now();
    const res = await Promise.race([
      model.generateContent(prompt),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`on-device call timed out after ${limit / 1000}s`)), limit)),
    ]);
    warmed = true;
    // The SDK exposes inferenceSource on the response (JS SDK v12.5.0+).
    const source: InferenceSource = (res.response as any).inferenceSource === "IN_CLOUD" ? "IN_CLOUD" : "ON_DEVICE";
    console.log(`[bauth] nano call ${Math.round(performance.now() - t0)}ms, prompt ${prompt.length} chars, source ${source}`);
    return { text: res.response.text(), source };
  } catch (e: any) {
    console.error("[bauth] nano error", e);
    throw new NanoUnavailable(`On-device inference failed: ${e?.message ?? e}`);
  }
}
