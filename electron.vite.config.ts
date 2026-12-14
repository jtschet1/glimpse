import { resolve } from "node:path";
import { defineConfig } from "electron-vite";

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
    build: {
      rollupOptions: {
        input: {
          pill: resolve("src/renderer/pill/index.html"),
          overlay: resolve("src/renderer/overlay/index.html"),
          settings: resolve("src/renderer/settings/index.html"),
        },
      },
    },
  },
});
