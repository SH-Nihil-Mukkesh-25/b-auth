import React, { useMemo } from "react";
import { Shield, Search, MousePointerClick, Sparkles, Clock, Pen } from "lucide-react";
import { AccessIllustration } from "../assets/AccessIllustration";
import type { AccessBundle } from "@bauth/shared";

type Tab = { id: number; title: string; url: string; host: string; fav?: string };
type ExpiryVal = number | "once";
const EXPIRY_OPTIONS: [string, ExpiryVal][] = [["Once", "once"], ["5 min", 5], ["15 min", 15], ["1 h", 60]];
const SENSITIVE = /(bank|paypal|login|accounts\.google|mail\.google|billing)/i;
const CODE_HOSTS = /github|gitlab|bitbucket|codeberg|sourcehut/i;
const AI_HOSTS = /claude\.ai|chatgpt\.com|gemini\.google|copilot/i;

function tabBadge(url: string): { label: string; cls: string } | null {
  if (CODE_HOSTS.test(url)) return { label: "</> Code", cls: "tab-badge--code" };
  if (AI_HOSTS.test(url)) return { label: "AI", cls: "tab-badge--ai" };
  if (SENSITIVE.test(url)) return { label: "Sensitive", cls: "tab-badge--sensitive" };
  return null;
}

interface Props {
  tabs: Tab[];
  sel: Set<number>;
  filter: string;
  expiry: ExpiryVal;
  custom: string;
  maxReads: number;
  purpose: string;
  paired: boolean;
  bundles: AccessBundle[];
  now: number;
  copied: string;
  onSelChange: (sel: Set<number>) => void;
  onFilterChange: (val: string) => void;
  onExpiryChange: (val: ExpiryVal) => void;
  onCustomChange: (val: string) => void;
  onMaxReadsChange: (val: number) => void;
  onPurposeChange: (val: string) => void;
  onCreate: () => void;
  onCopy: (text: string) => void;
  onRevoke: (code: string) => void;
}

