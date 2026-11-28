/**
 * Shared-tab sessions. Runs in the BACKGROUND service worker, so sharing keeps working while the side panel is
 * closed; the panel is only a view (panel-client.ts). One access code per tab, limited by time only.
 *
 *   share(tab)        -> code a#N, a watcher in the tab, and an immediate capture of the current page
 *   tab changes view  -> captured at once and queued for on-device processing (Nano runs in the offscreen document);
 *                        a revisit updates that page's row; unchanged content is never processed twice
 *   page processed    -> if no recipe fits its layout, its VERIFIED skeleton joins the recipe queue (policy "on"),
 *                        spaced out and backed off on rate limits; a new recipe re-processes the page
 *   agent reads a#N   -> the current page is refreshed, pending work is awaited, and every processed page of the
 *                        tab is returned (its pathway); values named in the request are revealed at read time
 *
 * State is kept in chrome.storage.session (in memory: survives the panel closing and the worker restarting, gone
 * when the browser quits). Page snapshots used for re-processing are memory-only. Page content never goes to the
 * cloud: Firestore holds layout recipes only.
 */
import type { CaptureResult, Policy, SiteResult, TabRef } from "@bauth/shared";
import {
  processCapture, Pseudonymizer, revealMentioned, rescan, buildSkeleton, verifySkeleton, isVerified, rawStrings,
  skeletonHash, renderSkeleton, parseRecipe, type Capture, type NanoEngine, type Recipe, type Skeleton, type VerifiedSkeleton,
} from "@bauth/pipeline";
import { bridge } from "./bridge";
import { captureTab } from "./capture";
import { siteVocabFor } from "./site-vocab";
import { lookupRecipe, markStale } from "./recipe-lookup";
import * as store from "./recipes";
import { watchPage } from "./watch";
import { firebaseConfigured } from "./firebase.config";

export type VisitStatus = "queued" | "processing" | "done" | "error";
export interface RecipeStatus {
  state: "off" | "ask" | "queued" | "sending" | "waiting" | "ready" | "applied" | "stale" | "blocked" | "failed";
  note?: string;
  until?: number; // when a rate-limited request will be retried
  rules?: Recipe["regions"];
}
export interface Visit {
  key: string;
  url: string;
  title: string; // already passed through rescan (personal data in titles is redacted)
  host: string;
  path: string; // path template, e.g. /analytics/dashboard
  fingerprint: string; // layout hash
  firstSeen: number;
  lastSeen: number;
  count: number; // times navigated to
  status: VisitStatus;
  error?: string;
  contentHash: string;
  processedHash?: string;
  cap?: Capture; // latest snapshot (memory only; absent after a worker restart)
  skel: Skeleton;
  verified: VerifiedSkeleton | null;
  guardReason: string;
  view: string; // readable skeleton: exactly what Gemini would receive
  vocab: { phrases: number; classes: number; files: number };
  site?: SiteResult;
  recipe: RecipeStatus;
}
export interface Session {
  code: string;
  tab: TabRef;
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
  closed: boolean;
  visits: Visit[];
  currentKey?: string;
  pz: Pseudonymizer; // one per tab: the same person keeps the same placeholder across every page
  handles: Map<string, string>; // secret handles
  reads: number;
  /** Live read state for the panel: an agent read is waiting for pages, or gathering/returning them. Transient. */
  reading?: "waiting" | "reading";
}

// ---------- store ----------
const sessions = new Map<string, Session>();
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version++; listeners.forEach((f) => f()); schedulePersist(); };
export const subscribe = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };
export const getVersion = () => version;
export const all = () => [...sessions.values()];
export const active = (now = Date.now()) => all().filter((s) => !s.revoked && s.expiresAt > now);

// ---------- inference source tracking (set by background.ts from offscreen responses) ----------
let _pendingSources: ("ON_DEVICE" | "IN_CLOUD")[] = [];
/** Called by background.ts after each nano offscreen call with the source from the SDK. */
export function recordInferenceSource(src: "ON_DEVICE" | "IN_CLOUD") { _pendingSources.push(src); }
/** Drain and return the sources recorded since the last call. */
export function drainInferenceSources(): ("ON_DEVICE" | "IN_CLOUD")[] { const r = _pendingSources; _pendingSources = []; return r; }

