// Regenerate the approved app logo with the project's installed Tauri CLI.
// Usage: node bench/generate_icons.mjs [output-directory]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "public", "friday-logo.svg");
const iconsDir = path.resolve(process.argv[2] || path.join(root, "src-tauri", "icons"));
const require = createRequire(import.meta.url);
const cli = require.resolve("@tauri-apps/cli/tauri.js");

if (!fs.statSync(source).isFile()) throw new Error("The approved FRIDAY app logo is missing.");
const generated = spawnSync(process.execPath, [cli, "icon", source, "--output", iconsDir], {
  cwd: root,
  stdio: "inherit",
  windowsHide: true,
});
if (generated.error) throw generated.error;
if (generated.status !== 0) process.exit(generated.status ?? 1);

for (const name of ["32x32.png", "64x64.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.ico", "icon.icns"]) {
  if (!fs.statSync(path.join(iconsDir, name)).isFile()) throw new Error(`Tauri did not generate ${name}.`);
}
fs.copyFileSync(source, path.join(root, "public", "favicon.svg"));
console.log(`Generated FRIDAY app icons from the approved logo in ${iconsDir}`);
