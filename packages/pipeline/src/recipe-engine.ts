/**
 * Recipe engine (CLOUD_RECIPE_PLAN §3.2, §3.3). Runs locally on a read. A recipe can only ADD protection:
 *
 *   drop / redact / handle / untrusted   always apply
 *   keep                                  only means "structured app data: may skip the on-device relevance pass".
 *                                         Detectors, the injection check and enforce() still run on every line,
 *                                         and free text (long pieces) always goes to Nano.
 *
 * Lines from the live-DOM extractor are linked back to structure through "parts" (node id + text piece), so a
 * rule such as { header: "name" } -> redact replaces exactly the Name cell of a table row, not the whole row.
 */
import type { RawNode, GuardOptions } from "./egress";
import { gateOf, keptClassTokens, fullText, LABEL_TAGS, LABEL_ROLES, ROLES, HASH_TOKEN } from "./egress";
import { valueType, type Gate } from "./site-vocab";
import type { RecipeBody } from "./recipe";
import type { Pseudonymizer } from "./pseudonym";

/** [node id, visible text piece] in document order, one list per extracted line. */
export type LinePart = [number, string];

export interface NodeCtx {
  tags: Set<string>;
  roles: Set<string>;
  classes: Set<string>;
  header?: string; // column header of the table cell this node is in
  label?: string; // field label this node is the value of (label/dt sibling, aria-label, heading section)
  isLabel?: boolean; // the node is label text itself (a th, a label, a heading): header/label rules do not apply
}

const CELL_TAGS = new Set(["td", "th"]);
const CELL_ROLES = new Set(["cell", "gridcell", "columnheader", "rowheader"]);
const isRow = (n: RawNode) => n.t === "tr" || n.r?.toLowerCase() === "row";
const isTable = (n: RawNode) => n.t === "table" || ["table", "grid", "treegrid"].includes(n.r?.toLowerCase() ?? "");
const isCell = (n: RawNode) => CELL_TAGS.has(n.t) || CELL_ROLES.has(n.r?.toLowerCase() ?? "");
const isHeaderCell = (n: RawNode) => n.t === "th" || n.r?.toLowerCase() === "columnheader";
const isLabelEl = (n: RawNode) => LABEL_TAGS.has(n.t) || LABEL_ROLES.has(n.r?.toLowerCase() ?? "");

/** Same normalisation the skeleton uses for labels, so recipe terms and read-time terms compare equal. */
function normLabel(text: string, gate: Gate): string | undefined {
  return gate.label(text); // withheld labels can never be matched
}

function rowsOf(table: RawNode): RawNode[] {
  const out: RawNode[] = [];
  const walk = (n: RawNode) => {
    for (const c of n.k ?? []) {
      if (isTable(c)) continue; // nested tables have their own headers
      if (isRow(c)) out.push(c);
      else walk(c);
    }
  };
  walk(table);
  return out;
}
/**
 * Cells of a row in column order. Grids such as AG Grid wrap cells in presentation elements inside the row
 * (row > div[presentation] > gridcell), so wrappers are descended through; nested rows, tables and cells are not.
 */
function cellsOf(row: RawNode): RawNode[] {
  const out: RawNode[] = [];
  const walk = (n: RawNode) => {
    for (const c of n.k ?? []) {
      if (isCell(c)) out.push(c);
      else if (!isRow(c) && !isTable(c)) walk(c);
    }
  };
  walk(row);
  return out;
}

type Inherited = { header?: string; label?: string; isLabel?: boolean; row?: { col: number; headers: (string | undefined)[] } };

