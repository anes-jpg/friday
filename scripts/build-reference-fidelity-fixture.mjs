import { build } from "vite"
import path from "node:path"

// The original full-app entry must not initialize inside an isolated fixture.
await build({
  build: {
    outDir: path.resolve("scratch/reference-fidelity-2026-11-27/compiled"),
    emptyOutDir: true,
    rollupOptions: {
      input: ["tests/fixtures/command-shell.html", "tests/fixtures/library-workflow.html"].map(file => path.resolve(file)),
      output: { manualChunks: () => undefined },
    },
  },
})
