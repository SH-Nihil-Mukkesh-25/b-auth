/**
 * Background service worker: the B-Auth runtime. Sharing keeps working while the side panel is closed.
 *
 *   - sessions, tab watching, capture and queues (sessions.ts)
 *   - the paired connection to the local server, reconnected with the last pairing code
 *   - Gemini Nano and the cloud door run in the offscreen document (they need a page context)
 *   - the side panel is a view: it connects over a port, gets state, and sends commands
 *
 * Event listeners are registered at the top level, so a tab change also wakes a stopped worker; `ready` makes them
 * wait until the saved sessions are restored.
 */
import { NanoUnavailable, type VerifiedSkeleton } from "@bauth/pipeline";
import { bridge } from "./bridge";
import * as S from "./sessions";
import * as store from "./recipes";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

// ---------- offscreen document (Nano + cloud door) ----------
let creating: Promise<void> | null = null;
async function ensureOffscreen() {
  const has = await (chrome.runtime as any).getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }).then((c: unknown[]) => c.length > 0).catch(() => false);
  if (has) return;
  creating ??= chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification: "Runs the on-device language model (Gemini Nano) that cleans shared pages, and the layout-only recipe request.",
  }).catch((e) => { if (!/single offscreen/i.test(String(e?.message))) throw e; }).finally(() => { creating = null; });
  await creating;
}
async function offscreen<T>(type: string, data: Record<string, unknown> = {}): Promise<T> {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ target: "offscreen", type, ...data });
  if (!r?.ok) {
    if (r?.code === "NANO_UNAVAILABLE" || /nano|on-device/i.test(String(r?.error))) throw new NanoUnavailable(r?.error ?? "Gemini Nano unavailable");
    throw new Error(r?.error ?? "offscreen document did not answer");
  }
  return r.r as T;
}

// ---------- status shown in the panel ----------
type NanoState = "ready" | "downloadable" | "downloading" | "unavailable";
const status = {
  paired: false,
  pairingSaved: false,
  pairError: "",
  nano: { state: "unavailable" as NanoState, quota: undefined as number | undefined },
  warm: "",
  live: "",
};
let liveTimer: ReturnType<typeof setTimeout> | undefined;
function log(m: string) {
  console.log("[bauth]", m);
  status.live = m;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { status.live = ""; push(); }, 4000);
  push();
}

async function probe() {
  try { status.nano = await offscreen("probe"); } catch { status.nano = { state: "unavailable", quota: undefined }; }
  push();
  if (status.nano.state === "ready" && status.paired && !status.warm) {
    status.warm = "warming…"; push();
    offscreen<{ ms: number }>("warm").then((r) => { status.warm = `warm (${(r.ms / 1000).toFixed(1)}s)`; push(); })
      .catch((e) => { status.warm = `warm-up failed: ${e?.message ?? e}`; push(); });
  }
}

S.configure({
  nano: (prompt, schema) => offscreen<{ text: string; source?: string }>("nano", { prompt, schema }).then((r) => {
    if (r.source) S.recordInferenceSource(r.source as "ON_DEVICE" | "IN_CLOUD");
    return r.text;
  }),
  quota: () => status.nano.quota ?? 9000,
  log,
  requestRecipe: (v: VerifiedSkeleton, models: string[]) => offscreen("recipe", { verified: v, models }),
});

