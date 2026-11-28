import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AccessBundle, CaptureResult, SiteResult } from "@bauth/shared";
import { runBundle, rescan } from "@bauth/pipeline";
import { bridge } from "./bridge";
import { CloudRecipes } from "./CloudRecipes";
import { captureTab } from "./capture";
import { lookupRecipe, markStale } from "./recipe-lookup";
import { nanoEngine, probeNano, warmUpNano, type NanoState } from "./ai";

import { Header } from "./ui/Header";
import { BottomNav, type NavTab } from "./ui/BottomNav";
import { PairScreen } from "./ui/PairScreen";
import { AccessScreen } from "./ui/AccessScreen";
import { ReceiptScreen } from "./ui/ReceiptScreen";
import { SecretsScreen } from "./ui/SecretsScreen";
import { StatusScreen } from "./ui/StatusScreen";

const EXPIRY: [string, number | "once"][] = [["Once", "once"], ["5 min", 5], ["15 min", 15], ["1 h", 60]];
const SENSITIVE = /(bank|paypal|login|accounts\.google|mail\.google|billing)/i;

type Tab = { id: number; title: string; url: string; host: string; fav?: string };
const handles = new Map<string, string>(); // secret values live in memory only

function hostOf(u: string) { try { return new URL(u).host; } catch { return ""; } }

