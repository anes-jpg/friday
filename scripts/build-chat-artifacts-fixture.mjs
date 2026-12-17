import { build } from "vite"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Compile the actual chat, artifact components and editors, never application dist.
// The existing Vite config supplies FRIDAY's React, Tailwind and alias handling.
const root = fileURLToPath(new URL("..", import.meta.url))
const out = path.resolve(root, process.argv[2] || "scratch/chat-artifacts-2026-12-03/static")
const fixtures = ["chat-artifacts", "open-motion-chat", "chat-visual"]
const relative = path.relative(path.join(root, "scratch"), out)
if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
  throw new Error("Build this isolated fixture into a dedicated directory inside scratch.")
}
await build({
  root,
  configFile: path.join(root, "vite.config.ts"),
  build: {
    outDir: out,
    emptyOutDir: true,
    rollupOptions: {
      input: fixtures.map(name => path.join(root, `tests/fixtures/${name}.html`)),
      output: { manualChunks: () => undefined },
    },
  },
})
const entries = await Promise.all(fixtures.map(async name => {
  const entry = path.join(out, `tests/fixtures/${name}.html`)
  const html = await readFile(entry, "utf8")
  if (!html.includes('<script type="module"') || html.includes(`${name}.tsx`)) {
    throw new Error(`The ${name} fixture HTML was not rewritten to its compiled module.`)
  }
  return { fixture: entry, route: `/tests/fixtures/${name}.html` }
}))
console.log(JSON.stringify({ staticRoot: out, entries }))
