import React, { useEffect, useState, useSyncExternalStore } from "react";
import * as P from "./panel-client";
import type { RecipeStatus, VisitStatus } from "./sessions";

const EXPIRY: [string, number][] = [["5 min", 5], ["15 min", 15], ["1 h", 60], ["4 h", 240]];
type Tab = { id: number; title: string; url: string; host: string; fav?: string };

function hostOf(u: string) { try { return new URL(u).host; } catch { return ""; } }
/** Same layout -> same colour, so a page you come back to is recognisable at a glance. */
const layoutColor = (fp: string) => `hsl(${parseInt(fp.slice(0, 4), 16) % 360} 65% 45%)`;
const ago = (t: number, now: number) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`; };
const left = (t: number, now: number) => { const s = Math.max(0, Math.round((t - now) / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const STATUS: Record<VisitStatus, [string, string]> = { queued: ["◌", "queued"], processing: ["◐", "processing on-device"], done: ["●", "ready"], error: ["✕", "failed"] };
const RECIPE_LABEL: Record<RecipeStatus["state"], string> = {
  off: "recipes off", ask: "layout not sent", queued: "recipe queued", sending: "building recipe…", waiting: "recipe waiting",
  ready: "recipe ready", applied: "recipe applied", stale: "recipe stale", blocked: "not sent (blocked)", failed: "recipe failed",
};

export function App() {
  const st = useSyncExternalStore(P.subscribe, P.getState);
  const [pairing, setPairing] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTab, setActiveTab] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState("");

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

  async function copy(text: string) { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(""), 1200); }
  function toEnv(code: string, handle: string) {
    const dir = prompt("Project directory to write .env.local into:");
    if (dir) P.toEnv(code, handle, dir);
  }

  if (!st) return <div className="app"><p className="muted">Starting B-Auth…</p></div>;
  const { status, sessions, policy: p, egress } = st;
  const paired = status.paired;
  const nanoReady = status.nano.state === "ready";
  const sharedTabIds = new Set(sessions.map((s) => s.tab.tabId));
  const shown = tabs
    .filter((t) => !sharedTabIds.has(t.id) && (t.title + t.host).toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => Number(b.id === activeTab) - Number(a.id === activeTab));
  const nanoLabel = { ready: "Nano ready", downloadable: "Nano needs download", downloading: "Nano downloading", unavailable: "Nano unavailable" }[status.nano.state];

  return (
    <div className="app">
      <header>
        <b>B-Auth</b>
        <span className={`chip ${paired ? "ok" : "warn"}`}>{paired ? "Paired" : status.pairingSaved ? "Reconnecting…" : "Not paired"}</span>
        <span className={`chip ${nanoReady ? "ok" : "warn"}`}>{nanoLabel}{status.warm ? ` · ${status.warm}` : ""}</span>
      </header>

      {!paired && !status.pairingSaved && (
        <section className="card">
          <h3>Pair with the local server</h3>
          <p className="muted">Needed once. Ask your coding agent for the code (it calls <code>bauth_status</code>), or see mcp-server/PAIRING_CODE.txt. After this the extension reconnects by itself, also when your agent restarts the server.</p>
          <input inputMode="numeric" maxLength={6} placeholder="000000" value={pairing} onChange={(e) => setPairing(e.target.value)} className="otp" />
          <button className="primary" onClick={() => P.pair(pairing.trim())} disabled={pairing.length !== 6}>Pair</button>
          {status.pairError && <p className="err">{status.pairError}</p>}
        </section>
      )}

      {status.live && <div className="toast">{status.live}</div>}

      {sessions.map((s) => {
        const cur = s.visits.find((v) => v.key === s.currentKey);
        return (
          <section className="card code" key={s.code}>
            <div className="row">
              <div className="big">{s.code}</div>
              <div className="col-right">
                <span className="muted">{left(s.expiresAt, now)} left</span>
                <button onClick={() => P.extend(s.code, 15)}>+15 min</button>
              </div>
            </div>
            <div className="muted title">{s.closed ? "Tab closed · " : ""}{s.tab.host} · {s.tab.title}</div>
            <div className="row">
              <button className="primary" onClick={() => copy(`/bauth ${s.code} `)}>{copied === `/bauth ${s.code} ` ? "Copied" : `Copy /bauth ${s.code}`}</button>
              <span className="muted">{s.reads ? `read ${s.reads}×` : "not read yet"}</span>
              <button className="danger" onClick={() => confirm(`Stop sharing ${s.code}? The code stops working at once.`) && P.stop(s.code)}>Stop</button>
            </div>
            <div className="muted">
              {cur ? (cur.status === "done" ? "✓ The page you are on is ready for the agent." : cur.status === "error" ? "✕ The current page failed; see below." : "The page you are on is being processed on-device…")
                : "Capturing the current page…"} Keep browsing: every page you open in this tab is added. Closing this panel does not stop sharing.
            </div>
            <ul className="pages">
              {[...s.visits].sort((a, b) => b.lastSeen - a.lastSeen).map((v) => {
                const id = `${s.code}|${v.key}`;
                const isOpen = open === id;
                const [icon, label] = STATUS[v.status];
                return (
                  <li key={v.key} className={`page ${v.key === s.currentKey ? "current" : ""} ${v.status}`}>
                    <div className="page-head">
                      <span className={`st ${v.status}`} title={label} aria-label={label}>{icon}</span>
                      <button className="tt link-row" onClick={() => P.goto(s.code, v.key)} title="Go to this page">
                        <span className="title">{v.title || v.path}</span>
                        <span className="muted">{v.path} · {ago(v.lastSeen, now)}{v.count > 1 ? ` · visited ${v.count}×` : ""}</span>
                      </button>
                      <span className="layout" style={{ borderColor: layoutColor(v.fingerprint), color: layoutColor(v.fingerprint) }} title={`layout fingerprint ${v.fingerprint}`}>{v.fingerprint.slice(0, 6)}</span>
                      <button className="chev" onClick={() => setOpen(isOpen ? null : id)} aria-expanded={isOpen} aria-label={isOpen ? "Hide details" : "Show details"}>{isOpen ? "▾" : "▸"}</button>
                    </div>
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
                          <button onClick={() => P.reread(s.code, v.key)} disabled={!v.canReprocess} title={v.canReprocess ? "" : "Open the page again to process it"}>Process again</button>
                          {(v.recipe.state === "ask" || v.recipe.state === "failed" || v.recipe.state === "stale") && v.verified && (
                            <button onClick={() => P.sendLayout(s.code, v.key)}>Send layout to Gemini</button>
                          )}
                        </div>
                        <details open>
                          <summary>What the agent gets</summary>
                          {v.site ? (
                            <>
                              <p className="muted">shared {v.site.receipt.shared} · redacted {v.site.receipt.redacted} · withheld {v.site.receipt.withheld}</p>
                              {v.site.receipt.notes.map((n, i) => <p key={i} className="muted">{n}</p>)}
                              <pre className="payload">{v.site.markdown || "(nothing shared)"}</pre>
                              {s.handles.filter((h) => v.site!.markdown.includes(`{{secret:${h}}}`)).map((h) => (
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
            {s.placeholders.length > 0 && (
              <details>
                <summary>{s.placeholders.length} personal value(s) the agent sees only as placeholders (shown here only)</summary>
                <ul className="rules">{s.placeholders.map(([k, v]) => <li key={k}><code>{`{{pii:${k}}}`}</code> = {v}</li>)}</ul>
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
              <button className="primary" disabled={!paired || !nanoReady} onClick={() => P.share(t, minutes)}
                aria-label={`Share ${t.title || t.host}`} title={!paired ? "Pair first" : !nanoReady ? "Gemini Nano is needed" : ""}>Share</button>
            </li>
          ))}
          {!shown.length && <li className="muted">No other tabs to share.</li>}
        </ul>
      </section>

      <details className="card">
        <summary>Cloud activity ({egress.length}) · policy: {p ? `${p.values.allow_cloud_recipes} (${p.source})` : "not paired"}</summary>
        <p className="muted">Only page layouts (no values) are sent to Gemini, to build recipes. Page content is never stored in the cloud; Firestore holds layout recipes only. Every send is listed here.</p>
        <ul className="rules">
          {egress.map((e, i) => (
            <li key={i}>{new Date(e.at).toLocaleTimeString()} · {e.host}{e.path} · {e.bytes} B · {e.hash.slice(0, 8)} · {e.model} · {e.ok ? "ok" : "failed"} {e.note}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