export function App() {
  const [paired, setPaired] = useState(false);
  const [pairing, setPairing] = useState("");
  const [err, setErr] = useState("");
  const [nano, setNano] = useState<{ state: NanoState; quota?: number }>({ state: "unavailable" });
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState("");
  const [expiry, setExpiry] = useState<number | "once">(15);
  const [custom, setCustom] = useState("");
  const [maxReads, setMaxReads] = useState(3);
  const [purpose, setPurpose] = useState("");
  const [bundles, setBundles] = useState<AccessBundle[]>([]);
  const [receipts, setReceipts] = useState<{ code: string; sites: SiteResult[]; merged?: string; at: number; pii?: [string, string][] }[]>([]);
  const [live, setLive] = useState<string>("");
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState("");
  const [readTabIds, setReadTabIds] = useState<number[]>([]);
  const counter = useRef(1);
  const bundlesRef = useRef<AccessBundle[]>([]);
  bundlesRef.current = bundles;
  const [activeTab, setActiveTab] = useState<NavTab>("access");

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const refresh = async () => {
      const all = await chrome.tabs.query({});
      setTabs(all.filter((t) => t.id != null && /^https?:/.test(t.url ?? "")).map((t) => ({
        id: t.id!, title: t.title ?? "", url: t.url!, host: hostOf(t.url!), fav: t.favIconUrl })));
    };
    refresh();
    chrome.tabs.onUpdated.addListener(refresh); chrome.tabs.onRemoved.addListener(refresh); chrome.tabs.onCreated.addListener(refresh);
    return () => { chrome.tabs.onUpdated.removeListener(refresh); chrome.tabs.onRemoved.removeListener(refresh); chrome.tabs.onCreated.removeListener(refresh); };
  }, []);
  useEffect(() => { probeNano().then(setNano).catch(() => setNano({ state: "unavailable" })); }, []);
  useEffect(() => { if (paired) bridge.send({ type: "status", nanoReady: nano.state === "ready" }); }, [paired, nano.state]);
  const [warm, setWarm] = useState("");
  useEffect(() => {
    if (!paired || nano.state !== "ready") return;
    setWarm("warming…");
    warmUpNano().then((ms) => setWarm(`warm (${(ms / 1000).toFixed(1)}s)`)).catch((e) => setWarm(`warm-up failed: ${e?.message ?? e}`));
  }, [paired, nano.state]);

  bridge.onRequest = async (req) => {
    console.log("[bauth] capture_request", req.code);
    const b = bundlesRef.current.find((x) => x.code.toLowerCase() === req.code.toLowerCase());
    setLive(`Reading ${b?.tabs.length ?? 0} tab(s) for ${req.code}…`);
    let result: CaptureResult;
    let piiVals = new Map<string, string>(); // placeholder -> real value, memory only, shown only in this panel
    try {
      if (!b) throw new Error("UNKNOWN_CODE");
      result = await runBundle(b, req.purpose || b.purpose || "", {
        nano: nanoEngine,
        inputQuota: nano.quota ?? 9000, maxChars: 12000,
        capture: captureTab,
        log: (m) => { console.log("[bauth]", m); setLive(`${req.code}: ${m}`); },
        stash: (h) => h.forEach((v, k) => handles.set(k, v)),
        piiMode: bridge.policy?.values.pii_mode ?? "tokenize",
        stashPii: (m) => { piiVals = new Map(m); },
        recipes: {
          lookup: (tab, cap) => lookupRecipe(tab, cap, bridge.policy?.values ?? null),
          markStale,
          spotcheckRate: bridge.policy?.values.spotcheck_rate ?? 0.05,
        },
      });
      const used = { ...b, readsUsed: b.readsUsed + 1 };
      setBundles((bs) => bs.map((x) => (x.code === b.code ? used : x)));
      setReceipts((r) => [{ code: b.code, sites: result.sites, merged: result.merged, at: Date.now(), pii: [...piiVals] }, ...r]);
      setReadTabIds(b.tabs.map((t) => t.tabId));
    } catch (e: any) {
      result = { code: req.code, sites: [], error: e?.code === "NANO_UNAVAILABLE" || /Nano/.test(String(e?.message)) ? `NANO_UNAVAILABLE: ${e.message}` : String(e?.message ?? e) };
    }
    bridge.send({ type: "capture_result", id: req.id, result });
    setLive("");
  };

  async function pair() {
    setErr("");
    try { await bridge.connect(pairing.trim()); setPaired(true); }
    catch (e: any) { setErr(e.message); setPaired(false); }
  }
  bridge.onState = (s) => { if (s === "disconnected") setPaired(false); };

  async function create() {
    const chosen = tabs.filter((t) => sel.has(t.id));
    if (!chosen.length) return;
    await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
    const mins = expiry === "once" ? 60 : custom && expiry === -1 ? Number(custom) : (expiry as number);
    const code = `a#${counter.current++}`;
    const b: AccessBundle = {
      code, tabs: chosen.map((t) => ({ tabId: t.id, url: t.url, title: rescan(t.title), host: t.host })),
      createdAt: Date.now(), expiresAt: Date.now() + mins * 60_000,
      mode: expiry === "once" ? "once" : "timed", maxReads: expiry === "once" ? 1 : maxReads, readsUsed: 0,
      purpose: purpose || undefined, revoked: false,
    };
    setBundles((bs) => [b, ...bs]);
    bridge.send({ type: "bundle_upsert", bundle: b });
    setSel(new Set());
  }
  // keep server mirror in sync when reads change
  useEffect(() => { bundles.forEach((b) => bridge.send({ type: "bundle_upsert", bundle: b })); }, [bundles, paired]);

  function revoke(code: string) {
    setBundles((bs) => bs.map((b) => (b.code === code ? { ...b, revoked: true } : b)));
    bridge.send({ type: "bundle_revoke", code });
  }
  async function copy(text: string) {
    await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(""), 1200);
  }
  async function toEnv(handle: string) {
    const dir = prompt("Project directory to write .env.local into:");
    const v = handles.get(handle);
    if (dir && v) bridge.send({ type: "secret_handoff", handle, value: v, projectDir: dir });
  }

  return (
    <div className="app-shell">
      <Header paired={paired} />

      {live && <div className="toast">{live}</div>}

      <div className="screen-content">
        {!paired ? (
          <PairScreen
            pairing={pairing}
            err={err}
            onPairingChange={setPairing}
            onPair={pair}
            onCopy={copy}
            copied={copied}
          />
        ) : (
          <>
            {activeTab === "access" && (
              <AccessScreen
                tabs={tabs}
                sel={sel}
                filter={filter}
                expiry={expiry}
                custom={custom}
                maxReads={maxReads}
                purpose={purpose}
                paired={paired}
                bundles={bundles}
                now={now}
                copied={copied}
                onSelChange={setSel}
                onFilterChange={setFilter}
                onExpiryChange={setExpiry}
                onCustomChange={setCustom}
                onMaxReadsChange={setMaxReads}
                onPurposeChange={setPurpose}
                onCreate={create}
                onCopy={copy}
                onRevoke={revoke}
              />
            )}
            {activeTab === "receipt" && (
              <ReceiptScreen
                receipts={receipts}
                handles={handles}
                onToEnv={toEnv}
              />
            )}
            {activeTab === "secrets" && (
              <SecretsScreen
                handles={handles}
                receipts={receipts}
                onToEnv={toEnv}
              />
            )}
            {activeTab === "status" && (
              <>
                <StatusScreen paired={paired} nano={nano} warm={warm} />
                <CloudRecipes tabs={tabs} paired={paired} readTabIds={readTabIds} />
              </>
            )}
          </>
        )}
      </div>
      <div className="wave-deco" aria-hidden="true" />
      {paired && <BottomNav active={activeTab} onChange={setActiveTab} />}
    </div>
  );
}
