import React from "react";
import { MoreVertical } from "lucide-react";

interface Props {
  paired: boolean;
}

export function Header({ paired }: Props) {
  const logoUrl = typeof chrome !== "undefined" && chrome.runtime?.getURL
    ? chrome.runtime.getURL("icons/logo-full.png")
    : "icons/logo-full.png";

  return (
    <header className="header">
      <img src={logoUrl} alt="B-Auth" className="header-logo" />
      <span className="header-title">B-Auth</span>
      <div className="header-actions">
        <span className={`status-pill ${paired ? "status-pill--connected" : "status-pill--disconnected"}`}>
          <span className="dot" />
          {paired ? "Bridge Connected" : "Not Paired"}
        </span>
        <button className="btn-link" aria-label="More options" style={{ padding: "4px" }}>
          <MoreVertical size={18} />
        </button>
      </div>
    </header>
  );
}