export interface Config {
  nano: NanoEngine;
  quota: () => number;
  log: (m: string) => void;
  /** The cloud door (runs in the offscreen document). */
  requestRecipe: (v: VerifiedSkeleton, models: string[]) => Promise<{ text: string; model: string; ms: number; bytesSent: number }>;
}
let cfg: Config | null = null;
export function configure(c: Config) { cfg = c; void pumpProcess(); }
const policy = (): Policy | null => bridge.policy?.values ?? null;

const MAX_VISITS = 40;
const MAX_READ_CHARS = 60_000;
const hashOf = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let counter = 1;

// ---------- persistence (chrome.storage.session: memory only, survives worker restarts) ----------
const KEY = "bauthSessions";
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let persistDue = 0;
function schedulePersist() {
  if (persistTimer && Date.now() < persistDue + 2_000) return; // a save is already on its way
  clearTimeout(persistTimer);
  persistDue = Date.now() + 400;
  persistTimer = setTimeout(() => { persistTimer = undefined; void persist(); }, 400);
}
/** Save now (also called when Chrome is about to stop the worker). */
export async function flush() {
  clearTimeout(persistTimer);
  persistTimer = undefined;
  await persist();
}
async function persist() {
  const data = {
    counter,
    sessions: all().map((s) => ({
      ...s, pz: s.pz.toJSON(), handles: [...s.handles],
      visits: s.visits.map(({ cap: _cap, ...v }) => v),
    })),
  };
  await chrome.storage.session.set({ [KEY]: data }).catch(() => {});
}
/** Restore after a worker restart. Visits keep their processed output; their raw snapshots are gone. */
export async function restore() {
  const r = await chrome.storage.session.get(KEY).catch(() => ({} as Record<string, any>));
  const d = r?.[KEY];
  if (!d) return;
  counter = Math.max(counter, d.counter ?? 1);
  for (const raw of d.sessions ?? []) {
    if (sessions.has(raw.code.toLowerCase())) continue;
    const s: Session = { ...raw, reading: undefined, pz: Pseudonymizer.fromJSON(raw.pz), handles: new Map(raw.handles), visits: raw.visits };
    // Work that was in flight when the worker stopped: the snapshot is gone, so it is captured again on the next visit.
    for (const v of s.visits) if (v.status === "queued" || v.status === "processing") { v.status = "error"; v.error = "interrupted; open the page again to process it"; }
    sessions.set(s.code.toLowerCase(), s);
  }
  version++;
  listeners.forEach((f) => f());
}

// ---------- toolbar badge: is the tab's current page processed? ----------
function badge(s: Session) {
  const v = s.visits.find((x) => x.key === s.currentKey);
  const [text, color] = !v || s.revoked ? ["", "#888"] : v.status === "done" ? ["✓", "#1a7f37"] : v.status === "error" ? ["!", "#cf222e"] : ["…", "#bf8700"];
  chrome.action.setBadgeText({ tabId: s.tab.tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId: s.tab.tabId, color }).catch(() => {});
}

export function upsertBundle(s: Session) {
  bridge.send({
    type: "bundle_upsert",
    bundle: { code: s.code, tabs: [s.tab], createdAt: s.createdAt, expiresAt: s.expiresAt, revoked: s.revoked, pages: s.visits.filter((v) => v.status === "done").length },
  });
}
/** After (re)connecting to the server, tell it about every live code again. */
export function announceAll() { active().forEach(upsertBundle); }

