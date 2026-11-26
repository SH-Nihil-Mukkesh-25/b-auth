# B-Auth: Cloud Recipe Plan (v3)

Builds on `B-AUTH_IMPLEMENTATION_PLAN.md` (v2) and the working prototype described in `README.md`.

**One-line idea:** cloud Gemini designs the protection for each site from the page's *structure*; the device applies it to the page's *content* with plain code. Gemini never receives page values.

---

## 1. Why the cloud is used this way (and not another way)

The coding agent that receives B-Auth output is already a frontier cloud model. Anything that works on cleaned text (summarise, merge tabs, answer questions) duplicates the agent and only adds cost, latency and one more party that sees data. So a cloud step is only justified if it passes three tests:

| Test | Meaning |
|---|---|
| The agent cannot do it | The work has to happen **before** data is released, because the agent only sees cleaned text. |
| Nano cannot do it well | Nano is slow (about 5 to 10 s per 2,500 characters), so big pages are cut down. It is also weak at names and context-dependent secrets. |
| No page content leaves the device | Otherwise it breaks the core promise. If the cloud reads data to decide what is secret, the protection is pointless. |

Only one design passes all three. Gemini reads a **value-free skeleton** of a page layout and writes a reusable **site recipe**:
- which regions are navigation or app chrome
- which fields are personal data or secrets
- which regions hold text written by outsiders (comments, email bodies)

Every later read applies that recipe locally.

Evidence that the pattern works: Crawl4AI's schema generator uses an LLM once to produce extraction rules and then runs "fast, repeated extractions" without a model ([docs](https://docs.crawl4ai.com/extraction/no-llm-strategies/)). The difference here is that our model sees structure only.

**Change from v2:** the existing cloud steps that send cleaned text (`cloudCondense`, `cloudMerge`) are **removed from the default build**. After v3, Gemini receives skeletons only. That gives one simple guarantee: **Gemini never receives page values.**

---

## 2. The non-negotiable invariant: the cloud never reads data

### 2.1 Definitions
- **Page value:** any text, attribute value, URL segment or number that comes from the page and is not part of a fixed, public vocabulary.
- **Skeleton:** the only payload allowed to reach Gemini.
- **Egress:** any network request from the extension to a cloud model endpoint.

### 2.2 Invariant (stated so it can be tested)
1. **Data independence.** Take two pages with the same layout but different data, for example the same Vercel env-var page with different variables. They must produce **byte-identical skeletons**. If a skeleton changes when only data changes, data is leaking into it.
2. **Closed vocabulary.** Every string in an egress payload must be one of:
   - a tag or ARIA role from a fixed enum
   - a placeholder token from a fixed grammar
   - a word from the shipped **UI vocabulary** (§2.4), or the organisation's reviewed allowlist

   No other string may be sent.
3. **One door.** Exactly one function in the codebase can call a cloud model. It only accepts a `VerifiedSkeleton`, a branded type that only the egress guard can create, and it carries a fixed purpose (*generate a recipe*).

If any of these checks fails, **nothing is sent**. The read then falls back to the current on-device path (Nano + code), which already works without the cloud.

### 2.3 What the skeleton keeps and what it replaces

| Page element | Sent to Gemini as | Why |
|---|---|---|
| Tag names, ARIA roles, landmark structure | Kept (fixed enums) | Structure only |
| Nesting, repetition (for example 40 similar rows) | Kept, counts **bucketed**: 1, 2 to 5, 6 to 20, 21 to 100, 100+ | Exact counts can be data (number of customers). Buckets keep shape, not value. |
| Free text (cells, paragraphs, email bodies) | `⟨text len:S/M/L/XL has:digits,@,upper⟩` | No characters, only coarse shape |
| Labels (column headers, `<label>`, `<th>`, `<dt>`, `<legend>`, `aria-label`, headings) | The word, **only if** every token is in the UI vocabulary. Otherwise `⟨label len:S⟩` | "Email", "Status", "Value" are schema. "Jane's orders" is data. |
| Class names | Split into tokens. Keep a token only if it is in the vocabulary (`table`, `row`, `email`, `secret`). Hash-like tokens become `⟨h⟩`. Others are dropped. | Class names can carry data (`user-jane-doe`, `order-48213`) |
| `id`, `data-*`, `href`, `src`, `title`, `alt`, input values | **Dropped** | High risk, low value |
| URL | Host + path **template**: numbers, UUIDs and unknown segments become `:id` / `:seg`. Query and fragment are dropped. | `/team/acme-corp/project/x` must not reveal the team |
| Page title | Dropped | Titles carry email addresses (seen live in Gmail) |
| Text the extractor already treats as hidden | Never present | Same extractor as today |

