/**
 * Pseudonymisation of personal data (regulated-environment mode).
 *
 * Instead of erasing a personal value, it is replaced by a stable placeholder such as {{pii:email_3}}: the same value
 * gets the same placeholder everywhere in one read, so the agent can still join, group and count ("email_3 has two
 * open invoices") without learning who anyone is. The real values stay in the extension (shown only in the side
 * panel). This is tokenisation in the GDPR Art. 4(5) / PCI sense: the processor (the agent's model) never sees them.
 *
 * Echo rule: a personal identifier the user typed into the purpose is already in the agent's context, so showing
 * that exact value where it occurs discloses nothing new. Only emails, phones and names are echoed, only on a
 * whole-word exact match, and never secrets, cards, IBANs or government IDs.
 */
export type PiiMode = "tokenize" | "redact";

const SHORT: Record<string, string> = {
  "pii.name": "name", "pii.email": "email", "pii.phone": "phone", "pii.address": "address",
  "pii.financial": "account", "pii.government_id": "govid", "pii.other": "pii",
  email: "email", phone: "phone", card: "card", iban: "iban", ssn: "govid",
};
const ECHO = new Set(["email", "phone", "name"]);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class Pseudonymizer {
  /** placeholder name -> real value (local only: stashed in the extension, never sent to the agent). */
  readonly values = new Map<string, string>();
  /** Distinct values shown as is because the user named them in the purpose. */
  readonly echoedValues = new Map<string, string>(); // normalised value -> kind
  get echoed() { return this.echoedValues.size; }
  private byValue = new Map<string, string>();
  private counters: Record<string, number> = {};
  private purpose: string;

  constructor(readonly mode: PiiMode = "tokenize", purpose = "") {
    this.purpose = norm(purpose);
  }

  /** For in-memory session storage (chrome.storage.session): placeholders stay stable across a restart. */
  toJSON() {
    return { mode: this.mode, values: [...this.values], byValue: [...this.byValue], counters: this.counters };
  }
  static fromJSON(j: { mode: PiiMode; values: [string, string][]; byValue: [string, string][]; counters: Record<string, number> }): Pseudonymizer {
    const p = new Pseudonymizer(j.mode);
    j.values.forEach(([k, v]) => p.values.set(k, v));
    j.byValue.forEach(([k, v]) => p.byValue.set(k, v));
    Object.assign(p.counters, j.counters);
    return p;
  }

  private mentioned(v: string): boolean {
    return mentionedIn(this.purpose, v);
  }

  /** Replacement text for one personal value of the given kind (detector kind or recipe pii.* kind). */
  replace(kind: string, value: string): string {
    const k = SHORT[kind] ?? "pii";
    const v = norm(value);
    if (ECHO.has(k) && this.mentioned(v)) { this.echoedValues.set(v, k); return value; }
    if (this.mode === "redact") return `[redacted:${kind}]`;
    const key = `${k}\u0001${v}`;
    let name = this.byValue.get(key);
    if (!name) {
      this.counters[k] = (this.counters[k] ?? 0) + 1;
      name = `${k}_${this.counters[k]}`;
      this.byValue.set(key, name);
      this.values.set(name, value);
    }
    return `{{pii:${name}}}`;
  }

  /**
   * Text for the on-device judge: values shown as is because the user named them are masked again, so Nano does
   * not withhold a whole line just because it contains the very value the user asked about.
   */
  maskEchoes(text: string): string {
    let out = text;
    for (const v of [...this.echoedValues.keys()].sort((a, b) => b.length - a.length)) {
      out = out.replace(new RegExp(esc(v).replace(/ /g, "\\s+"), "gi"), "{{pii:mentioned}}");
    }
    return out;
  }
}

/**
 * Whole value only. A trailing "." counts as an end only when it is punctuation ("…test@test.com."), not when the
 * address continues ("test@test.com.au" must not unlock test@test.com). purpose must already be normalised.
 */
function mentionedIn(purpose: string, v: string): boolean {
  if (v.length < 3 || !purpose) return false;
  return new RegExp(`(^|[^a-z0-9@._-])${esc(v)}($|[^a-z0-9@._-]|\\.(?![a-z0-9]))`).test(purpose);
}

/**
 * Read-time echo. Pages are processed when they are visited, before any agent request exists, so the request's own
 * values are revealed afterwards: a placeholder whose real value the request names (email, phone, name only) is
 * replaced by that value. Everything else stays a placeholder.
 */
export function revealMentioned(text: string, values: Iterable<[string, string]>, purpose: string): { text: string; revealed: number } {
  const p = norm(purpose);
  let revealed = 0;
  let out = text;
  for (const [name, value] of values) {
    const kind = name.replace(/_\d+$/, "");
    if (!ECHO.has(kind) || !mentionedIn(p, norm(value))) continue;
    const ph = `{{pii:${name}}}`;
    if (out.includes(ph)) { out = out.split(ph).join(value); revealed++; }
  }
  return { text: out, revealed };
}
