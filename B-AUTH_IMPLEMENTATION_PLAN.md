# B-Auth: Implementation Plan (v2)

Source: *B-Auth Idea Brief* (Nov 23, 2026) + team decisions (v2).
B-Auth = a Chrome MV3 extension (Gemini Nano via **Firebase AI Logic hybrid inference**) + a **local Python MCP server**
that local coding agents (OpenCode first; Claude Code, Cursor, Codex later) call to read signed-in pages, safely.

**What changed in v2:** access codes for one or many tabs (`/bauth a#1`), OpenCode MCP config, Python MCP server in `.venv`,
secrets loaded with dotenv only, a clear split between the local model and the cloud model, a premium side panel UI, and a React PII demo dashboard.

---

## 0. Ground rules

### 0.1 Secrets (do not open, print or commit)
- `.env` holds `FIREBASE_SERVICE_ACCOUNT_KEY` (path to the service-account file, e.g. `cred.json`) and `GEMINI_API_KEY`.
- Only application code reads them, through **`python-dotenv`** (`load_dotenv()` → `os.environ[...]`). No tool, script or person echoes them. Logs mask anything that looks like a key.
- T0.1 adds `.env`, `cred.json`, `*.json` service keys and `.env.local` to `.gitignore` **before** `git init`.
- The extension never sees either secret: it uses the public Firebase web config + App Check.

### 0.2 Python environment
- Everything in Python runs from the existing `.venv` (Python 3.12.2, currently empty): `.venv\Scripts\python.exe`.
- Dependencies in `mcp-server/pyproject.toml`: `mcp` (official SDK, FastMCP), `python-dotenv`, `firebase-admin`, `websockets`, `pydantic`, `pytest`, `pytest-asyncio`.

---

## 1. Who does what: local model vs cloud model (the key boundary)

| | **Gemini Nano (local, on-device)** | **Gemini in the cloud** |
|---|---|---|
| Runs where | Chrome side panel, Firebase AI Logic `InferenceMode.ONLY_ON_DEVICE` | Firebase AI Logic `InferenceMode.ONLY_IN_CLOUD` (from the extension, App Check enforced) |
| **Sees** | **Raw** page text (after code strip), split into numbered segments | **Only `CleanedText`**: output of the enforce step, already redacted, with handles and withheld stubs in place |
| **Job** | **Classifier / judge.** Per segment it returns labels only: `relevance` (KEEP/DROP for the stated purpose), `risk` (NONE/PII/SECRET/INJECTION), `piiType` | **Writer / condenser.** (1) Compress cleaned text that is still over the agent budget; (2) for multi-tab codes, merge per-tab results into one structured brief per site; (3) give section titles / a table of contents |
| **Output form** | JSON with enum values only (structured output). **Never** produces text the agent will see | Free text, but it is re-scanned by the code detectors before sending, and any new hit is redacted |
| Decides what is hidden? | Yes, it can **add** redaction (never remove what code detectors found) | **No.** It cannot see or un-hide anything; it only rewrites text that is already safe |
| If unavailable | Read **fails closed** (`NANO_UNAVAILABLE`). Never falls back to the cloud | Skip the cloud step; send the cleaned text untruncated, or truncated with a note. Policy `allow_cloud=false` turns it off entirely |
| Badge in receipt | `On-device` | `Cloud` |

**Plain code (not a model)** does strip, detect (regex + checksums), enforce and the final re-scan. Models label or rewrite; code decides.
**`GEMINI_API_KEY` (backend):** not on the read path. Used only by the eval harness (T7.3) to score results offline. If we later move the cloud step to the backend, it stays the same rule: cleaned text only.
**`FIREBASE_SERVICE_ACCOUNT_KEY` (backend):** `firebase-admin` for writing the metadata-only audit to Firestore and reading Remote Config policy.

```
raw tab ──► Strip(code) ──► Detect(code) ──► Nano judge (labels) ──► Enforce(code) ══► CleanedText
                                                                                      │
                                       (only if too long / multi-tab merge)           ▼
                                       Cloud Gemini ──► Re-scan(code) ──► agent via MCP
```

---

## 2. Access codes: one or many tabs

**Flow**
1. In the side panel the user selects one or more open tabs (checkbox list with favicon, title, host).
2. Picks an **expiry** (Once · 5 min · 15 min · 1 h · Custom) and **read cap**, optionally types a purpose.
3. Clicks **Create access code** → gets a short code such as `a#1` (copy button + "copied" animation).
4. In OpenCode: `/bauth a#1 find why ticket ACME-142 fails` (purpose is optional text after the code).
5. MCP server resolves `a#1` → the bundle of tabs → asks the extension to capture each → each tab goes through the pipeline → per-site results → (optional cloud merge) → returned to the agent, grouped by site.

