import React from "react";
import { KeyRound, UserRound, FileDown } from "lucide-react";
import type { SessionView } from "../sessions";

interface Props {
  sessions: SessionView[];
  onToEnv: (code: string, handle: string) => void;
}

/** Secret handles (values stay in the browser) and the personal values behind placeholders. Shown here only. */
export function SecretsScreen({ sessions, onToEnv }: Props) {
  const handles = sessions.flatMap((s) => s.handles.map((h) => ({ code: s.code, h })));
  const people = sessions.flatMap((s) => s.placeholders.map(([k, v]) => ({ code: s.code, k, v })));
  return (
    <>
      <div className="section-header">
        <KeyRound size={20} />
        <h2 className="page-heading">Secrets and personal data</h2>
      </div>
      <p className="secrets-desc">Your agent only ever sees the handle or placeholder. The real values stay in this browser and appear only on this screen.</p>

      <div className="card">
        <div className="secrets-title-row"><KeyRound size={16} /><span className="section-title-lg">Secret handles</span><span className="section-count">{handles.length}</span></div>
        {handles.length ? (
          <ul className="secrets-list">
            {handles.map(({ code, h }) => (
              <li className="secret-row" key={code + h}>
                <code>{`{{secret:${h}}}`}</code>
                <button className="btn-ghost-sm" onClick={() => onToEnv(code, h)}><FileDown size={14} />Write to .env.local</button>
              </li>
            ))}
          </ul>
        ) : <p className="secrets-empty">No secrets found on the shared pages.</p>}
      </div>

      <div className="card">
        <div className="secrets-title-row"><UserRound size={16} /><span className="section-title-lg">Placeholders</span><span className="section-count">{people.length}</span></div>
        {people.length ? (
          <ul className="secrets-list">
            {people.map(({ code, k, v }) => (
              <li className="secret-row" key={code + k}><code>{`{{pii:${k}}}`}</code><span className="secret-value">{v}</span></li>
            ))}
          </ul>
        ) : <p className="secrets-empty">No personal data found on the shared pages.</p>}
      </div>
    </>
  );
}
