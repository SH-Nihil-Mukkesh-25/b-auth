import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react()],
  // Dev preview (npm run dev, then /sidepanel.html?mock=1): never serve credentials, even on localhost.
  server: {
    port: 5180,
    strictPort: true,
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/cred.json", "**/*service-account*.json", "**/.appcheck-test-token.json", "**/PAIRING_CODE.txt"] },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: { sidepanel: resolve(__dirname, "sidepanel.html"), offscreen: resolve(__dirname, "offscreen.html"), background: resolve(__dirname, "src/background.ts") },
      output: { entryFileNames: (c) => (c.name === "background" ? "background.js" : "assets/[name]-[hash].js") },
    },
  },
});
