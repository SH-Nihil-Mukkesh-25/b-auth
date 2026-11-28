/**
 * Page watcher. Runs INSIDE the shared tab (chrome.scripting.executeScript), so it must stay self-contained.
 *
 * It tells the side panel when the tab shows a different page or view, so each one is captured as it is visited.
 * "Different" means the page's identity changed: URL, title, headings or column headers. Live data (a clock,
 * "Updated 3 min ago", a chart animating) changes text but not identity, so it does not retrigger processing.
 * Nothing is read or sent here except a short signature hash and the URL, to the extension itself.
 */
export function watchPage(): boolean {
  const w = window as unknown as { __bauthWatch?: boolean };
  if (w.__bauthWatch) return false; // already watching (re-injection after a reload is a fresh window)
  w.__bauthWatch = true;

  const hash = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  };
  const identity = () => {
    const heads = Array.from(document.querySelectorAll("h1,h2,[role=heading],th,[role=columnheader],[role=tab][aria-selected=true]"))
      .slice(0, 60).map((e) => (e.textContent || "").trim().slice(0, 80)).join("|");
    return hash(`${location.href}\u0001${document.title}\u0001${heads}`);
  };

  let last = identity();
  // Throttle, not debounce: dashboards mutate continuously (charts, clocks, hover), so "wait until quiet" might never
  // fire. The identity is checked at most every 1.2 s after a change; the side panel then captures the rendered view.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      const now = identity();
      if (now === last) return;
      last = now;
      chrome.runtime.sendMessage({ type: "bauth:changed", href: location.href, sig: now }).catch(() => {});
    }, 1200);
  };
  new MutationObserver(check).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-selected"] });
  // Client-side navigations (pushState) cannot be hooked from this isolated world, but they always change the DOM,
  // which the observer above sees. Back/forward and hash changes are events, which are shared with the page.
  addEventListener("popstate", check);
  addEventListener("hashchange", check);
  return true;
}
