import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)), cacheDir: "node_modules/.vite-work-memory", publicDir: false,
  plugins: [react(), tailwindcss()], resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } }, clearScreen: false,
  optimizeDeps: { noDiscovery: true, holdUntilCrawlEnd: false, include: ["react", "react-dom/client", "react/jsx-runtime", "radix-ui", "lucide-react", "zustand", "zod", "clsx", "tailwind-merge", "@tauri-apps/api/core", "@tauri-apps/api/mocks", "class-variance-authority"] },
  // This isolated verifier does not need HMR. Restart its owned server after source edits.
  server: { host: "127.0.0.1", port: 1462, strictPort: true, watch: null },
})