**Code format:** `<letter>#<n>`, e.g. `a#1`, `a#2` … issued by the extension, unique per paired session, case-insensitive. Short on purpose (easy to type); security comes from pairing + local-only transport + expiry, not from guessing difficulty.

**Bundle model (shared types)**
```ts
AccessBundle { code: "a#1", tabs: [{ tabId, url, title, host }], createdAt, expiresAt,
               mode: "once" | "timed", maxReads, readsUsed, purpose?, revoked }
```
- Tab-bound: a read captures the **same tabId** and refuses if its URL host/path changed from the snapshot (shows "tab moved" in the receipt).
- `Once` = one read of the whole bundle, then expired.
- Revoke from the panel at any time; the server is told over WebSocket at once.

**MCP tools exposed to the agent**
| Tool | Purpose |
|---|---|
| `bauth_read(code, purpose?)` | Read every tab in the bundle; returns per-site Markdown + receipt summary |
| `bauth_list()` | Active codes, tabs (host + title only), time left, reads left |
| `bauth_status()` | Paired? Nano ready? |
Plus an MCP **prompt** `bauth` (args: `code`, `purpose`) so clients that turn prompts into slash commands get it natively.

---

## 3. OpenCode integration (first test client) - keep it inside a seperate folder inside the current folder called opencode-demo/ 

`opencode.json` at the repo root (project-level config):
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "bauth": {
      "type": "local",
      "command": [".venv/Scripts/python.exe", "-m", "bauth_mcp"],
      "enabled": true
    }
  }
}
```
Custom slash command `.opencode/command/bauth.md`:
```markdown
---
description: Read signed-in browser tabs shared through a B-Auth access code
---
Call the bauth_read tool with code and purpose taken from: $ARGUMENTS
(first word is the access code, the rest is the purpose). Use only what it returns.
```
- T3.6 confirms against current OpenCode docs: the key names (`mcp`, `type: local`, `command`), the command folder name and `$ARGUMENTS`. If "openmcp" means a different tool than OpenCode's MCP config, swap this section only; the server stays the same (stdio MCP).
- Later: the same server works in Claude Code (`claude mcp add bauth -- .venv\Scripts\python.exe -m bauth_mcp`) and Cursor (`.cursor/mcp.json`).

---

## 4. Repo layout

```
nano-chromer/
  .env, cred.json               # existing, never read by tools, git-ignored
  .venv/                        # existing Python env
  opencode.json, .opencode/command/bauth.md
  mcp-server/                   # Python: bauth_mcp package (stdio MCP + localhost WS + grants + .env.local writer + firebase-admin)
  packages/
    shared/                     # TS types + JSON Schema of the WS protocol (also generates pydantic models)
    pipeline/                   # TS, pure: strip, detect, chunk, enforce, re-scan (unit-tested in Node)
    extension/                  # MV3: React side panel, service worker, content capture, Firebase AI Logic
  apps/
    demo-dashboard/             # React + Vite "Acme Console" with planted PII, keys, injections
  firebase/                     # firestore.rules, remoteconfig template, firebase.json
