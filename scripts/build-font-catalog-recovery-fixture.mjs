import { build } from "vite"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"

// Compile the actual component separately; do not replace the application dist.
const out = path.resolve("scratch/bug-sweep-2026-11-25/catalog-compiled")
await build({
  build: {
    outDir: out,
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve("tests/fixtures/font-catalog-recovery.html"),
      output: { manualChunks: () => undefined },
    },
  },
})
const catalogDirectory = path.join(out, "scratch/font-library-2026-11-25")
await mkdir(catalogDirectory, { recursive: true })
await copyFile("scratch/font-library-2026-11-25/catalog.json", path.join(catalogDirectory, "catalog.json"))
