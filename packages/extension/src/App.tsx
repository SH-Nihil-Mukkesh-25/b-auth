import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as P from "./panel-client";
import { Header } from "./ui/Header";
import { BottomNav, type NavTab } from "./ui/BottomNav";
import { PairScreen } from "./ui/PairScreen";
import { AccessScreen } from "./ui/AccessScreen";
import { ReceiptScreen } from "./ui/ReceiptScreen";
import { SecretsScreen } from "./ui/SecretsScreen";
import { StatusScreen } from "./ui/StatusScreen";
import { LogoTraceLoader } from "./ui/LogoTraceLoader";

type Tab = { id: number; title: string; url: string; host: string; fav?: string };
function hostOf(u: string) { try { return new URL(u).host; } catch { return ""; } }

export function App() {
  const st = useSyncExternalStore(P.subscribe, P.getState);
  // Dev-only (mock preview): ?tab= and ?open= pick the screen and the open page, for screenshots.
  const dev = import.meta.env.DEV ? new URLSearchParams(location.search) : null;
  const [nav, setNav] = useState<NavTab>((dev?.get("tab") as NavTab) || "access");
  const [pairing, setPairing] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [openPage, setOpenPage] = useState<string | null>(dev?.get("open") ? `a#1|${dev.get("open")}` : null);
  const [copied, setCopied] = useState("");
  // The trace loader runs while the saved pairing is being checked, and resolves into the logo once connected.
  const [loaderDone, setLoaderDone] = useState(false);
  const showedLoader = useRef(false);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const refresh = async () => {
      const all = await chrome.tabs.query({});
      setTabs(all.filter((t) => t.id != null && /^https?:/.test(t.url ?? "")).map((t) => ({ id: t.id!, title: t.title ?? "", url: t.url!, host: hostOf(t.url!), fav: t.favIconUrl })));
      const [a] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      setActiveTabId(a?.id ?? null);
    };
    refresh();
    const evs = [chrome.tabs.onUpdated, chrome.tabs.onRemoved, chrome.tabs.onCreated, chrome.tabs.onActivated].filter(Boolean) as chrome.events.Event<any>[];
    evs.forEach((e) => e.addListener(refresh));
    return () => evs.forEach((e) => e.removeListener(refresh));
  }, []);

  async function copy(text: string) { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(""), 1200); }
  function toEnv(code: string, handle: string) {
    const dir = prompt("Project directory to write .env.local into:");
    if (dir) P.toEnv(code, handle, dir);
  }

  const status = st?.status;
  const paired = !!status?.paired;
  const checking = !st || (!paired && !!status?.pairingSaved);
  if (checking) showedLoader.current = true;
  const showLoader = checking || (showedLoader.current && paired && !loaderDone);

  if (showLoader) {
    return (
      <div className="app-shell">
        <Header paired={paired} reconnecting={!!status?.pairingSaved} />
        <div className="screen-content loader-screen">
          <LogoTraceLoader loading={checking} isComplete={paired} size={72} className="loader-mark" ariaLabel={paired ? "Connected" : "Connecting to your agent's B-Auth server"} onDone={() => setLoaderDone(true)} />
          <p className="pair-title">{paired ? "Connected" : st ? "Reconnecting to your agent…" : "Starting B-Auth…"}</p>
          <p className="pair-subtitle">{st ? "Using the pairing saved on this device. Your agent's B-Auth server must be running." : ""}</p>
        </div>
        <div className="wave-deco" aria-hidden="true" />
      </div>
    );
  }

  const { sessions, policy, egress } = st!;
  return (
    <div className="app-shell">
      <Header paired={paired} reconnecting={false} />
      {status!.live && <div className="toast" role="status">{status!.live}</div>}
      <div className="screen-content">
        {!paired ? (
          <PairScreen pairing={pairing} err={status!.pairError} onPairingChange={setPairing} onPair={() => P.pair(pairing.replace(/\D/g, ""))} onCopy={copy} copied={copied} />
        ) : (
          <>
            {nav === "access" && (
              <AccessScreen
                tabs={tabs} activeTabId={activeTabId} sessions={sessions} paired={paired} nanoReady={status!.nano.state === "ready"} now={now} copied={copied}
                onCopy={copy}
                onShare={(chosen, minutes) => chosen.forEach((t) => P.share(t, minutes))}
                onStop={P.stop}
                onExtend={P.extend}
                onGoto={P.goto}
                onOpenPage={(code, key) => { setOpenPage(`${code}|${key}`); setNav("receipt"); }}
              />
            )}
            {nav === "receipt" && <ReceiptScreen sessions={sessions} now={now} open={openPage} onOpen={setOpenPage} onReread={P.reread} onSendLayout={P.sendLayout} />}
            {nav === "secrets" && <SecretsScreen sessions={sessions} onToEnv={toEnv} />}
            {nav === "status" && <StatusScreen status={status!} policy={policy} egress={egress} />}
          </>
        )}
      </div>
      <div className="wave-deco" aria-hidden="true" />
      {paired && <BottomNav active={nav} onChange={setNav} />}
    </div>
  );
}