```
Node side: pnpm workspaces. Python side: `.venv` + `pip install -e mcp-server`.

---

## 5. Tasks

Each task: **ID — what — depends on — done when.**

### Phase 0 — Hygiene
- **T0.1** `.gitignore` (`.env`, `cred.json`, `.env.local`, `node_modules`, `.venv`), `git init`, README stub. — done when `git status` shows neither secret file.

### Phase 1 — Foundation & Firebase-in-extension spike
- **T1.1** pnpm monorepo, TS strict, Vitest, ESLint/Prettier. — `pnpm test` green.
- **T1.2** Firebase console: AI Logic (Gemini Developer API), register web app, App Check, Auth (anonymous), Firestore, Remote Config. — web config in `extension/src/firebase.config.ts`.
- **T1.3** MV3 shell (Vite + `@crxjs/vite-plugin` or plain Vite multi-entry), `side_panel`, `tabs`, `scripting`, `activeTab`, `storage`, `identity`, fixed manifest `key`. Firebase bundled; App Check debug provider. — cloud `ping` works from side panel.
- **T1.4** Nano through Firebase in the side panel: button → `initializeDeviceModel(progress)`, then `generateContent`; log `inferenceSource` (confirm the field name). Spike: offscreen document. — on-device response in panel; spike notes written.
- **T1.5** Capability probe: `LanguageModel.availability()`, raw session `inputQuota`, Chrome version → status chip. — three states shown.

### Phase 2 — Pipeline (`packages/pipeline` + judge)
- **T2.1 Strip (code)**: drop scripts/styles/hidden/off-screen/same-color text, comments, input values, suspicious `alt`/`title`; to Markdown; numbered segments. — fixture tests incl. hidden injections.
- **T2.2 Detect (code)**: keys (Stripe, AWS, GCP, GitHub, Slack, JWT, PEM, high entropy), PII (email, phone, Luhn card, IBAN, SSN-like). — ≥95% recall on fixtures.
- **T2.3 Nano judge**: enum-only JSON schema (§1), zod-validated, 1 retry, missing segment ⇒ DROP. — valid on 20 fixture pages.
- **T2.4 Chunker** to ~70% of `inputQuota`. — edge-case tests.
- **T2.5 Enforce (code)**: redact PII `[redacted:email]`, secrets → `{{secret:<site>_<kind>}}` (value kept in extension memory only), injections → withheld stub; detectors override Nano. Output branded `CleanedText`. — property test: no detector match survives.
- **T2.6 Cloud step**: accepts only `CleanedText` (compile-time). Condense / multi-tab merge / headings, then re-scan. — type test + re-scan test.
- **T2.7 Orchestrator**: `runBundle(bundle) → { sites: [{host, markdown, receipt}], merged? }`. Nano error ⇒ whole read fails, no cloud call. — mocked test proves no network call to cloud on Nano failure.

### Phase 3 — Python MCP server (`mcp-server/bauth_mcp`)
- **T3.1** FastMCP stdio server with `bauth_read`, `bauth_list`, `bauth_status` and the `bauth` prompt. `load_dotenv()` at startup; config only from env. — tools listed in OpenCode.
- **T3.2** WebSocket bridge on `127.0.0.1` (`websockets`), Origin must equal pinned `chrome-extension://<id>`, one-time 6-digit pairing code printed to stderr (stdout is reserved for MCP). — foreign origin / unpaired rejected (pytest).
- **T3.3** Bundle registry mirror: extension pushes created/revoked bundles; server enforces expiry, read cap, revoke, unknown code. — pytest for each case.
- **T3.4** Read round trip: `bauth_read` → WS `capture_request{code}` → extension runs pipeline → `capture_result` (only `CleanedText` + receipt) → MCP response grouped by site. Timeout 60 s with clear error. — end-to-end with a fake extension client.
- **T3.5** Secret handoff: on click in receipt, extension sends `{handle, value}`; server writes `.env.local` in the agent's project dir (atomic, ensure `.gitignore`), never returns the value. — test scans every outbound MCP frame.
- **T3.6** OpenCode config + `/bauth` command (§3), verified live. — `/bauth a#1` returns content in OpenCode.
- **T3.7** `firebase-admin` via `FIREBASE_SERVICE_ACCOUNT_KEY`: write audit records; fetch Remote Config policy. — emulator test; audit contains no page text.

### Phase 4 — Premium side panel UI (`packages/extension`)
Stack: **React 18 + Tailwind + shadcn/ui** (Radix primitives) for controls, **Aceternity UI** pieces (copied into the repo, `framer-motion`) for motion and accents, `lucide-react` icons, Geist / Inter font bundled locally. Dark and light themes, smooth but short animations, all bundled (no CDN in MV3).

Screens and components:
- **T4.1 Header + status**: logo, pairing state, Nano status chip with download progress ring, theme toggle.
- **T4.2 Pair screen**: 6-digit OTP input (shadcn `InputOTP`), success animation.
- **T4.3 Tab picker**: list of open tabs as cards (favicon, title, host), checkbox select, "select all in window", search; selected count pill. Sensitive-looking hosts get a subtle warning badge.
- **T4.4 Access settings**: expiry as a segmented control (**Once · 5 min · 15 min · 1 h · Custom**) with a time picker for Custom; read cap stepper; optional purpose field; "Allow cloud condense" switch (disabled if policy forbids).
- **T4.5 Create & share**: primary button **Create access code** → animated code card (`a#1`) with large monospace code, **Copy code** and **Copy `/bauth a#1`** buttons, expiry countdown, tabs listed.
- **T4.6 Active codes**: list with countdown ring, reads left, tabs avatars, **Revoke** (destructive, confirm), **Extend**.
- **T4.7 Receipt drawer**: per read and per site: shared / redacted / withheld / handed-off counts, diff view (before is local-only), On-device / Cloud badges per step, **Release** on withheld stubs, **Write to .env.local** on handles.
- **T4.8 Live request toast**: when the agent calls `bauth_read`, show which code/tabs are being read with progress.
- **T4.9 Capture**: service worker `chrome.scripting.executeScript` only on bundle tabIds; URL-snapshot check. — capture refused for moved tabs.
- Done for phase: a design pass (spacing, focus states, keyboard nav, empty/error/loading states, 360–480 px panel widths).