export function AccessScreen({
  tabs, sel, filter, expiry, custom, maxReads, purpose, paired,
  bundles, now, copied,
  onSelChange, onFilterChange, onExpiryChange, onCustomChange,
  onMaxReadsChange, onPurposeChange, onCreate, onCopy, onRevoke,
}: Props) {
  const shown = useMemo(
    () => tabs.filter((t) => (t.title + t.host).toLowerCase().includes(filter.toLowerCase())),
    [tabs, filter]
  );
  const active = bundles.filter((b) => !b.revoked && b.expiresAt > now && b.readsUsed < b.maxReads);

  return (
    <>
      {/* Page heading */}
      <div className="row row--between" style={{ alignItems: "flex-start" }}>
        <div style={{ flex: 1 }}>
          <h2 className="page-heading">Grant Secure Access</h2>
          <p className="page-subtext">Select tabs, set policy, and create an access code for your AI agent.</p>
        </div>
        <AccessIllustration className="illustration" style={{ width: 90, height: 80 }} />
      </div>

      {/* Tabs card */}
      <div className="card">
        <div className="tab-list-header">
          <div className="section-header">
            <Shield size={18} />
            <span>Tabs</span>
            <span style={{ fontSize: 12, color: "var(--fg-muted)", fontWeight: 400 }}>{sel.size} of {tabs.length} selected</span>
          </div>
          <button
            className="select-all-btn"
            onClick={() => onSelChange(new Set(shown.map((t) => t.id)))}
          >
            <MousePointerClick size={14} />
            Select Active Tab
          </button>
        </div>

        <div className="search-wrap">
          <Search size={16} />
          <input
            className="search-input"
            placeholder="Search tabs"
            value={filter}
            onChange={(e) => onFilterChange(e.target.value)}
          />
        </div>

        <ul className="tab-list" role="listbox" aria-label="Browser tabs">
          {shown.map((t) => {
            const badge = tabBadge(t.url);
            const selected = sel.has(t.id);
            return (
              <li key={t.id} role="option" aria-selected={selected}>
                <label className={`tab-row${selected ? " tab-row--selected" : ""}`}>
                  <span className="checkbox-wrap">
                    <input
                      type="checkbox"
                      className="checkbox-input"
                      checked={selected}
                      onChange={() => {
                        const n = new Set(sel);
                        n.has(t.id) ? n.delete(t.id) : n.add(t.id);
                        onSelChange(n);
                      }}
                    />
                  </span>
                  {t.fav
                    ? <img src={t.fav} className="tab-favicon" width={20} height={20} alt="" />
                    : <span className="tab-favicon" />
                  }
                  <span className="tab-info">
                    <span className="tab-title">{t.title || t.host}</span>
                    <span className="tab-host">{t.host}</span>
                  </span>
                  {badge && <span className={`tab-badge ${badge.cls}`}>{badge.label}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Access Policy card */}
      <div className="card">
        <div className="section-header">
          <Shield size={18} />
          <span>Access Policy</span>
        </div>

        <div className="row row--between">
          <span style={{ fontSize: 12, color: "var(--fg-secondary)", fontWeight: 500 }}>Expiry (TTL)</span>
          <div className="row" style={{ gap: 4 }}>
            <span style={{ fontSize: 12, color: "var(--fg-secondary)", fontWeight: 500 }}>Read Cap</span>
          </div>
        </div>

        <div className="row row--between" style={{ gap: 12 }}>
          <div className="segmented" role="radiogroup" aria-label="Expiry" style={{ flex: 1 }}>
            {EXPIRY_OPTIONS.map(([l, v]) => (
              <button
                key={l}
                role="radio"
                aria-checked={expiry === v}
                className={`seg-btn${expiry === v ? " seg-btn--active" : ""}`}
                onClick={() => onExpiryChange(v)}
              >{l}</button>
            ))}
            <button
              role="radio"
              aria-checked={expiry === -1}
              className={`seg-btn${expiry === -1 ? " seg-btn--active" : ""}`}
              onClick={() => onExpiryChange(-1)}
            >Custom</button>
          </div>
          <div className="stepper">
            <button className="stepper-btn" onClick={() => onMaxReadsChange(Math.max(1, maxReads - 1))} aria-label="Decrease read cap">−</button>
            <span className="stepper-val">{expiry === "once" ? 1 : maxReads} reads</span>
            <button className="stepper-btn" onClick={() => onMaxReadsChange(maxReads + 1)} aria-label="Increase read cap">+</button>
          </div>
        </div>

        {expiry === -1 && (
          <input
            className="input"
            type="number"
            min={1}
            placeholder="Minutes"
            value={custom}
            onChange={(e) => onCustomChange(e.target.value)}
          />
        )}

        <div className="purpose-wrap">
          <Pen size={16} />
          <input
            className="input input--purpose"
            placeholder="Purpose (optional)"
            value={purpose}
            onChange={(e) => onPurposeChange(e.target.value)}
          />
        </div>

        <button className="btn-primary" disabled={!sel.size || !paired} onClick={onCreate}>
          <Sparkles size={18} />
          Create Access Code
        </button>
      </div>

      {/* Active codes */}
      {active.map((b) => (
        <div className="code-card" key={b.code}>
          <div className="code-big">{b.code}</div>
          <div className="code-meta">{b.tabs.map((t) => t.host).join(", ")}</div>
          <div className="code-meta">
            {Math.max(0, Math.round((b.expiresAt - now) / 1000))}s left · {b.maxReads - b.readsUsed} reads left
          </div>
          <div className="code-actions">
            <button className="btn-outline" onClick={() => onCopy(b.code)}>
              {copied === b.code ? "Copied" : "Copy code"}
            </button>
            <button className="btn-outline" onClick={() => onCopy(`/bauth ${b.code}`)}>
              {copied === `/bauth ${b.code}` ? "Copied" : `Copy /bauth ${b.code}`}
            </button>
            <button className="btn-danger" onClick={() => confirm(`Revoke ${b.code}?`) && onRevoke(b.code)}>
              Revoke
            </button>
          </div>
        </div>
      ))}
    </>
  );
}
