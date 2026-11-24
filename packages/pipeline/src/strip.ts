/** T2.1 Strip: HTML -> numbered plain-text segments. Drops scripts, styles, comments, hidden text, inputs. */
const DROP_BLOCKS = /<(script|style|noscript|template|svg|head|iframe)\b[\s\S]*?<\/\1>/gi;
const COMMENTS = /<!--[\s\S]*?-->/g;
const HIDDEN_OPEN =
  /<([a-z0-9]+)\b[^>]*?(?:aria-hidden\s*=\s*["']true["']|\shidden[\s>=]|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|color\s*:\s*(?:#fff(?:fff)?|white|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(?:,\s*1\s*)?\))\s*;[^"']*background(?:-color)?\s*:\s*(?:#fff(?:fff)?|white|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(?:,\s*1\s*)?\))|left\s*:\s*-\d{3,}px)[^>]*>/i;
const VOID = new Set(["br", "hr", "img", "input", "meta", "link"]);

function removeHidden(html: string): string {
  let out = html;
  for (let guard = 0; guard < 500; guard++) {
    const m = HIDDEN_OPEN.exec(out);
    if (!m) break;
    const tag = m[1].toLowerCase();
    const start = m.index;
    if (VOID.has(tag)) { out = out.slice(0, start) + out.slice(start + m[0].length); continue; }
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
    re.lastIndex = start + m[0].length;
    let depth = 1, end = out.length, r: RegExpExecArray | null;
    while ((r = re.exec(out))) {
      depth += r[1] ? -1 : 1;
      if (depth === 0) { end = r.index + r[0].length; break; }
    }
    out = out.slice(0, start) + out.slice(end);
  }
  return out;
}

const ENT: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (m) => ENT[m] ?? m);

export interface Segment { n: number; text: string }

export function stripHtml(html: string): Segment[] {
  let h = html.replace(COMMENTS, "").replace(DROP_BLOCKS, "");
  h = removeHidden(h);
  h = h.replace(/<input\b[^>]*>/gi, "");
  h = h.replace(/<\/?(p|div|li|tr|h[1-6]|section|article|table|ul|ol|br|pre|header|footer|nav|main)\b[^>]*>/gi, "\n");
  h = h.replace(/<\/(td|th)>/gi, " | ");
  h = h.replace(/<[^>]+>/g, "");
  const lines = decode(h).split("\n").map((l) => l.replace(/[ \t]+/g, " ").replace(/\s\|\s*$/, "").trim()).filter(Boolean);
  return lines.map((text, i) => ({ n: i + 1, text }));
}
