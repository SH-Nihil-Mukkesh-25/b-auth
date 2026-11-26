/**
 * Site vocabulary: which label phrases, class names and URL segments are APP TEMPLATE, decided by provenance.
 *
 * A string counts as template when it appears in the site's own public app files (JS and CSS the page loaded),
 * fetched again WITHOUT cookies. Anything anyone can download without logging in is, by definition, not one user's
 * data. This replaces a hand-curated word list:
 *   - it scales to any site and language with no upkeep (measured live: GitHub 23 of 26 interface labels confirmed,
 *     0 of its issue titles; the old list let through 17 of 26 and sent two data labels),
 *   - matching is on WHOLE phrases (or a whole phrase plus numbers), so a data label made of common words
 *     ("billing dashboard", an issue title) is withheld even though each word is common,
 *   - the confirmation happens in the page (extension/src/public-text.ts); only the matched candidates come back.
 *
 * Labels that are not confirmed are sent as ⟨label⟩, and every text gets a locally computed value type
 * (email, date, money, name, ...), so Gemini can still write rules for unlabeled columns.
 */
import { detect } from "./detect";
import type { RawNode } from "./egress";

export interface SiteVocab {
  /** Label phrase keys (see phraseKey) confirmed in public app files. */
  phrases: string[];
  /** Raw class names confirmed in public CSS/JS. */
  classes: string[];
  /** URL path segments confirmed in public app files (route definitions). */
  segments: string[];
  /** How many public files were read (for the consent screen). */
  files?: number;
}

/** Normalised phrase: lowercase word tokens; pure numbers become "#" (counts like "3 comments" are template + data). */
export const phraseKey = (s: string): string =>
  s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((t) => (/^\d+$/.test(t) ? "#" : t)).join(" ");

const LABEL_TAGS = new Set(["th", "label", "dt", "legend", "caption", "summary", "h1", "h2", "h3", "h4", "h5", "h6"]);
const LABEL_ROLES = new Set(["columnheader", "rowheader", "heading"]);
function fullTextOf(n: RawNode): string {
  return [...(n.x ?? []), ...(n.k ?? []).map(fullTextOf)].join(" ");
}

/** What the page would like confirmed: every label phrase, class name and path segment it shows. Local only. */
export function siteCandidates(tree: RawNode, url: string, cap = 5000): { phrases: string[]; classes: string[]; segments: string[] } {
  const phrases = new Set<string>(), classes = new Set<string>();
  const walk = (n: RawNode) => {
    const isLabel = LABEL_TAGS.has(n.t) || LABEL_ROLES.has(n.r?.toLowerCase() ?? "");
    if (isLabel) { const k = phraseKey(fullTextOf(n)); if (k && k.length <= 120) phrases.add(k); }
    if (n.a) { const k = phraseKey(n.a); if (k && k.length <= 120) phrases.add(k); }
    if (n.c) for (const c of n.c.split(/\s+/)) if (c && c.length <= 80) classes.add(c);
    (n.k ?? []).forEach(walk);
  };
  walk(tree);
  let segments: string[] = [];
  try { segments = new URL(url).pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s).toLowerCase()); } catch { /* bad url */ }
  return { phrases: [...phrases].slice(0, cap), classes: [...classes].slice(0, cap), segments };
}

/** The allow decision used by both buildSkeleton and verifySkeleton (and the recipe engine at read time). */
export interface Gate {
  /** Label text -> its phrase key if allowed, else undefined. */
  label(text: string): string | undefined;
  /** Is this (already normalised) label allowed? */
  labelOk(key: string): boolean;
  /** Raw class name -> allowed? */
  classOk(name: string): boolean;
  segmentOk(seg: string): boolean;
  /** Every token an allowed phrase/class/segment/extra word may contribute (for the token cross-check). */
  tokens: ReadonlySet<string>;
}

