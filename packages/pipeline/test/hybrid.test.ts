import { beforeEach, describe, expect, it, vi } from "vitest";
import { processCapture, Pseudonymizer } from "../src";

const mockState = vi.hoisted(() => ({
  storage: {} as Record<string, unknown>,
  availability: "available" as string,
  inferenceSource: "ON_DEVICE" as "ON_DEVICE" | "IN_CLOUD",
  lastMode: undefined as string | undefined,
  generateCalls: 0,
  localPrompts: [] as unknown[],
}));

vi.mock("firebase/ai", () => ({
  InferenceMode: {
    ONLY_ON_DEVICE: "only_on_device",
    PREFER_ON_DEVICE: "prefer_on_device",
    PREFER_IN_CLOUD: "prefer_in_cloud",
    ONLY_IN_CLOUD: "only_in_cloud",
  },
  GoogleAIBackend: class {},
  getAI: () => ({}),
  getGenerativeModel: (_ai: unknown, params: { mode?: string }) => {
    mockState.lastMode = params.mode;
    return {
      generateContent: async () => {
        mockState.generateCalls++;
        return {
          response: {
            inferenceSource: mockState.inferenceSource,
            text: () => JSON.stringify({ drop: [], injection: [], secret: [], pii: [] }),
          },
        };
      },
    };
  },
}));

vi.mock("../../extension/src/firebase", () => ({
  firebaseApp: () => ({}),
}));

vi.stubGlobal("chrome", {
  storage: {
    local: {
      get: async (k: string) => ({ [k]: mockState.storage[k] }),
      set: async (o: Record<string, unknown>) => { Object.assign(mockState.storage, o); },
    },
  },
});

vi.stubGlobal("LanguageModel", {
  availability: async () => mockState.availability,
  create: async () => ({
    inputQuota: 9000,
    prompt: async (input: unknown) => {
      mockState.localPrompts.push(input);
      return JSON.stringify({ drop: [], injection: [], secret: [], pii: [] });
    },
    destroy: () => {},
  }),
});

const ai = await import("../../extension/src/ai");

describe("hybrid inference toggle (ai.ts)", () => {
  beforeEach(() => {
    mockState.storage = {};
    mockState.availability = "available";
    mockState.inferenceSource = "ON_DEVICE";
    mockState.lastMode = undefined;
    mockState.generateCalls = 0;
    mockState.localPrompts = [];
  });

  it("defaults hybridMode to false and persists changes in chrome.storage.local", async () => {
    expect(await ai.getHybridMode()).toBe(false);
    await ai.setHybridMode(true);
    expect(await ai.getHybridMode()).toBe(true);
    await ai.setHybridMode(false);
    expect(await ai.getHybridMode()).toBe(false);
  });

  it("strict mode uses ONLY_ON_DEVICE and throws NanoUnavailable when Nano is unavailable", async () => {
    mockState.availability = "unavailable";
    await expect(ai.nanoEngineWithSource("prompt", {})).rejects.toThrow(/unavailable/i);
    expect(mockState.generateCalls).toBe(0);
  });

  it("strict mode uses the local Prompt API without creating a Firebase AI model", async () => {
    mockState.availability = "available";
    mockState.inferenceSource = "ON_DEVICE";
    const res = await ai.nanoEngineWithSource("prompt", {});
    expect(res.source).toBe("ON_DEVICE");
    expect(mockState.generateCalls).toBe(0);
    expect(mockState.lastMode).toBeUndefined();
    expect(mockState.localPrompts).toEqual([[{ role: "user", content: [{ type: "text", value: "prompt" }] }]]);
  });

  it("hybrid mode uses PREFER_ON_DEVICE and falls back to IN_CLOUD when Nano is unavailable", async () => {
    await ai.setHybridMode(true);
    mockState.availability = "unavailable";
    mockState.inferenceSource = "IN_CLOUD";

    const res = await ai.nanoEngineWithSource("prompt", {});
    expect(mockState.lastMode).toBe("prefer_on_device");
    expect(res.source).toBe("IN_CLOUD");
    expect(mockState.generateCalls).toBe(1);
  });

  it("hybrid mode reports ON_DEVICE when Nano handles the request", async () => {
    await ai.setHybridMode(true);
    mockState.availability = "available";
    mockState.inferenceSource = "ON_DEVICE";

    const res = await ai.nanoEngineWithSource("prompt", {});
    expect(mockState.lastMode).toBe("prefer_on_device");
    expect(res.source).toBe("ON_DEVICE");
  });
});

describe("hybrid mode redaction invariant", () => {
  it("only sends code-scrubbed text to the model even in hybrid mode", async () => {
    const promptsSeen: string[] = [];
    const pz = new Pseudonymizer("tokenize", "check ticket");
    const html = `<div><h1>Ticket</h1><p>Email: alice@example.com</p><p>Key: sk_test_4eC39HqLyjWDarjtT1zdp7dc</p></div>`;
    const out = await processCapture(
      { tabId: 1, url: "https://app.example.com/ticket", title: "Ticket", host: "app.example.com" },
      { html, url: "https://app.example.com/ticket", title: "Ticket" },
      "check ticket",
      {
        nano: async (prompt) => {
          promptsSeen.push(prompt);
          return JSON.stringify({ drop: [], injection: [], secret: [], pii: [] });
        },
        inputQuota: 9000,
        maxChars: 12000,
        stash: () => {},
      },
      pz,
    );

    expect(promptsSeen.length).toBeGreaterThan(0);
    for (const p of promptsSeen) {
      expect(p).not.toContain("alice@example.com");
      expect(p).not.toContain("sk_test_4eC39HqLyjWDarjtT1zdp7dc");
    }
    expect(out.site.markdown).not.toContain("alice@example.com");
    expect(out.site.markdown).not.toContain("sk_test_4eC39HqLyjWDarjtT1zdp7dc");
  });
});