// ---------- sharing ----------
export async function share(tab: { id: number; url: string; title: string; host: string }, minutes: number): Promise<Session> {
  const existing = active().find((s) => s.tab.tabId === tab.id);
  if (existing) return existing; // one code per tab
  // A tab shared before in this browser session keeps its processed pages and placeholders: unchanged pages are
  // not processed again (the content hash decides), and the same person keeps the same placeholder.
  const prev = all().filter((s) => s.tab.tabId === tab.id).sort((a, b) => b.createdAt - a.createdAt)[0];
  const s: Session = {
    code: `a#${counter++}`, tab: { tabId: tab.id, url: tab.url, title: rescan(tab.title), host: tab.host },
    createdAt: Date.now(), expiresAt: Date.now() + minutes * 60_000, revoked: false, closed: false,
    visits: prev ? prev.visits : [], currentKey: undefined,
    pz: prev ? prev.pz : new Pseudonymizer(policy()?.pii_mode ?? "tokenize", ""), handles: prev ? prev.handles : new Map(), reads: 0,
  };
  if (prev) sessions.delete(prev.code.toLowerCase()); // its pages now belong to the new code
  sessions.set(s.code.toLowerCase(), s);
  upsertBundle(s);
  changed();
  await inject(s);
  void captureNow(s, true);
  return s;
}
/** Stop sharing now. The code stops working immediately. */
export function revoke(code: string) {
  const s = sessions.get(code.toLowerCase());
  if (!s) return;
  s.revoked = true;
  bridge.send({ type: "bundle_revoke", code: s.code });
  badge(s);
  changed();
}
export function extend(code: string, minutes: number) {
  const s = sessions.get(code.toLowerCase());
  if (!s) return;
  s.expiresAt = Math.max(s.expiresAt, Date.now()) + minutes * 60_000;
  upsertBundle(s);
  changed();
}
export const handleValue = (code: string, name: string) => sessions.get(code.toLowerCase())?.handles.get(name);

/** Bring the user to a page of the pathway: focus its tab, and load its URL if the tab has moved on. */
export async function goto(code: string, key: string) {
  const s = sessions.get(code.toLowerCase());
  const v = s?.visits.find((x) => x.key === key);
  if (!s || !v) return;
  const tab = await chrome.tabs.get(s.tab.tabId).catch(() => null);
  if (!tab) { // the tab was closed: open the page in a new tab (not shared)
    await chrome.tabs.create({ url: v.url, active: true });
    return;
  }
  const same = (tab.url ?? "").split("#")[0] === v.url;
  await chrome.tabs.update(tab.id!, same ? { active: true } : { active: true, url: v.url });
  if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

async function inject(s: Session) {
  await chrome.scripting.executeScript({ target: { tabId: s.tab.tabId }, func: watchPage }).catch(() => {});
}

/** Tab events. Registered at the top level of the service worker so they also wake it up. */
export function onTabComplete(tabId: number) {
  for (const s of active()) if (s.tab.tabId === tabId && !s.closed) { void inject(s); void captureNow(s, true); }
}
export function onTabRemoved(tabId: number) {
  for (const s of all()) if (s.tab.tabId === tabId) { s.closed = true; changed(); }
}
export function onPageChanged(tabId: number) {
  for (const s of active()) if (s.tab.tabId === tabId && !s.closed) void captureNow(s, true);
}
/** Kept for tests and single-context use: wires the three handlers to chrome events. */
let wired = false;
export function wireTabEvents() {
  if (wired) return;
  wired = true;
  chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "complete") onTabComplete(tabId); });
  chrome.tabs.onRemoved.addListener((tabId) => onTabRemoved(tabId));
  chrome.runtime.onMessage.addListener((m, sender) => { if (m?.type === "bauth:changed" && sender.tab?.id != null) onPageChanged(sender.tab.id); });
}

// ---------- capture: taken at once, so the snapshot is the page you were on ----------
const capturing = new Map<string, Promise<void>>();
export function captureNow(s: Session, navigated: boolean): Promise<void> {
  const prev = capturing.get(s.code) ?? Promise.resolve();
  const next = prev.then(() => doCapture(s, navigated)).catch((e) => cfg?.log(`capture failed: ${e?.message ?? e}`));
  capturing.set(s.code, next);
  return next;
}

