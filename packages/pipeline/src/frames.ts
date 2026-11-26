/** Merge the per-frame results of chrome.scripting.executeScript({ allFrames: true }) into one list of lines. */
import type { LinePart } from "./recipe-engine";

export interface FrameResult { frameId: number; url: string; lines: string[]; hiddenFrames: string[]; parts?: LinePart[][] }

/**
 * parts[i] links line i to the TOP frame's structure (recipes apply to the top frame only); lines from embedded
 * frames get null, so they always take the full on-device path.
 */
export function mergeFrames(frames: FrameResult[]): { url: string; lines: string[]; parts: (LinePart[] | null)[]; frameCount: number } {
  const top = frames.find((f) => f.frameId === 0) ?? frames[0];
  if (!top) throw new Error("CAPTURE_FAILED: no frames");
  // A frame the page itself hides (display:none, 1x1 tracking frame...) must contribute nothing.
  const hidden = new Set(frames.flatMap((f) => f.hiddenFrames));
  const lines = [...top.lines];
  const parts: (LinePart[] | null)[] = top.lines.map((_, i) => top.parts?.[i] ?? null);
  let count = 1;
  for (const f of frames) {
    if (f === top || hidden.has(f.url) || f.lines.length === 0) continue;
    let host = f.url;
    try { host = new URL(f.url).host || f.url; } catch { /* about:srcdoc etc. */ }
    lines.push(`--- embedded frame: ${host} ---`, ...f.lines);
    parts.push(null, ...f.lines.map(() => null));
    count++;
  }
  return { url: top.url, lines, parts, frameCount: count };
}
