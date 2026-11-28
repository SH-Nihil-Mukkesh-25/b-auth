/**
 * A6 one-door check (CLOUD_RECIPE_PLAN §2.5 step 4-5). Fails if any code other than the single cloud door can
 * call a cloud model, and pins the extension's network allow-list.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = join(__dirname, "..", "..", "..");
const DOOR = ["packages", "extension", "src", "cloud-door.ts"].join("/");
const SCAN = ["packages/pipeline/src", "packages/extension/src", "packages/shared/src", "mcp-server/bauth_mcp"];

function files(dir: string): string[] {
  const abs = join(ROOT, dir);
  let out: string[] = [];
  for (const f of readdirSync(abs)) {
    const p = join(abs, f);
    if (statSync(p).isDirectory()) out = out.concat(files(relative(ROOT, p)));
    else if (/\.(ts|tsx|js|mjs|py)$/.test(f)) out.push(relative(ROOT, p).split(sep).join("/"));
  }
  return out;
}
const all = SCAN.flatMap(files);
const src = (f: string) => readFileSync(join(ROOT, f), "utf8");

describe("A6 one door to cloud models", () => {
  it("scans a real code base", () => {
    expect(all.length).toBeGreaterThan(15);
    expect(all).toContain("packages/extension/src/ai.ts");
  });

  it("no cloud inference mode outside the door and the on-device engine", () => {
    const AI = "packages/extension/src/ai.ts";
    const bad = all.filter((f) => f !== DOOR && f !== AI && /ONLY_IN_CLOUD|PREFER_IN_CLOUD|PREFER_ON_DEVICE/.test(src(f)));
    expect(bad).toEqual([]);
  });

  it("no Google AI host outside the door", () => {
    const hosts = /firebasevertexai\.googleapis\.com|generativelanguage\.googleapis\.com|aiplatform\.googleapis\.com|firebaseml\.googleapis\.com/;
    const bad = all.filter((f) => f !== DOOR && hosts.test(src(f)));
    expect(bad).toEqual([]);
  });

  it("generateContent only in the on-device engine and the door", () => {
    const bad = all.filter((f) => f !== DOOR && f !== "packages/extension/src/ai.ts" && /generateContent\s*\(/.test(src(f)));
    expect(bad).toEqual([]);
  });

  it("the on-device engine uses only on-device or prefer-on-device", () => {
    const ai = src("packages/extension/src/ai.ts");
    const modes = [...ai.matchAll(/InferenceMode\.([A-Z_]+)/g)].map((m) => m[1]);
    expect(new Set(modes)).toEqual(new Set(["ONLY_ON_DEVICE", "PREFER_ON_DEVICE"]));
  });

  it("the door (when present) only accepts a VerifiedSkeleton", () => {
    if (!all.includes(DOOR)) return; // added in phase B
    const door = src(DOOR);
    expect(door).toMatch(/requestRecipe\s*\(\s*\w+\s*:\s*VerifiedSkeleton/);
    expect((door.match(/generateContent\s*\(/g) ?? []).length).toBe(1);
  });

  it("the Python server never calls a model", () => {
    const py = all.filter((f) => f.endsWith(".py"));
    const bad = py.filter((f) => /generateContent|google\.generativeai|google\.genai|vertexai/.test(src(f)));
    expect(bad).toEqual([]);
  });

  it("extension connect-src allows no other model endpoint", () => {
    const m = JSON.parse(src("packages/extension/public/manifest.json"));
    const csp: string = m.content_security_policy.extension_pages;
    const connect = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("connect-src"))!;
    expect(connect.split(/\s+/).slice(1).sort()).toEqual(["'self'", "https://firebasevertexai.googleapis.com", "ws://127.0.0.1:*"].sort());
  });
});
