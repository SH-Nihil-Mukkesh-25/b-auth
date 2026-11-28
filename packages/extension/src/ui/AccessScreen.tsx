import React, { useEffect, useMemo, useState } from "react";
import { Layers, Search, Crosshair, Sparkles, Code2, AlertTriangle, Check, Globe, Timer, Copy, Plus, Minus, X, ChevronRight } from "lucide-react";
import { AccessIllustration } from "../assets/AccessIllustration";
import { DetentKnob } from "./DetentKnob";
import { formatDuration, MAX_DURATION_MINUTES, MIN_DURATION_MINUTES } from "./duration";
import { HoldToConfirmButton } from "./HoldToConfirm";
import type { SessionView, VisitStatus, RecipeStatus } from "../sessions";

type Tab = { id: number; title: string; url: string; host: string; fav?: string };
const SENSITIVE = /(bank|paypal|login|accounts\.google|mail\.google|billing)/i;
const CODE_HOSTS = /github|gitlab|bitbucket|codeberg|sourcehut/i;
const AI_HOSTS = /claude\.ai|chatgpt\.com|gemini\.google|copilot/i;

const KNOB_STEP = 5;

function tabBadge(url: string): { label: string; cls: string; Icon: typeof Code2 } | null {
  if (CODE_HOSTS.test(url)) return { label: "Code", cls: "tab-badge--code", Icon: Code2 };
  if (AI_HOSTS.test(url)) return { label: "AI", cls: "tab-badge--ai", Icon: Sparkles };
  if (SENSITIVE.test(url)) return { label: "Sensitive", cls: "tab-badge--sensitive", Icon: AlertTriangle };
  return null;
}

