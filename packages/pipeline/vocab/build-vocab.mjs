// Compiles ui-words.txt into src/vocab.json (sorted, unique, lowercase single tokens).
import { readFileSync, writeFileSync } from "node:fs";

const src = readFileSync(new URL("./ui-words.txt", import.meta.url), "utf8");
const words = new Set();
for (const line of src.split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  for (const w of line.split(/\s+/)) {
    for (const t of w.toLowerCase().split(/[^a-z]+/)) if (t) words.add(t);
  }
}
const list = [...words].sort();
writeFileSync(new URL("../src/vocab.json", import.meta.url), JSON.stringify({ reviewed: false, words: list }, null, 0) + "\n");
console.log(`vocab.json: ${list.length} words`);