### Phase 5 — Firebase services
- **T5.1** Firestore rules: owner-only, metadata only (`urlHash`, code, counts, inference source, timestamps). Written by backend (admin) — rules deny client writes.
- **T5.2** Remote Config keys: `default_expiry_min`, `max_reads`, `max_tabs_per_code`, `blocked_domains`, `redaction_categories`, `allow_cloud`.
- **T5.3** Auth: anonymous; Google sign-in via `launchWebAuthFlow` as stretch.

### Phase 6 — React PII demo dashboard (`apps/demo-dashboard`)
React + Vite + Tailwind + shadcn, runs on `http://localhost:5173`, fake login (cookie) so it behaves like a signed-in site. All data is fake and clearly marked as test data. Separate routes so tabs can be shared one or many at a time:
- `/customers` — table of names, emails, phones, addresses, Luhn-valid **test** card numbers, IBANs.
- `/tickets/ACME-142` — bug ticket with a customer comment containing a prompt injection, plus white-on-white hidden text and an `aria-hidden` injection.
- `/settings/api-keys` — fake Stripe `sk_test_…`, AWS-looking, GitHub-looking keys behind a "reveal" toggle.
- `/billing` — invoices with account numbers.
- `/docs/runbook` — mostly safe content (checks we do not over-redact).
- Seed file `fixtures/expected.json` lists every planted item and its expected treatment → used by eval.
— done when each route renders and the planted list matches the page.

### Phase 7 — Testing & evaluation
- **T7.1 Single tab**: share `/tickets/ACME-142` → `/bauth a#1 why is the export failing` in OpenCode → injection withheld, customer email redacted, relevant steps kept.
- **T7.2 Multi tab**: share `/tickets/ACME-142` + `/settings/api-keys` + `/docs/runbook` as one code → per-site sections; keys become handles; handoff writes `.env.local`.
- **T7.3 Eval harness** (Python, uses `GEMINI_API_KEY` only here, optional LLM scoring): leak rate for secrets (must be 0) and PII, injection quarantine rate, relevance kept, latency per tab.
- **T7.4 Fail-closed**: disable Nano flag → `bauth_read` returns `NANO_UNAVAILABLE`, network log shows no cloud call.
- **T7.5 Expiry/revoke**: expired, used-up and revoked codes rejected; moved tab rejected.

---

## 6. Order of work & parallel tracks

```
T0.1 → T1.1 → T1.2 → T1.3 → T1.4 ──► T2.3 ──► T2.7 ──► T3.4 ──► T7.x
                         ├─ Track A (pipeline code): T2.1 T2.2 T2.4 T2.5 T2.6
                         ├─ Track B (Python MCP):    T3.1 T3.2 T3.3 T3.5 T3.6 T3.7 (fake extension client)
                         ├─ Track C (UI):            T4.1–T4.8 with mocked data
                         └─ Track D (demo):          Phase 6
```

## 7. Risks

| Risk | Mitigation |
|---|---|
| Firebase on-device path inside extension pages | T1.4 spike first; side panel is the host. |
| `inputQuota` small (~9k tokens), multi-tab reads slow | Code strip first, per-tab progress, `max_tabs_per_code`. |
| Short codes are guessable | Only valid for the paired local server, local-only WebSocket, expiry + read cap + revoke. |
| MCP stdout pollution breaks OpenCode | All logs to stderr / file. |
| Secrets in logs | Central logger masks key-like strings; secrets never in tool outputs. |
| Injection fools Nano | Nano outputs labels only; hidden text removed by code; stated as a limit in the receipt. |

## 8. Definition of done (MVP)

1. In OpenCode, `/bauth a#1` reads 3 selected dashboard tabs and returns one section per site.
2. Zero planted secrets and zero planted PII in the agent's output; injections appear as withheld stubs.
3. A fake Stripe test key lands in `.env.local` through its handle.
4. Nano off ⇒ read fails, no cloud request.
5. Receipt shows On-device / Cloud badges; Firestore holds metadata only.
6. Side panel passes the design pass in light and dark themes.
UNit testing is never considered as a successful implementation of features, only after i verify each implementation, by running it over chrome browser and i can verify those cases. 