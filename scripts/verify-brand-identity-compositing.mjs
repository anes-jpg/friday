import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import assert from "node:assert/strict"

const modules = process.argv[2] || "C:/Users/anesx/node_modules"
const { chromium } = createRequire(path.resolve(modules, "identity-compositing-loader.js"))("playwright")
const executablePath = process.argv[3] || "C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin = process.argv[4] || "http://127.0.0.1:1472"
const out = path.resolve(process.argv[5] || "scratch/brand-identity-compositing-2026-12-09/rendered")
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext()
const page = await context.newPage()
const errors = [], externalRequests = [], probes = [], artifacts = []
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin + "/")) externalRequests.push(request.url()) })
let failure
try {
  // An image document gives the probe a same-origin DOM without starting FRIDAY.
  await page.goto(origin + "/brand-identity-scenes/signboard.png", { waitUntil: "load" })
  const result = await page.evaluate(async () => {
    const { buildIdentityKit, defaultIdentityRecipe, renderIdentityMockupPng } = await import("/src/lib/brand-identity-kit.ts")
    const decode = async blob => {
      const image = new Image(), url = URL.createObjectURL(blob)
      try {
        image.src = url
        await image.decode()
        const canvas = document.createElement("canvas")
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
        const context = canvas.getContext("2d")
        context.drawImage(image, 0, 0)
        return { canvas, context, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data }
      } finally { image.src = ""; URL.revokeObjectURL(url) }
    }
    // Independent convex-polygon test; exclude anti-aliased outer face edges.
    const location = (quad, x, y) => {
      let positive = false, negative = false, distance = Infinity
      for (let i = 0; i < quad.length; i++) {
        const [ax, ay] = quad[i], [bx, by] = quad[(i + 1) % quad.length]
        const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
        positive ||= cross > 0; negative ||= cross < 0
        distance = Math.min(distance, Math.abs(cross) / Math.hypot(bx - ax, by - ay))
      }
      return { inside: !(positive && negative), distance }
    }
    const probes = [], artifacts = []
    for (const scene of buildIdentityKit(defaultIdentityRecipe()).mockups) {
      const plate = await decode(await (await fetch(scene.imagePath)).blob())
      try {
        for (const opacity of [1, .5, 0]) {
          const item = { ...scene, faces: scene.faces.map(face => ({ ...face, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${face.width}" height="${face.height}"><rect width="100%" height="100%" fill="#808080" fill-opacity="${opacity}"/></svg>` })) }
          const rendered = await decode(await renderIdentityMockupPng(item))
          try {
            let inside = 0, outside = 0, mismatches = 0, maxError = 0
            const examples = [], factor = 1 - opacity + opacity * 128 / 255
            for (let y = 0; y < item.height; y++) for (let x = 0; x < item.width; x++) {
              const regions = item.faces.map(face => location(face.quad, x + .5, y + .5))
              if (regions.some(region => region.distance < 4)) continue
              const covered = regions.some(region => region.inside)
              if (covered) inside++; else outside++
              const index = (y * item.width + x) * 4
              let error = 0
              for (let channel = 0; channel < 3; channel++) error = Math.max(error, Math.abs(rendered.pixels[index + channel] - Math.round(plate.pixels[index + channel] * (covered ? factor : 1))))
              error = Math.max(error, Math.abs(rendered.pixels[index + 3] - plate.pixels[index + 3]))
              maxError = Math.max(maxError, error)
              if (error > 2) {
                mismatches++
                if (examples.length < 8) examples.push({ x, y, covered, error, base: Array.from(plate.pixels.slice(index, index + 4)), actual: Array.from(rendered.pixels.slice(index, index + 4)) })
              }
            }
            probes.push({ scene: item.id, opacity, inside, outside, mismatches, maxError, examples })
            if (opacity > 0) artifacts.push({ name: `${item.id}-opacity-${opacity}.png`, data: rendered.canvas.toDataURL("image/png").split(",")[1] })
          } finally { rendered.canvas.width = 0; rendered.canvas.height = 0 }
        }
        const actual = await decode(await renderIdentityMockupPng(scene))
        try { artifacts.push({ name: `${scene.id}-identity.png`, data: actual.canvas.toDataURL("image/png").split(",")[1] }) }
        finally { actual.canvas.width = 0; actual.canvas.height = 0 }
      } finally { plate.canvas.width = 0; plate.canvas.height = 0 }
    }
    return { probes, artifacts }
  })
  probes.push(...result.probes)
  for (const artifact of result.artifacts) {
    const file = path.join(out, artifact.name)
    await writeFile(file, Buffer.from(artifact.data, "base64")); artifacts.push(file)
  }
  for (const probe of probes) {
    assert.ok(probe.inside > 100000 && probe.outside > 100000, `${probe.scene} has meaningful interior and exterior coverage`)
    assert.equal(probe.mismatches, 0, `${probe.scene}, opacity ${probe.opacity}: every interior pixel receives one blend and outside pixels retain the plate`)
  }
  assert.deepEqual(errors, []); assert.deepEqual(externalRequests, [])
} catch (error) { failure = error.stack || String(error) }
finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ result: failure ? "failed" : "passed", probes, errors, externalRequests, artifacts, failure, limits: ["Real Chromium raster output against bundled scene plates; no native application, provider or installation acceptance.", "The independent pixel oracle excludes four-pixel outer face boundaries to allow antialiased photographic edges."] }, null, 2))
  await browser.close()
}
if (failure) { console.error(failure); process.exitCode = 1 }
else console.log(`Passed ${probes.length} photographic compositing probes; ${artifacts.length} PNG artifacts.`)
