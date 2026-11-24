// Builds the extractor into a plain script the demo dashboard serves at /extractor.test.js,
// so the SAME code that ships in the extension can be exercised in a real browser.
import { transformSync } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

const src = readFileSync(new URL("../src/extract.ts", import.meta.url), "utf8");
const js = transformSync(src, { loader: "ts", target: "es2022", format: "esm" }).code.replace(/^export\s+/gm, "");
writeFileSync(
  new URL("../../../apps/demo-dashboard/public/extractor.test.js", import.meta.url),
  `${js}\nwindow.__extract = pageExtractor;\n`,
);
console.log("wrote extractor.test.js");
