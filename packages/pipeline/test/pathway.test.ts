import { describe, expect, it } from "vitest";
import { processCapture, Pseudonymizer, revealMentioned, type NanoEngine } from "../src";

const quiet: NanoEngine = async () => JSON.stringify({ drop: [], injection: [], secret: [], pii: [] });
const deps = { nano: quiet, inputQuota: 9000, maxChars: 1e6, capture: async () => ({ url: "" }), stash: () => {} };
const tab = { tabId: 1, url: "https://ag.example.com/analytics/dashboard", title: "Dashboard", host: "ag.example.com" };

describe("one code per tab: the pathway", () => {
  it("the same person keeps the same placeholder on every page of the tab", async () => {
    const pz = new Pseudonymizer("tokenize", "");
    const a = await processCapture(tab, { url: tab.url, lines: ["INV-3337 | test@test.com | Open"] }, "", deps, pz);
    const b = await processCapture(tab, { url: tab.url, lines: ["12/11/2026 | T0006 | jane@corp.io", "12/11/2026 | T0200 | test@test.com"] }, "", deps, pz);
    expect(a.site.markdown).toBe("INV-3337 | {{pii:email_1}} | Open");
    expect(b.site.markdown).toBe("12/11/2026 | T0006 | {{pii:email_2}}\n12/11/2026 | T0200 | {{pii:email_1}}");
  });

  it("values named in a later request are revealed at read time; nothing else is", () => {
    const values: [string, string][] = [["email_1", "test@test.com"], ["email_2", "jane@corp.io"], ["card_1", "4111 1111 1111 1111"]];
    const md = "INV-3337 | {{pii:email_1}}\nT0006 | {{pii:email_2}}\ncard {{pii:card_1}}";
    const r = revealMentioned(md, values, "invoice number for test@test.com, and the card 4111 1111 1111 1111");
    expect(r.text).toBe("INV-3337 | test@test.com\nT0006 | {{pii:email_2}}\ncard {{pii:card_1}}"); // cards never echo
    expect(r.revealed).toBe(1);
    expect(revealMentioned(md, values, "invoice for test@test.com.au").revealed).toBe(0);
  });
});
