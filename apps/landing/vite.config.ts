import { resolve } from "node:path";
import { defineConfig } from "vite";
import { docsPlugin } from "./docs-plugin";

// A static site: relative asset paths, so dist/ works from any folder or
// sub path (e.g. GitHub Pages at /<repo>/). Two pages: the landing page and
// the documentation (docs/, rendered at build time by docs-plugin.ts).
export default defineConfig({
  base: "./",
  plugins: [docsPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        docs: resolve(import.meta.dirname, "docs.html"),
      },
    },
  },
});
