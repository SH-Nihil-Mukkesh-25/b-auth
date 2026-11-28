import React, { useState } from "react";
import { Globe, CheckCircle, ChevronDown, Download, Shield, Eye } from "lucide-react";
import type { SiteResult } from "@bauth/shared";

interface Receipt {
  code: string;
  sites: SiteResult[];
  merged?: string;
  at: number;
  pii?: [string, string][];
}

interface Props {
  receipts: Receipt[];
  handles: Map<string, string>;
  onToEnv: (handle: string) => void;
}

function Accordion({ title, count, icon, children, defaultOpen }: {
  title: string; count?: number; icon?: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  return (
    <div className="accordion">
      <button
        className="accordion-trigger"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {icon}
        <span>{title}</span>
        {count != null && <span className="accordion-count">({count})</span>}
        <ChevronDown size={16} className="acc-chevron" />
      </button>
      {open && <div className="accordion-body">{children}</div>}
    </div>
  );
}

export function ReceiptScreen({ receipts, handles, onToEnv }: Props) {
  if (!receipts.length) {
    return (
      <div style={{ textAlign: "center", padding: "40px 16px", color: "var(--fg-muted)" }}>
        <FileTextPlaceholder />
        <p style={{ marginTop: 12, fontSize: 14 }}>No receipts yet</p>
        <p style={{ fontSize: 12 }}>Receipts appear after an agent reads your shared tabs.</p>
      </div>
    );
  }

  return (
    <>
      {receipts.map((r) => {
        const totalShared = r.sites.reduce((s, x) => s + x.receipt.shared, 0);
        const totalRedacted = r.sites.reduce((s, x) => s + x.receipt.redacted, 0);
        const secretCount = r.sites.reduce((s, x) => {
          const md = x.markdown;
          return s + [...handles.keys()].filter((h) => md.includes(`{{secret:${h}}}`)).length;
        }, 0);
        const hasErrors = r.sites.some((s) => s.receipt.steps.some((st) => st.step === "error"));

        return (
          <div className="card" key={r.at}>
            {/* Title row */}
            <div className="receipt-title-row">
              <h2 className="page-heading" style={{ fontSize: 18 }}>Read Receipt · {r.code}</h2>
              {!hasErrors && (
                <span className="verified-pill">
                  <CheckCircle size={12} />
                  Verified
                </span>
              )}
            </div>

            {/* Site + date */}
            <div className="receipt-site-row">
              <Globe size={16} />
              <span>{r.sites.map((s) => s.host).join(", ")}</span>
              <span>·</span>
              <span>{new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}, {new Date(r.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
            </div>

            {/* Stat tiles */}
            <div className="stat-tiles">
              <div className="stat-tile">
                <span className="stat-tile-value stat-tile-value--ok">{totalShared}</span>
                <span className="stat-tile-label">Shared</span>
              </div>
              <div className="stat-tile">
                <span className="stat-tile-value stat-tile-value--warn">{totalRedacted}</span>
                <span className="stat-tile-label">Redacted</span>
              </div>
              <div className="stat-tile">
                <span className="stat-tile-value stat-tile-value--brand">{secretCount}</span>
                <span className="stat-tile-label">Secret</span>
              </div>
            </div>

            {/* Activity accordion */}
            {r.sites.map((s) => (
              <Accordion
                key={s.host}
                title="Activity"
                icon={<Shield size={16} />}
                defaultOpen={r.sites.length === 1}
              >
                <ul>
                  {s.receipt.steps.map((st, i) => (
                    <li key={i}>{st.step}: {st.engine}</li>
                  ))}
                </ul>
                {s.receipt.notes.map((n, i) => <p key={i} style={{ margin: 0, color: "var(--fg-muted)" }}>{n}</p>)}
              </Accordion>
            ))}

            {/* Secret Handoff accordion */}
            {(() => {
              const secretHandles = r.sites.flatMap((s) =>
                [...handles.keys()].filter((h) => s.markdown.includes(`{{secret:${h}}}`))
              );
              if (!secretHandles.length) return null;
              return (
                <Accordion title="Secret Handoff" count={secretHandles.length} icon={<Shield size={16} />}>
                  {secretHandles.map((h) => (
                    <div key={h} className="row row--between">
                      <code>{`{{secret:${h}}}`}</code>
                      <button className="btn-outline" style={{ height: 32, fontSize: 11 }} onClick={() => onToEnv(h)}>
                        <Download size={14} />
                        Write to .env.local
                      </button>
                    </div>
                  ))}
                </Accordion>
              );
            })()}

            {/* PII Vault accordion */}
            {!!r.pii?.length && (
              <Accordion title="PII Vault" count={r.pii.length} icon={<Eye size={16} />}>
                <ul>
                  {r.pii.map(([k, v]) => <li key={k}><code>{`{{pii:${k}}}`}</code> = {v}</li>)}
                </ul>
              </Accordion>
            )}

            {/* Export button */}
            <button className="btn-outline" style={{ width: "100%" }}>
              <Download size={16} />
              Export to .env.local
            </button>
          </div>
        );
      })}
    </>
  );
}

function FileTextPlaceholder() {
  return (
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--fg-muted)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
      <polyline points="10 9 9 9 8 9" />
    </svg>
  );
}