/** Structural context for every node id in the captured tree. Local only (the tree contains real values). */
export function nodeContexts(tree: RawNode, opts?: GuardOptions): Map<number, NodeCtx> {
  const gate = gateOf(opts);
  const out = new Map<number, NodeCtx>();
  const headersFor = new Map<RawNode, (string | undefined)[]>();

  const visit = (n: RawNode, parent: NodeCtx, inh: Inherited) => {
    let { header, isLabel } = inh;
    let row = inh.row;
    if (isCell(n) && row) {
      // A cell takes the header of its column; header cells are labels themselves.
      if (isHeaderCell(n)) { header = undefined; isLabel = true; }
      else header = row.headers[row.col];
      row.col++;
      row = undefined; // content inside a cell is not a new column
    }
    const ctx: NodeCtx = {
      tags: new Set(parent.tags).add(n.t),
      roles: new Set(parent.roles),
      classes: new Set(parent.classes),
      header,
      label: inh.label,
      isLabel,
    };
    const role = n.r?.trim().toLowerCase();
    if (role && ROLES.has(role)) ctx.roles.add(role);
    if (n.c) for (const t of keptClassTokens(n.c, gate)) if (t !== HASH_TOKEN) ctx.classes.add(t);
    if (isLabelEl(n)) ctx.isLabel = true;
    else if (n.a && !isCell(n)) { const l = normLabel(n.a, gate); ctx.label = l; ctx.header = undefined; }
    if (n.i !== undefined) out.set(n.i, ctx);

    if (isTable(n)) {
      const rows = rowsOf(n);
      const head = rows.find((r) => { const cs = cellsOf(r); return cs.length > 0 && cs.every(isHeaderCell); });
      headersFor.set(n, head ? cellsOf(head).map((c) => normLabel(fullText(c), gate)) : []);
      currentTable.push(n);
      try { visitKids(n, ctx, undefined); } finally { currentTable.pop(); }
      return;
    }
    if (isRow(n)) {
      const headers = currentTable.length ? headersFor.get(currentTable[currentTable.length - 1]) ?? [] : [];
      visitKids(n, ctx, { col: 0, headers });
      return;
    }
    visitKids(n, ctx, row);
  };

  const visitKids = (n: RawNode, ctx: NodeCtx, row: Inherited["row"]) => {
    // Siblings that follow a label element (dt -> dd, label -> value, heading -> section) are its values.
    let pending: string | undefined;
    for (const c of n.k ?? []) {
      if (isLabelEl(c) && !isCell(c)) {
        pending = normLabel(fullText(c), gate);
        visit(c, ctx, { header: ctx.header, label: ctx.label, isLabel: ctx.isLabel, row });
      } else visit(c, ctx, { header: ctx.header, label: row ? ctx.label : pending ?? ctx.label, isLabel: ctx.isLabel, row });
    }
  };
  const currentTable: RawNode[] = [];
  const root: NodeCtx = { tags: new Set(), roles: new Set(), classes: new Set() };
  visit(tree, root, {});
  return out;
}

// ---------- applying a recipe ----------
type Region = RecipeBody["regions"][number];
const STRENGTH = { keep: 0, untrusted: 1, redact: 2, handle: 3, drop: 4 } as const;
/** Containers too broad for "keep": a rule like { tag: "body" } -> keep would skip Nano for the whole page. */
const BROAD = new Set(["html", "body", "main", "div", "span", "section", "article", "x-custom", "p", "ul", "ol", "table", "tbody", "form"]);
export const FREE_TEXT_CHARS = 120;

export function regionMatches(r: Region, ctx: NodeCtx, pieceType?: string): boolean {
  const m = r.match;
  // Value type of this piece, computed locally the same way as in the skeleton ("type:email" etc.).
  if (m.type && pieceType !== m.type) return false;
  if (m.tag && !ctx.tags.has(m.tag)) return false;
  if (m.role && !ctx.roles.has(m.role)) return false;
  if (m.classToken && !ctx.classes.has(m.classToken)) return false;
  // In the skeleton a column header and a field label are the same thing (a label word on a th/label/dt node), and
  // Gemini uses either key for either (seen live: { label: "name" } for a table column). Both name the value.
  for (const term of [m.header, m.label]) {
    if (term && (ctx.isLabel || (ctx.header !== term && ctx.label !== term))) return false;
  }
  return true;
}
/** Value types that are structured data on their own; "keep by type" is only honoured for these. */
const STRUCTURED_TYPES = new Set(["date", "time", "money", "percent", "number", "id"]);
/** Generic container roles: like a broad tag, they say nothing about which data a region holds. */
const BROAD_ROLES = new Set(["cell", "gridcell", "row", "rowgroup", "grid", "table", "treegrid", "list", "listitem", "group", "presentation", "none", "main", "region", "document", "application"]);
/** Free-text-like value types: a keep on these needs a specific header, label or class (seen live: gridcell + text -> keep covered a notes column). */
const TEXTLIKE_TYPES = new Set(["text", "word", "name", "mixed"]);
/**
 * A "keep" that would let Nano skip broad, unidentified content is ignored (counted in the receipt). Specific means a
 * header, label or class token; a structured value type (date, money, id...) is specific enough on its own.
 */
const keepTooBroad = (r: Region) => {
  if (r.action !== "keep") return false;
  const m = r.match;
  if (m.header || m.label || m.classToken) return false;
  if (m.type && TEXTLIKE_TYPES.has(m.type)) return true;
  if (m.type && STRUCTURED_TYPES.has(m.type)) return false;
  const roleBroad = !m.role || BROAD_ROLES.has(m.role);
  const tagBroad = !m.tag || BROAD.has(m.tag) || ["td", "th", "tr", "li", "dd"].includes(m.tag);
  return roleBroad && tagBroad;
};

