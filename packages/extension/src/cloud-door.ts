/**
 * THE ONE DOOR (CLOUD_RECIPE_PLAN §2.5). The only code in the extension that may call a cloud model.
 * It accepts a VerifiedSkeleton, which only the egress guard (verifySkeleton) can produce, and it has one fixed
 * purpose: generate a site recipe. A CI test (one-door.test.ts) fails if any other file calls a cloud model.
 */
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";
import { recipePrompt, recipeResponseSchema, type VerifiedSkeleton } from "@bauth/pipeline";
import { firebaseApp } from "./firebase";

export interface DoorResult { text: string; model: string; ms: number; bytesSent: number }

const TIMEOUT_MS = 45_000; // a hung model must not freeze the panel (seen live: 81 s then HTTP 500)

export async function requestRecipe(v: VerifiedSkeleton, models: string[]): Promise<DoorResult> {
  const prompt = recipePrompt(v);
  const ai = getAI(firebaseApp(), { backend: new GoogleAIBackend() });
  let last: unknown;
  for (const model of models) {
    const m = getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model,
        generationConfig: { responseMimeType: "application/json", responseSchema: recipeResponseSchema as any, temperature: 0 },
      },
    } as any, { timeout: TIMEOUT_MS });
    const t0 = performance.now();
    try {
      const res = await Promise.race([
        m.generateContent(prompt),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS + 2000)),
      ]);
      return { text: res.response.text(), model, ms: Math.round(performance.now() - t0), bytesSent: new TextEncoder().encode(prompt).length };
    } catch (e) {
      last = e;
      if (!/429|500|503|overloaded|high demand|quota|timeout|aborted/i.test(String((e as Error)?.message ?? e))) break;
    }
  }
  throw new Error(`Recipe request failed: ${String((last as Error)?.message ?? last).slice(0, 200)}`);
}
