import React from "react";
import { FileText, ChevronDown, RefreshCw, CloudUpload, Cpu, Cloud, Code } from "lucide-react";
import type { SessionView } from "../sessions";
import { RECIPE_LABEL, ago, layoutColor } from "./AccessScreen";

interface Props {
  sessions: SessionView[];
  now: number;
  open: string | null;
  onOpen: (id: string | null) => void;
  onReread: (code: string, key: string) => void;
  onSendLayout: (code: string, key: string) => void;
}

/** Badge showing what engine processed a page. */
function InferenceBadge({ steps }: { steps?: { step: string; engine: "On-device" | "Cloud" | "Code" }[] }) {
  if (!steps || !steps.length) return null;
  const engines = new Set(steps.map((s) => s.engine));
  if (engines.has("Cloud")) {
    return <span className="badge badge--cloud" title="At least one step used cloud inference"><Cloud size={12} /> Cloud (Gemini)</span>;
  }
  if (engines.has("On-device")) {
    return <span className="badge badge--nano" title="All AI steps ran on-device"><Cpu size={12} /> On-device (Gemini Nano)</span>;
  }
  return <span className="badge badge--code" title="Processed by code only"><Code size={12} /> Code only</span>;
}

/** Per page: what the agent gets (cleaned text + receipt), what Gemini gets (layout only), and the recipe. */
export function ReceiptScreen({ sessions, now, open, onOpen, onReread, onSendLayout }: Props) {
  const pages = sessions.flatMap((s) => s.visits.map((v) => ({ s, v })));
  if (!pages.length) {
    return (
      <div className="empty-state">
        <FileText size={28} />
        <p className="empty-state-title">No pages yet</p>
        <p className="empty-state-sub">Share a tab and browse; each page you open shows up here with exactly what your agent receives.</p>
      </div>
    );
  }
  return (
    <>
      <div className="section-header">
        <FileText size={20} />
        <h2 className="page-heading">Pages and receipts</h2>
      </div>
      {sessions.map((s) => (
        <div className="card" key={s.code}>
          <div className="receipt-title-row">
            <span className="receipt-session-code"><span className="section-title-lg">{s.code}</span>{(s.revoked || s.expiresAt <= now) && <span className="session-state-tag">{s.revoked ? "Stopped" : "Expired"}</span>}</span>
            <span className="section-count">{s.tab.host} · {s.visits.length} page(s)</span>
          </div>
          {[...s.visits].sort((a, b) => b.lastSeen - a.lastSeen).map((v) => {
            const stopped = s.revoked || s.expiresAt <= now;
            const id = `${s.code}|${v.key}`;
            const isOpen = open === id;
            const r = v.site?.receipt;
            return (
              <div className="accordion" key={v.key}>
                <button className="accordion-trigger" aria-expanded={isOpen} onClick={() => onOpen(isOpen ? null : id)}>
                  <span className="layout-chip" style={{ color: layoutColor(v.fingerprint), borderColor: layoutColor(v.fingerprint) }}>{v.fingerprint.slice(0, 6)}</span>
                  <span className="receipt-site-row">
                    <span className="pathway-title">{v.title || v.path}</span>
                    <span className="pathway-sub">{v.path} · {ago(v.lastSeen, now)}</span>
                  </span>
                  <ChevronDown size={16} className="acc-chevron" />
                </button>
                {isOpen && (
                  <div className="accordion-body">
                    {r && (
                      <>
                        <div style={{ marginBottom: "8px" }}>
                          <InferenceBadge steps={r.steps} />
                        </div>
                        <div className="stat-tiles">
                          <div className="stat-tile"><span className="stat-tile-value stat-tile-value--ok">{r.shared}</span><span className="stat-tile-label">Shared</span></div>
                          <div className="stat-tile"><span className="stat-tile-value stat-tile-value--brand">{r.redacted}</span><span className="stat-tile-label">Protected</span></div>
                          <div className="stat-tile"><span className="stat-tile-value stat-tile-value--warn">{r.withheld}</span><span className="stat-tile-label">Withheld</span></div>
                        </div>
                        {r.steps && r.steps.length > 0 && (
                          <details style={{ marginTop: "6px" }}>
                            <summary>Processing steps ({r.steps.length})</summary>
                            <ul className="rules">
                              {r.steps.map((st, i) => (
                                <li key={i}><code>{st.step}</code> → <b>{st.engine}</b></li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </>
                    )}
                    {v.error && <p className="err">{v.error}</p>}
                    <p className="page-subtext">{RECIPE_LABEL[v.recipe.state]}{v.recipe.note ? `: ${v.recipe.note}` : ""}</p>
                    {r?.notes.map((n, i) => <p key={i} className="page-subtext">{n}</p>)}
                    <div className="row row--wrap">
                      <button className="btn-outline" onClick={() => onReread(s.code, v.key)} disabled={!v.canReprocess} title={stopped ? "This session has stopped" : v.canReprocess ? "" : "Open the page again to process it"}><RefreshCw size={14} />Process again</button>
                      {(v.recipe.state === "ask" || v.recipe.state === "failed" || v.recipe.state === "stale") && v.verified && (
                        <button className="btn-outline" onClick={() => onSendLayout(s.code, v.key)} disabled={stopped} title={stopped ? "This session has stopped" : ""}><CloudUpload size={14} />Send layout to Gemini</button>
                      )}
                    </div>
                    <details open>
                      <summary>What the agent gets</summary>
                      <pre className="payload">{v.site ? v.site.markdown || "(nothing shared)" : "Not processed yet."}</pre>
                    </details>
                    <details>
                      <summary>What Gemini gets ({v.verified ? "layout only, passed the guard" : `blocked: ${v.guardReason}`})</summary>
                      <p className="page-subtext">{v.vocab.phrases} label(s) and {v.vocab.classes} class name(s) confirmed in {v.vocab.files} public app file(s); everything else is a placeholder or a value type.</p>
                      <pre className="payload">{v.view}</pre>
                    </details>
                    {v.recipe.rules && (
                      <details>
                        <summary>Recipe rules ({v.recipe.rules.length})</summary>
                        <ul className="rules">
                          {v.recipe.rules.map((x, i) => <li key={i}><code>{Object.entries(x.match).filter(([, y]) => y).map(([k, y]) => `${k}=${y}`).join(" ")}</code> → <b>{x.action}</b>{x.kind ? ` (${x.kind})` : ""}</li>)}
                        </ul>
                      </details>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}