export type LineClass = "dropped" | "structured" | "untrusted" | "nano";
export interface AppliedLine { n: number; text: string; cls: LineClass; keepPieces: number }
export interface ApplyResult {
  lines: AppliedLine[];
  handles: Map<string, string>;
  redacted: number;
  counts: Record<LineClass, number>;
  ignoredRules: number;
}

/**
 * Apply a recipe to extracted lines. parts[i] links line i to node ids (null for lines without structure, e.g.
 * embedded frames: those always go to Nano). Unmatched pieces mean the line is not fully understood: it goes to Nano.
 */
export function applyRecipe(
  lines: string[], parts: (LinePart[] | null)[], ctxs: Map<number, NodeCtx>, recipe: RecipeBody, host: string, pz?: Pseudonymizer,
): ApplyResult {
  const regions = recipe.regions.filter((r) => !keepTooBroad(r));
  const ignoredRules = recipe.regions.length - regions.length;
  const h = host.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
  const handles = new Map<string, string>();
  const counters: Record<string, number> = {};
  const counts: Record<LineClass, number> = { dropped: 0, structured: 0, untrusted: 0, nano: 0 };
  let redacted = 0;
  const out: AppliedLine[] = [];

  lines.forEach((line, idx) => {
    const n = idx + 1;
    const ps = parts[idx];
    if (!ps?.length) { counts.nano++; out.push({ n, text: line, cls: "nano", keepPieces: 0 }); return; }
    let text = line, cursor = 0, allCovered = true, untrusted = false, keepPieces = 0, allDropped = true, longKeep = false;
    let wholeLine: string | null = null;
    for (const [id, piece] of ps) {
      const ctx = ctxs.get(id);
      const pt = valueType(piece);
      const hits = ctx ? regions.filter((r) => regionMatches(r, ctx, pt)) : [];
      if (!hits.length) { allCovered = false; allDropped = false; continue; }
      const top = hits.reduce((a, b) => (STRENGTH[b.action] > STRENGTH[a.action] ? b : a));
      if (hits.some((r) => r.action === "untrusted")) untrusted = true;
      if (top.action !== "drop") allDropped = false;
      if (top.action === "keep" || top.action === "untrusted") {
        if (top.action === "keep") { keepPieces++; if (piece.length > FREE_TEXT_CHARS) longKeep = true; }
        continue;
      }
      let repl = "";
      if (top.action === "redact") {
        const kind = top.kind ?? "pii.other";
        repl = pz ? pz.replace(kind, piece) : `[redacted:${kind}]`;
        if (repl === piece) continue; // a value the user named in the purpose: shown as is
        redacted++;
      }
      else if (top.action === "handle") {
        const slug = (top.match.header ?? top.match.label ?? top.kind ?? "secret").replace(/[^a-z0-9]+/g, "_");
        const k = `${h}_${slug}`;
        counters[k] = (counters[k] ?? 0) + 1;
        const name = `${k}_${counters[k]}`;
        handles.set(name, piece);
        repl = `{{secret:${name}}}`; redacted++;
      }
      const at = text.indexOf(piece, cursor);
      if (at < 0) {
        // The piece could not be located in the line (whitespace/truncation differences): protect the whole line.
        if (top.action === "drop") allCovered = false;
        else wholeLine = repl;
        continue;
      }
      text = text.slice(0, at) + repl + text.slice(at + piece.length);
      cursor = at + repl.length;
    }
    if (wholeLine !== null) text = wholeLine;
    if (allDropped) { counts.dropped++; out.push({ n, text: "", cls: "dropped", keepPieces: 0 }); return; }
    text = text.replace(/(\s*\|\s*){2,}/g, " | ").replace(/^\s*\|\s*|\s*\|\s*$/g, "").trim();
    if (!text) { counts.dropped++; out.push({ n, text: "", cls: "dropped", keepPieces: 0 }); return; }
    const cls: LineClass = untrusted ? "untrusted" : allCovered && !longKeep ? "structured" : "nano";
    counts[cls]++;
    out.push({ n, text, cls, keepPieces });
  });
  return { lines: out, handles, redacted, counts, ignoredRules };
}

/** Spot-check sample (§3.3 step 5): rate of the structured lines that contain kept data, at least `min`. */
export function spotSample(lines: AppliedLine[], rate: number, min = 3, rand: () => number = Math.random): AppliedLine[] {
  const pool = lines.filter((l) => l.cls === "structured" && l.keepPieces > 0);
  const k = Math.min(pool.length, Math.max(min, Math.ceil(pool.length * rate)));
  const a = [...pool];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, k);
}
