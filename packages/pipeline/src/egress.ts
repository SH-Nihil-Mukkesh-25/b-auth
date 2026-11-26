/**
 * Egress guard (CLOUD_RECIPE_PLAN §2). The ONLY thing allowed to reach a cloud model is a VerifiedSkeleton:
 * page STRUCTURE with every page value replaced. Built by code, then independently verified by code.
 *
 *   buildSkeleton(tree, url)        -> Skeleton          (§2.3 replacement rules)
 *   verifySkeleton(skel, pageTexts) -> VerifiedSkeleton | Reject   (closed grammar + page-token cross-check)
 *
 * VerifiedSkeleton is a branded type that only verifySkeleton can produce, so the cloud door
 * (requestRecipe) cannot be handed anything else.
 */
import { z } from "zod";
import vocabFile from "./vocab.json";

// ---------- raw page tree (local only: produced by the in-page extractor, contains real values) ----------
export interface RawNode {
  t: string; // tag name (lowercase)
  r?: string; // role attribute
  c?: string; // class attribute
  a?: string; // aria-label
  x?: string[]; // direct visible text pieces
  k?: RawNode[]; // visible element children
  i?: number; // node id assigned by the extractor (links text lines back to structure, local only)
}

// ---------- skeleton (what may be sent) ----------
export interface SkelNode {
  t: string; // tag from TAGS, or "x-custom"
  r?: string; // role from ROLES
  c?: string[]; // class tokens from vocab, or "⟨h⟩"
  l?: string; // label: vocab words only, else "⟨label⟩"
  x?: string; // text shape token
  n?: Bucket; // repetition bucket when siblings were collapsed
  k?: SkelNode[];
}
export interface Skeleton { v: 1; host: string; path: string; root: SkelNode }

declare const verified: unique symbol;
export type VerifiedSkeleton = Skeleton & { readonly [verified]: true };

export type Bucket = "2-5" | "6-20" | "21-100" | "100+";
const BUCKETS = ["2-5", "6-20", "21-100", "100+"] as const;

// ---------- closed vocabularies ----------
const VOCAB_BASE: ReadonlySet<string> = new Set((vocabFile as { words: string[] }).words);
export const TAGS: ReadonlySet<string> = new Set(
  ("html body div span p a b i em strong small u s mark code pre kbd samp var sub sup br hr blockquote q cite abbr time " +
    "address h1 h2 h3 h4 h5 h6 header footer main nav aside section article figure figcaption details summary dialog menu " +
    "ul ol li dl dt dd table caption thead tbody tfoot tr th td colgroup col form fieldset legend label button output " +
    "meter progress slot x-custom").split(" "),
);
export const ROLES: ReadonlySet<string> = new Set(
  ("alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo " +
    "definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log " +
    "main marquee math menu menubar menuitem menuitemcheckbox menuitemradio navigation none note option presentation " +
    "progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton " +
    "status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem").split(" "),
);
/** Words that only the skeleton grammar itself uses. */
const GRAMMAR: ReadonlySet<string> = new Set(["text", "len", "has", "digits", "label", "seg", "xl", "custom", "host", "path", "root"]);
export const LABEL_TAGS = new Set(["th", "label", "dt", "legend", "caption", "summary", "h1", "h2", "h3", "h4", "h5", "h6"]);
export const LABEL_ROLES = new Set(["columnheader", "rowheader", "heading"]);
const INLINE_FLATTEN = new Set(["b", "i", "em", "strong", "small", "u", "s", "mark", "code", "kbd", "samp", "var", "sub", "sup", "abbr", "cite", "q", "time"]);

export const HASH_TOKEN = "⟨h⟩";
export const LABEL_PLACEHOLDER = "⟨label⟩";
const TEXT_RE = /^⟨text len:(S|M|L|XL)( has:(digits|@|digits,@))?⟩$/;

/**
 * URL path segments are kept only if they are known ROUTE words. Vocabulary alone is not enough: "my-team" or
 * "billing-dashboard" are made of vocabulary words but are names a user chose.
 */
