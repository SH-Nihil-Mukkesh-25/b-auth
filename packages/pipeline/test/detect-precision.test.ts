import { describe, expect, it } from "vitest";
import { detect } from "../src/detect";

const kinds = (s: string) => detect(s).map((h) => `${h.kind}:${h.value}`);

describe("detector precision: business IDs are not personal data", () => {
  it.each([
    "NF-2025-1104-0007", "INV-555-123-4567", "NF-2025-0042", "ORD-123-45-6789", "PO-4111-1111-1111-1111-x",
    "build 2025.11.26", "06/12/2025", "2,276.32",
  ])("%s is left alone", (s) => expect(kinds(s)).toEqual([]));

  it.each([
    ["Call +1 555 123 4567 today", "phone:+1 555 123 4567"],
    ["Phone: 020 7946 0958", "phone:020 7946 0958"],
    ["(415) 555-0132", "phone:415) 555-0132"],
    ["SSN 078-05-1120", "ssn:078-05-1120"],
    ["card 4111 1111 1111 1111", "card:4111 1111 1111 1111"],
    ["mail jane@acme.io", "email:jane@acme.io"],
  ])("%s is still caught", (s, want) => expect(kinds(s)).toContain(want));
});
