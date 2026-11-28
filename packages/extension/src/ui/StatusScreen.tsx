import React from "react";
import { Activity, Link, Cpu, Server, Code, CheckCircle } from "lucide-react";
import { NanoIllustration } from "../assets/NanoIllustration";
import type { NanoState } from "../ai";

interface Props {
  paired: boolean;
  nano: { state: NanoState; quota?: number };
  warm: string;
}

export function StatusScreen({ paired, nano, warm }: Props) {
  const nanoLabel = {
    ready: "Ready",
    downloadable: "Needs download",
    downloading: "Downloading",
    unavailable: "Unavailable",
  }[nano.state];

  const nanoOk = nano.state === "ready";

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
            <span className={`status-row-value ${paired ? "status-row-value--ok" : "status-row-value--muted"}`}>
              {paired ? "Connected" : "Disconnected"}
            </span>
          </div>
          <div className="status-row">
            <Cpu size={20} className="status-row-icon" />
            <span className="status-row-label">Gemini Nano</span>
            <span className={`status-row-value ${nanoOk ? "status-row-value--ok" : "status-row-value--muted"}`}>
              {nanoLabel}{warm ? ` (${warm})` : ""}
            </span>
          </div>
          <div className="status-row">
            <Code size={20} className="status-row-icon" />
            <span className="status-row-label">Inference</span>
            <span className="status-row-value status-row-value--muted">On-device only</span>
          </div>
          <div className="status-row">
            <Server size={20} className="status-row-icon" />
            <span className="status-row-label">MCP Server</span>
            <span className={`status-row-value ${paired ? "status-row-value--ok" : "status-row-value--muted"}`}>
              {paired ? "Running (localhost:8765)" : "Not connected"}
            </span>
          </div>
        </div>
      </div>

      {/* Nano feature card */}
      <div className="nano-feature-card">
        <div className="nano-feature-info">
          <h3 className="nano-feature-title">Gemini Nano</h3>
          <p className="nano-feature-subtitle">Private. Local. Fast.</p>
          <ul className="nano-feature-list">
            <li className="nano-feature-item">
              <CheckCircle size={16} />
              <span>Model {nanoOk ? "Ready" : nanoLabel}</span>
            </li>
            <li className="nano-feature-item">
              <CheckCircle size={16} />
              <span>No Cloud Fallback</span>
            </li>
          </ul>
        </div>
        <NanoIllustration className="nano-illustration" />
      </div>
    </>
  );
}