async function doCapture(s: Session, navigated: boolean) {
  if (s.revoked || s.closed || s.expiresAt <= Date.now()) return;
  const cap = await captureTab(s.tab.tabId);
  if (!cap.tree || !cap.lines) return;
  const p = policy();
  const sv = await siteVocabFor(s.tab.tabId, cap.tree, cap.url).catch(() => undefined);
  const guard = { site: sv ? { phrases: sv.phrases, classes: sv.classes, segments: sv.segments } : undefined, extraVocab: p?.vocab_allowlist ?? [] };
  const skel = buildSkeleton(cap.tree, cap.url, guard);
  const fingerprint = await skeletonHash(skel);
  const url = cap.url.split("#")[0];
  // A page row is the URL + layout + what the page calls itself (title and headings). Two views at one URL with the
  // same widgets (dashboards) are different pages; the same view revisited is the same row. Local only.
  const heads = cap.lines.filter((l) => l.startsWith("#")).slice(0, 3).join("|");
  const key = `${url}|${fingerprint}|${hashOf(`${cap.title ?? ""}\u0001${heads}`)}`;
  const contentHash = hashOf(cap.lines.join("\n"));
  const title = rescan(cap.title ?? "");
  s.tab = { ...s.tab, url: cap.url, title };
  let v = s.visits.find((x) => x.key === key);
  const now = Date.now();
  if (!v) {
    const vr = verifySkeleton(skel, [...rawStrings(cap.tree), ...cap.lines, cap.url, cap.title ?? ""], guard);
    v = {
      key, url, title, host: skel.host, path: skel.path, fingerprint, firstSeen: now, lastSeen: now, count: 1,
      status: "queued", contentHash, cap, skel, verified: isVerified(vr) ? vr : null, guardReason: isVerified(vr) ? "" : vr.reason,
      view: renderSkeleton(skel), vocab: { phrases: sv?.phrases.length ?? 0, classes: sv?.classes.length ?? 0, files: sv?.files ?? 0 },
      recipe: { state: "off" },
    };
    s.visits.push(v);
    if (s.visits.length > MAX_VISITS) s.visits.shift();
    enqueueProcess(s, v);
  } else {
    if (navigated && s.currentKey !== key) v.count++;
    v.lastSeen = now;
    v.title = title;
    v.cap = cap;
    // Processed already with this exact content: nothing to do (also after re-sharing the tab).
    if (contentHash !== v.processedHash || v.status === "error") {
      v.contentHash = contentHash;
      if (v.status !== "queued" && v.status !== "processing") enqueueProcess(s, v);
    }
  }
  s.currentKey = key;
  badge(s);
  changed();
}

// ---------- processing queue (on-device; one page at a time) ----------
const pq: { s: Session; v: Visit }[] = [];
let processing = false;
function enqueueProcess(s: Session, v: Visit) {
  v.status = "queued";
  if (!pq.some((j) => j.v === v)) pq.push({ s, v });
  void pumpProcess();
}
async function pumpProcess() {
  if (processing || !cfg) return;
  processing = true;
  try {
    while (pq.length) {
      const job = pq.shift()!;
      // A re-shared tab moves its pages to the new code: process under whichever session owns the page now.
      const s = all().find((x) => x.visits.includes(job.v)) ?? job.s;
      if (s.revoked || s.expiresAt <= Date.now()) { if (job.v.status === "queued") job.v.status = "error"; continue; }
      await processVisit(s, job.v);
    }
  } finally { processing = false; }
}

async function processVisit(s: Session, v: Visit) {
  const c = cfg!;
  if (!v.cap) { v.status = "error"; v.error = "open the page again to process it"; changed(); return; }
  v.status = "processing";
  badge(s);
  changed();
  const hashAtStart = v.contentHash;
  try {
    const tab: TabRef = { tabId: s.tab.tabId, url: v.url, title: v.title, host: s.tab.host };
    drainInferenceSources(); // clear any stale data
    const o = await processCapture(tab, { ...v.cap, title: v.title }, "", {
      nano: c.nano, inputQuota: c.quota(), maxChars: 12_000, judgeBudgetChars: 10_000,
      capture: async () => v.cap!, stash: () => {}, log: (m) => c.log(`${s.code} ${v.path}: ${m}`),
      piiMode: policy()?.pii_mode ?? "tokenize",
      recipes: {
        lookup: (t, cap) => lookupRecipe(t, cap, policy()),
        markStale,
        spotcheckRate: policy()?.spotcheck_rate ?? 0.05,
      },
    }, s.pz);
    // Tag receipt steps with actual inference sources reported by the SDK.
    const sources = drainInferenceSources();
    const usedCloud = sources.includes("IN_CLOUD");
    if (o.site.receipt.steps) {
      o.site.receipt.steps = o.site.receipt.steps.map((st) => {
        if (st.engine === "On-device" && usedCloud) return { ...st, engine: "Cloud" as const };
        return st;
      });
    }
    o.handles.forEach((val, k) => s.handles.set(k, val));
    v.site = { ...o.site, path: v.path, layout: v.fingerprint.slice(0, 12) };
    v.processedHash = hashAtStart;
    v.status = "done";
    v.error = undefined;
    if (o.recipeState === "applied") v.recipe = { state: "applied", rules: o.lookup?.recipe?.regions, note: o.lookup?.driftedFrom ? "layout drifted; all rules still match" : undefined };
    else if (o.recipeState === "stale") { v.recipe = { state: "stale", note: "spot check failed; a new recipe will be built" }; queueRecipe(v); }
    else if (o.recipeState === "none") queueRecipe(v);
    else v.recipe = { state: "off", note: "recipes not in use" };
  } catch (e: any) {
    v.status = "error";
    v.error = String(e?.message ?? e).slice(0, 200);
  }
  if (v.contentHash !== hashAtStart && v.status === "done") enqueueProcess(s, v); // content changed meanwhile
  upsertBundle(s);
  badge(s);
  changed();
}