### 2.4 The site vocabulary (by provenance, not a word list)
- *Revised 2026-11-27.* A label phrase, class name or URL segment may be sent only if it is **app template**, and that is decided by **provenance**: it appears in the site's own public app files (the external JS and CSS the page loaded), fetched again **without cookies**. Anything anyone can download without logging in is not one user's data.
- Code: `extension/src/public-text.ts` runs in the page, gets the page's own candidates, and returns only the ones it matched. `pipeline/src/site-vocab.ts` turns that into the gate that both `buildSkeleton` and `verifySkeleton` use.
- Matching is on the **whole phrase**, with numbers as wildcards ("3 comments" → "# comments"). "Billing dashboard" is withheld even if "Billing" and "Dashboard" both appear in the code. URL segments count only inside route-like strings ("/settings/:id").
- Skipped as not public: login redirects (HTML), API paths, URLs carrying long tokens, inline `<style>`.
- Labels that are not confirmed become `⟨label⟩`. Each text instead carries a **value type** computed locally (`email`, `date`, `money`, `name`, …), so Gemini can still write rules for those columns (`{ tag: "td", type: "name" } → redact`).
- Organisations can still add words for internal apps through Remote Config (`vocab_allowlist`).
- Measured live (same code as shipped): GitHub issues 15 interface labels confirmed, 0 issue titles; AG Grid 8 interface labels confirmed, data values (`draft`, `paid`, `sent`) withheld, 242 of 301 class names confirmed. The earlier hand-curated list let through GitHub's data label `bug` and AG Grid's data values, and missed 9 of 26 GitHub interface labels.
- Residual risk, documented: a data label that is *exactly* a string in the site's public code (a customer called "Open") would be sent. On server-rendered sites with little JavaScript, most labels stay withheld and recipes lean on value types.

### 2.5 The egress guard (code, not trust)
`packages/pipeline/src/egress.ts`:
1. **Build.** `buildSkeleton(extractorOutput) → Skeleton`, following §2.3.
2. **Validate.** `verifySkeleton(skeleton, pageTexts) → VerifiedSkeleton | Reject`:
   - a strict zod schema: only known node kinds and fields; every string matches the closed grammar (§2.2.2)
   - a **cross-check against the actual page**: tokenise every visible text and attribute value from this capture. No token of 3 or more characters that is not a vocabulary word may appear anywhere in the serialised skeleton. This catches bugs in step 1.
   - a size cap (for example 30 KB) and a depth cap
3. **Send.** `requestRecipe(v: VerifiedSkeleton)` is the only call site of the Firebase AI `generateContent` in cloud mode.
4. **Enforce the one-door rule.** A CI test greps the source and fails if `generateContent`, `getGenerativeModel` with a cloud mode, or a `fetch` to a Google AI host appears anywhere else.
5. **Network limit.** The manifest's `connect-src` allows only the Firebase AI Logic and App Check hosts. No other cloud model endpoint is reachable.

### 2.6 Human visibility and consent
- **Approve before sending.** The first time a site layout would be sent, the side panel shows the exact skeleton that will go out, as readable text. The user clicks **Send structure to Gemini** or **Keep local only**. The choice is remembered per host.
- **Visible in the receipt.** Every egress is listed: time, host, skeleton hash, size, and Cloud as the badge.
- **Organisation policy.** Remote Config `allow_cloud_recipes` (off / ask / on), plus a list of hosts that may never be sent.

