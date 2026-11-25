// Builds the live cloud-door harness (real extractor + guard + cloud-door.ts + Firebase SDK) for the demo dashboard.
// Needs a short-lived App Check token in apps/demo-dashboard/public/.appcheck-test-token.json (git-ignored),
// minted by mcp-server/bauth_mcp/appcheck.py. Delete the token file after testing.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
await build({
  entryPoints: [fileURLToPath(new URL("./door-harness-entry.ts", import.meta.url))],
  bundle: true, format: "iife", target: "es2022", logLevel: "warning",
  outfile: fileURLToPath(new URL("../../../apps/demo-dashboard/public/door-harness.js", import.meta.url)),
});
console.log("wrote door-harness.js");