export const ROUTES: ReadonlySet<string> = new Set(
  ("settings environment-variables api-keys apikeys keys tokens deployments deployment projects project tickets ticket " +
    "customers customer billing invoices invoice payments payment orders order products product users user members " +
    "team teams account accounts profile security integrations domains logs analytics usage docs runbook overview " +
    "activity general notifications storage functions issues issue pulls pull commits commit branches tree blob files " +
    "inbox mail sent drafts dashboard admin api developers webhooks apps app home search reports report support help " +
    "edit new view details history audit-log audit preferences organization organizations org orgs workspace workspaces").split(" "),
);

export interface GuardOptions { extraVocab?: string[]; maxBytes?: number; maxDepth?: number }
export const vocabOf = (o?: GuardOptions) => (o?.extraVocab?.length ? new Set([...VOCAB_BASE, ...o.extraVocab.map((w) => w.toLowerCase())]) : VOCAB_BASE);

/** True if a single lowercase token is in the shipped vocabulary. */
export const isVocab = (t: string) => VOCAB_BASE.has(t);

// ---------- helpers ----------
export const tokensOf = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** Class tokens also split camelCase. */
export const classTokens = (s: string): string[] =>
  s.split(/\s+/).flatMap((c) => c.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/)).map((t) => t.toLowerCase()).filter(Boolean);
const looksHashed = (t: string) => t.length >= 5 && /\d/.test(t) && /[a-z]/.test(t);

const lenBucket = (n: number) => (n <= 40 ? "S" : n <= 200 ? "M" : n <= 1000 ? "L" : "XL");
const LEN_ORDER = ["S", "M", "L", "XL"];
export function textShape(s: string): string | undefined {
  const t = s.replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  const has = [/\d/.test(t) ? "digits" : "", t.includes("@") ? "@" : ""].filter(Boolean).join(",");
  return `⟨text len:${lenBucket(t.length)}${has ? ` has:${has}` : ""}⟩`;
}
function mergeShapes(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  const pa = a.match(TEXT_RE)!, pb = b.match(TEXT_RE)!;
  const len = LEN_ORDER[Math.max(LEN_ORDER.indexOf(pa[1]), LEN_ORDER.indexOf(pb[1]))];
  const flags = new Set([...(pa[3]?.split(",") ?? []), ...(pb[3]?.split(",") ?? [])]);
  const has = ["digits", "@"].filter((f) => flags.has(f)).join(",");
  return `⟨text len:${len}${has ? ` has:${has}` : ""}⟩`;
}
export function bucket(n: number): Bucket | undefined {
  return n <= 1 ? undefined : n <= 5 ? "2-5" : n <= 20 ? "6-20" : n <= 100 ? "21-100" : "100+";
}

/** Host + path template. Numbers/uuids -> :id, segments not fully made of vocab words -> :seg. Query/fragment dropped. */
export function urlTemplate(url: string, _opts?: GuardOptions): { host: string; path: string } {
  const u = new URL(url);
  const segs = u.pathname.split("/").filter(Boolean).map((seg) => {
    const s = decodeURIComponent(seg).toLowerCase();
    if (/\d/.test(s) || /^[0-9a-f-]{16,}$/.test(s)) return ":id";
    return ROUTES.has(s) ? s : ":seg";
  });
  return { host: u.hostname.toLowerCase(), path: "/" + segs.join("/") };
}

// ---------- build ----------
export function fullText(n: RawNode): string {
  return [...(n.x ?? []), ...(n.k ?? []).map(fullText)].join(" ");
}

