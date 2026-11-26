import { describe, expect, it } from "vitest";
import type { AccessBundle } from "@bauth/shared";
import {
  Pseudonymizer, runBundle, enforce, compatibleRecipe, buildSkeleton, type NanoEngine, type Label, type RawNode, type Recipe,
} from "../src";

const quietNano: NanoEngine = async () => JSON.stringify({ drop: [], injection: [], secret: [], pii: [] });
const bundle: AccessBundle = {
  code: "a#1", tabs: [{ tabId: 1, url: "https://ag.example.com/analytics/dashboard", title: "Receivables - ops@acme.io", host: "ag.example.com" }],
  createdAt: 0, expiresAt: Date.now() + 1e6, mode: "timed", maxReads: 3, readsUsed: 0, revoked: false,
};
const ROWS = [
  "Invoice | Customer | Status | Due Date | Total",
  "NF-2025-1104-0007 | test@test.com | Open | 27/11/2026 | 5,567.22",
  "NF-2025-1104-0008 | jane@corp.io | Open | 06/12/2025 | 2,276.32",
  "NF-2025-1104-0009 | test@test.com | Paid | 01/10/2026 | 120.00",
  "NF-2025-1104-0010 | jane@corp.io | Open | 06/12/2025 | 99.00 call +1 555 123 4567",
];

async function read(purpose: string, piiMode?: "tokenize" | "redact") {
  let pii = new Map<string, string>();
  const r = await runBundle(bundle, purpose, {
    nano: quietNano, inputQuota: 9000, maxChars: 1e6, piiMode,
    capture: async () => ({ lines: ROWS, url: bundle.tabs[0].url }),
    stash: () => {}, stashPii: (m) => { pii = m; },
  });
  return { md: r.sites[0].markdown, title: r.sites[0].title, notes: r.sites[0].receipt.notes, pii };
}

describe("pseudonymous placeholders (regulated mode)", () => {
  it("same value, same placeholder; values only in the local map; invoice IDs untouched", async () => {
    const { md, title, pii } = await read("which customers have open invoices");
    const lines = md.split("\n");
    expect(lines[1]).toBe("NF-2025-1104-0007 | {{pii:email_1}} | Open | 27/11/2026 | 5,567.22");
    expect(lines[3]).toBe("NF-2025-1104-0009 | {{pii:email_1}} | Paid | 01/10/2026 | 120.00");
    expect(lines[2]).toContain("{{pii:email_2}}");
    expect(lines[4]).toContain("{{pii:email_2}}");
    expect(lines[4]).toContain("{{pii:phone_1}}");
    expect(md).not.toMatch(/test@test\.com|jane@corp\.io|555 123/);
    expect(title).toBe("Receivables - {{pii:email_3}}");
    expect([...pii]).toEqual([["email_1", "test@test.com"], ["email_2", "jane@corp.io"], ["phone_1", "+1 555 123 4567"], ["email_3", "ops@acme.io"]]);
  });

  it("a value the user typed into the purpose is shown as is; everyone else stays a placeholder", async () => {
    const { md, notes } = await read("what's the invoice number corresponding to test@test.com in receivables page");
    expect(md).toContain("NF-2025-1104-0007 | test@test.com | Open | 27/11/2026");
    expect(md).not.toContain("jane@corp.io");
    expect(md).toContain("{{pii:email_1}}"); // jane is the first non-echoed email now
    expect(notes).toContain("1 value(s) you named in the purpose shown as is (already known to the agent)");
  });

  it("echo needs a whole-value match: 'est@test.co' or a longer address does not unlock test@test.com", () => {
    for (const purpose of ["invoice for est@test.co", "invoice for atest@test.com", "invoice for test@test.com.au"]) {
      expect(new Pseudonymizer("tokenize", purpose).replace("email", "test@test.com")).toBe("{{pii:email_1}}");
    }
    expect(new Pseudonymizer("tokenize", "Invoice for test@test.com.").replace("email", "test@test.com")).toBe("test@test.com");
  });

  it("names echo only on whole words; cards, IBANs and government IDs never echo", () => {
    const pz = new Pseudonymizer("tokenize", "annual plan for Jane Doe, card 4111 1111 1111 1111");
    expect(pz.replace("pii.name", "Jane Doe")).toBe("Jane Doe");
    expect(pz.replace("pii.name", "Ann")).toBe("{{pii:name_1}}");
    expect(pz.replace("card", "4111 1111 1111 1111")).toBe("{{pii:card_1}}");
  });

  it("redact mode keeps the old behaviour", async () => {
    const { md } = await read("open invoices", "redact");
    expect(md.split("\n")[1]).toBe("NF-2025-1104-0007 | [redacted:email] | Open | 27/11/2026 | 5,567.22");
  });

  it("a line Nano flags is still withheld whole, even if the user named a value in it", () => {
    const labels = new Map<number, Label>([[1, { n: 1, relevance: "KEEP", risk: "PII" }]]);
    const r = enforce([{ n: 1, text: "Jane Doe test@test.com" }], labels, "h", new Pseudonymizer("tokenize", "test@test.com"));
    expect(r.text).toBe("[redacted:pii]");
  });
});

describe("layout drift: tolerant recipe matching", () => {
  const grid = (extra: RawNode[] = []): RawNode => ({ t: "body", k: [{ t: "table", k: [
    { t: "tr", k: [{ t: "th", x: ["Invoice"] }, { t: "th", x: ["Customer"] }] },
    { t: "tr", k: [{ t: "td", x: ["NF-1"] }, { t: "td", x: ["a@b.co"] }] },
  ] }, ...extra] });
  const recipe = (regions: Recipe["regions"]): Recipe => ({ regions, fields: [], site: "h", pathTemplate: "/", fingerprint: "f", model: "m", createdAt: 0 });
  const URL_ = "https://h.example/analytics/dashboard";
  const GS = { site: { phrases: ["invoice", "customer"], classes: [], segments: [] } };

  it("a recipe whose terms all exist on the drifted page is accepted", () => {
    const skel = buildSkeleton(grid([{ t: "div", c: "tooltip", x: ["Updated 3 min ago"] }]), URL_, GS);
    expect(compatibleRecipe(recipe([{ match: { header: "customer" }, action: "redact", kind: "pii.email" }]), skel)).not.toBeNull();
  });
  it("a recipe with any rule that no longer matches is refused (falls back to the on-device path)", () => {
    const skel = buildSkeleton(grid(), URL_, GS);
    expect(compatibleRecipe(recipe([
      { match: { header: "customer" }, action: "redact" }, { match: { header: "iban" }, action: "redact" },
    ]), skel)).toBeNull();
    expect(compatibleRecipe(recipe([]), skel)).toBeNull();
  });
});
