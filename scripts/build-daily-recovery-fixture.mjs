import { build } from "vite"
import path from "node:path"
await build({
  build: {
    outDir: path.resolve("scratch/intuitive-workflows-2026-11-26/compiled"),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve("tests/fixtures/command-shell.html"),
      output: { manualChunks: () => undefined },
    },
  },
})
