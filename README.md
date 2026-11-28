<h1 align="center">
  <img src="images/logo-white-text.png" alt="B-Auth" width="320">
</h1>

<p align="center"><b>Let a coding agent read a signed-in browser page, with personal data and secrets removed before the agent sees anything.</b></p>

<p align="center"><em>Built with <a href="https://firebase.google.com/docs/ai-logic">Firebase AI Logic</a> · On-device Gemini Nano via hybrid inference</em></p>

B-Auth is a Chrome extension plus a small local MCP server. You share a tab and get a short access code (`a#1`), valid for the time you choose. As you browse in that tab, every page or view you open is captured and cleaned on your device. Give the code to your coding agent: it asks through MCP and gets the cleaned text of every page you visited in that tab.

## About

**Who it is for:** engineers, support and ops teams, and data/analytics people who use a coding agent (OpenCode, Claude Code, Cursor, Codex and similar) and need it to look at internal web apps that hold real customer data.

**Why not just use an MCP server for the app?** Many popular tools (Vercel, Gmail and others) have MCP servers, and those are a good choice when they fit. B-Auth is for the cases they do not cover:

- **Internal tools with no API or MCP.** Admin panels, support consoles, billing back-offices, CRM and ops dashboards behind SSO. If you can see it in your browser, B-Auth can share it.
- **Production customer data.** A support engineer debugging a failing export, or an analyst checking an order or billing dashboard, needs the agent to see the error and the structure, not the customers' emails, phone numbers, card numbers or API keys.
- **Regulated environments** (finance, healthcare, government and similar). Handing an agent an API token gives it everything that token can reach. B-Auth shares only the tabs you pick, only for the time you set, and redacts before the text leaves the browser. Reading happens through your own signed-in session, so no extra credentials are issued.

**What it is not:** a compliance product. Detection is best effort and no audit or certification is provided. The agent's own model may still run in the cloud, so B-Auth limits what reaches it but does not guarantee anything about what it does afterward.

## How it works

You share a tab in the side panel and get an access code. Pages are processed as you browse; the agent's read returns them all.

![How B-Auth works](images/flow.png)

Black boxes run on your device. The red box is what the agent receives through the local MCP server (127.0.0.1 only). The purple box is the only cloud step: Gemini sees a page's verified layout (tags, roles, labels confirmed in the site's public code, value types), never its values, and the recipe it writes is shared through Firestore. Diagram source: [`docs/diagrams/flow.html`](docs/diagrams/flow.html) (re-render with `docs/diagrams/render.sh`).

## How the page structure is extracted

Real apps hide, clip and re-style text in many ways, and a regex over the page HTML cannot see CSS rules. So B-Auth reads the **live page inside Chrome** (`chrome.scripting.executeScript` into every frame) and asks the browser what it actually paints. The extractor is our own code in [`packages/extension/src/extract.ts`](packages/extension/src/extract.ts).

- **Visible text only.** It uses the browser's own answers: `getComputedStyle`, `checkVisibility()` and the on-screen rectangle of each piece of text. That catches `display:none`, `visibility`, zero or near-zero opacity, 1px or clipped boxes, text pushed off-screen, tiny fonts, and text the same colour as its background (even when the page writes the colour as a class or `rgb()`).
- **Structure from layout, not tag names.** A block-level or flex/grid item starts a new line, so sidebar links stay separate. Headings keep `#`, list items `- `, and table rows (including `role="row"` grids) become `a | b | c`. `<pre>` keeps its lines.
- **Shadow DOM and frames.** Open shadow roots and `<slot>` content are read. Each iframe is read separately and merged under a label; frames the page itself hides are dropped.
- **Never read:** scripts, styles, comments, `<template>`, `<noscript>`, form field values, `<select>` options, and image alt/title text.
- **Edge cases handled:** sections Chrome has not rendered yet (`content-visibility:auto`) are kept after style checks; a tab with no layout returns `TAB_NOT_RENDERED` instead of silently empty text.

Measured: a test page with 68 planted markers (28 visible, 40 hidden) kept every visible one and leaked no hidden one; on the Next.js docs it matched 98.8% of the words Chrome renders, in about 24 ms for 2,340 nodes.

**Open-source references.** We studied these; none is a dependency yet, but they served as good references.