/** Same layout -> same colour, so a page you come back to is recognisable at a glance. */
export const layoutColor = (fp: string) => `hsl(${parseInt(fp.slice(0, 4), 16) % 360} 60% 42%)`;
export const ago = (t: number, now: number) => { const s = Math.max(0, Math.round((now - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`; };
const left = (t: number, now: number) => { const s = Math.max(0, Math.round((t - now) / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const STATUS_LABEL: Record<VisitStatus, string> = { queued: "Queued", processing: "Processing on-device", done: "Ready", error: "Failed" };
export const RECIPE_LABEL: Record<RecipeStatus["state"], string> = {
  off: "Recipes off", ask: "Layout not sent", queued: "Recipe queued", sending: "Building recipe…", waiting: "Recipe waiting",
  ready: "Recipe ready", applied: "Recipe applied", stale: "Recipe stale", blocked: "Not sent (blocked)", failed: "Recipe failed",
};

interface Props {
  tabs: Tab[];
  activeTabId: number | null;
  sessions: SessionView[];
  paired: boolean;
  nanoReady: boolean;
  now: number;
  copied: string;
  onCopy: (text: string) => void;
  onShare: (tabs: Tab[], minutes: number) => void;
  onStop: (code: string) => void;
  onExtend: (code: string, minutes: number) => void;
  onGoto: (code: string, key: string) => void;
  onOpenPage: (code: string, key: string) => void;
}

export function AccessScreen({ tabs, activeTabId, sessions, paired, nanoReady, now, copied, onCopy, onShare, onStop, onExtend, onGoto, onOpenPage }: Props) {
  const [tabQuery, setTabQuery] = useState("");
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [durationMinutes, setDurationMinutes] = useState(15);
  const [durationInput, setDurationInput] = useState("15");
  const [durationInputFocused, setDurationInputFocused] = useState(false);
  const liveSessions = sessions.filter((s) => !s.revoked && s.expiresAt > now);
  const sharedTabIds = new Set(liveSessions.map((s) => s.tab.tabId));
  const setDuration = (value: number) => {
    const next = Math.min(MAX_DURATION_MINUTES, Math.max(MIN_DURATION_MINUTES, Math.round(value)));
    setDurationMinutes(next);
    if (!durationInputFocused) setDurationInput(String(next));
  };
  const commitDurationInput = () => {
    const parsed = Number(durationInput.trim());
    if (!durationInput.trim() || !Number.isFinite(parsed)) {
      setDurationInput(String(durationMinutes));
      return;
    }
    setDuration(parsed);
  };
  useEffect(() => {
    if (!durationInputFocused) setDurationInput(String(durationMinutes));
  }, [durationInputFocused, durationMinutes]);
  const shown = useMemo(
    () => tabs
      .filter((t) => !sharedTabIds.has(t.id) && (t.title + t.host).toLowerCase().includes(tabQuery.toLowerCase()))
      .sort((a, b) => Number(b.id === activeTabId) - Number(a.id === activeTabId)),
    [tabs, tabQuery, activeTabId, liveSessions.length],
  );
  const chosen = shown.filter((t) => sel.has(t.id));
  const canShare = paired && nanoReady && chosen.length > 0;

  return (
    <>
      <div className="access-heading-row">
        <div className="access-heading-text">
          <h2 className="access-title">{liveSessions.length ? "Shared with your agent" : "Grant secure access"}</h2>
          <p className="access-subtitle">One code per tab. Pages are cleaned on this device as you browse; the agent gets every page you visited in that tab.</p>
        </div>
        <div className="access-illus-wrap"><AccessIllustration /></div>
      </div>

      {liveSessions.map((s) => {
        const cur = s.visits.find((v) => v.key === s.currentKey);
        return (
          <div className={`code-card${s.reading ? ` code-card--${s.reading}` : ""}`} key={s.code}>
            <div className="row row--between">
              <div className="code-big">{s.code}</div>
              <div className="code-timer">
                <Timer size={14} />
                <span>{left(s.expiresAt, now)}</span>
                <button className="btn-ghost-sm" onClick={() => onExtend(s.code, 15)} aria-label={`Add 15 minutes to ${s.code}`}><Plus size={14} />15 min</button>
              </div>
            </div>
            <div className="code-meta">{s.closed ? "Tab closed · " : ""}{s.tab.host} · {s.tab.title}</div>
            {s.reading && (
              <div className={`read-banner read-banner--${s.reading}`} role="status">
                <span className="read-banner-dot" />
                {s.reading === "waiting" ? "Your agent is reading: waiting for pages still being processed…" : "Your agent is reading this tab"}
              </div>
            )}
            <div className="code-meta">
              {cur ? (cur.status === "done" ? "The page you are on is ready for the agent." : cur.status === "error" ? "The current page failed; open it below." : "The page you are on is being processed on-device…") : "Capturing the current page…"}
              {s.reads ? ` Read ${s.reads}×.` : " Not read yet."}
            </div>

            <ul className="pathway" aria-label={`Pages of ${s.code}`}>
              {[...s.visits].sort((a, b) => b.lastSeen - a.lastSeen).map((v) => (
                <li key={v.key} className={`pathway-row${v.key === s.currentKey ? " pathway-row--current" : ""}`}>
                  <span className={`pathway-dot pathway-dot--${v.status}`} title={STATUS_LABEL[v.status]} aria-label={STATUS_LABEL[v.status]} />
                  <button className="pathway-main" onClick={() => onGoto(s.code, v.key)} title="Go to this page">
                    <span className="pathway-title">{v.title || v.path}</span>
                    <span className="pathway-sub">{v.path} · {ago(v.lastSeen, now)}{v.count > 1 ? ` · visited ${v.count}×` : ""} · {RECIPE_LABEL[v.recipe.state]}
                      {v.recipe.state === "waiting" && v.recipe.until ? ` · retry in ${Math.max(0, Math.round((v.recipe.until - now) / 1000))}s` : ""}</span>
                  </button>
                  <span className="layout-chip" style={{ color: layoutColor(v.fingerprint), borderColor: layoutColor(v.fingerprint) }} title={`Layout ${v.fingerprint}`}>{v.fingerprint.slice(0, 6)}</span>
                  <button className="btn-link pathway-more" onClick={() => onOpenPage(s.code, v.key)} aria-label="Show what the agent and Gemini get"><ChevronRight size={16} /></button>
                </li>
              ))}
            </ul>

            <div className="code-actions">
              <button className="btn-outline" onClick={() => onCopy(`/bauth ${s.code} `)}>
                <Copy size={14} />{copied === `/bauth ${s.code} ` ? "Copied" : `Copy /bauth ${s.code}`}
              </button>
              <HoldToConfirmButton onConfirm={() => onStop(s.code)} confirmedContent="Stopped" aria-label={`Hold to stop sharing ${s.code}`}>
                Hold to stop
              </HoldToConfirmButton>
            </div>
          </div>
        );
      })}

      <div className="card">
        <div className="tab-list-header">
          <div className="section-header">
            <Layers size={18} />
            <span className="section-title-lg">Share a tab</span>
            <span className="section-count">{sel.size ? `${chosen.length} selected` : `${shown.length} open`}</span>
          </div>
          {activeTabId != null && shown.some((t) => t.id === activeTabId) && (
            <button className="btn-ghost-sm" onClick={() => setSel(new Set([activeTabId]))}><Crosshair size={14} />Select active tab</button>
          )}
        </div>

        <div className="search-wrap">
            <Search size={16} />
            <input className="search-input" placeholder="Search tabs" value={tabQuery} onChange={(e) => setTabQuery(e.target.value)} aria-label="Search tabs" />
            {tabQuery && <button className="search-clear" type="button" onClick={() => setTabQuery("")} aria-label="Clear tab search"><X size={14} /></button>}
        </div>

        <ul className="tab-list" role="listbox" aria-label="Browser tabs" aria-multiselectable="true">
          {shown.map((t) => {
            const badge = tabBadge(t.url);
            const selected = sel.has(t.id);
            return (
              <li key={t.id} role="option" aria-selected={selected}>
                <label className={`tab-row${selected ? " tab-row--selected" : ""}`}>
                  <span className="checkbox-wrap">
                    <input type="checkbox" className="checkbox-native" checked={selected}
                      onChange={() => { const n = new Set(sel); n.has(t.id) ? n.delete(t.id) : n.add(t.id); setSel(n); }} />
                    <span className={`checkbox-box${selected ? " checkbox-box--checked" : ""}`} aria-hidden="true">
                      {selected && <Check size={14} strokeWidth={3} color="#fff" />}
                    </span>
                  </span>
                  {t.fav ? <img src={t.fav} className="tab-favicon" width={24} height={24} alt="" /> : <span className="tab-favicon-empty" aria-hidden="true"><Globe size={16} /></span>}
                  <span className="tab-info">
                    <span className="tab-title">{t.title || t.host}</span>
                    <span className="tab-host">{t.id === activeTabId ? "this tab · " : ""}{t.host}</span>
                  </span>
                  {badge && <span className={`tab-badge ${badge.cls}`}><badge.Icon size={12} />{badge.label}</span>}
                </label>
              </li>
            );
          })}
          {!shown.length && <li className="empty-state-sub">No other tabs to share.</li>}
        </ul>

        <div className="share-row">
          <div className="duration-card">
            <DetentKnob
              ariaMin={MIN_DURATION_MINUTES}
              formatValue={formatDuration}
              label="Share duration"
              min={0}
              max={MAX_DURATION_MINUTES}
              minimumDetent={KNOB_STEP}
              step={KNOB_STEP}
              value={durationMinutes}
              onValueChange={setDuration}
              size={64}
            />
            <div className="duration-card-controls">
              <output className="duration-badge" aria-live="polite">{formatDuration(durationMinutes)}</output>
              <div className="duration-control" role="group" aria-label="Share duration in minutes">
                <button className="duration-step" type="button" onClick={() => setDuration(durationMinutes - 1)} disabled={durationMinutes <= MIN_DURATION_MINUTES} aria-label="Decrease duration by 1 minute"><Minus size={16} /></button>
                <label className="duration-input-wrap"><input inputMode="numeric" pattern="[0-9]*" type="text" value={durationInput}
                  onBlur={() => { commitDurationInput(); setDurationInputFocused(false); }}
                  onChange={(event) => setDurationInput(event.target.value)}
                  onFocus={() => setDurationInputFocused(true)}
                  onKeyDown={(event) => { if (event.key === "Enter") { event.currentTarget.blur(); } }}
                  aria-label="Share duration in minutes" /><span>min</span></label>
                <button className="duration-step" type="button" onClick={() => setDuration(durationMinutes + 1)} disabled={durationMinutes >= MAX_DURATION_MINUTES} aria-label="Increase duration by 1 minute"><Plus size={16} /></button>
              </div>
            </div>
          </div>
          <div className="share-cta">
            <p className="share-hint">Set an exact duration or turn the knob. There is no read limit; Hold to stop ends it early.</p>
            <button className="btn-primary" disabled={!canShare} onClick={() => { onShare(chosen, durationMinutes); setSel(new Set()); }}
              title={!paired ? "Pair first" : !nanoReady ? "Gemini Nano is needed" : !chosen.length ? "Select a tab" : ""}>
              <Sparkles size={18} />{chosen.length > 1 ? `Share ${chosen.length} tabs for ${formatDuration(durationMinutes)}` : `Share tab for ${formatDuration(durationMinutes)}`}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
