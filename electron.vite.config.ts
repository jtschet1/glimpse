import { createReadStream, existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

// In dev, the voice detector loads its runtime with import("/vad/….mjs"), which
// Vite refuses for files in public/. Serve those files as-is instead.
const serveVadAssets: Plugin = {
  name: "glimpse-serve-vad",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = req.url?.split("?")[0] ?? "";
      const file = resolve("src/renderer/public/vad", basename(path));
      if (!path.startsWith("/vad/") || !existsSync(file)) return next();
      const type = file.endsWith(".mjs") || file.endsWith(".js") ? "text/javascript" : file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
      res.setHeader("Content-Type", type);
      createReadStream(file).pipe(res);
    });
  },
};

export default defineConfig({
  main: {},
  preload: {
    build: {
      rollupOptions: {
        // Sandboxed preload scripts must be CommonJS.
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    plugins: [serveVadAssets],
    build: {
      rollupOptions: {
        input: {
          pill: resolve("src/renderer/pill/index.html"),
          overlay: resolve("src/renderer/overlay/index.html"),
          settings: resolve("src/renderer/settings/index.html"),
          copy: resolve("src/renderer/copy/index.html"),
        },
      },
    },
  },
});