- [Defuddle](https://github.com/kepano/defuddle) and Mozilla Readability extract the "main content" of a page. They are built for articles and strip sidebars and comments, which would remove the table rows and ticket comments an agent needs from an app, so we wrote the extractor above instead. They remain an option for an article mode.
- [Palo Alto Unit 42's field report on web-based prompt injection](https://unit42.paloaltonetworks.com/ai-agent-prompt-injection/) and the [OWASP LLM prompt-injection cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html) shaped which hiding tricks we remove and why a pattern check still runs on visible text.
- [Microsoft Presidio](https://github.com/data-privacy-stack/presidio) (PII) and gitleaks-style secret rules are planned additions, not integrated yet.

Rules the design keeps to:

- **Models label, code decides.** Nano never writes text the agent sees. It can add a redaction, never remove one that code made.
- **Fail closed.** If Gemini Nano is unavailable, in strict mode a page is not processed and the read says so. It never falls back to the cloud. In hybrid mode, the SDK falls back to the cloud model, but only code-scrubbed text (after the deterministic redaction passes) is ever sent.
- **The cloud never sees values.** Only a verified layout goes to Gemini (to build a recipe); page text never leaves your machine except as the cleaned text your local agent reads.
- **One code per tab, time-limited.** The code follows the tab as you browse; Stop ends it at once. Sharing keeps running when the side panel is closed.
- **Secrets stay in the browser.** A secret becomes a handle such as `{{secret:vercel_stripe}}`; personal data becomes a stable placeholder such as `{{pii:email_1}}`. You can write a secret into the agent project's `.env.local` from the panel; the value is never returned to the agent.

### Screenshots

The side panel, captured from the mock preview with sample data (`npm run dev -w packages/extension`, then `sh packages/extension/scripts/screenshots.sh` re-captures them all).

| | |
|:---:|:---:|
| **Pair once.** Ask your agent for the 6-digit code; after this the extension reconnects by itself. | **Reconnecting.** The saved pairing is checked on start; the logo trace resolves into the mark once connected. |
| <img src="images/panel-pair.png" width="320" alt="Pair screen"> | <img src="images/panel-reconnecting.png" width="320" alt="Reconnecting with the saved pairing"> |
| **Access: sharing and processing.** One code per tab with a timer (`+15 min`). Each page you opened is a row: status (amber = processing on-device, green = ready), coloured layout chip (same colour = same layout), visits, recipe state. The current page is outlined; clicking a page takes you to it. Below: pick a tab, turn the knob to set how long, share. **Hold to stop** ends a code. | **Receipt.** For each page: shared / protected / withheld counts, the recipe applied, exactly what the agent gets (placeholders, not values), and, folded, what Gemini gets (layout only) and the recipe rules. |
| <img src="images/panel-access.png" width="320" alt="Access screen with a shared tab and its pages"> | <img src="images/panel-receipt.png" width="320" alt="Receipt for one page"> |
| **Agent reading, waiting (blue).** The agent's read arrived while a page was still being processed; a blue light circles the card until every page is ready. | **Agent reading (green).** The pages are being returned to the agent; a green light circles the card. |
| <img src="images/panel-waiting.png" width="320" alt="Agent read waiting for pages"> | <img src="images/panel-reading.png" width="320" alt="Agent reading the tab"> |
| **Secrets.** Secret handles (write one into your project's `.env.local`) and the real values behind each `{{pii:…}}` placeholder, shown only here. | **Status.** Bridge, Gemini Nano, MCP server and recipe policy, plus every layout sent to Gemini. |
| <img src="images/panel-secrets.png" width="320" alt="Secrets screen"> | <img src="images/panel-status.png" width="320" alt="Status screen"> |

**Agent read** (earlier version): the agent reads a Vercel deployments page and answers from it. Reads now return every page of the tab, with personal data as `{{pii:…}}` placeholders instead of `[redacted:pii]`.

![Agent read allowed](images/agent-read-allowed.png)

**Personal data hidden** (earlier version): an email tested from a real inbox; username, password and phone number are hidden.

![retract](images/retract.png)

## Setup

### Requirements

- Node.js 20+ (tested on 22) and npm.
- Python 3.10+ (tested on 3.12).
- Chrome 139 or newer on supported hardware (the manifest sets `minimum_chrome_version` to 139). Per [Chrome's docs](https://developer.chrome.com/docs/ai/get-started): Windows 10/11, macOS 13+ or Linux; at least 22 GB free on the Chrome profile volume; a GPU with more than 4 GB VRAM, or 16 GB RAM and 4+ CPU cores; an unmetered connection for the one-time model download.
- A coding agent that supports MCP over stdio.

### 1. Install

```powershell
git clone https://github.com/SaiNivedh26/b-auth.git B-Auth
cd B-Auth
npm install
python -m venv .venv
.venv\Scripts\python.exe -m pip install -e "mcp-server[dev]"
```

macOS/Linux: use `.venv/bin/python` wherever `.venv\Scripts\python.exe` appears.

### 2. Optional config (skip to run fully local)

- `cp .env.example .env` and fill in only what you need. `.env` is git-ignored and read only by the Python server.
- `packages/extension/src/firebase.config.ts` is git-ignored. The build creates it from `firebase.config.example.ts` with empty values, which disables the cloud step. To enable it, paste the public web config from the Firebase console (Project settings, Your apps) and turn on the Gemini Developer API under AI Logic.

### 3. Build and load the extension

```powershell
npm run build:ext
```

In Chrome open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select `packages/extension/dist`. The manifest pins a key, so the extension ID is always `apgoefkcmnggjfgkijbkohlahoeklkec`, and the server checks for it. After each rebuild click **Reload** on the extension.

### 4. Set up Gemini Nano in Chrome

1. Use Chrome 139+ and meet the hardware requirements above.
2. Open the extension side panel. The chip should read **Nano ready**.
3. If it says unavailable or needs a download, open `chrome://flags`, search for "Prompt API for Gemini Nano" and "optimization guide on device", enable them, restart Chrome, then check the model state at `chrome://on-device-internals`. Flag names change between Chrome versions, so follow the current [Chrome guide](https://developer.chrome.com/docs/ai/get-started) if they differ. We have not verified these flag names on every version.
4. After pairing, the panel warms the model once and shows `warm (N s)`. Wait for it before the first read.

### 5. Connect a coding agent

The server is a stdio MCP server started with:

```
<repo>/.venv/Scripts/python.exe -m bauth_mcp
```

with the environment variable `BAUTH_EXTENSION_ID=apgoefkcmnggjfgkijbkohlahoeklkec`. It exposes the tools `bauth_read(code, purpose)`, `bauth_list()` and `bauth_status()`, plus an MCP prompt named `bauth`. Use absolute paths. The agent starts the server for you, so do not start a second one.

**OpenCode (tested).** Copy `opencode-demo/opencode.example.json` to `opencode-demo/opencode.json`, put your absolute Python path in it, and run OpenCode from `opencode-demo/`. The `/bauth a#1 your question` command is defined in `opencode-demo/.opencode/command/bauth.md`.

The following are standard formats for other clients. **We have not tested them**; check each client's MCP docs if something differs.

```powershell
# Claude Code
claude mcp add bauth -e BAUTH_EXTENSION_ID=apgoefkcmnggjfgkijbkohlahoeklkec -- C:\path\to\B-Auth\.venv\Scripts\python.exe -m bauth_mcp
```

```jsonc
// Cursor: .cursor/mcp.json
{ "mcpServers": { "bauth": {
    "command": "C:/path/to/B-Auth/.venv/Scripts/python.exe",
    "args": ["-m", "bauth_mcp"],
    "env": { "BAUTH_EXTENSION_ID": "apgoefkcmnggjfgkijbkohlahoeklkec" } } } }
```

```jsonc
// VS Code (Copilot): .vscode/mcp.json
{ "servers": { "bauth": { "type": "stdio",
    "command": "C:/path/to/B-Auth/.venv/Scripts/python.exe",
    "args": ["-m", "bauth_mcp"],
    "env": { "BAUTH_EXTENSION_ID": "apgoefkcmnggjfgkijbkohlahoeklkec" } } } }
```

```toml
# Codex CLI: ~/.codex/config.toml
[mcp_servers.bauth]
command = "C:/path/to/B-Auth/.venv/Scripts/python.exe"
args = ["-m", "bauth_mcp"]
env = { BAUTH_EXTENSION_ID = "apgoefkcmnggjfgkijbkohlahoeklkec" }
```

Clients without custom slash commands can say: "Use the bauth_read tool with code a#1 and purpose …", or use the `bauth` MCP prompt.

### 6. Pair and read

1. **Pair once.** Start your agent (it launches the server) and ask it *"what's the B-Auth pairing code?"*: it calls `bauth_status`, which shows the 6 digits while the extension is not paired. (The code is also in `mcp-server/PAIRING_CODE.txt`.)
2. Open the side panel, enter the 6 digits, click **Pair**. That's the only time: the server then gives the extension a long-lived token (kept in `~/.bauth/pairing-token`, readable only by you, and in the extension), and every later server start (new agent sessions too) reconnects by itself within about 20 seconds. To force a new pairing, delete that file.
3. Choose how long to share (5 min to 4 h), click **Share** next to the tab, and accept the permission prompt. Then browse normally: each page you open appears under the code with a coloured layout chip (same colour = same layout), and the toolbar icon shows ✓ once the page you are on is ready.
4. In the agent: `/bauth a#1 why is the export failing`.

Closing the agent stops the server; the extension reconnects when it starts again.

### 7. Try it on the demo data

```powershell
npm run dev -w @bauth/demo-dashboard
```

Open `http://127.0.0.1:5173/tickets/ACME-142`, `/settings/api-keys`, `/billing` and `/customers`. All data is fake. Planted items and their expected treatment are listed in `apps/demo-dashboard/fixtures/expected.json`.

### Tests

```powershell
npm test                                   # TypeScript: pipeline (134 tests)
cd mcp-server; ..\.venv\Scripts\python.exe -m pytest -q    # Python server (12 tests)
```

Unit tests do not prove the live flow. To test the extractor in a real browser, serve the demo dashboard, run `node packages/extension/scripts/build-test-extractor.mjs`, open `http://127.0.0.1:5173/torture.html` and call `window.__extract()` in the console. Every line containing `HID-` must be missing from the result and every `VIS-` item must be present.

### Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "Pairing rejected" | An old server still holds port 8765. Stop all `bauth_mcp` Python processes, restart the agent, read the new code. |
| `bauth_status` says `NO_DAEMON` or port busy | Two agents or terminals started servers. Only one process owns the extension connection; the others forward to it. Restart the agent. |
| `NANO_UNAVAILABLE` | Nano is not ready. Check the panel chip and `chrome://on-device-internals`. In strict mode this is intended behavior; in hybrid mode, enable the toggle to allow cloud fallback. |
| `TAB_NOT_RENDERED` | The tab was never shown or has no size. Bring it to the front and retry. |
| `UNKNOWN_CODE` | The server was restarted, so it forgot the code. Re-pair and create a new code. |

### Hybrid inference

B-Auth supports two inference modes, controlled by a toggle on the Status screen:

| Mode | Setting | Behaviour |
|---|---|---|
| **Strict** (default) | `hybridMode = false` | `InferenceMode.ONLY_ON_DEVICE`. All AI judging runs on Gemini Nano in the browser. If Nano is unavailable, the page is not processed. No page content ever leaves the device. |
| **Hybrid** | `hybridMode = true` | `InferenceMode.PREFER_ON_DEVICE`. Nano runs first; if it is not available the Firebase AI Logic SDK automatically falls back to the cloud-hosted Gemini model. Only code-scrubbed text (after the deterministic `strip` → `detect` → `enforce` redaction passes) is ever sent to any model. |

**Privacy trade-off:** In hybrid mode, if Nano is unavailable, code-scrubbed page text (with PII and secrets replaced by deterministic code passes) is sent to the cloud model for AI judging. No raw values leave the browser — but the scrubbed text does. The receipt for each page shows whether "On-device (Gemini Nano)" or "Cloud (Gemini)" was used.

The inference source is determined from `result.response.inferenceSource` (Firebase JS SDK v12.5.0+) and recorded in each page's receipt steps.

### App Check and cloud path setup

Cloud features (recipes and hybrid cloud fallback) require Firebase App Check:

1. In the [Firebase console](https://console.firebase.google.com), enable App Check for your project (reCAPTCHA Enterprise or a debug provider).
2. For the Python MCP server (recipe sharing via Firestore), set the `FIREBASE_SERVICE_ACCOUNT_KEY` environment variable to the path of a service-account JSON key file, or place it at `mcp-server/cred.json` (git-ignored). The server uses this to mint App Check debug tokens.
3. In the extension, App Check is initialized in `firebase.ts` with a `CustomProvider` that requests tokens from the background service worker, which in turn gets them from the paired MCP server.

## Developers

B-Auth is built and maintained by:

<table>
  <tr>
    <td align="center" width="200">
      <img src="https://github.com/SaiNivedh26.png?size=120" width="100" alt="Sai Nivedh"><br>
      <b>Sai Nivedh</b><br>
      <a href="https://github.com/SaiNivedh26">@SaiNivedh26</a>
    </td>
    <td align="center" width="200">
      <img src="https://github.com/SH-Nihil-Mukkesh-25.png?size=120" width="100" alt="SH Nihil Mukkesh"><br>
      <b>SH Nihil Mukkesh</b><br>
      <a href="https://github.com/SH-Nihil-Mukkesh-25">@SH-Nihil-Mukkesh-25</a>
    </td>
  </tr>
</table>
