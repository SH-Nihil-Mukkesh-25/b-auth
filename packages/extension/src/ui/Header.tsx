import React from "react";

interface Props {
  paired: boolean;
  reconnecting: boolean;
}

export function Header({ paired, reconnecting }: Props) {
  const logoUrl = typeof chrome !== "undefined" && chrome.runtime?.getURL ? chrome.runtime.getURL("icons/logo-full.png") : "icons/logo-full.png";
  const [cls, label] = paired
    ? ["status-pill--connected", "Bridge Connected"]
    : reconnecting
      ? ["status-pill--reconnecting", "Reconnecting…"]
      : ["status-pill--disconnected", "Not Paired"];
  return (
    <header className="header">
      <img src={logoUrl} alt="B-Auth" className="header-logo" />
      <div className="header-actions">
        <span className={`status-pill ${cls}`} role="status">
          <span className="dot" />
          {label}
        </span>
      </div>
    </header>
  );
}