### 2.7 What the guarantee does and does not cover
- **Covers:** page values. Gemini receives the layout shape and approved interface words only.
- **Does not cover:**
  - **The site's identity.** The host and path template are sent, and the recipe is about that site.
  - **Rough page shape.** Bucketed row counts are sent. For example "a table with 21 to 100 rows".
  - **The agent's own model.** It still receives the cleaned text, as today. This plan is about Gemini only.
- If revealing even the site name is unacceptable for a host, put it on the never-send list (§2.6).

---

## 3. The recipe

### 3.1 Format (validated JSON, fixed enums)
```jsonc
{
  "site": "vercel.com",
  "pathTemplate": "/:seg/:seg/settings/environment-variables",
  "fingerprint": "sha256 of the skeleton",
  "regions": [
    { "match": { "role": "navigation" }, "action": "drop" },
    { "match": { "table": { "header": "Name" } }, "column": "Name", "action": "redact", "kind": "pii.name" },
    { "match": { "table": { "header": "Value" } }, "column": "Value", "action": "handle", "kind": "secret" },
    { "match": { "roleOrClass": "comment" }, "action": "untrusted" },
    { "match": { "labelValue": "Password" }, "action": "handle", "kind": "secret" }
  ],
  "fields": ["Name", "Value", "Environment", "Updated"]   // field catalog, names only
}
```
- `match` can only use skeleton concepts: role, tag, vocabulary words in header or label positions, class tokens from the vocabulary, and position in a repeated group. It cannot contain free text.
- `action` is one of `drop`, `redact`, `handle`, `untrusted`, `keep`.

### 3.2 Recipes can only add protection
The local engine enforces these rules in code:
- `redact`, `handle`, `drop` and `untrusted` always apply.
- `keep` means only "this region is structured app data, so it may skip the Nano relevance pass". It **never** skips:
  - the regex and checksum detectors (they still run, and win)
  - the injection pattern check
  - Nano's risk pass for any free-text region (paragraphs, comments, message bodies)
- A recipe can never mark a region as "not PII", "not secret" or "trusted". Those words are not in the format.
- This is the defence against a hostile site that tries to steer recipe generation through its labels or class names. The worst a manipulated recipe can do is send more text to the Nano path. It can never release something code or Nano would have caught.

### 3.3 Applying a recipe on a read
1. Extract as today (visible text only).
2. Look up the recipe by host + path template + fingerprint (local cache first, then Firestore).
3. If the fingerprint matches, apply the regions. Structured `keep` lines skip the Nano relevance pass. Free-text and `untrusted` regions still go to Nano. Detectors and enforcement run on everything.
4. If nothing matches, use the current path (Nano + shrink). If cloud recipes are allowed, offer to build a recipe (§2.6).
5. Run a **spot check.** Nano re-judges a random sample of `keep` lines (for example 5%, at least 3). If Nano flags personal data or a secret in one, the recipe is marked **stale**, the read falls back to the full Nano path, and the panel says so.

---

## 4. Firebase's role (now real)

| Service | Job |
|---|---|
| AI Logic, cloud mode | `requestRecipe` only (§2.5). Uses the Gemini Developer API. |
| App Check | **Required** before cloud use. The web API key is public, and without App Check anyone can spend the quota. |
| Firestore | `recipes/{host}/{fingerprint}`: recipe, skeleton, author, approval, created and stale flags. Shared by a team. Rules: members read, only reviewed writes. No page values exist here by construction. |
| Remote Config | `allow_cloud_recipes`, `never_send_hosts`, `vocab_allowlist`, `spotcheck_rate`. |
| Auth | Anonymous or Google sign-in to scope recipes to a team. |

---

## 5. Tasks

Each task: **ID: what. Done when.**

