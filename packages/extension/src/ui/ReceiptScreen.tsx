import React, { useState } from "react";
import { Globe, CheckCircle, ChevronDown, Download, KeyRound, User, FileText } from "lucide-react";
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
      <div className="empty-state">
        <FileText size={28} color="#D9BFA9" />
        <p className="empty-state-title">No receipts yet</p>
        <p className="empty-state-sub">Receipts appear after an agent reads your shared tabs.</p>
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
            <div className="receipt-title-row">
              <h2 className="page-heading" style={{ fontSize: 18 }}>Read Receipt · {r.code}</h2>
              {!hasErrors && (
                <span className="verified-pill">
                  <CheckCircle size={12} />
                  Verified
                </span>
              )}
            </div>

            <div className="receipt-site-row">
              <Globe size={16} />
              <span>{r.sites.map((s) => s.host).join(", ")}</span>
              <span>·</span>
              <span>{new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}, {new Date(r.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
            </div>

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

            {r.sites.map((s) => (
              <Accordion
                key={s.host}
                title="Activity"
                icon={<KeyRound size={16} />}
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

            {(() => {
              const secretHandles = r.sites.flatMap((s) =>
                [...handles.keys()].filter((h) => s.markdown.includes(`{{secret:${h}}}`))
              );
              if (!secretHandles.length) return null;
              return (
                <Accordion title="Secret Handoff" count={secretHandles.length} icon={<KeyRound size={16} />}>
                  {secretHandles.map((h) => (
                    <div key={h} className="row row--between">
                      <code>{`{{secret:${h}}}`}</code>
                      <button className="btn-outline" style={{ width: "auto", minHeight: 34, fontSize: 12, padding: "0 12px" }} onClick={() => onToEnv(h)}>
                        <Download size={14} />
                        Write to .env.local
                      </button>
                    </div>
                  ))}
                </Accordion>
              );
            })()}

            {!!r.pii?.length && (
              <Accordion title="PII Vault" count={r.pii.length} icon={<User size={16} />}>
                <ul>
                  {r.pii.map(([k, v]) => <li key={k}><code>{`{{pii:${k}}}`}</code> = {v}</li>)}
                </ul>
              </Accordion>
            )}

            <button
              className="btn-outline mt-3"
              onClick={() => {
                const secretHandles = r.sites.flatMap((s) =>
                  [...handles.keys()].filter((h) => s.markdown.includes(`{{secret:${h}}}`))
                );
                if (secretHandles.length) secretHandles.forEach((h) => onToEnv(h));
              }}
            >
              <Download size={18} />
              Export to .env.local
            </button>
          </div>
        );
      })}
    </>
  );
}