// ---------- recipe queue (cloud; skeletons only; spaced out, backs off on rate limits) ----------
const MIN_GAP_MS = 8_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const MAX_ATTEMPTS = 6;
const rq: { fp: string; attempts: number }[] = [];
let recipesRunning = false;
let nextAt = 0;
let backoff = 0;

const visitsWith = (fp: string) => all().flatMap((s) => s.visits.filter((v) => v.fingerprint === fp).map((v) => ({ s, v })));
const setRecipe = (fp: string, r: RecipeStatus) => { visitsWith(fp).forEach(({ v }) => (v.recipe = r)); changed(); };

function recipeBlock(v: Visit): RecipeStatus | null {
  const p = policy();
  if (!firebaseConfigured) return { state: "off", note: "Firebase is not configured" };
  if (!p) return { state: "off", note: "waiting for policy (pair first)" };
  if (p.allow_cloud_recipes === "off") return { state: "off", note: "cloud recipes are off by policy" };
  if (p.never_send_hosts.includes(v.host)) return { state: "blocked", note: `${v.host} is on the never-send list` };
  if (!v.verified) return { state: "blocked", note: `egress guard rejected the layout (${v.guardReason})` };
  return null;
}

/** When each layout was last sent. A layout is sent at most once per REQUEST_AGAIN_MS unless the user asks or its recipe went stale. */
const lastRequested = new Map<string, number>();
const REQUEST_AGAIN_MS = 30 * 60_000;

function queueRecipe(v: Visit, userAsked = false) {
  const block = recipeBlock(v);
  if (block) { v.recipe = block; return; }
  if (policy()!.allow_cloud_recipes === "ask" && !userAsked) { v.recipe = { state: "ask", note: "send the layout to build a recipe?" }; return; }
  const last = lastRequested.get(v.fingerprint);
  if (!userAsked && v.recipe.state !== "stale" && last && Date.now() - last < REQUEST_AGAIN_MS) {
    // Never loop: if a recipe was just built but did not apply, the page stays on the on-device path.
    if (v.recipe.state !== "ready" && v.recipe.state !== "applied") v.recipe = { state: "failed", note: "a recipe was requested recently for this layout; press Send layout to try again" };
    return;
  }
  lastRequested.set(v.fingerprint, Date.now());
  if (!rq.some((j) => j.fp === v.fingerprint)) rq.push({ fp: v.fingerprint, attempts: 0 });
  setRecipe(v.fingerprint, { state: "queued" });
  void pumpRecipes();
}
/** "Send layout" button (policy "ask", or retry after a failure). */
export function sendLayout(code: string, key: string) {
  const s = sessions.get(code.toLowerCase());
  const v = s?.visits.find((x) => x.key === key);
  if (s && !s.revoked && s.expiresAt > Date.now() && v) { queueRecipe(v, true); changed(); }
}
/** "Process again": uses the page's snapshot, or captures it again if the tab is showing it. */
export function reread(code: string, key: string) {
  const s = sessions.get(code.toLowerCase());
  const v = s?.visits.find((x) => x.key === key);
  if (!s || s.revoked || s.expiresAt <= Date.now() || !v) return;
  if (v.cap) { enqueueProcess(s, v); changed(); }
  else if (s.currentKey === key) { v.processedHash = undefined; void captureNow(s, false); }
  else { v.error = "open the page again to process it (its snapshot was cleared when the browser worker restarted)"; changed(); }
}