### Phase A: Egress guard first (nothing is sent until this is proven)
- **A1** Vocabulary file and review script. Done when about 2,000 or more words are reviewed into `vocab.json` and a test confirms there are no personal names or numbers in it.
- **A2** `buildSkeleton` per §2.3, with bucketed counts, label gate, class tokenising and URL templates. Done when unit tests cover every row of the §2.3 table.
- **A3** `verifySkeleton`: strict schema plus the cross-check against page tokens. Done when a hand-made skeleton containing any page token is rejected.
- **A4** **Data-independence test.** The demo dashboard gets a seed parameter that randomises all data (names, emails, keys, row counts within a bucket). Done when 50 seeds of each demo route produce identical skeleton hashes.
- **A5** **Canary test.** Plant unique canary strings in every position (text, labels, class names, ids, data-attributes, URL, title, hidden text). Done when none of them appear in any skeleton, for the torture page and the demo routes.
- **A6** One-door CI check and the `connect-src` limit.

### Phase B: Recipe generation
- **B1** `requestRecipe` through Firebase AI Logic in cloud-only mode, with a recipe JSON schema enforced on the response. Done when a recipe is produced for `/customers` and `/settings/api-keys` from their skeletons.
- **B2** Consent screen (§2.6) that shows the exact payload. Done when nothing is sent without a click, and the receipt lists each egress.
- **B3** App Check enforced. Done when a request without a valid token is rejected.

### Phase C: Local enforcement
- **C1** Recipe engine with the add-protection-only rules (§3.2). Done when property tests show no recipe can reduce redactions compared with the no-recipe path on the same page.
- **C2** Integration into the orchestrator (§3.3), including fallback and the spot check. Done when the receipt shows "recipe applied / stale / not available".
- **C3** Firestore storage, fingerprints and stale handling. Done when a layout change produces a new fingerprint and falls back cleanly.

### Phase D: Prove it on the hard cases
- **D1** Demo `/customers`: names, which regex cannot catch. Done when all names are redacted with a recipe, and the read is faster than the Nano-only path.
- **D2** A real Vercel environment-variables page: values become handles. Done when you have verified it live in Chrome.
- **D3** Gmail with the same test email as before: the email body is marked `untrusted`, and the password line becomes a handle through a label rule. Done when you have verified it live.
- **D4** Network log check in Chrome DevTools during D1 to D3. Done when every request to Google AI carries a skeleton only. You inspect this by hand, independently of our tests.

### Phase E: Remove cleaned-text cloud steps
- **E1** Remove `cloudCondense` and `cloudMerge` from the default build, and update the README guarantee to "Gemini never receives page values".

Order: **A (all) → B → C → D → E.** Phase A has to pass before any skeleton is sent to Gemini.

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| A label in a header position is actually data (a team or person name) | Vocabulary-only labels (§2.4), plus the page-token cross-check (§2.5) |
| Class names or URL paths carry data | Token filtering and URL templates. The canary test (A5) covers every position. |
| Bucketed counts still reveal something | Coarse buckets. A host can be put on the never-send list. Documented in §2.7. |
| A hostile site steers the recipe through its labels | Recipes can only add protection (§3.2). The vocabulary also limits what a label can say. |
| Sites redesign often | Fingerprint mismatch falls back to the Nano path. Recipes are cheap to rebuild. |
| The vocabulary is too strict, so recipes come out vague | Accept it. Recipes fail toward "send more to Nano", never toward leaking. The organisation allowlist covers its own apps. |
| A developer adds a new cloud call later | One-door CI check (A6) and `connect-src` |

## 7. Definition of done (v3)

1. Phase A tests pass: identical skeletons across 50 data seeds, and zero canaries in any skeleton.
2. Gemini receives only `VerifiedSkeleton` payloads. The CI one-door check passes, and the DevTools network log confirms it live (D4).
3. With a recipe, demo `/customers` names are all redacted, and the read is faster than the Nano-only path.
4. Vercel env-var values and the Gmail password line become handles through recipes, verified live in Chrome by the user.
5. No recipe can lower protection compared with the no-recipe path (C1 property test).
6. Cleaned-text cloud steps are gone from the default build, and the README states the guarantee.

Unit tests are not counted as proof of a feature. Each phase D item is done only after the user verifies it live in Chrome.
