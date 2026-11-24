import type { ClientMsg, ServerMsg } from "@bauth/shared";

/** WebSocket client to the local MCP server (127.0.0.1 only). */
export class BridgeClient {
  private ws: WebSocket | null = null;
  state: "disconnected" | "connecting" | "paired" = "disconnected";
  onState: (s: BridgeClient["state"]) => void = () => {};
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
      };
      ws.onerror = () => { this.set("disconnected"); reject(new Error("Cannot reach the B-Auth server")); };
      ws.onclose = () => { this.set("disconnected"); reject(new Error("Pairing rejected")); };
    });
  }
  send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  private set(s: BridgeClient["state"]) { this.state = s; this.onState(s); }
}
