import { mergeFrames, type FrameResult } from "@bauth/pipeline";
import { pageExtractor } from "./extract";

/** T4.9 Capture only the tab ids in a bundle: visible text from every frame, hidden content removed in-page. */
export async function captureTab(tabId: number): Promise<{ lines: string[]; url: string }> {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: pageExtractor,
  });
  const frames: FrameResult[] = results
    .filter((r) => r.result)
    .map((r) => ({
      frameId: r.frameId ?? 0,
      url: r.result!.url,
      lines: r.result!.lines,
      hiddenFrames: r.result!.hiddenFrames,
    }));
  if (!frames.length) throw new Error("CAPTURE_FAILED");
  const top = results.find((r) => (r.frameId ?? 0) === 0)?.result;
  if (top && !top.layoutOk)
    throw new Error("TAB_NOT_RENDERED: this tab has no layout yet. Open the tab once (bring it to the front), then read again.");
  const m = mergeFrames(frames);
  return { lines: m.lines, url: m.url };
}
