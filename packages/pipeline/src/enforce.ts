import type { Segment } from "./strip";
import { detect, looksLikeInjection } from "./detect";
import { labelFor, type Label } from "./judge";
import type { Receipt } from "@bauth/shared";
import type { Pseudonymizer } from "./pseudonym";

declare const brand: unique symbol;
/** Only enforce() and rescan() can produce this. */
export type CleanedText = string & { readonly [brand]: "CleanedText" };

export interface EnforceResult {
  text: CleanedText;
  handles: Map<string, string>;
  receipt: Omit<Receipt, "host" | "steps">;
}

/** T2.5 Enforce (code): detectors override Nano; Nano can only add redaction. */
export function enforce(segs: Segment[], labels: Map<number, Label>, host: string, pz?: Pseudonymizer): EnforceResult {
  const handles = new Map<string, string>();
  const counters: Record<string, number> = {};
  let shared = 0, redacted = 0, withheld = 0;
  const out: string[] = [];
  const h = host.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
  for (const s of segs) {
    if (!labels.has(s.n)) continue; // never judged (left out for size, or the model skipped it): not shared
    const lab = labelFor(labels, s.n);
    if (looksLikeInjection(s.text) || lab.risk === "INJECTION") {
      const by = looksLikeInjection(s.text) ? "matched a known injection pattern" : "flagged by the on-device model";
      withheld++; out.push(`[withheld: possible prompt injection in segment ${s.n} (${by})]`); continue;
    }
    const hits = detect(s.text);
    // Detector hits are always handled, even in DROPped segments (nothing sensitive leaks either way);
    // DROP simply omits the segment.
    if (lab.relevance === "DROP") continue;
    let t = "", pos = 0;
    for (const x of hits) {
      t += s.text.slice(pos, x.start);
      if (x.cls === "SECRET") {
        const k = `${h}_${x.kind}`;
        counters[k] = (counters[k] ?? 0) + 1;
        const name = `${k}${counters[k] > 1 ? "_" + counters[k] : ""}`;
        handles.set(name, x.value);
        t += `{{secret:${name}}}`;
        redacted++;
      } else {
        const r = pz ? pz.replace(x.kind, x.value) : `[redacted:${x.kind}]`;
        if (r !== x.value) redacted++;
        t += r;
      }
      pos = x.end;
    }
    t += s.text.slice(pos);
    // Nano can only add protection: a line it flags is withheld whole, even when detectors already caught part of
    // it (a row with an email AND a name must not leak the name). Detector secrets in it are still stashed.
    if (lab.risk === "PII" || lab.risk === "SECRET") {
      if (!hits.length) redacted++;
      t = `[redacted:${lab.piiType ?? lab.risk.toLowerCase()}]`;
    }
    shared++; out.push(t);
  }
  return { text: out.join("\n") as CleanedText, handles, receipt: { shared, redacted, withheld, handles: handles.size, notes: [] } };
}

/** Re-scan arbitrary text (tab titles): redact or pseudonymise any detector hit. */
export function rescan(text: string, pz?: Pseudonymizer): CleanedText {
  let out = "", pos = 0;
  for (const x of detect(text)) {
    out += text.slice(pos, x.start) + (x.cls === "SECRET" ? "[redacted:secret]" : pz ? pz.replace(x.kind, x.value) : `[redacted:${x.kind}]`);
    pos = x.end;
  }
  return (out + text.slice(pos)) as CleanedText;
}

export interface Scrubbed {
  /** What may be shared: secrets as handles, personal values as placeholders (or as is, if the user named them). */
  share: Segment[];
  /** What the on-device judge reads: the same, with user-named values masked too. */
  judge: Segment[];
  handles: Map<string, string>;
  redacted: number;
}

/**
 * Code-level replacement BEFORE the on-device judge. Nano then judges only what is left after the detectors, so it
 * does not withhold a whole table row because of an email the code already replaced (seen live: every ledger row
 * with a counterparty email vanished). A line Nano still flags has residual personal data (a name, say) and is
 * withheld whole by enforce().
 */
export function scrub(segs: Segment[], host: string, pz?: Pseudonymizer): Scrubbed {
  const handles = new Map<string, string>();
  const counters: Record<string, number> = {};
  const h = host.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
  let redacted = 0;
  const share: Segment[] = [], judge: Segment[] = [];
  for (const s of segs) {
    let t = "", pos = 0;
    for (const x of detect(s.text)) {
      t += s.text.slice(pos, x.start);
      if (x.cls === "SECRET") {
        const k = `${h}_${x.kind}`;
        counters[k] = (counters[k] ?? 0) + 1;
        const name = `${k}${counters[k] > 1 ? "_" + counters[k] : ""}`;
        handles.set(name, x.value);
        t += `{{secret:${name}}}`;
        redacted++;
      } else {
        const r = pz ? pz.replace(x.kind, x.value) : `[redacted:${x.kind}]`;
        if (r !== x.value) redacted++;
        t += r;
      }
      pos = x.end;
    }
    t += s.text.slice(pos);
    share.push({ n: s.n, text: t });
    judge.push({ n: s.n, text: pz ? pz.maskEchoes(t) : t });
  }
  return { share, judge, handles, redacted };
}
