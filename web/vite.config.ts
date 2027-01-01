/// <reference types="vitest/config" />
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The praxito command, downloaded from the app itself at /cli/praxito. */
const cli: Plugin = {
  name: "praxito-cli",
  apply: "build",
  generateBundle() {
    const source = readFileSync(new URL("../cli/praxito.py", import.meta.url));
    this.emitFile({ type: "asset", fileName: "cli/praxito", source });
  },
};

/** The service worker, with the list of the files it keeps and a name that changes with them. */
const serviceWorker: Plugin = {
  name: "praxito-sw",
  apply: "build",
  enforce: "post",
  generateBundle(_, bundle) {
    const shared = new URL("public/", import.meta.url);
    const icons = readdirSync(shared);
    const built = Object.keys(bundle).filter((name) => name.startsWith("assets/"));
    const hash = createHash("sha256").update(built.sort().join());
    for (const icon of icons) hash.update(readFileSync(new URL(icon, shared)));
    const page = bundle["index.html"];
    if (page?.type === "asset") hash.update(page.source);
    const source = readFileSync(new URL("sw.js", import.meta.url), "utf8");
    hash.update(source);
    this.emitFile({
      type: "asset",
      fileName: "sw.js",
      source: source
        .replace("self.__FILES__", JSON.stringify([...built, ...icons].map((name) => `/${name}`)))
        .replace("self.__BUILD__", JSON.stringify(hash.digest("hex").slice(0, 12))),
    });
  },
};

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react(), cli, serviceWorker],
  build: {
    rolldownOptions: {
      output: {
        // Several smaller files instead of one: each downloads and caches on its own.
        advancedChunks: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/ },
            { name: "mui-icons", test: /node_modules[\\/]@mui[\\/]icons-material/ },
            { name: "mui", test: /node_modules[\\/](@mui|@emotion|@popperjs|stylis)/ },
            // Loaded only by the pages that show a calendar.
            { name: "calendar", test: /node_modules[\\/](@fullcalendar|@full-ui|temporal-)/ },
            // Loaded only where a description or a comment is written.
            { name: "editor", test: /node_modules[\\/](@tiptap|prosemirror-|linkifyjs|orderedmap|rope-sequence|w3c-keyname)/ },
            { name: "vendor", test: /node_modules/ },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      "/health": "http://127.0.0.1:8000",
      "/api": "http://127.0.0.1:8000",
      "/mcp": "http://127.0.0.1:8000",
      "/ical": "http://127.0.0.1:8000",
      "/auth": "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "jsdom",
    testTimeout: 15000, // slow on a busy CI runner
    setupFiles: ["./src/setupTests.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/main.tsx", "src/setupTests.ts", "src/test/**"],
      thresholds: { lines: 80 },
    },
  },
});