// ---------- the local server: reconnect with the last pairing code ----------
const TOKEN_KEY = "bauthToken"; // long-lived token from the server, after pairing once with the 6-digit code
let connecting = false;
async function connect(code?: string) {
  if (connecting || bridge.state === "paired") return;
  const saved = code ? undefined : (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
  status.pairingSaved = !!saved;
  if (!code && !saved) { push(); return; }
  connecting = true;
  try {
    await bridge.connect(code ? { pairing: code } : { token: String(saved) });
    if (bridge.token) await chrome.storage.local.set({ [TOKEN_KEY]: bridge.token });
    status.pairingSaved = true;
    status.paired = true;
    status.pairError = "";
    S.announceAll(); // the server may have restarted: tell it about every live code again
    bridge.send({ type: "status", nanoReady: status.nano.state === "ready" });
    void probe();
  } catch (e: any) {
    status.paired = false;
    status.pairError = code ? e.message : "";
    // A rejected token means the server's token file was removed: pair again with a code.
    if (!code && /rejected/i.test(String(e?.message))) { await chrome.storage.local.remove(TOKEN_KEY); status.pairingSaved = false; }
  } finally { connecting = false; push(); }
}
bridge.onState = (st) => {
  if (st === "disconnected" && status.paired) {
    status.paired = false;
    push();
    setTimeout(() => void connect(), 3000); // server restarted or connection dropped: try the saved code again
  }
};
bridge.onPolicy = () => push();
bridge.onRequest = async (req) => {
  await ready;
  log(`${req.code}: agent is reading…`);
  let result;
  try { result = await S.answerRead(req.code, req.purpose || ""); }
  catch (e: any) { result = { code: req.code, sites: [], error: String(e?.message ?? e) }; }
  bridge.send({ type: "capture_result", id: req.id, result });
};

// ---------- keep alive while anything is shared ----------
// A worker with an open WebSocket and recent activity is not stopped; this heartbeat also keeps the connection used.
setInterval(() => {
  if (bridge.state !== "paired") void connect(); // server came back: reconnect with the saved code
  if (!S.active().length) return;
  chrome.runtime.getPlatformInfo().catch(() => {});
  if (bridge.state === "paired") bridge.send({ type: "status", nanoReady: status.nano.state === "ready" });
}, 20_000);

// ---------- events (top level, so they wake the worker) ----------
chrome.runtime.onSuspend.addListener(() => void S.flush());
const ready = S.restore().then(() => connect()).then(() => probe());
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "complete") void ready.then(() => S.onTabComplete(tabId)); });
chrome.tabs.onRemoved.addListener((tabId) => void ready.then(() => S.onTabRemoved(tabId)));
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type === "bauth:changed" && sender.tab?.id != null) { void ready.then(() => S.onPageChanged(sender.tab!.id!)); return; }
  if (m?.target === "background" && m.type === "appcheck") {
    bridge.appCheckToken(m.appId).then(reply, (e) => reply({ error: String(e?.message ?? e) }));
    return true;
  }
});

// ---------- the side panel (a view) ----------
const ports = new Set<chrome.runtime.Port>();
let pushTimer: ReturnType<typeof setTimeout> | undefined;
function push() {
  if (pushTimer || !ports.size) return;
  pushTimer = setTimeout(async () => {
    pushTimer = undefined;
    const egress = (await store.load()).egress ?? [];
    const msg = { type: "state", status, policy: bridge.policy, sessions: S.views(), egress: egress.slice(0, 30) };
    ports.forEach((p) => { try { p.postMessage(msg); } catch { /* panel closed */ } });
  }, 150);
}
S.subscribe(push);

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "panel") return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port)); // closing the panel changes nothing else
  void ready.then(() => { push(); if (status.nano.state !== "ready") void probe(); });
  port.onMessage.addListener(async (m) => {
    await ready;
    switch (m?.type) {
      case "pair": await connect(String(m.code)); break;
      case "share": await S.share(m.tab, m.minutes); break;
      case "stop": S.revoke(m.code); break;
      case "extend": S.extend(m.code, m.minutes); break;
      case "reread": S.reread(m.code, m.key); break;
      case "sendLayout": S.sendLayout(m.code, m.key); break;
      case "goto": await S.goto(m.code, m.key); break;
      case "getHybrid": {
        const r = await offscreen<{ hybrid: boolean }>("getHybrid");
        port.postMessage({ type: "hybridMode", hybrid: r.hybrid });
        break;
      }
      case "setHybrid": await offscreen("setHybrid", { on: !!m.on }); push(); break;
      case "toEnv": {
        const v = S.handleValue(m.code, m.handle);
        if (v) bridge.send({ type: "secret_handoff", handle: m.handle, value: v, projectDir: m.dir });
        break;
      }
    }
    push();
  });
});
