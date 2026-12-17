import { build } from "vite"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"

const out = path.resolve("scratch/desktop-density-2026-11-26/compiled")
await build({
  build: {
    outDir: out,
    emptyOutDir: true,
    rollupOptions: {
      input: [path.resolve("tests/fixtures/command-shell.html"), path.resolve("tests/fixtures/brand-client-rollout.html")],
      output: { manualChunks: () => undefined },
    },
  },
})
const catalog = path.join(out, "scratch/font-library-2026-11-25")
await mkdir(catalog, { recursive: true })
await copyFile("scratch/font-library-2026-11-25/catalog.json", path.join(catalog, "catalog.json"))
