import { initializeApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import { NanoUnavailable, type NanoEngine, type CloudEngine } from "@bauth/pipeline";
import { firebaseConfig, firebaseConfigured } from "./firebase.config";

export type NanoState = "ready" | "downloadable" | "downloading" | "unavailable";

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
  if (!firebaseConfigured) throw new Error("Firebase not configured (src/firebase.config.ts)");
  ai ??= getAI(initializeApp(firebaseConfig), { backend: new GoogleAIBackend() });
  return ai;
}

let warmed = false;
/** Load the on-device model ahead of the first read. Returns how long it took (ms). */
export async function warmUpNano(): Promise<number> {
  const t0 = performance.now();
  await nanoEngine('Reply with JSON {"ok":true}', { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] });
  return Math.round(performance.now() - t0);
}

/** On-device judge. Never falls back to the cloud (ONLY_ON_DEVICE). */
export const nanoEngine: NanoEngine = async (prompt, schema) => {
  const probe = await probeNano();
  if (probe.state !== "ready") throw new NanoUnavailable(`Gemini Nano is ${probe.state}`);
  try {
    const model = getGenerativeModel(getAi(), {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: { promptOptions: { responseConstraint: schema } },
    } as any);
    // The first call also loads the model into memory, so it gets a longer allowance.
    const limit = warmed ? 60_000 : 180_000;
    const t0 = performance.now();
    const res = await Promise.race([
      model.generateContent(prompt),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`on-device call timed out after ${limit / 1000}s`)), limit)),
    ]);
    warmed = true;
    console.log(`[bauth] nano call ${Math.round(performance.now() - t0)}ms, prompt ${prompt.length} chars`);
    return res.response.text();
  } catch (e: any) {
    console.error("[bauth] nano error", e);
    throw new NanoUnavailable(`On-device inference failed: ${e?.message ?? e}`);
  }
};

export const cloudEngine: CloudEngine | undefined = firebaseConfigured
  ? async (prompt) => {
      const model = getGenerativeModel(getAi(), {
        mode: InferenceMode.ONLY_IN_CLOUD,
        inCloudParams: { model: "gemini-2.5-flash" },
      } as any);
      return (await model.generateContent(prompt)).response.text();
    }
  : undefined;
