import { build } from "vite"
import path from "node:path"

// Compile production components and isolated IPC fixtures without touching app dist.
await build({
  build: {
    outDir: path.resolve("scratch/library-adoption-2026-11-27/compiled"),
    emptyOutDir: true,
    rollupOptions: {
      input: ["tests/fixtures/command-shell.html", "tests/fixtures/library-workflow.html", "tests/fixtures/desktop-apps.html", "tests/fixtures/external-app-connections.html", "tests/fixtures/mcp-marketplace.html"].map(file => path.resolve(file)),
      output: { manualChunks: () => undefined },
    },
  },
})
