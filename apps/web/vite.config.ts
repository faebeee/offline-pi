import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/** core in development (npm run dev:core); it serves the API and the passthrough. */
const core = process.env.CORE_URL ?? "http://127.0.0.1:8080";

/**
 * The service worker (sw/sw.js) as /sw.js, with the build's file list to
 * keep offline (every file written to dist/, public/ included) and a
 * version from their contents: a new build is a new worker, the same build
 * the same one. Read from disk once written: names in the bundle may still
 * change before that.
 */
function serviceWorker(): Plugin {
  const src = fileURLToPath(new URL("./sw/sw.js", import.meta.url));
  return {
    name: "outpost-sw",
    apply: "build",
    writeBundle(options) {
      const dir = options.dir!;
      const hash = createHash("sha256");
      const files: string[] = [];
      for (const name of (readdirSync(dir, { recursive: true }) as string[]).sort()) {
        const path = join(dir, name);
        if (!statSync(path).isFile() || name.endsWith(".map") || name === "sw.js") continue;
        files.push(`/${name.split(sep).join("/")}`);
        hash.update(name).update(readFileSync(path));
      }
      const template = readFileSync(src, "utf8");
      if (!template.includes("/* __OUTPOST_BUILD__ */")) this.error("sw/sw.js lost its /* __OUTPOST_BUILD__ */ line");
      hash.update(template);
      const build = `const VERSION = ${JSON.stringify(hash.digest("hex").slice(0, 12))};\nconst PRECACHE = ${JSON.stringify(files)};`;
      writeFileSync(join(dir, "sw.js"), template.replace("/* __OUTPOST_BUILD__ */", build));
    },
  };
}

export default defineConfig({
  plugins: [
    // file-based routes: src/routes/** -> src/routeTree.gen.ts
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    serviceWorker(),
  ],
  // served by core at the site root; client-side routes (/maps/, /library/...)
  base: "/",
  server: {
    port: 5173,
    proxy: {
      "/api": { target: core },
      "/svc": { target: core, ws: true },
      "/ui": { target: core },
      "/socket.io": { target: core, ws: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
});
