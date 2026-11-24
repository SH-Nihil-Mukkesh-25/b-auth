// Creates src/firebase.config.ts from the example when a fresh clone does not have it yet.
import { existsSync, copyFileSync } from "node:fs";

const target = new URL("../src/firebase.config.ts", import.meta.url);
if (!existsSync(target)) {
  copyFileSync(new URL("../src/firebase.config.example.ts", import.meta.url), target);
  console.log("created src/firebase.config.ts from the example (cloud disabled until you fill it in)");
}
