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
    <div className="secrets-stack">
      {/* Segmented */}
      <div className="segmented secrets-seg" role="radiogroup" aria-label="Secrets view">
        <button
          role="radio"
          aria-checked={mode === "handoff"}
          className={`seg-btn${mode === "handoff" ? " seg-btn--active" : ""}`}
          onClick={() => setMode("handoff")}
        >Secret handoff</button>
        <button
          role="radio"
          aria-checked={mode === "pii"}
          className={`seg-btn${mode === "pii" ? " seg-btn--active" : ""}`}
          onClick={() => setMode("pii")}
        >PII vault</button>
      </div>

      {mode === "handoff" && (
        <>
          <div className="section-header secrets-title-row">
            <KeyRound size={18} />
            <span className="section-title-lg">Secret handoff</span>
          </div>
          <p className="page-subtext secrets-desc">Handles for high-risk secrets (never leaves your device).</p>

          {handleKeys.length === 0 ? (
            <div className="secrets-empty">
              <KeyRound size={28} color="#D9BFA9" />
              <span>No secrets captured yet.</span>
            </div>
          ) : (
            <div className="secrets-list">
              {handleKeys.map((h) => (
                <div key={h} className="secret-row">
                  <code style={{ flex: 1 }}>{`{{secret:${h}}}`}</code>
                </div>
              ))}
            </div>
          )}

          <button
            className="btn-outline mt-3"
            onClick={() => {
              const dir = prompt("Project directory to write .env.local into:");
              if (dir && handleKeys.length) handleKeys.forEach((h) => onToEnv(h));
            }}
          >
            <Download size={18} />
            Export to .env.local
          </button>

          <div className="info-box mt-3">
            <div className="row" style={{ gap: 6, marginBottom: 4 }}>
              <Info size={16} color="var(--brand)" />
              <div className="info-box-title" style={{ marginBottom: 0 }}>How it works</div>
            </div>
            <p className="info-box-text" style={{ margin: 0 }}>
              Real secrets are kept locally. The agent receives only handles (e.g. {"{{secret:…}}"}).
            </p>
          </div>
        </>
      )}

      {mode === "pii" && (
        <>
          <div className="section-header secrets-title-row">
            <Eye size={18} />
            <span className="section-title-lg">PII vault</span>
          </div>
          <p className="page-subtext secrets-desc">Personal values the agent saw only as placeholders (shown here only).</p>

          {allPii.length === 0 ? (
            <div className="secrets-empty">
              <Eye size={28} color="#D9BFA9" />
              <span>No PII captured yet.</span>
            </div>
          ) : (
            <div className="secrets-list">
              {allPii.map(([k, v]) => (
                <div key={k} className="secret-row">
                  <code style={{ flex: 1 }}>{`{{pii:${k}}}`}</code>
                  <span style={{ color: "var(--fg-secondary)", fontSize: 12 }}>{v}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