const RATE_LIMITED = /429|quota|rate.?limit|resource.?exhausted|overloaded|high demand|503|timeout/i;

async function pumpRecipes() {
  if (recipesRunning || !cfg) return;
  recipesRunning = true;
  try {
    while (rq.length) {
      const job = rq[0];
      const wait = nextAt - Date.now();
      if (wait > 0) { setRecipe(job.fp, { state: "waiting", until: nextAt, note: backoff ? "rate limited; retrying automatically" : "spacing requests" }); await sleep(wait); }
      const v = visitsWith(job.fp)[0]?.v;
      if (!v || !v.verified || recipeBlock(v)) { rq.shift(); continue; }
      const p = policy()!;
      const models = [p.recipe_model, p.recipe_model_fallback].filter(Boolean);
      const hash = v.fingerprint;
      setRecipe(hash, { state: "sending" });
      try {
        const r = await cfg.requestRecipe(v.verified, models);
        const parsed = parseRecipe(r.text, v.skel);
        await store.logEgress({ at: Date.now(), host: v.host, path: v.path, hash, bytes: r.bytesSent, model: r.model, ok: parsed.ok, note: parsed.ok ? `${parsed.recipe.regions.length} rules in ${(r.ms / 1000).toFixed(1)}s` : parsed.reason });
        rq.shift();
        backoff = 0;
        nextAt = Date.now() + MIN_GAP_MS;
        if (!parsed.ok || !parsed.recipe.regions.length) { setRecipe(hash, { state: "failed", note: parsed.ok ? "Gemini returned no usable rules" : `rejected: ${parsed.reason}` }); continue; }
        const recipe: Recipe = { ...parsed.recipe, site: v.host, pathTemplate: v.path, fingerprint: hash, model: r.model, createdAt: Date.now() };
        await store.putRecipe(recipe);
        await bridge.recipeRpc({ type: "recipe_put", host: v.host, path: v.path, fingerprint: hash, recipe: { regions: recipe.regions, fields: recipe.fields }, skeleton: v.verified, model: r.model }).catch(() => {});
        setRecipe(hash, { state: "ready", rules: recipe.regions, note: `from ${r.model} in ${(r.ms / 1000).toFixed(1)}s` });
        // Re-process the pages of this layout so the recipe takes effect.
        visitsWith(hash).forEach(({ s, v: x }) => { if (x.cap) enqueueProcess(s, x); });
      } catch (e: any) {
        const msg = String(e?.message ?? e);
        await store.logEgress({ at: Date.now(), host: v.host, path: v.path, hash, bytes: 0, model: models[0], ok: false, note: msg.slice(0, 160) });
        job.attempts++;
        if (RATE_LIMITED.test(msg) && job.attempts < MAX_ATTEMPTS) {
          backoff = Math.min(MAX_BACKOFF_MS, Math.max(30_000, backoff * 2));
          nextAt = Date.now() + backoff;
          setRecipe(hash, { state: "waiting", until: nextAt, note: `rate limited (attempt ${job.attempts}); retrying automatically` });
        } else {
          rq.shift();
          nextAt = Date.now() + MIN_GAP_MS;
          setRecipe(hash, { state: "failed", note: msg.slice(0, 160) });
        }
      }
    }
  } finally { recipesRunning = false; }
}

// ---------- agent read: the tab's whole pathway ----------
export async function answerRead(code: string, purpose: string): Promise<CaptureResult> {
  const s = sessions.get(code.toLowerCase());
  if (!s) throw new Error("UNKNOWN_CODE");
  if (s.revoked) throw new Error("REVOKED");
  if (s.expiresAt <= Date.now()) throw new Error("EXPIRED");
  readStarted(s);
  try {
    return await assembleRead(s, purpose);
  } finally {
    readFinished(s);
  }
}

