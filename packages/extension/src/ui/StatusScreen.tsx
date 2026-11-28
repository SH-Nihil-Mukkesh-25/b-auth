import React from "react";
import { Activity, Link, Cpu, Server, Cloud, CheckCircle, ShieldCheck } from "lucide-react";
import { NanoIllustration } from "../assets/NanoIllustration";
import type { PanelState } from "../panel-client";

interface Props {
  status: PanelState["status"];
  policy: PanelState["policy"];
  egress: PanelState["egress"];
}

export function StatusScreen({ status, policy, egress }: Props) {
  const nano = status.nano;
  const nanoLabel = { ready: "Ready", downloadable: "Needs download", downloading: "Downloading", unavailable: "Unavailable" }[nano.state];
  const nanoOk = nano.state === "ready";
  const recipes = policy?.values.allow_cloud_recipes;
  return (
    <>
      <div className="section-header">
        <Activity size={20} />
        <h2 className="page-heading">System Status</h2>
      </div>

      <div className="card">
        <div className="status-rows">
          <div className="status-row">
            <Link size={20} className="status-row-icon" />
            <span className="status-row-label">Bridge</span>
            <span className={`status-row-value ${status.paired ? "status-row-value--ok" : "status-row-value--muted"}`}>
              {status.paired ? "Connected" : status.pairingSaved ? "Reconnecting…" : "Not paired"}
            </span>
          </div>
          <div className="status-row">
            <Cpu size={20} className="status-row-icon" />
            <span className="status-row-label">Gemini Nano</span>
            <span className={`status-row-value ${nanoOk ? "status-row-value--ok" : "status-row-value--muted"}`}>{nanoLabel}{status.warm ? ` (${status.warm})` : ""}</span>
          </div>
          <div className="status-row">
            <Server size={20} className="status-row-icon" />
            <span className="status-row-label">MCP server</span>
            <span className={`status-row-value ${status.paired ? "status-row-value--ok" : "status-row-value--muted"}`}>{status.paired ? "Running (127.0.0.1:8765)" : "Not connected"}</span>
          </div>
          <div className="status-row">
            <Cloud size={20} className="status-row-icon" />
            <span className="status-row-label">Cloud recipes</span>
            <span className="status-row-value status-row-value--muted">{recipes ? `${recipes} (${policy!.source})` : "No policy yet"}</span>
          </div>
        </div>
      </div>

      <div className="nano-feature-card">
        <div className="nano-feature-info">
          <h3 className="nano-feature-title">Gemini Nano</h3>
          <p className="nano-feature-subtitle">Private. Local. Fast.</p>
          <ul className="nano-feature-list">
            <li className="nano-feature-item"><CheckCircle size={16} /><span>Model {nanoLabel}</span></li>
            <li className="nano-feature-item"><CheckCircle size={16} /><span>No cloud fallback</span></li>
          </ul>
        </div>
        <NanoIllustration className="nano-illustration" />
      </div>

      <div className="card">
        <div className="section-header">
          <ShieldCheck size={18} />
          <span className="section-title-lg">Cloud activity</span>
          <span className="section-count">{egress.length}</span>
        </div>
        <p className="page-subtext">Only page layouts (never values) go to Gemini, to build recipes. Page content is never stored in the cloud; Firestore holds layout recipes only.</p>
        {egress.length ? (
          <ul className="rules">
            {egress.map((e, i) => (
              <li key={i}>{new Date(e.at).toLocaleTimeString()} · {e.host}{e.path} · {e.bytes} B · {e.model} · {e.ok ? "ok" : "failed"} {e.note}</li>
            ))}
          </ul>
        ) : <p className="secrets-empty">Nothing sent yet.</p>}
      </div>
    </>
  );
}
