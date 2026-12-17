import { build } from "vite"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const out = path.resolve(root, process.argv[2] || "scratch/harness-runtime-controls-2026-12-05/static-v1")
const relative = path.relative(path.join(root, "scratch"), out)
if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
  throw new Error("Use a dedicated output directory inside scratch.")
}
await build({
  root,
  base: "./",
  configFile: path.join(root, "vite.config.ts"),
  configLoader: "runner",
  build: {
    outDir: out,
    emptyOutDir: true,
    copyPublicDir: false,
    rollupOptions: {
      input: path.join(root, "tests/fixtures/harness-runtime-config.html"),
      output: { manualChunks: () => undefined },
    },
  },
})
const fixture = path.join(out, "tests/fixtures/harness-runtime-config.html")
const html = await readFile(fixture, "utf8")
if (!html.includes('<script type="module"') || html.includes("harness-runtime-config.tsx")) throw new Error("Fixture did not compile to static modules.")
console.log(JSON.stringify({ staticRoot: out, fixture }))