/** How long the green "reading" light stays on after a read: assembling is instant, so it would never be seen. */
const READ_GLOW_MS = 2_500;
const readGlowTimers = new Map<string, ReturnType<typeof setTimeout>>();
function readStarted(s: Session) {
  clearTimeout(readGlowTimers.get(s.code));
  s.reading = "waiting";
  changed();
}
function readFinished(s: Session) {
  s.reading = "reading";
  changed();
  clearTimeout(readGlowTimers.get(s.code));
  readGlowTimers.set(s.code, setTimeout(() => { s.reading = undefined; readGlowTimers.delete(s.code); changed(); }, READ_GLOW_MS));
}

async function assembleRead(s: Session, purpose: string): Promise<CaptureResult> {
  if (!s.closed) await captureNow(s, false); // refresh the page the tab shows now
  const t0 = Date.now();
  // Blue while the read waits for pages still being processed; green once it is gathering and returning them.
  const pendingNow = () => s.visits.some((v) => v.status === "queued" || v.status === "processing");
  if (!pendingNow()) { s.reading = "reading"; changed(); }
  while (pendingNow() && Date.now() - t0 < 100_000) await sleep(500);
  s.reading = "reading";
  changed();
  const notes: string[] = [];
  const pending = s.visits.filter((v) => v.status === "queued" || v.status === "processing").length;
  if (pending) notes.push(`${pending} page(s) still processing on-device; read again shortly for them`);
  const failed = s.visits.filter((v) => v.status === "error");
  if (failed.length) notes.push(`${failed.length} page(s) could not be processed: ${failed.map((v) => v.error).join("; ").slice(0, 200)}`);
  // Most recent first until the size budget is used, then presented in visiting order.
  const done = s.visits.filter((v) => v.status === "done" && v.site).sort((a, b) => b.lastSeen - a.lastSeen);
  const picked: Visit[] = [];
  let used = 0;
  for (const v of done) {
    if (used + v.site!.markdown.length > MAX_READ_CHARS && picked.length) { notes.push(`older pages omitted for size (${done.length - picked.length})`); break; }
    picked.push(v);
    used += v.site!.markdown.length;
  }
  picked.sort((a, b) => a.firstSeen - b.firstSeen);
  let revealedTotal = 0;
  const sites: SiteResult[] = picked.map((v) => {
    const md = revealMentioned(v.site!.markdown, s.pz.values, purpose);
    const ti = revealMentioned(v.site!.title, s.pz.values, purpose);
    revealedTotal += md.revealed;
    return { ...v.site!, markdown: md.text, title: ti.text, seenAt: v.lastSeen, visits: v.count };
  });
  if (revealedTotal) notes.push(`${revealedTotal} value(s) you named in the request are shown as is (already known to the agent)`);
  if (!sites.length && !pending) notes.push("no page of this tab has been processed yet");
  s.reads++;
  changed();
  return { code: s.code, sites, notes };
}

/** Placeholder -> real value for one code (shown only in the side panel). */
export const placeholders = (code: string) => [...(sessions.get(code.toLowerCase())?.pz.values ?? new Map())];

// ---------- what the side panel shows ----------
export type VisitView = Omit<Visit, "cap" | "skel" | "verified"> & { verified: boolean; canReprocess: boolean };
export interface SessionView {
  code: string; tab: TabRef; createdAt: number; expiresAt: number; revoked: boolean; closed: boolean; currentKey?: string; reads: number; reading?: "waiting" | "reading";
  visits: VisitView[]; placeholders: [string, string][]; handles: string[];
}
export function views(now = Date.now()): SessionView[] {
  // This is the side-panel's browser-session history, not the set of live codes. A revoked or expired
  // session can no longer be read or changed, but its receipts remain useful proof of what happened.
  return all().map((s) => ({
    code: s.code, tab: s.tab, createdAt: s.createdAt, expiresAt: s.expiresAt, revoked: s.revoked, closed: s.closed, currentKey: s.currentKey, reads: s.reads, reading: s.reading,
    visits: s.visits.map(({ cap, skel: _skel, verified, ...v }) => ({ ...v, verified: !!verified, canReprocess: !s.revoked && s.expiresAt > now && (!!cap || s.currentKey === v.key) })),
    placeholders: [...s.pz.values], handles: [...s.handles.keys()],
  }));
}
