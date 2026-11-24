/** Merge the per-frame results of chrome.scripting.executeScript({ allFrames: true }) into one list of lines. */
export interface FrameResult { frameId: number; url: string; lines: string[]; hiddenFrames: string[] }

export function mergeFrames(frames: FrameResult[]): { url: string; lines: string[]; frameCount: number } {
  const top = frames.find((f) => f.frameId === 0) ?? frames[0];
  if (!top) throw new Error("CAPTURE_FAILED: no frames");
  // A frame the page itself hides (display:none, 1x1 tracking frame...) must contribute nothing.
  const hidden = new Set(frames.flatMap((f) => f.hiddenFrames));
  const lines = [...top.lines];
  let count = 1;
  for (const f of frames) {
    if (f === top || hidden.has(f.url) || f.lines.length === 0) continue;
    let host = f.url;
    try { host = new URL(f.url).host || f.url; } catch { /* about:srcdoc etc. */ }
    lines.push(`--- embedded frame: ${host} ---`, ...f.lines);
    count++;
  }
  return { url: top.url, lines, frameCount: count };
}
