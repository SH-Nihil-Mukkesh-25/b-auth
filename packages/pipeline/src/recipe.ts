/**
 * Site recipes (CLOUD_RECIPE_PLAN §3). Gemini writes a recipe from a VerifiedSkeleton only. Everything it
 * returns is untrusted: parsed with a strict schema and checked so every match refers to something that is
 * actually in the skeleton (tags, roles, labels, class tokens). Free text cannot appear in a recipe.
 */
import { z } from "zod";
import type { Skeleton, SkelNode, VerifiedSkeleton } from "./egress";
import { TYPES } from "./site-vocab";

export const ACTIONS = ["drop", "redact", "handle", "untrusted", "keep"] as const;
export const KINDS = [
  "pii.name", "pii.email", "pii.phone", "pii.address", "pii.financial", "pii.government_id", "pii.other",
  "secret", "credential", "untrusted_text", "navigation", "structured_data",
] as const;

const Match = z.object({
  tag: z.string().optional(),
  role: z.string().optional(),
  header: z.string().optional(), // a column header label, exactly as in the skeleton
  label: z.string().optional(), // a field label (label/dt/legend/aria-label), as in the skeleton
  classToken: z.string().optional(),
  type: z.enum(TYPES).optional(), // value type of the text, as in the skeleton's "type:" (computed locally)
}).strict().refine((m) => Object.values(m).some(Boolean), "empty match");

const Region = z.object({
  match: Match,
  action: z.enum(ACTIONS),
  kind: z.enum(KINDS).optional(),
}).strict();

export const RecipeSchema = z.object({
  regions: z.array(Region).max(60),
  fields: z.array(z.string()).max(80),
}).strict();

export type RecipeBody = z.infer<typeof RecipeSchema>;
export interface Recipe extends RecipeBody {
  site: string;
  pathTemplate: string;
  fingerprint: string; // sha256 of the skeleton
  model: string;
  createdAt: number;
  /** Set when a spot check found personal data or a secret in what the recipe kept; a stale recipe is never applied. */
  stale?: string;
}

/** JSON schema handed to Gemini as responseSchema (OpenAPI subset accepted by Firebase AI Logic). */
export const recipeResponseSchema = {
  type: "object",
  properties: {
    regions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          match: {
            type: "object",
            properties: {
              tag: { type: "string" },
              role: { type: "string" },
              header: { type: "string" },
              label: { type: "string" },
              classToken: { type: "string" },
              type: { type: "string", enum: [...TYPES] },
            },
          },
          action: { type: "string", enum: [...ACTIONS] },
          kind: { type: "string", enum: [...KINDS] },
        },
        required: ["match", "action"],
      },
    },
    fields: { type: "array", items: { type: "string" } },
  },
  required: ["regions", "fields"],
};

/** The prompt is fixed text plus the verified skeleton. Nothing else from the page can be in it. */
export function recipePrompt(v: VerifiedSkeleton): string {
  return [
    "You design privacy rules for one web app page. You see only its STRUCTURE: tags, ARIA roles, header and label",
    "words, class-name tokens, and placeholders such as ⟨text len:S has:@ type:email⟩ (a short text containing @ whose",
    "value type is email) or ⟨label⟩ (a label whose words are withheld). Value types are computed on the user's device:",
    "email phone card iban govid secret url date time money percent number id name (capitalised words such as a",
    "person, company or place) word text mixed. Field 'n' means the node repeats that many times (a bucket).",
    "Return regions that say how to treat content locally:",
    "- drop: app chrome or navigation that is never useful to share",
    "- redact: personal data (choose a pii.* kind)",
    "- handle: secrets, keys, tokens, passwords (kind secret or credential)",
    "- untrusted: text written by outsiders, such as comments, messages, email bodies, reviews (kind untrusted_text)",
    "- keep: structured app data that is not personal or secret (kind structured_data)",
    "Rules: every match value must be copied exactly from the skeleton (a tag, a role, a header/label text, a",
    "class token, or a value type). Prefer header/label matches for table columns and form fields; where the header",
    "is ⟨label⟩, combine a tag/role/class with a value type (e.g. a gridcell of type name -> redact pii.name).",
    "When unsure, choose the more protective action. List in 'fields' the header/label words that name data fields.",
    "",
    "Skeleton:",
    JSON.stringify(v),
  ].join("\n");
}

function skeletonTerms(s: Skeleton) {
  const tags = new Set<string>(), roles = new Set<string>(), labels = new Set<string>(), classes = new Set<string>();
  const types = new Set<string>();
  const walk = (n: SkelNode) => {
    tags.add(n.t);
    const ty = n.x?.match(/ type:([a-z]+)/)?.[1];
    if (ty) types.add(ty);
    if (n.r) roles.add(n.r);
    if (n.l && !n.l.startsWith("⟨")) labels.add(n.l);
    n.c?.forEach((c) => classes.add(c));
    n.k?.forEach(walk);
  };
  walk(s.root);
  return { tags, roles, labels, classes, types };
}

export type ParseResult = { ok: true; recipe: RecipeBody; dropped: number } | { ok: false; reason: string };

/**
 * Parse Gemini's answer. Regions whose match refers to anything not present in the skeleton are dropped
 * (counted), never "repaired". Matching is case-insensitive on labels.
 */
export function parseRecipe(text: string, skel: Skeleton): ParseResult {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { ok: false, reason: "not JSON" }; }
  const p = RecipeSchema.safeParse(json);
  if (!p.success) return { ok: false, reason: `schema: ${p.error.issues[0]?.message}` };
  const t = skeletonTerms(skel);
  const low = (s?: string) => s?.toLowerCase().trim();
  let dropped = 0;
  const regions = p.data.regions.filter((r) => {
    const m = r.match;
    const ok =
      (!m.tag || t.tags.has(m.tag)) &&
      (!m.role || t.roles.has(m.role)) &&
      (!m.header || t.labels.has(low(m.header)!)) &&
      (!m.label || t.labels.has(low(m.label)!)) &&
      (!m.classToken || t.classes.has(m.classToken)) &&
      (!m.type || t.types.has(m.type));
    if (!ok) dropped++;
    return ok;
  }).map((r) => ({ ...r, match: { ...r.match, header: low(r.match.header), label: low(r.match.label) } }));
  const fields = p.data.fields.map((f) => f.toLowerCase().trim()).filter((f) => t.labels.has(f));
  return { ok: true, recipe: { regions, fields }, dropped };
}

/**
 * Layout drift (dashboards change counters, tooltips, open panels, row counts, so the exact fingerprint changes):
 * a recipe made for another layout of the same page may be used only if EVERY rule still refers to something on
 * this page, and it has at least one rule.
 */
export function compatibleRecipe<R extends RecipeBody>(r: R, skel: Skeleton): R | null {
  const p = parseRecipe(JSON.stringify({ regions: r.regions, fields: r.fields }), skel);
  return p.ok && p.dropped === 0 && p.recipe.regions.length > 0 ? { ...r, regions: p.recipe.regions, fields: p.recipe.fields } : null;
}
