/**
 * Dev-only Chrome API stub, activated with ?mock=1 on the Vite dev server (never in the built extension).
 * It fakes the background runtime well enough to review the panel: a short reconnect, a shared tab with a few
 * pages arriving as if you browsed, sharing more tabs, stopping a code, and a rate-limited recipe.
 * ?mock=1&pair=1 starts unpaired, to see the pairing screen. Also: &hold=reconnect, &read=waiting|reading,
 * &tab=access|receipt|secrets|status and &open=k1 (open that page's details).
 */
export function installChromeMock() {
  if (typeof window === "undefined") return;
  const g = globalThis as any;
  if (g.chrome?.runtime?.connect) return;

  const params = new URLSearchParams(window.location.search);
  const startUnpaired = params.get("pair") === "1";
  const t0 = Date.now();
  const sampleTabs = [
    { id: 11, title: "Dashboard · PayPal × AG Grid", url: "https://dc171pyg4k4gz.cloudfront.net/analytics/dashboard", favIconUrl: "" },
    { id: 12, title: "SaiNivedh26/netfirst", url: "https://github.com/SaiNivedh26/netfirst", favIconUrl: "" },
    { id: 13, title: "Project analysis and upgrade suggestions", url: "https://claude.ai/chat/123", favIconUrl: "" },
    { id: 14, title: "Environment Variables – Vercel", url: "https://vercel.com/acme/web/settings/environment-variables", favIconUrl: "" },
  ];
  const page = (i: number, title: string, fp: string, status: string, recipe: Record<string, unknown>, count: number, ago: number) => ({
    key: `k${i}`, url: sampleTabs[0].url, title, host: "dc171pyg4k4gz.cloudfront.net", path: "/analytics/dashboard", fingerprint: fp,
    firstSeen: t0 - ago - 1000, lastSeen: t0 - ago, count, status, contentHash: "x", recipe, verified: true, guardReason: "",
    canReprocess: true, vocab: { phrases: 8, classes: 242, files: 13 },
    view: ["site: dc171pyg4k4gz.cloudfront.net", "path: /analytics/dashboard", "body", "  main", "    div[grid]  label: ⟨label⟩", "      div[row]  × 6-20", "        div[gridcell]  ⟨text len:S type:email⟩"].join("\n"),
    site: status === "done" ? {
      host: "x", title, markdown: [`# ${title}`, "INV-3337 | {{pii:email_1}} | Open | 31/01/2026", "NF-2025-0104-7212 | {{pii:email_2}} | Open | 06/12/2025"].join("\n"),
      receipt: { host: "x", shared: 12, redacted: 4, withheld: 0, handles: 0, steps: [], notes: ["recipe applied (layout 3fa9c1d2e4b5, gemini-3.5-flash): 10 structured line(s) skipped the relevance pass"] },
    } : undefined,
  });
  let counter = 2;
  const state: any = {
    type: "state",
    status: { paired: false, pairingSaved: !startUnpaired, pairError: "", live: "", warm: "warm (4.1s)", nano: { state: "ready", quota: 9000 } },
    policy: { source: "remote-config", values: { allow_cloud_recipes: "on" } },
    sessions: [{
      code: "a#1", tab: { tabId: 11, url: sampleTabs[0].url, title: sampleTabs[0].title, host: "dc171pyg4k4gz.cloudfront.net" },
      createdAt: t0 - 600_000, expiresAt: t0 + 3_000_000, closed: false, currentKey: "k3", reads: 2,
      visits: [
        page(1, "Receivables", "3fa9c1d2e4b5aa", "done", { state: "applied", rules: [{ match: { header: "customer" }, action: "redact", kind: "pii.email" }, { match: { tag: "nav" }, action: "drop" }] }, 3, 120_000),
        page(2, "Cash & payouts", "b71e0c4f9a2211", "done", { state: "waiting", until: t0 + 42_000, note: "rate limited (attempt 1); retrying automatically" }, 1, 60_000),
        page(3, "Catalogue", "3fa9c1d2e4b5aa", "processing", { state: "off" }, 1, 2_000),
      ],
      placeholders: [["email_1", "test@test.com"], ["email_2", "billing@global-freight-example.com"]], handles: ["dc171_stripe_1"],
    }],
    egress: [{ at: t0 - 300_000, host: "dc171pyg4k4gz.cloudfront.net", path: "/analytics/dashboard", bytes: 14769, hash: "3fa9c1d2e4", model: "gemini-3.5-flash", ok: true, note: "7 rules in 4.1s" }],
  };
  const listeners: ((m: unknown) => void)[] = [];
  const push = () => listeners.forEach((f) => f(JSON.parse(JSON.stringify(state))));
  // A short reconnect with the saved pairing, then the Catalogue page finishes processing.
  // ?hold=reconnect keeps the reconnect screen up (for screenshots).
  if (!startUnpaired && params.get("hold") !== "reconnect") setTimeout(() => { state.status.paired = true; state.status.pairingSaved = true; push(); }, 1800);
  setTimeout(() => { const v = state.sessions[0]?.visits[2]; if (v) Object.assign(v, page(3, "Catalogue", "3fa9c1d2e4b5aa", "done", { state: "applied" }, 1, 0)); push(); }, 6000);
  // A simulated agent read on a#1: waits (blue) for pages, then reads (green). ?read=waiting|reading pins one state.
  const pinned = params.get("read");
  const setReading = (r?: string) => { if (state.sessions[0]) { state.sessions[0].reading = r; push(); } };
  if (pinned === "waiting" || pinned === "reading") setTimeout(() => setReading(pinned), 2200);
  else setInterval(() => { setReading("waiting"); setTimeout(() => setReading("reading"), 4000); setTimeout(() => setReading(undefined), 6500); }, 14_000);

  const noop = () => {};
  const ev = { addListener: noop, removeListener: noop };
  g.chrome = {
    runtime: {
      getURL: (p: string) => `/${p}`,
      connect: () => {
        setTimeout(push, 60);
        return {
          onMessage: { addListener: (f: (m: unknown) => void) => listeners.push(f) },
          onDisconnect: { addListener: noop },
          postMessage: (m: any) => {
            if (m.type === "pair") { state.status.paired = m.code === "123456"; state.status.pairingSaved = state.status.paired; state.status.pairError = state.status.paired ? "" : "Pairing rejected (the mock accepts 123456)"; }
            if (m.type === "stop") state.sessions = state.sessions.filter((s: any) => s.code !== m.code);
            if (m.type === "extend") state.sessions.forEach((s: any) => { if (s.code === m.code) s.expiresAt += m.minutes * 60_000; });
            if (m.type === "share") state.sessions.push({
              code: `a#${counter++}`, tab: { tabId: m.tab.id, url: m.tab.url, title: m.tab.title, host: m.tab.host },
              createdAt: Date.now(), expiresAt: Date.now() + m.minutes * 60_000, closed: false, currentKey: undefined, reads: 0, visits: [], placeholders: [], handles: [],
            });
            push();
          },
        };
      },
    },
    tabs: { query: async (q?: any) => (q?.active ? [sampleTabs[1]] : sampleTabs), onUpdated: ev, onRemoved: ev, onCreated: ev, onActivated: ev },
    permissions: { request: async () => true },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
}
