/**
 * The side panel is a view of the background runtime: it receives state over a port and sends commands.
 * Closing the panel only closes this port; sharing, processing and the server connection carry on.
 */
import type { Policy } from "@bauth/shared";
import type { SessionView } from "./sessions";
import type { Egress } from "./recipes";

export interface PanelState {
  status: {
    paired: boolean; pairingSaved: boolean; pairError: string; live: string; warm: string;
    hybridMode: boolean;
    nano: { state: "ready" | "downloadable" | "downloading" | "unavailable"; quota?: number };
  };
  policy: { values: Policy; source: string } | null;
  sessions: SessionView[];
  egress: Egress[];
}

let state: PanelState | null = null;
const listeners = new Set<() => void>();
let port: chrome.runtime.Port | null = null;

function connect() {
  port = chrome.runtime.connect({ name: "panel" });
  port.onMessage.addListener((m) => { if (m?.type === "state") { state = m; listeners.forEach((f) => f()); } });
  port.onDisconnect.addListener(() => { port = null; setTimeout(connect, 500); }); // the worker restarted
}

/** Connects on first use (not at import), so a dev-only Chrome stub can be installed first. */
export const subscribe = (f: () => void) => { if (!port) connect(); listeners.add(f); return () => listeners.delete(f); };
export const getState = () => state;
const send = (m: Record<string, unknown>) => port?.postMessage(m);

export const pair = (code: string) => send({ type: "pair", code });
/** Asks for site access first: that prompt needs the user's click, so it is made here, in the panel. */
export async function share(tab: { id: number; url: string; title: string; host: string }, minutes: number) {
  await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
  send({ type: "share", tab, minutes });
}
export const stop = (code: string) => send({ type: "stop", code });
export const extend = (code: string, minutes: number) => send({ type: "extend", code, minutes });
export const reread = (code: string, key: string) => send({ type: "reread", code, key });
export const sendLayout = (code: string, key: string) => send({ type: "sendLayout", code, key });
export const goto = (code: string, key: string) => send({ type: "goto", code, key });
export const toEnv = (code: string, handle: string, dir: string) => send({ type: "toEnv", code, handle, dir });
export const getHybridMode = () => send({ type: "getHybrid" });
export async function setHybridMode(on: boolean) {
  // Storage is canonical so this survives screen unmounts and worker/offscreen restarts.
  await chrome.storage.local.set({ bauthHybridMode: on });
  // Reflect a successful canonical write immediately; the background state broadcast remains authoritative.
  if (state) {
    state = { ...state, status: { ...state.status, hybridMode: on } };
    listeners.forEach((listener) => listener());
  }
  send({ type: "setHybrid", on });
}
