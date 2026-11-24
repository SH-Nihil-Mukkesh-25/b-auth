import type { CleanedText } from "./enforce";
import { rescan } from "./enforce";

/** T2.6 Cloud step: parameter type is CleanedText, so raw text cannot be passed (compile-time). */
export type CloudEngine = (prompt: string) => Promise<string>;

export async function cloudCondense(engine: CloudEngine, text: CleanedText, maxChars: number): Promise<CleanedText> {
  if (text.length <= maxChars) return text;
  const out = await engine(
    `Condense this already-redacted text to under ${maxChars} characters. Keep {{secret:...}} handles and [redacted:...] markers exactly. Add short section headings.\n\n${text}`,
  );
  return rescan(out);
}

export async function cloudMerge(engine: CloudEngine, sites: { host: string; text: CleanedText }[]): Promise<CleanedText> {
  const body = sites.map((s) => `## ${s.host}\n${s.text}`).join("\n\n");
  return rescan(await engine(`Merge these per-site texts into one brief, one section per site. Keep all markers exactly.\n\n${body}`));
}
