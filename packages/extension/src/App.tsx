import React, { useEffect, useState, useSyncExternalStore } from "react";
import { bridge } from "./bridge";
import { nanoEngine, probeNano, warmUpNano, type NanoState } from "./ai";
import * as S from "./sessions";
import * as store from "./recipes";

const EXPIRY: [string, number][] = [["5 min", 5], ["15 min", 15], ["1 h", 60], ["4 h", 240]];
type Tab = { id: number; title: string; url: string; host: string; fav?: string };

function hostOf(u: string) { try { return new URL(u).host; } catch { return ""; } }
/** Same layout -> same colour, so a page you come back to is recognisable at a glance. */
const layoutColor = (fp: string) => `hsl(${parseInt(fp.slice(0, 4), 16) % 360} 65% 45%)`;
const ago = (t: number, now: number) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`; };
const left = (t: number, now: number) => { const s = Math.max(0, Math.round((t - now) / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const STATUS: Record<S.VisitStatus, [string, string]> = { queued: ["◌", "queued"], processing: ["◐", "processing on-device"], done: ["●", "ready"], error: ["✕", "failed"] };
const RECIPE_LABEL: Record<S.RecipeStatus["state"], string> = {
  off: "recipes off", ask: "layout not sent", queued: "recipe queued", sending: "building recipe…", waiting: "recipe waiting",
  ready: "recipe ready", applied: "recipe applied", stale: "recipe stale", blocked: "not sent (blocked)", failed: "recipe failed",
};

export function App() {
  useSyncExternalStore(S.subscribe, S.getVersion);
  const [paired, setPaired] = useState(false);
  const [pairing, setPairing] = useState("");
  const [err, setErr] = useState("");
  const [nano, setNano] = useState<{ state: NanoState; quota?: number }>({ state: "unavailable" });
  const [warm, setWarm] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTab, setActiveTab] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  const [live, setLive] = useState("");
  const [egress, setEgress] = useState<store.Egress[]>([]);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const refresh = async () => {
      const all = await chrome.tabs.query({});
      setTabs(all.filter((t) => t.id != null && /^https?:/.test(t.url ?? "")).map((t) => ({ id: t.id!, title: t.title ?? "", url: t.url!, host: hostOf(t.url!), fav: t.favIconUrl })));
      const [a] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      setActiveTab(a?.id ?? null);
    };
    refresh();
    const evs = [chrome.tabs.onUpdated, chrome.tabs.onRemoved, chrome.tabs.onCreated, chrome.tabs.onActivated] as chrome.events.Event<any>[];
    evs.forEach((e) => e.addListener(refresh));
    return () => evs.forEach((e) => e.removeListener(refresh));
  }, []);
  useEffect(() => { probeNano().then(setNano).catch(() => setNano({ state: "unavailable" })); }, []);
  useEffect(() => {
    S.wireTabEvents();
    S.configure({ nano: nanoEngine, quota: () => nano.quota ?? 9000, log: (m) => { console.log("[bauth]", m); setLive(m); } });
  }, [nano.quota]);
  useEffect(() => { if (paired) bridge.send({ type: "status", nanoReady: nano.state === "ready" }); }, [paired, nano.state]);
  useEffect(() => {
    if (!paired || nano.state !== "ready") return;
    setWarm("warming…");
    warmUpNano().then((ms) => setWarm(`warm (${(ms / 1000).toFixed(1)}s)`)).catch((e) => setWarm(`warm-up failed: ${e?.message ?? e}`));
  }, [paired, nano.state]);
  useEffect(() => { store.load().then((s) => setEgress(s.egress ?? [])); }, [S.getVersion()]);
  // Progress messages are transient: the page rows carry the lasting status.
  useEffect(() => { if (!live) return; const t = setTimeout(() => setLive(""), 4000); return () => clearTimeout(t); }, [live]);

  bridge.onRequest = async (req) => {
    setLive(`${req.code}: agent is reading…`);
    let result;
    try { result = await S.answerRead(req.code, req.purpose || ""); }
    catch (e: any) { result = { code: req.code, sites: [], error: String(e?.message ?? e) }; }
    bridge.send({ type: "capture_result", id: req.id, result });
    setLive("");
  };
  bridge.onState = (s) => { if (s === "disconnected") setPaired(false); };

  async function pair() {
    setErr("");
    try { await bridge.connect(pairing.trim()); setPaired(true); }
    catch (e: any) { setErr(e.message); setPaired(false); }
  }
  async function copy(text: string) { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(""), 1200); }
  function toEnv(code: string, handle: string) {
    const dir = prompt("Project directory to write .env.local into:");
    const v = S.handleValue(code, handle);
    if (dir && v) bridge.send({ type: "secret_handoff", handle, value: v, projectDir: dir });
  }

  const sessions = S.active(now);
  const sharedTabIds = new Set(sessions.map((s) => s.tab.tabId));
  const shown = tabs
    .filter((t) => !sharedTabIds.has(t.id) && (t.title + t.host).toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => Number(b.id === activeTab) - Number(a.id === activeTab));
  const nanoLabel = { ready: "Nano ready", downloadable: "Nano needs download", downloading: "Nano downloading", unavailable: "Nano unavailable" }[nano.state];
  const p = bridge.policy;

  return (
    <div className="app">
      <header>
        <b>B-Auth</b>
        <span className={`chip ${paired ? "ok" : "warn"}`}>{paired ? "Paired" : "Not paired"}</span>
        <span className={`chip ${nano.state === "ready" ? "ok" : "warn"}`}>{nanoLabel}{warm ? ` · ${warm}` : ""}</span>
      </header>

      {!paired && (
        <section className="card">
          <h3>Pair with the local server</h3>
          <p className="muted">Start the B-Auth server, then enter the 6-digit code it shows (also in mcp-server/PAIRING_CODE.txt).</p>
          <input inputMode="numeric" maxLength={6} placeholder="000000" value={pairing} onChange={(e) => setPairing(e.target.value)} className="otp" />
          <button className="primary" onClick={pair} disabled={pairing.length !== 6}>Pair</button>
          {err && <p className="err">{err}</p>}
        </section>
      )}

      {live && <div className="toast">{live}</div>}

      {sessions.map((s) => {
        const cur = s.visits.find((v) => v.key === s.currentKey);
        return (
          <section className="card code" key={s.code}>
            <div className="row">
              <div className="big">{s.code}</div>
              <div className="col-right">
                <span className="muted">{left(s.expiresAt, now)} left</span>
                <button onClick={() => S.extend(s.code, 15)}>+15 min</button>
              </div>
            </div>
            <div className="muted title">{s.closed ? "Tab closed · " : ""}{s.tab.host} · {s.tab.title}</div>
            <div className="row">
              <button className="primary" onClick={() => copy(`/bauth ${s.code} `)}>{copied === `/bauth ${s.code} ` ? "Copied" : `Copy /bauth ${s.code}`}</button>
              <span className="muted">{s.reads ? `read ${s.reads}×` : "not read yet"}</span>
              <button className="danger" onClick={() => confirm(`Stop sharing ${s.code}?`) && S.revoke(s.code)}>Stop</button>
            </div>
            <div className="muted">
              {cur ? (cur.status === "done" ? "✓ The page you are on is ready for the agent." : cur.status === "error" ? "✕ The current page failed; see below." : "The page you are on is being processed on-device…")
                : "Capturing the current page…"} Browse normally: every page or view you open in this tab is added below.
            </div>
            <ul className="pages">
              {[...s.visits].sort((a, b) => b.lastSeen - a.lastSeen).map((v) => {
                const isOpen = open === `${s.code}|${v.key}`;
                const [icon, label] = STATUS[v.status];
                return (
                  <li key={v.key} className={`page ${v.key === s.currentKey ? "current" : ""} ${v.status}`}>
                    <button className="page-head" onClick={() => setOpen(isOpen ? null : `${s.code}|${v.key}`)} aria-expanded={isOpen}>
                      <span className={`st ${v.status}`} title={label}>{icon}</span>
                      <span className="tt">
                        <span className="title">{v.title || v.path}</span>
                        <span className="muted">{v.path} · {ago(v.lastSeen, now)}{v.count > 1 ? ` · visited ${v.count}×` : ""}</span>
                      </span>
                      <span className="layout" style={{ borderColor: layoutColor(v.fingerprint), color: layoutColor(v.fingerprint) }} title={`layout fingerprint ${v.fingerprint}`}>{v.fingerprint.slice(0, 6)}</span>
                    </button>
                    <div className="row sub">
                      <span className={`chip ${v.recipe.state === "applied" || v.recipe.state === "ready" ? "ok" : v.recipe.state === "failed" || v.recipe.state === "blocked" ? "warn" : ""}`} title={v.recipe.note}>
                        {RECIPE_LABEL[v.recipe.state]}{v.recipe.state === "waiting" && v.recipe.until ? ` · retry in ${Math.max(0, Math.round((v.recipe.until - now) / 1000))}s` : ""}
                      </span>
                      {v.key === s.currentKey && <span className="chip ok">current</span>}
                    </div>
                    {isOpen && (
                      <div className="detail">
                        {v.error && <p className="err">{v.error}</p>}
                        {v.recipe.note && <p className="muted">{v.recipe.note}</p>}
                        <div className="row">
                          <button onClick={() => S.reread(s.code, v.key)}>Process again</button>
                          {(v.recipe.state === "ask" || v.recipe.state === "failed" || v.recipe.state === "stale") && v.verified && (
                            <button onClick={() => S.sendLayout(s.code, v.key)}>Send layout to Gemini</button>
                          )}
                        </div>
                        <details open>
                          <summary>What the agent gets</summary>
                          {v.site ? (
                            <>
                              <p className="muted">shared {v.site.receipt.shared} · redacted {v.site.receipt.redacted} · withheld {v.site.receipt.withheld}</p>
                              {v.site.receipt.notes.map((n, i) => <p key={i} className="muted">{n}</p>)}
                              <pre className="payload">{v.site.markdown || "(nothing shared)"}</pre>
                              {[...s.handles.keys()].filter((h) => v.site!.markdown.includes(`{{secret:${h}}}`)).map((h) => (
                                <button key={h} onClick={() => toEnv(s.code, h)}>Write {h} to .env.local</button>
                              ))}
                            </>
                          ) : <p className="muted">Not processed yet.</p>}
                        </details>
                        <details>
                          <summary>What Gemini gets (layout only · {v.verified ? "passed the guard" : `blocked: ${v.guardReason}`})</summary>
                          <p className="muted">{v.vocab.phrases} label(s) and {v.vocab.classes} class name(s) confirmed in {v.vocab.files} public app file(s); everything else is a placeholder or a value type. Fingerprint {v.fingerprint.slice(0, 16)}.</p>
                          <pre className="payload">{v.view}</pre>
                        </details>
                        {v.recipe.rules && (
                          <details>
                            <summary>Recipe rules ({v.recipe.rules.length})</summary>
                            <ul className="rules">
                              {v.recipe.rules.map((r, i) => <li key={i}><code>{Object.entries(r.match).filter(([, x]) => x).map(([k, x]) => `${k}=${x}`).join(" ")}</code> → <b>{r.action}</b>{r.kind ? ` (${r.kind})` : ""}</li>)}
                            </ul>
                          </details>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {S.placeholders(s.code).length > 0 && (
              <details>
                <summary>{S.placeholders(s.code).length} personal value(s) the agent sees only as placeholders (shown here only)</summary>
                <ul className="rules">{S.placeholders(s.code).map(([k, v]) => <li key={k}><code>{`{{pii:${k}}}`}</code> = {v}</li>)}</ul>
              </details>
            )}
          </section>
        );
      })}

      <section className="card">
        <h3>Share a tab with your agent</h3>
        <p className="muted">One code per tab, for the time you choose. Pages are processed on this device as you browse; the agent gets every page you visited in that tab.</p>
        <div className="seg">
          {EXPIRY.map(([l, m]) => <button key={l} className={minutes === m ? "on" : ""} onClick={() => setMinutes(m)}>{l}</button>)}
        </div>
        <input placeholder="Search tabs" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="tabs">
          {shown.map((t) => (
            <li key={t.id} className={t.id === activeTab ? "active-tab" : ""}>
              {t.fav ? <img src={t.fav} width={16} height={16} alt="" /> : <span className="fav" />}
              <span className="tt"><span className="title">{t.title || t.host}</span><span className="muted">{t.id === activeTab ? "this tab · " : ""}{t.host}</span></span>
              <button className="primary" disabled={!paired || nano.state !== "ready"} onClick={() => S.share(t, minutes)}
                aria-label={`Share ${t.title || t.host}`} title={!paired ? "Pair first" : nano.state !== "ready" ? "Gemini Nano is needed" : ""}>Share</button>
            </li>
          ))}
          {!shown.length && <li className="muted">No other tabs to share.</li>}
        </ul>
      </section>

      <details className="card">
        <summary>Cloud activity ({egress.length}) · policy: {p ? `${p.values.allow_cloud_recipes} (${p.source})` : "not paired"}</summary>
        <p className="muted">Only page layouts (no values) are sent to Gemini, to build recipes. Every send is listed here.</p>
        <ul className="rules">
          {egress.slice(0, 30).map((e, i) => (
            <li key={i}>{new Date(e.at).toLocaleTimeString()} · {e.host}{e.path} · {e.bytes} B · {e.hash.slice(0, 8)} · {e.model} · {e.ok ? "ok" : "failed"} {e.note}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
