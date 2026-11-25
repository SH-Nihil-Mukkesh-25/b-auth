import type { ClientMsg, Policy, ServerMsg } from "@bauth/shared";

/** WebSocket client to the local MCP server (127.0.0.1 only). */
export class BridgeClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, (m: Extract<ServerMsg, { type: "appcheck_token" }>) => void>();
  state: "disconnected" | "connecting" | "paired" = "disconnected";
  policy: { values: Policy; source: string } | null = null;
  onState: (s: BridgeClient["state"]) => void = () => {};
  onPolicy: (p: { values: Policy; source: string }) => void = () => {};
  onRequest: (m: Extract<ServerMsg, { type: "capture_request" }>) => void = () => {};

  connect(pairing: string, port = 8765): Promise<void> {
    return new Promise((resolve, reject) => {
      this.set("connecting");
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      this.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", pairing }));
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as ServerMsg;
        if (m.type === "hello_ok") { this.set("paired"); resolve(); }
        else if (m.type === "capture_request") this.onRequest(m);
        else if (m.type === "policy") { this.policy = { values: m.values, source: m.source }; this.onPolicy(this.policy); }
        else if (m.type === "appcheck_token") { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
      };
      ws.onerror = () => { this.set("disconnected"); reject(new Error("Cannot reach the B-Auth server")); };
      ws.onclose = () => { this.set("disconnected"); reject(new Error("Pairing rejected")); };
    });
  }
  send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  /** App Check token minted by the paired local server (the extension cannot run reCAPTCHA). */
  appCheckToken(appId: string): Promise<{ token: string; expireTimeMillis: number }> {
    if (this.state !== "paired") return Promise.reject(new Error("NOT_PAIRED: pair with the local server first"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("APP_CHECK_TIMEOUT")); }, 20000);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        if (m.token && m.expireTimeMillis) resolve({ token: m.token, expireTimeMillis: m.expireTimeMillis });
        else reject(new Error(`APP_CHECK_FAILED: ${m.error ?? "no token"}`));
      });
      this.send({ type: "appcheck_request", id, appId });
    });
  }
  private set(s: BridgeClient["state"]) { this.state = s; this.onState(s); }
}

export const bridge = new BridgeClient();
