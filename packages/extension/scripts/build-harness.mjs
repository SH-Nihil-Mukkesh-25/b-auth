// Bundles the SAME extractor + egress guard the extension ships into one script for in-browser proof tests
// (plan A4/A5). Served by the demo dashboard at /skel-harness.js (generated, git-ignored).
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./harness-entry.ts", import.meta.url));
await build({
  entryPoints: [entry],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: fileURLToPath(new URL("../../../apps/demo-dashboard/public/skel-harness.js", import.meta.url)),
  logLevel: "warning",
});
console.log("wrote skel-harness.js");