export function makeGate(site?: SiteVocab, extraWords: string[] = []): Gate {
  const phrases = new Set(site?.phrases ?? []);
  const classes = new Set(site?.classes ?? []);
  const segments = new Set((site?.segments ?? []).map((s) => s.toLowerCase()));
  // Organisation allowlist / approved words: a phrase is allowed when every word is on the list.
  const extra = new Set(extraWords.map((w) => w.toLowerCase().trim()).filter(Boolean));
  const extraOk = (key: string) => {
    const toks = key.split(" ").filter((t) => t !== "#");
    return toks.length > 0 && toks.every((t) => extra.has(t));
  };
  const labelOk = (key: string) => !!key && (phrases.has(key) || extraOk(key));
  const tokens = new Set<string>([...extra]);
  const add = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).forEach((t) => tokens.add(t));
  phrases.forEach(add);
  segments.forEach(add);
  classes.forEach((c) => c.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).forEach((t) => t && tokens.add(t.toLowerCase())));
  return {
    label: (text) => { const k = phraseKey(text); return k && labelOk(k) ? k : undefined; },
    labelOk,
    classOk: (name) => classes.has(name),
    segmentOk: (seg) => segments.has(seg.toLowerCase()),
    tokens,
  };
}

// ---------- value types (computed locally from the value; only the type name can leave) ----------
export const TYPES = [
  "email", "phone", "card", "iban", "govid", "secret", "url", "date", "time", "money", "percent", "number", "id",
  "name", "word", "text", "mixed",
] as const;
export type ValueType = (typeof TYPES)[number];

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec";
const DATE_RE = new RegExp(
  `^(\\d{1,4}[/.-]\\d{1,2}[/.-]\\d{1,4}|\\d{1,2} (${MONTHS})[a-z]*\\.? \\d{2,4}|(${MONTHS})[a-z]*\\.? \\d{1,2},? \\d{2,4})` +
    `([ ,T]+\\d{1,2}:\\d{2}(:\\d{2})?\\s?(am|pm)?)?$`, "i");
const TIME_RE = /^\d{1,2}:\d{2}(:\d{2})?\s?(am|pm)?$/i;
const PERCENT_RE = /^[-+]?\d+([.,]\d+)?\s?%$/;
const CURRENCY_RE = /^[-+]?(?:[$€£¥₹]\s?|(?:USD|EUR|GBP|INR|JPY|CAD|AUD)\s)?\d[\d,.\s]*(?:\s?(?:USD|EUR|GBP|INR|JPY|CAD|AUD))?$/;
const NUMBER_RE = /^[-+]?\d{1,3}(?:[,\s]\d{3})*(?:\.\d+)?$|^[-+]?\d+(?:\.\d+)?$/;
const ID_RE = /^(?:[A-Za-z]{1,8}[-_#]?\d[\w-]*|\d+(?:[-_]\d+)+|[0-9a-f]{8,}(?:-[0-9a-f]{4,})*)$/i;
const NAME_RE = /^\p{Lu}[\p{Ll}'’.-]+(?: \p{Lu}[\p{Ll}'’.-]+){1,3}$/u;
const WORD_RE = /^\p{L}[\p{L}'’-]*$/u;

export function valueType(raw: string): ValueType | undefined {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  if (s.length > 200) return "text";
  const hits = detect(s);
  if (hits.length === 1 && hits[0].end - hits[0].start >= s.length * 0.8) {
    const k = hits[0].kind;
    if (hits[0].cls === "SECRET") return "secret";
    return k === "ssn" ? "govid" : (k as ValueType);
  }
  if (/^(https?:\/\/|www\.)\S+$/i.test(s)) return "url";
  if (DATE_RE.test(s)) return "date";
  if (TIME_RE.test(s)) return "time";
  if (PERCENT_RE.test(s)) return "percent";
  if (/[$€£¥₹]|\b(USD|EUR|GBP|INR|JPY|CAD|AUD)\b/.test(s) && CURRENCY_RE.test(s)) return "money";
  if (/^[-+]?\d{1,3}(,\d{3})*\.\d{2}$/.test(s)) return "money";
  if (NUMBER_RE.test(s)) return "number";
  if (ID_RE.test(s) && /\d/.test(s)) return "id";
  if (NAME_RE.test(s)) return "name";
  if (WORD_RE.test(s)) return "word";
  return "text";
}
