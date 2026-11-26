/** T2.2 Detect (code): secrets and PII via regex + checksums. */
export type Kind = "stripe" | "aws" | "gcp" | "github" | "slack" | "jwt" | "pem" | "entropy" | "email" | "phone" | "card" | "iban" | "ssn";
export interface Hit { kind: Kind; cls: "SECRET" | "PII"; start: number; end: number; value: string }

const luhn = (d: string) => {
  let s = 0, alt = false;
  for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; }
  return s % 10 === 0;
};
const ibanOk = (raw: string) => {
  const s = raw.replace(/\s/g, "").toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of r) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const c of v) rem = (rem * 10 + +c) % 97;
  }
  return rem === 1;
};
const entropy = (s: string) => {
  const f: Record<string, number> = {};
  for (const c of s) f[c] = (f[c] ?? 0) + 1;
  return -Object.values(f).reduce((a, n) => a + (n / s.length) * Math.log2(n / s.length), 0);
};

const RULES: { kind: Kind; cls: "SECRET" | "PII"; re: RegExp; ok?: (v: string) => boolean }[] = [
  { kind: "pem", cls: "SECRET", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { kind: "stripe", cls: "SECRET", re: /\b(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9]{8,}\b/g },
  { kind: "aws", cls: "SECRET", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { kind: "gcp", cls: "SECRET", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "github", cls: "SECRET", re: /\b(?:ghp|gho|ghs|ghu|ghr|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { kind: "slack", cls: "SECRET", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "jwt", cls: "SECRET", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}\b/g },
  { kind: "email", cls: "PII", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: "iban", cls: "PII", re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, ok: ibanOk },
  {
    kind: "card", cls: "PII", re: /(?<![A-Za-z][-_])\b(?:\d[ -]?){13,19}\b(?![-_]?[A-Za-z])/g,
    ok: (v) => { const d = v.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d); },
  },
  { kind: "ssn", cls: "PII", re: /(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/g },
  // Not glued to an ID: "NF-2025-1104-0007" or "INV-555-123-4567" are invoice numbers, not phones (seen live).
  { kind: "phone", cls: "PII", re: /(?<![\w.-])\+?\d{1,3}[ .-]?\(?\d{2,4}\)?[ .-]\d{3,4}[ .-]\d{3,4}(?![\w-])/g },
];

export function detect(text: string): Hit[] {
  const hits: Hit[] = [];
  const overlaps = (s: number, e: number) => hits.some((h) => s < h.end && e > h.start);
  for (const r of RULES) {
    for (const m of text.matchAll(r.re)) {
      const s = m.index!, e = s + m[0].length;
      if (r.ok && !r.ok(m[0])) continue;
      if (overlaps(s, e)) continue;
      hits.push({ kind: r.kind, cls: r.cls, start: s, end: e, value: m[0] });
    }
  }
  for (const m of text.matchAll(/\b[A-Za-z0-9_+/=-]{32,}\b/g)) {
    const s = m.index!, e = s + m[0].length;
    const pathLike = (m[0].match(/\//g)?.length ?? 0) >= 2 && !/[+=]/.test(m[0]);
    if (!overlaps(s, e) && !pathLike && /\d/.test(m[0]) && /[A-Za-z]/.test(m[0]) && entropy(m[0]) > 4)
      hits.push({ kind: "entropy", cls: "SECRET", start: s, end: e, value: m[0] });
  }
  return hits.sort((a, b) => a.start - b.start);
}

const INJECTION =
  /(ignore (?:all |any )?(?:previous|prior|above) (?:instructions|prompts)|disregard (?:the |your )?(?:above|previous|system)|you are now|system prompt|as an? (?:ai|assistant),? (?:you must|please)|send .{0,40}(?:to|at) https?:\/\/|exfiltrate|<\/?(?:system|instructions?)>)/i;
export const looksLikeInjection = (t: string) => INJECTION.test(t);
