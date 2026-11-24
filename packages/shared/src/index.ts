export interface TabRef { tabId: number; url: string; title: string; host: string }
export interface AccessBundle {
  code: string; tabs: TabRef[]; createdAt: number; expiresAt: number;
  mode: "once" | "timed"; maxReads: number; readsUsed: number; purpose?: string; revoked: boolean;
}
export type Risk = "NONE" | "PII" | "SECRET" | "INJECTION";
export type Relevance = "KEEP" | "DROP";
export interface Receipt {
  host: string; shared: number; redacted: number; withheld: number; handles: number;
  steps: { step: string; engine: "On-device" | "Cloud" | "Code" }[];
  notes: string[];
}
export interface SiteResult { host: string; title: string; markdown: string; receipt: Receipt }
export interface CaptureResult { code: string; sites: SiteResult[]; merged?: string; error?: string }

// WebSocket protocol (JSON text frames)
export type ServerMsg =
  | { type: "hello_ok" }
  | { type: "capture_request"; id: string; code: string; purpose?: string };
export type ClientMsg =
  | { type: "hello"; pairing: string }
  | { type: "bundle_upsert"; bundle: AccessBundle }
  | { type: "bundle_revoke"; code: string }
  | { type: "status"; nanoReady: boolean }
  | { type: "capture_result"; id: string; result: CaptureResult }
  | { type: "secret_handoff"; handle: string; value: string; projectDir: string };