function buildNode(n: RawNode, vocab: ReadonlySet<string>): SkelNode {
  const tag = TAGS.has(n.t) ? n.t : "x-custom";
  const out: SkelNode = { t: tag };
  const role = n.r?.trim().toLowerCase();
  if (role && ROLES.has(role)) out.r = role;

  if (n.c) {
    const toks = classTokens(n.c);
    const kept = new Set<string>();
    for (const t of toks) {
      if (vocab.has(t)) kept.add(t);
      else if (looksHashed(t)) kept.add(HASH_TOKEN);
    }
    if (kept.size) out.c = [...kept].sort();
  }

  const isLabel = LABEL_TAGS.has(n.t) || (out.r !== undefined && LABEL_ROLES.has(out.r));
  if (isLabel || n.a) {
    const src = isLabel ? fullText(n) : n.a!;
    const toks = tokensOf(src);
    if (toks.length) out.l = toks.every((t) => vocab.has(t)) ? toks.join(" ") : LABEL_PLACEHOLDER;
    if (isLabel) return out; // a label's own content is represented by the label only
  }

  // Flatten inline formatting into this node's text; keep structural children.
  const texts = [...(n.x ?? [])];
  const kids: SkelNode[] = [];
  const visit = (c: RawNode) => {
    if (INLINE_FLATTEN.has(c.t) && !c.r && !c.c) {
      texts.push(...(c.x ?? []));
      (c.k ?? []).forEach(visit);
    } else kids.push(buildNode(c, vocab));
  };
  (n.k ?? []).forEach(visit);
  const shape = textShape(texts.join(" "));
  if (shape) out.x = shape;
  const collapsed = collapseRepeats(kids);
  if (collapsed.length) out.k = collapsed;

  // Pure wrappers (no role/class/label/text, one child) are hoisted: depth is markup noise.
  if (!out.r && !out.c && !out.l && !out.x && out.k?.length === 1 && (tag === "div" || tag === "span" || tag === "x-custom")) {
    return out.k[0];
  }
  return out;
}

/** Structural signature: everything except text shapes and repetition counts. */
// Built as a flat string and memoised. (It used to JSON.stringify each child's signature inside its parent's, which
// doubles the escaping backslashes per level: 2^39 characters on a real AG Grid dashboard -> "Invalid string length".)
// Fields are vocabulary words, tags, roles or fixed tokens, so the control-character separators cannot collide.
const sigCache = new WeakMap<SkelNode, string>();
function sig(n: SkelNode): string {
  let s = sigCache.get(n);
  if (s === undefined) {
    s = [n.t, n.r ?? "", (n.c ?? []).join("\u0002"), n.l ?? "", n.x ? "1" : "0"].join("\u0001") +
      "\u0003" + (n.k ?? []).map(sig).join("\u0004") + "\u0005";
    sigCache.set(n, s);
  }
  return s;
}
function mergeNodes(a: SkelNode, b: SkelNode): SkelNode {
  const out: SkelNode = { ...a };
  const x = mergeShapes(a.x, b.x);
  if (x) out.x = x;
  if (a.k && b.k) out.k = a.k.map((c, i) => mergeNodes(c, b.k![i]));
  return out;
}
/** Cells are columns, not repetitions: merging them would lose the column position a recipe refers to. */
const isCell = (n: SkelNode) => n.t === "td" || n.t === "th" || n.r === "cell" || n.r === "gridcell" || n.r === "columnheader";

function collapseRepeats(kids: SkelNode[]): SkelNode[] {
  if (kids.some(isCell)) return kids;
  const out: SkelNode[] = [];
  let i = 0;
  while (i < kids.length) {
    let j = i + 1;
    let rep = { ...kids[i] };
    let count = 1;
    while (j < kids.length && sig(kids[j]) === sig(kids[i])) {
      rep = mergeNodes(rep, kids[j]);
      count++;
      j++;
    }
    const b = bucket(count);
    if (b) rep.n = b;
    else delete rep.n;
    out.push(rep);
    i = j;
  }
  return out;
}

/**
 * has:digits/@ on a single text varies with the data (a random link may or may not contain a digit), so flags
 * are kept only inside repeated groups, where they are merged across rows and describe a column, not a value.
 */
function finalize(n: SkelNode, inRepeat: boolean): void {
  const rep = inRepeat || n.n !== undefined;
  if (!rep && n.x) n.x = n.x.replace(/ has:[^⟩]+/, "");
  n.k?.forEach((c) => finalize(c, rep));
}

