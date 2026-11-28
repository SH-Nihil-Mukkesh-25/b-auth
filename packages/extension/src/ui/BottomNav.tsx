import React from "react";
import { Layers, FileText, KeyRound, BarChart3 } from "lucide-react";

export type NavTab = "access" | "receipt" | "secrets" | "status";

const items: { id: NavTab; label: string; Icon: typeof Layers }[] = [
  { id: "access", label: "Access", Icon: Layers },
  { id: "receipt", label: "Receipt", Icon: FileText },
  { id: "secrets", label: "Secrets", Icon: KeyRound },
  { id: "status", label: "Status", Icon: BarChart3 },
];

interface Props {
  active: NavTab;
  onChange: (tab: NavTab) => void;
}

export function BottomNav({ active, onChange }: Props) {
  return (
    <nav className="bottom-nav" role="tablist" aria-label="Main navigation">
      {items.map(({ id, label, Icon }) => (
        <button
          key={id}
          role="tab"
          aria-selected={active === id}
          className={`nav-item${active === id ? " nav-item--active" : ""}`}
          onClick={() => onChange(id)}
          aria-label={label}
        >
          <Icon size={22} />
          <span className="nav-label">{label}</span>
        </button>
      ))}
    </nav>
  );
}
