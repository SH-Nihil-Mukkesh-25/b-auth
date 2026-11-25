import React, { useEffect, useState } from "react";
import type { Policy } from "@bauth/shared";
import {
  buildSkeleton, verifySkeleton, isVerified, rawStrings, skeletonHash, renderSkeleton, candidateWords, proposeWords,
  parseRecipe, type Skeleton, type VerifiedSkeleton, type Recipe,
} from "@bauth/pipeline";
import { bridge } from "./bridge";
import { captureStructure } from "./capture";
import { nanoEngine } from "./ai";
import { requestRecipe } from "./cloud-door";
import * as store from "./recipes";
import { firebaseConfigured } from "./firebase.config";

type Tab = { id: number; title: string; url: string; host: string };
interface Card {
  tabId: number; host: string; skel: Skeleton; verified: VerifiedSkeleton | null; reason: string;
  view: string; json: string; hash: string; candidates: string[]; proposed: string[]; ticked: Set<string>;
  blocked: string; status: string; recipe?: Recipe; dropped?: number;
}

/**
 * Consent screen (CLOUD_RECIPE_PLAN §2.6). Shows the exact payload before anything is sent; nothing leaves without
 * a click (policy "ask"). Every send is logged locally.
 */
export function CloudRecipes({ tabs, paired, readTabIds, nanoReady }: { tabs: Tab[]; paired: boolean; readTabIds: number[]; nanoReady: boolean }) {
  const [policy, setPolicy] = useState<{ values: Policy; source: string } | null>(bridge.policy);
  const [pick, setPick] = useState<number | "">("");
  const [card, setCard] = useState<Card | null>(null);
  const [log, setLog] = useState<store.Egress[]>([]);
  const [showJson, setShowJson] = useState(false);

  useEffect(() => { bridge.onPolicy = setPolicy; }, []);
  const refreshLog = () => store.load().then((s) => setLog(s.egress));
  useEffect(() => { refreshLog(); }, []);

  const p = policy?.values;
  const blockedReason = (host: string) =>
    !firebaseConfigured ? "Firebase is not configured" :
    !p ? "Waiting for policy from the local server (pair first)" :
    p.allow_cloud_recipes === "off" ? "Cloud recipes are off by policy" :
    p.never_send_hosts.includes(host) ? `${host} is on the never-send list` : "";

  async function prepare(tabId: number, autoSend = false) {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    setCard(null);
    setShowJson(false);
    try {
      const s = await store.load();
      const ex = await captureStructure(tabId);
      const host = new URL(ex.url).hostname;
      const extra = [...(p?.vocab_allowlist ?? []), ...(s.words[host] ?? [])];
      const skel = buildSkeleton(ex.tree, ex.url, { extraVocab: extra });
      const v = verifySkeleton(skel, [...rawStrings(ex.tree), ...ex.lines, ex.url, ex.title], { extraVocab: extra });
      const json = JSON.stringify(skel);
      const hash = await skeletonHash(skel);
      const cands = candidateWords(ex.tree, extra);
      const c: Card = {
        tabId, host, skel, verified: isVerified(v) ? v : null, reason: isVerified(v) ? "" : v.reason,
        view: renderSkeleton(skel), json, hash, candidates: cands, proposed: [], ticked: new Set(),
        blocked: blockedReason(host), status: "",
      };
      let existing: Recipe | undefined = s.recipes[store.recipeKey(skel.host, skel.path, hash)];
      if (existing?.stale) { c.status = `The recipe for this layout is stale (${existing.stale}). Sending builds a new one.`; existing = undefined; }
      else if (existing) { c.recipe = existing; c.status = "A recipe for this exact layout is stored locally (nothing to send)."; }
      else if (!c.blocked) {
        // A teammate may already have built it: the shared store is checked before anything is sent to Gemini.
        const res = await bridge.recipeRpc({ type: "recipe_get", host: skel.host, path: skel.path, fingerprint: hash }).catch(() => null);
        if (res?.recipe && !res.stale) {
          const parsed = parseRecipe(JSON.stringify({ regions: res.recipe.regions, fields: res.recipe.fields }), skel);
          if (parsed.ok) {
            existing = { ...parsed.recipe, site: skel.host, pathTemplate: skel.path, fingerprint: hash, model: res.recipe.model, createdAt: res.recipe.createdAt };
            await store.putRecipe(existing);
            c.recipe = existing; c.status = "A shared recipe for this exact layout exists in Firestore (nothing to send).";
          }
        } else if (res?.others) c.status = "The layout changed since this page's recipe was made, so a new recipe is needed.";
      }
      setCard(c);
      if (nanoReady && cands.length) {
        const proposed = await proposeWords(nanoEngine, cands);
        setCard((cur) => (cur && cur.hash === hash ? { ...cur, proposed } : cur));
      }
      if (autoSend && !c.blocked && c.verified && !existing) await send(c);
    } catch (e: any) {
      setCard(null);
      alert(`Could not prepare the structure: ${e?.message ?? e}`);
    }
  }

  // After a read, offer a recipe for hosts that have no decision yet (policy "ask"), or send it (policy "on").
  useEffect(() => {
    if (!paired || !p || p.allow_cloud_recipes === "off" || !readTabIds.length) return;
    (async () => {
      const s = await store.load();
      const t = tabs.find((x) => readTabIds.includes(x.id) && !s.decisions[x.host] && !p.never_send_hosts.includes(x.host));
      if (t) await prepare(t.id, p.allow_cloud_recipes === "on");
    })();
  }, [readTabIds.join(","), paired, p?.allow_cloud_recipes]);

  async function send(c: Card) {
    if (!c.verified || c.blocked) return;
    setCard({ ...c, status: "Sending structure to Gemini…" });
    const models = [p!.recipe_model, p!.recipe_model_fallback].filter(Boolean);
    try {
      const r = await requestRecipe(c.verified, models);
      const parsed = parseRecipe(r.text, c.skel);
      await store.logEgress({ at: Date.now(), host: c.skel.host, path: c.skel.path, hash: c.hash, bytes: r.bytesSent, model: r.model, ok: parsed.ok, note: parsed.ok ? `${parsed.recipe.regions.length} regions in ${(r.ms / 1000).toFixed(1)}s` : parsed.reason });
      if (!parsed.ok) { setCard({ ...c, status: `Gemini's answer was rejected: ${parsed.reason}` }); return; }
      const recipe: Recipe = { ...parsed.recipe, site: c.skel.host, pathTemplate: c.skel.path, fingerprint: c.hash, model: r.model, createdAt: Date.now() };
      await store.putRecipe(recipe);
      await store.decide(c.host, "send");
      const shared = await bridge.recipeRpc({ type: "recipe_put", host: c.skel.host, path: c.skel.path, fingerprint: c.hash, recipe: { regions: recipe.regions, fields: recipe.fields }, skeleton: c.verified, model: r.model })
        .then(() => "saved to the shared store").catch((e) => `not shared (${String(e?.message ?? e).slice(0, 60)})`);
      setCard({ ...c, recipe, dropped: parsed.dropped, status: `Recipe received from ${r.model} in ${(r.ms / 1000).toFixed(1)}s; ${shared}. Reads of this layout now use it.` });
    } catch (e: any) {
      await store.logEgress({ at: Date.now(), host: c.skel.host, path: c.skel.path, hash: c.hash, bytes: 0, model: models[0], ok: false, note: String(e?.message ?? e).slice(0, 160) });
      setCard({ ...c, status: `Send failed: ${e?.message ?? e}` });
    }
    refreshLog();
  }

  async function keepLocal(c: Card) {
    await store.decide(c.host, "local");
    setCard({ ...c, status: `Kept local. Nothing was sent; ${c.host} will not be offered again.` });
  }

  async function applyWords(c: Card) {
    await store.approveWords(c.host, [...c.ticked]);
    await prepare(c.tabId);
  }

  const httpTabs = tabs.filter((t) => /^https?:/.test(t.url));
  return (
    <section className="card">
      <h3>Cloud recipes <span className="chip">{p ? `policy: ${p.allow_cloud_recipes} (${policy!.source})` : "no policy yet"}</span></h3>
      <p className="muted">Gemini only ever receives a page's structure. Values are replaced before sending, and the payload below is checked by code first.</p>
      <div className="row">
        <select value={pick} onChange={(e) => setPick(e.target.value ? Number(e.target.value) : "")} style={{ flex: 1, minWidth: 0 }}>
          <option value="">Choose a tab…</option>
          {httpTabs.map((t) => <option key={t.id} value={t.id}>{t.host} · {t.title.slice(0, 40)}</option>)}
        </select>
        <button disabled={pick === "" || !paired} onClick={() => pick !== "" && prepare(pick)}>Preview what Gemini would see</button>
      </div>

      {card && (
        <div className="consent">
          <div className="row"><b>{card.skel.host}{card.skel.path}</b><span className="muted">{card.json.length} bytes · {card.hash.slice(0, 12)}</span></div>
          {card.blocked && <p className="err">Not sendable: {card.blocked}</p>}
          {!card.verified && <p className="err">Egress guard rejected this payload ({card.reason}). Nothing can be sent; reads stay on-device.</p>}
          <div className="row">
            <span className="muted">This is everything Gemini would receive:</span>
            <button className="link" onClick={() => setShowJson(!showJson)}>{showJson ? "Readable view" : "Exact JSON"}</button>
          </div>
          <pre className="payload">{showJson ? card.json : card.view}</pre>

          {card.proposed.length > 0 && (
            <div>
              <p className="muted">On-device Nano suggests these label words are interface terms. They are withheld unless you tick them (remembered for {card.host} only):</p>
              {card.proposed.map((w) => (
                <label key={w} className="chip">
                  <input type="checkbox" checked={card.ticked.has(w)} onChange={() => {
                    const t = new Set(card.ticked); t.has(w) ? t.delete(w) : t.add(w); setCard({ ...card, ticked: t });
                  }} /> {w}
                </label>
              ))}
              <button disabled={!card.ticked.size} onClick={() => applyWords(card)}>Allow ticked words and rebuild</button>
            </div>
          )}
          {!card.proposed.length && card.candidates.length > 0 && (
            <p className="muted">{card.candidates.length} label word(s) are withheld as ⟨label⟩{nanoReady ? " (Nano did not suggest any as interface terms)" : ""}.</p>
          )}

          {!card.recipe && (
            <div className="row">
              <button className="primary" disabled={!card.verified || !!card.blocked || card.status.startsWith("Sending")} onClick={() => send(card)}>Send structure to Gemini</button>
              <button onClick={() => keepLocal(card)}>Keep local only</button>
            </div>
          )}
          {card.status && <p className="muted">{card.status}</p>}
          {card.recipe && (
            <div>
              <b>Recipe</b>{card.dropped ? <span className="muted"> ({card.dropped} invalid rule(s) discarded)</span> : null}
              <ul className="rules">
                {card.recipe.regions.map((r, i) => (
                  <li key={i}><code>{Object.entries(r.match).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(" ")}</code> → <b>{r.action}</b>{r.kind ? ` (${r.kind})` : ""}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {log.length > 0 && (
        <details>
          <summary>Egress log ({log.length})</summary>
          <ul className="rules">
            {log.slice(0, 20).map((e, i) => (
              <li key={i}><span className="chip">Cloud</span>{new Date(e.at).toLocaleTimeString()} {e.host}{e.path} · {e.bytes} B · {e.hash.slice(0, 10)} · {e.model} · {e.ok ? "ok" : "failed"} {e.note}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
