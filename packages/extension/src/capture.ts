import { mergeFrames, type FrameResult, type Capture } from "@bauth/pipeline";
import { pageExtractor } from "./extract";

/** Structure capture for recipes: top frame only, visible content only. The tree stays in the extension. */
export async function captureStructure(tabId: number) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: pageExtractor });
  if (!r?.result) throw new Error("CAPTURE_FAILED");
  if (!r.result.layoutOk) throw new Error("TAB_NOT_RENDERED: bring the tab to the front once, then try again.");
  return r.result;
}

/** T4.9 Capture only the tab ids in a bundle: visible text from every frame, hidden content removed in-page. */
export async function captureTab(tabId: number): Promise<Capture> {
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
      parts: r.result!.parts,
    }));
  if (!frames.length) throw new Error("CAPTURE_FAILED");
  const top = results.find((r) => (r.frameId ?? 0) === 0)?.result;
  if (top && !top.layoutOk)
    throw new Error("TAB_NOT_RENDERED: this tab has no layout yet. Open the tab once (bring it to the front), then read again.");
  const m = mergeFrames(frames);
  return { lines: m.lines, parts: m.parts, url: m.url, tree: top?.tree, title: top?.title };
}
