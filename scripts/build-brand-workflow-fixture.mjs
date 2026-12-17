import { build } from "vite"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"

// Isolated compiled integration fixture; never replace application dist.
const out = path.resolve(process.argv[2] || "scratch/creative-suite-continuation-2026-11-25/compiled")
const relative = path.relative(path.resolve("scratch"), out)
if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("Build integration fixtures into a dedicated directory inside scratch.")
await build({
  build: {
    outDir: out,
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve("tests/fixtures/brand-client-rollout.html"),
      output: { manualChunks: () => undefined },
    },
  },
})
const catalog = path.join(out, "scratch/font-library-2026-11-25")
await mkdir(catalog, { recursive: true })
await copyFile("scratch/font-library-2026-11-25/catalog.json", path.join(catalog, "catalog.json"))
