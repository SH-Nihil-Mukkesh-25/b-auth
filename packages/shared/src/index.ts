export interface TabRef { tabId: number; url: string; title: string; host: string }
/**
 * One access code per tab, limited by time only. The code follows the tab: every page or view the tab shows while
 * the code is active is captured and processed as it is visited, and a read returns that whole pathway.
 */
export interface AccessBundle {
  code: string; tabs: TabRef[]; createdAt: number; expiresAt: number;
  purpose?: string; revoked: boolean;
  /** Pages processed so far (for bauth_list). */
  pages?: number;
}
export type Risk = "NONE" | "PII" | "SECRET" | "INJECTION";
export type Relevance = "KEEP" | "DROP";
export interface Receipt {
  host: string; shared: number; redacted: number; withheld: number; handles: number;
  steps: { step: string; engine: "On-device" | "Cloud" | "Code" }[];
  notes: string[];
}
export interface SiteResult {
  host: string; title: string; markdown: string; receipt: Receipt;
  /** For pathway reads: the page's path template, short layout fingerprint and when it was last seen. */
  path?: string; layout?: string; seenAt?: number; visits?: number;
}
export interface CaptureResult { code: string; sites: SiteResult[]; merged?: string; error?: string; notes?: string[] }

// WebSocket protocol (JSON text frames)
export interface Policy {
  allow_cloud_recipes: "off" | "ask" | "on";
  never_send_hosts: string[];
  vocab_allowlist: string[];
  spotcheck_rate: number;
  recipe_model: string;
  recipe_model_fallback: string;
  /** "tokenize": personal values become stable {{pii:…}} placeholders; "redact": [redacted:…]. */
  pii_mode?: "tokenize" | "redact";
}
export type ServerMsg =
  | { type: "hello_ok"; token?: string }
  | { type: "policy"; values: Policy; source: "remote-config" | "template" | string }
  | { type: "appcheck_token"; id: string; token?: string; expireTimeMillis?: number; error?: string }
  | { type: "capture_request"; id: string; code: string; purpose?: string }
  | { type: "recipe_result"; id: string; recipe?: { regions: unknown[]; fields: unknown[]; model: string; createdAt: number } | null; stale?: string | null; others?: number; candidates?: { regions: unknown[]; fields: unknown[]; fingerprint: string; model: string; createdAt: number }[]; ok?: boolean; error?: string };
export type ClientMsg =
  | { type: "hello"; pairing?: string; token?: string }
  | { type: "appcheck_request"; id: string; appId: string }
  | { type: "recipe_get"; id: string; host: string; path: string; fingerprint: string }
  | { type: "recipe_put"; id: string; host: string; path: string; fingerprint: string; recipe: { regions: unknown[]; fields: unknown[] }; skeleton: unknown; model: string }
  | { type: "recipe_stale"; id: string; host: string; path: string; fingerprint: string; reason: string }
  | { type: "bundle_upsert"; bundle: AccessBundle }
  | { type: "bundle_revoke"; code: string }
  | { type: "status"; nanoReady: boolean }
  | { type: "capture_result"; id: string; result: CaptureResult }
  | { type: "secret_handoff"; handle: string; value: string; projectDir: string };