export function buildSkeleton(tree: RawNode, url: string, opts?: GuardOptions): Skeleton {
  const vocab = vocabOf(opts);
  const { host, path } = urlTemplate(url, opts);
  const root = buildNode(tree, vocab);
  finalize(root, false);
  return { v: 1, host, path, root };
}

// ---------- verify ----------
export type Reject = { ok: false; reason: string };

function schemaFor(vocab: ReadonlySet<string>) {
  const word = (w: string) => vocab.has(w);
  const node: z.ZodType<SkelNode> = z.lazy(() =>
    z.object({
      t: z.string().refine((t) => TAGS.has(t), "unknown tag"),
      r: z.string().refine((r) => ROLES.has(r), "unknown role").optional(),
      c: z.array(z.string().refine((c) => c === HASH_TOKEN || word(c), "class token not in vocabulary")).optional(),
      l: z.string().refine((l) => l === LABEL_PLACEHOLDER || (l.length > 0 && l.split(" ").every(word)), "label not in vocabulary").optional(),
      x: z.string().regex(TEXT_RE, "bad text token").optional(),
      n: z.enum(BUCKETS).optional(),
      k: z.array(node).optional(),
    }).strict(),
  );
  return z.object({
    v: z.literal(1),
    host: z.string().regex(/^[a-z0-9.-]{1,253}$/, "bad host"),
    path: z.string().regex(/^\/[a-z:/-]*$/, "bad path").refine(
      (p) => p.split("/").filter(Boolean).every((s) => s === ":id" || s === ":seg" || ROUTES.has(s)),
      "path segment not a known route",
    ),
    root: node,
  }).strict();
}

function depthOf(n: SkelNode): number {
  return 1 + Math.max(0, ...(n.k ?? []).map(depthOf));
}

/**
 * Verify before any send. pageTexts = every visible text line plus every raw attribute string the capture saw
 * (class names, aria-labels, url, title). Any page token (3+ chars) that appears in the serialised skeleton
 * outside the host field and is not an approved vocabulary/grammar word rejects the whole payload.
 */
export function verifySkeleton(skel: Skeleton, pageTexts: string[], opts?: GuardOptions): VerifiedSkeleton | Reject {
  const vocab = vocabOf(opts);
  const parsed = schemaFor(vocab).safeParse(skel);
  if (!parsed.success) return { ok: false, reason: `schema: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  const json = JSON.stringify({ ...skel, host: "" });
  if (json.length > (opts?.maxBytes ?? 30_000)) return { ok: false, reason: `too large (${json.length} bytes)` };
  if (depthOf(skel.root) > (opts?.maxDepth ?? 60)) return { ok: false, reason: "too deep" };

  const pageTokens = new Set(pageTexts.flatMap(tokensOf).filter((t) => t.length >= 3));
  const routeTokens = new Set([...ROUTES].flatMap((r) => r.split("-")));
  const allowed = (t: string) => vocab.has(t) || TAGS.has(t) || ROLES.has(t) || GRAMMAR.has(t) || routeTokens.has(t);
  const leaks = [...new Set(tokensOf(json))].filter((t) => t.length >= 3 && pageTokens.has(t) && !allowed(t));
  if (leaks.length) return { ok: false, reason: `page tokens in payload: ${leaks.length}` };
  return skel as VerifiedSkeleton;
}
export const isVerified = (v: VerifiedSkeleton | Reject): v is VerifiedSkeleton => !("ok" in v);

/** Canonical JSON + SHA-256 (WebCrypto; available in browsers and Node 18+). */
export async function skeletonHash(s: Skeleton): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Strings the cross-check must know about: everything the capture saw, values included. */
export function rawStrings(tree: RawNode): string[] {
  const out: string[] = [];
  const walk = (n: RawNode) => {
    if (n.c) out.push(n.c);
    if (n.a) out.push(n.a);
    if (n.r) out.push(n.r);
    out.push(...(n.x ?? []));
    (n.k ?? []).forEach(walk);
  };
  walk(tree);
  return out;
}
