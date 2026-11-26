import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AccessBundle, CaptureResult, SiteResult } from "@bauth/shared";
import { runBundle, rescan } from "@bauth/pipeline";
import { bridge } from "./bridge";
import { CloudRecipes } from "./CloudRecipes";
import { captureTab } from "./capture";
import { lookupRecipe, markStale } from "./recipe-lookup";
import { nanoEngine, probeNano, warmUpNano, type NanoState } from "./ai";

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

  const shown = useMemo(() => tabs.filter((t) => (t.title + t.host).toLowerCase().includes(filter.toLowerCase())), [tabs, filter]);
  const active = bundles.filter((b) => !b.revoked && b.expiresAt > now && b.readsUsed < b.maxReads);
  const nanoLabel = { ready: "Nano ready", downloadable: "Nano needs download", downloading: "Nano downloading", unavailable: "Nano unavailable" }[nano.state];

  return (
    <div className="app">
      <header>
        <b>B-Auth</b>
        <span className={`chip ${paired ? "ok" : "warn"}`}>{paired ? "Paired" : "Not paired"}</span>
        <span className={`chip ${nano.state === "ready" ? "ok" : "warn"}`}>{nanoLabel}{warm ? ` · ${warm}` : ""}</span>
      </header>

      {!paired && (
        <section className="card">
          <h3>Pair with local server</h3>
          <p className="muted">Start the MCP server (OpenCode does this), then enter the 6-digit code it prints to stderr.</p>
          <input inputMode="numeric" maxLength={6} placeholder="000000" value={pairing} onChange={(e) => setPairing(e.target.value)} className="otp" />
          <button className="primary" onClick={pair} disabled={pairing.length !== 6}>Pair</button>
          {err && <p className="err">{err}</p>}
        </section>
      )}

      {live && <div className="toast">{live}</div>}

      <section className="card">
        <h3>Tabs <span className="pill">{sel.size} selected</span></h3>
        <input placeholder="Search tabs" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="link" onClick={() => setSel(new Set(shown.map((t) => t.id)))}>Select all</button>
        <ul className="tabs">
          {shown.map((t) => (
            <li key={t.id}>
              <label>
                <input type="checkbox" checked={sel.has(t.id)} onChange={() => setSel((s) => { const n = new Set(s); n.has(t.id) ? n.delete(t.id) : n.add(t.id); return n; })} />
                {t.fav ? <img src={t.fav} width={16} height={16} alt="" /> : <span className="fav" />}
                <span className="tt"><span className="title">{t.title || t.host}</span><span className="muted">{t.host}</span></span>
                {SENSITIVE.test(t.url) && <span className="chip warn" title="Looks sensitive">!</span>}
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h3>Access</h3>
        <div className="seg">
          {EXPIRY.map(([l, v]) => <button key={l} className={expiry === v ? "on" : ""} onClick={() => setExpiry(v)}>{l}</button>)}
          <button className={expiry === -1 ? "on" : ""} onClick={() => setExpiry(-1)}>Custom</button>
        </div>
        {expiry === -1 && <input type="number" min={1} placeholder="minutes" value={custom} onChange={(e) => setCustom(e.target.value)} />}
        <label className="row">Read cap
          <span><button onClick={() => setMaxReads(Math.max(1, maxReads - 1))}>−</button> {expiry === "once" ? 1 : maxReads} <button onClick={() => setMaxReads(maxReads + 1)}>+</button></span>
        </label>
        <input placeholder="Purpose (optional)" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        <button className="primary" disabled={!sel.size || !paired} onClick={create}>Create access code</button>
      </section>

      {active.map((b) => (
        <section className="card code" key={b.code}>
          <div className="big">{b.code}</div>
          <div className="muted">{b.tabs.map((t) => t.host).join(", ")}</div>
          <div className="muted">{Math.max(0, Math.round((b.expiresAt - now) / 1000))}s left · {b.maxReads - b.readsUsed} reads left</div>
          <div className="row">
            <button onClick={() => copy(b.code)}>{copied === b.code ? "Copied" : "Copy code"}</button>
            <button onClick={() => copy(`/bauth ${b.code}`)}>{copied === `/bauth ${b.code}` ? "Copied" : `Copy /bauth ${b.code}`}</button>
            <button className="danger" onClick={() => confirm(`Revoke ${b.code}?`) && revoke(b.code)}>Revoke</button>
          </div>
        </section>
      ))}

      <CloudRecipes tabs={tabs} paired={paired} readTabIds={readTabIds} nanoReady={nano.state === "ready"} />

      {receipts.map((r) => (
        <section className="card" key={r.at}>
          <h3>Receipt {r.code}</h3>
          {r.sites.map((s) => (
            <details key={s.host}>
              <summary>{s.host} — shared {s.receipt.shared} · redacted {s.receipt.redacted} · withheld {s.receipt.withheld}</summary>
              <div>{s.receipt.steps.map((x, i) => <span key={i} className="chip">{x.step}: {x.engine}</span>)}</div>
              {s.receipt.notes.map((n, i) => <p key={i} className="muted">{n}</p>)}
              {[...handles.keys()].filter((h) => s.markdown.includes(`{{secret:${h}}}`)).map((h) => (
                <button key={h} onClick={() => toEnv(h)}>Write {h} to .env.local</button>
              ))}
            </details>
          ))}
          {!!r.pii?.length && (
            <details>
              <summary>{r.pii.length} personal value(s) the agent saw only as placeholders (shown here only)</summary>
              <ul className="rules">{r.pii.map(([k, v]) => <li key={k}><code>{`{{pii:${k}}}`}</code> = {v}</li>)}</ul>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}
