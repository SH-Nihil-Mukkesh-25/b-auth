import React, { useState } from "react";
import { Download, Info, KeyRound, Eye } from "lucide-react";
import type { SiteResult } from "@bauth/shared";

interface Receipt {
  code: string;
  sites: SiteResult[];
  merged?: string;
  at: number;
  pii?: [string, string][];
}

interface Props {
  handles: Map<string, string>;
  receipts: Receipt[];
  onToEnv: (handle: string) => void;
}

export function SecretsScreen({ handles, receipts, onToEnv }: Props) {
  const [mode, setMode] = useState<"handoff" | "pii">("handoff");
  const handleKeys = [...handles.keys()];
  const allPii = receipts.flatMap((r) => r.pii ?? []);

  return (
    <>
      {/* Segmented */}
      <div className="segmented" role="radiogroup" aria-label="Secrets view">
        <button
          role="radio"
          aria-checked={mode === "handoff"}
          className={`seg-btn${mode === "handoff" ? " seg-btn--active" : ""}`}
          onClick={() => setMode("handoff")}
        >Secret Handoff</button>
        <button
          role="radio"
          aria-checked={mode === "pii"}
          className={`seg-btn${mode === "pii" ? " seg-btn--active" : ""}`}
          onClick={() => setMode("pii")}
        >PII Vault</button>
      </div>

      {mode === "handoff" && (
        <>
          <div className="section-header">
            <KeyRound size={18} />
            <span>Secret Handoff</span>
          </div>
          <p className="page-subtext">Handles for high-risk secrets (never leaves your device).</p>

          {handleKeys.length === 0 ? (
            <p style={{ color: "var(--fg-muted)", fontSize: 13, textAlign: "center", padding: 16 }}>
              No secrets captured yet.
            </p>
          ) : (
            handleKeys.map((h) => (
              <div key={h} className="secret-row">
                <code style={{ flex: 1 }}>{`{{secret:${h}}}`}</code>
              </div>
            ))
          )}

          <button className="btn-outline" style={{ width: "100%" }} onClick={() => {
            const dir = prompt("Project directory to write .env.local into:");
            if (dir && handleKeys.length) handleKeys.forEach((h) => onToEnv(h));
          }}>
            <Download size={16} />
            Export to .env.local
          </button>

          <div className="info-box">
            <div className="info-box-title">How it works</div>
            <p className="info-box-text" style={{ margin: 0 }}>
              Real secrets are kept locally. The agent receives only handles (e.g. {"{{secret:…}}"}).
            </p>
          </div>
        </>
      )}

      {mode === "pii" && (
        <>
          <div className="section-header">
            <Eye size={18} />
            <span>PII Vault</span>
          </div>
          <p className="page-subtext">Personal values the agent saw only as placeholders (shown here only).</p>

          {allPii.length === 0 ? (
            <p style={{ color: "var(--fg-muted)", fontSize: 13, textAlign: "center", padding: 16 }}>
              No PII captured yet.
            </p>
          ) : (
            allPii.map(([k, v]) => (
              <div key={k} className="secret-row">
                <code style={{ flex: 1 }}>{`{{pii:${k}}}`}</code>
                <span style={{ color: "var(--fg-secondary)", fontSize: 12 }}>{v}</span>
              </div>
            ))
          )}
        </>
      )}
    </>
  );
}
