/**
 * Live-DOM visible-text extractor. Runs INSIDE the page (chrome.scripting.executeScript), once per frame.
 * It must stay self-contained: executeScript serialises this function, so no outside helpers.
 *
 * Principle: share what a human sees. Anything the browser does not paint for a person (display:none, invisible,
 * transparent, zero-size, clipped, off-screen, same colour as its background, tiny font) is dropped here, by
 * code, before any model sees the page.
 */
export interface ExtractResult {
  url: string;
  title: string;
  lines: string[];
  /** Per line: [node id, text piece] pairs linking the line to `tree` (for recipes). Local only. */
  parts: [number, string][][];
  hiddenFrames: string[]; // urls of iframes that are not visible; their content must be ignored
  /** Visible structure for the skeleton builder. Contains real values: never sent anywhere as is. */
  tree: TreeNode;
  truncated: boolean;
  /** false when the tab has no layout (never rendered / zero-size window): every box measures 0 and nothing can be judged visible. */
  layoutOk: boolean;
  stats: { nodes: number; hiddenSubtrees: number; hiddenText: number };
}

export interface TreeNode { t: string; r?: string; c?: string; a?: string; x?: string[]; k?: TreeNode[]; i?: number }

export function pageExtractor(): ExtractResult {
  const MAX_NODES = 80000, MAX_CHARS = 400000, MAX_LINE = 600;
  const SKIP = new Set([
    "script", "style", "noscript", "template", "svg", "canvas", "object", "embed", "head", "meta", "link",
    "input", "select", "option", "datalist", "textarea", "video", "audio", "source", "track", "map", "area",
    "img", "picture", "title",
  ]);
  const FRAMES = new Set(["iframe", "frame"]);

  const lines: string[] = [];
  const parts: [number, string][][] = [];
  let curParts: [number, string][] = [];
  const root: TreeNode = { t: "body", k: [], i: 0 };
  let curNode: TreeNode = root;
  const hiddenFrames: string[] = [];
  let cur = "", prefix = "", chars = 0, nodes = 0, truncated = false, inRow = 0, inPre = 0;
  let hiddenSubtrees = 0, hiddenText = 0, noGeom = 0;

  const sx = () => window.scrollX, sy = () => window.scrollY;
  const docW = Math.max(document.documentElement.scrollWidth, window.innerWidth);

  const flush = () => {
    const t = cur.replace(/[\s ]+/g, " ").replace(/(\s*\|)+\s*$/, "").trim();
    cur = "";
    const ps = curParts;
    curParts = [];
    const p = prefix;
    prefix = "";
    // Empty cells (whitespace-only resize handles and menu buttons in grid headers) leave runs of " | | |".
    const tc = t.replace(/\|(?:\s*\|)+/g, "|").replace(/^\s*\|\s*/, "").trim();
    if (!tc) return;
    const line = p + (tc.length > MAX_LINE ? tc.slice(0, MAX_LINE) + "…" : tc);
    if (lines.length && lines[lines.length - 1] === line) return;
    lines.push(line);
    parts.push(ps);
    chars += line.length;
  };
  const boundary = () => {
    if (inRow > 0) { if (cur.trim() && !cur.endsWith(" | ")) cur += " | "; }
    else flush();
  };

  const rgb = (s: string) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || p.some((x) => Number.isNaN(x))) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };

  const shadowOf = (el: Element): ShadowRoot | null => {
    const dom = (globalThis as any).chrome?.dom;
    return (dom?.openOrClosedShadowRoot?.(el) as ShadowRoot | undefined) ?? (el as any).shadowRoot ?? null;
  };

  /** Subtree-level hiding, decided once while descending. */
  const elementHidden = (el: Element, cs: CSSStyleDeclaration, acc: number): boolean => {
    if ((el as HTMLElement).hidden) return true;
    if (cs.display === "none") return true;
    if (cs.display !== "contents") {
      // visibility:hidden is NOT checked here: a child may override it with visibility:visible. It is applied to
      // the text itself in textStyleHidden(), using the child's computed value.
      if (!(el as any).checkVisibility?.({ checkOpacity: true })) return true;
      if (acc < 0.05) return true;
      if (noGeom > 0) return false; // inside an unrendered content-visibility:auto section: no geometry to judge
      const r = el.getBoundingClientRect();
      const clipsOverflow = cs.overflowX !== "visible" || cs.overflowY !== "visible";
      if (clipsOverflow && (r.width === 0 || r.height === 0) && el.childNodes.length) return true;
      if (clipsOverflow && r.width <= 2 && r.height <= 2) return true; // sr-only pattern
      if (/^rect\(\s*0(px)?[ ,]+0(px)?[ ,]+0(px)?[ ,]+0(px)?\s*\)$/.test(cs.clip)) return true;
      if (/inset\(\s*(100|50)%/.test(cs.clipPath)) return true;
      if (r.width > 0 || r.height > 0) {
        if (r.right + sx() < 0 || r.bottom + sy() < 0) return true; // off-screen left/top
        if (r.left + sx() > docW + 10 && cs.position === "absolute") return true; // off-screen right
      }
    }
    return false;
  };

  const textStyleCache = new WeakMap<Element, boolean>();
  /** Text-level hiding: colour/size tricks on the element that directly holds text. */
  const textStyleHidden = (el: Element): boolean => {
    const hit = textStyleCache.get(el);
    if (hit !== undefined) return hit;
    const cs = getComputedStyle(el);
    let hidden = cs.visibility !== "visible" || cs.contentVisibility === "hidden";
    const fs = parseFloat(cs.fontSize);
    if (!Number.isNaN(fs) && fs < 2) hidden = true;
    const col = rgb(cs.color);
    if (!hidden && col && col.a < 0.05) hidden = true;
    if (!hidden && cs.webkitTextFillColor) {
      const f = rgb(cs.webkitTextFillColor);
      if (f && f.a < 0.05) hidden = true;
    }
    if (!hidden && col) {
      // Effective background: walk up until an opaque background; give up (assume visible) on images/gradients.
      let bg: { r: number; g: number; b: number } | null = { r: 255, g: 255, b: 255 };
      let p: Element | null = el;
      while (p) {
        const ps = getComputedStyle(p);
        if (ps.backgroundImage !== "none") { bg = null; break; }
        const b = rgb(ps.backgroundColor);
        if (b && b.a > 0.9) { bg = b; break; }
        p = p.parentElement ?? ((p.getRootNode() as ShadowRoot).host ?? null);
      }
      if (bg && Math.max(Math.abs(col.r - bg.r), Math.abs(col.g - bg.g), Math.abs(col.b - bg.b)) <= 6) hidden = true;
    }
    textStyleCache.set(el, hidden);
    return hidden;
  };

  const range = document.createRange();
  const textVisible = (t: Text): boolean => {
    const parent = t.parentElement ?? ((t.getRootNode() as ShadowRoot).host as Element | undefined);
    if (!parent) return false;
    if (textStyleHidden(parent)) return false;
    if (noGeom > 0) return true;
    range.selectNodeContents(t);
    const r = range.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false; // collapsed, scale(0), clipped to nothing
    if (r.right + sx() < 0 || r.bottom + sy() < 0) return false; // text-indent:-9999px and friends
    if (r.left + sx() > docW + 10) return false;
    return true;
  };

  const walk = (node: Node, acc: number): void => {
    if (++nodes > MAX_NODES || chars > MAX_CHARS) { truncated = true; return; }
    if (node.nodeType === 3) {
      const text = (node as Text).nodeValue ?? "";
      if (!text.trim()) { if (text) cur += " "; return; }
      if (!textVisible(node as Text)) { hiddenText++; return; }
      const norm = text.replace(/[\s ]+/g, " ").trim();
      (curNode.x ??= []).push(norm);
      const id = curNode.i ?? 0;
      if (inPre > 0 && text.includes("\n")) {
        const pieces = text.split("\n");
        pieces.forEach((p, i) => {
          const pn = p.replace(/[\s ]+/g, " ").trim();
          if (pn) curParts.push([id, pn]);
          cur += p;
          if (i < pieces.length - 1) flush();
        });
      } else { cur += text; curParts.push([id, norm]); }
      return;
    }
    if (node.nodeType !== 1) return; // comments etc. are never read
    const el = node as Element;
    const name = el.localName;

    if (FRAMES.has(name)) {
      const cs = getComputedStyle(el);
      if (elementHidden(el, cs, acc)) {
        const f = el as HTMLIFrameElement;
        hiddenFrames.push(f.contentDocument?.URL || f.src || "about:blank");
      }
      return; // visible frames are read by their own executeScript run
    }
    if (SKIP.has(name)) return;

    const cs = getComputedStyle(el);
    const op = parseFloat(cs.opacity);
    const nextAcc = acc * (Number.isNaN(op) ? 1 : op);
    if (elementHidden(el, cs, nextAcc)) { hiddenSubtrees++; return; }
    const tn: TreeNode = { t: name, i: nodes };
    const role = el.getAttribute("role");
    if (role) tn.r = role;
    const cls = el.getAttribute("class");
    if (cls) tn.c = cls;
    const al = el.getAttribute("aria-label");
    if (al) tn.a = al;
    const parentNode = curNode;
    (parentNode.k ??= []).push(tn);
    curNode = tn;

    const display = cs.display;
    const isCell = display === "table-cell" || name === "td" || name === "th";
    const isRow = display === "table-row" || name === "tr" || el.getAttribute("role") === "row";
    const blockish = display !== "contents" && !display.startsWith("inline") && !isCell;
    const heading = /^h[1-6]$/.test(name) ? "#".repeat(+name[1]) + " " : "";

    if (isRow) { flush(); inRow++; }
    else if (isCell) boundary();
    else if (blockish || name === "br" || name === "hr") boundary();
    if (heading) prefix = heading;
    else if (name === "li" || display === "list-item") prefix = "- ";
    if (name === "pre") inPre++;
    // content-visibility:auto sections that Chrome has not rendered yet are skipped (no layout), but they are
    // ordinary content a person sees on scroll. Style checks still apply; geometry checks cannot.
    const cvSkipped = cs.contentVisibility === "auto" && !(el as any).checkVisibility?.({ contentVisibilityAuto: true });
    if (cvSkipped) noGeom++;

    const shadow = shadowOf(el);
    if (shadow) shadow.childNodes.forEach((c) => walk(c, nextAcc));
    else if (name === "slot") {
      const assigned = (el as HTMLSlotElement).assignedNodes({ flatten: true });
      (assigned.length ? assigned : Array.from(el.childNodes)).forEach((c) => walk(c, nextAcc));
    } else el.childNodes.forEach((c) => walk(c, nextAcc));

    curNode = parentNode;
    if (cvSkipped) noGeom--;
    if (name === "pre") inPre--;
    if (isRow) { inRow--; flush(); }
    else if (isCell) { /* separator added by next boundary */ }
    else if (blockish || name === "br") boundary();
  };

  walk(document.body ?? document.documentElement, 1);
  flush();

  return {
    url: location.href,
    title: document.title,
    lines,
    parts,
    hiddenFrames,
    tree: root,
    truncated,
    layoutOk: window.innerWidth > 0 && document.documentElement.getBoundingClientRect().width > 0,
    stats: { nodes, hiddenSubtrees, hiddenText },
  };
}
