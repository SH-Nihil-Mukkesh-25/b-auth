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
let hybridModeCache: boolean | undefined;

/**
 * The offscreen document can briefly be created with a partial Chrome API
 * during extension reloads. Inference must stay available in strict mode.
 */
function localStorageArea(): chrome.storage.StorageArea | undefined {
  return typeof chrome === "undefined" ? undefined : chrome.storage?.local;
}

export async function getHybridMode(): Promise<boolean> {
  if (hybridModeCache !== undefined) return hybridModeCache;
  const local = localStorageArea();
  if (!local) return false;
  try {
    const r = await local.get(HYBRID_KEY);
    return hybridModeCache = r[HYBRID_KEY] === true;
  } catch {
    // Strict mode is the safe fallback when persistent extension storage is unavailable.
    return false;
  }
}
export async function setHybridMode(on: boolean): Promise<void> {
  hybridModeCache = on;
  const local = localStorageArea();
  if (local) await local.set({ [HYBRID_KEY]: on });
}
if (typeof chrome !== "undefined") {
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes[HYBRID_KEY]) hybridModeCache = changes[HYBRID_KEY].newValue === true;
  });
}

let warmed = false;
const INITIAL_TIMEOUT_MS = 180_000;
const WARM_TIMEOUT_MS = 60_000;

function timeoutAfter(ms: number) {
  return new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`on-device call timed out after ${ms / 1000}s`)), ms));
}

/**
 * Strict mode deliberately uses Chrome's Prompt API directly. It must not
 * construct a Firebase client, request App Check, or have any cloud fallback.
 */
async function runLocalNano(prompt: string, schema: object): Promise<string> {
  const LM = (globalThis as any).LanguageModel;
  if (!LM) throw new NanoUnavailable("Gemini Nano is unavailable");

  let session: any;
  try {
    const availability = await LM.availability();
    if (availability !== "available") throw new NanoUnavailable(`Gemini Nano is ${availability}`);

    session = await LM.create();
    const limit = warmed ? WARM_TIMEOUT_MS : INITIAL_TIMEOUT_MS;
    const t0 = performance.now();
    const text = await Promise.race([
      session.prompt([{ role: "user", content: [{ type: "text", value: prompt }] }], { responseConstraint: schema }),
      timeoutAfter(limit),
    ]);
    warmed = true;
    console.log(`[bauth] local Nano call ${Math.round(performance.now() - t0)}ms, prompt ${prompt.length} chars`);
    return text;
  } catch (error: any) {
    if (error instanceof NanoUnavailable) throw error;
    console.error("[bauth] local Nano error", error);
    throw new NanoUnavailable(`On-device inference failed: ${error?.message ?? error}`);
  } finally {
    session?.destroy?.();
  }
}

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

  if (!hybrid) {
    return { text: await runLocalNano(prompt, schema), source: "ON_DEVICE" };
  }

  try {
    const model = getGenerativeModel(getAi(), {
      mode: InferenceMode.PREFER_ON_DEVICE,
      onDeviceParams: { promptOptions: { responseConstraint: schema } },
    } as any);
    const limit = warmed ? WARM_TIMEOUT_MS : INITIAL_TIMEOUT_MS;
    const t0 = performance.now();
    const res = await Promise.race([
      model.generateContent(prompt),
      timeoutAfter(limit),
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
