import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, readFile, writeFile } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, reducedMotion: "reduce" })
const origin = process.argv[4] || "http://127.0.0.1:1426", out = "scratch/creator-pipeline-2026-11-10", errors = [], network = [], pending = new Set()
await mkdir(out, { recursive: true }); page.setDefaultTimeout(25_000)
page.on("pageerror", error => errors.push(error.message))
page.on("request", request => pending.add(request.url()))
page.on("requestfinished", request => pending.delete(request.url()))
page.on("requestfailed", request => { pending.delete(request.url()); network.push(`${request.url()}: ${request.failure()?.errorText}`) })
page.on("console", message => { if (message.type() === "error") network.push(message.text()) })
try {
  await page.goto(`${origin}/tests/fixtures/creator-pipeline.html`, { waitUntil: "domcontentloaded", timeout: 90_000 })
  await page.getByLabel("Content title", { exact: true }).fill("Lagos launch film")
  await page.getByLabel("Creator brief", { exact: true }).fill("Introduce our new Lagos studio using the supplied opening date.")
  await page.getByLabel("Creator script", { exact: true }).fill("Welcome to our Lagos studio. Here is the work we make.")
  await page.getByLabel("Publishing channel", { exact: true }).fill("Website")
  await page.getByLabel("Planned publishing date", { exact: true }).fill("2026-11-20")
  await page.getByRole("button", { name: "Save content plan", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Content plan saved" }).waitFor()
  assert.equal(await page.locator(".creator-calendar button").count(), 1)
  await page.getByLabel("Creator script", { exact: true }).fill("Recovered script draft for the Lagos film.")
  await page.getByRole("button", { name: "Toggle panel mount", exact: true }).click()
  await page.getByRole("button", { name: "Toggle panel mount", exact: true }).click()
  assert.equal(await page.getByLabel("Creator script", { exact: true }).inputValue(), "Recovered script draft for the Lagos film.")
  await page.getByRole("button", { name: "Save content plan", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Content plan saved" }).waitFor()
  assert.ok((await page.locator(".creator-pipeline").boundingBox()).width > 1300)
  await page.screenshot({ path: `${out}/creator-desktop.png`, fullPage: true })
  await page.setViewportSize({ width: 415, height: 900 })
  assert.ok((await page.locator(".creator-pipeline").boundingBox()).width >= 350)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await page.screenshot({ path: `${out}/creator-narrow.png`, fullPage: true })
  await page.locator(".creator-calendar").scrollIntoViewIfNeeded()
  const calendarBox = await page.locator(".creator-calendar").boundingBox()
  assert.ok(calendarBox.x >= 0 && calendarBox.x + calendarBox.width <= 415)
  await page.screenshot({ path: `${out}/creator-narrow-calendar.png`, fullPage: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole("button", { name: "Video editor", exact: true }).click()
  await page.getByRole("heading", { name: "Video inspector", exact: true }).waitFor()
  await page.getByRole("button", { name: "Export video", exact: true }).waitFor()
  await page.locator('input[aria-label="Import SRT captions"]').setInputFiles({ name: "captions.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,500 --> 00:00:01,500\nCaption verification") })
  await page.getByRole("button", { name: "Caption 1", exact: true }).click()
  await page.getByLabel("Title text", { exact: true }).fill("Edited caption verification")
  const ticks = await page.evaluate(() => window.creatorFixture.ticks)
  await page.getByLabel("Video playhead", { exact: true }).fill(String(.75 * ticks))
  await page.screenshot({ path: `${out}/video-captions.png`, fullPage: true })
  await page.getByRole("button", { name: "More", exact: true }).click()
  const thumbnailEvent = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export thumbnail", exact: true }).click()
  const thumbnail = await thumbnailEvent; await thumbnail.saveAs(`${out}/thumbnail.png`)
  await page.keyboard.press("Escape")
  const png = await readFile(`${out}/thumbnail.png`)
  const thumbnailInfo = await page.evaluate(async base64 => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: "image/png" }))
    try {
      const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height
      const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, image.width, image.height).data
      let bright = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 1] > 180 && pixels[i + 2] > 180) bright++
      return { width: image.width, height: image.height, bright }
    } finally { image.close() }
  }, png.toString("base64"))
  assert.equal(thumbnailInfo.width, 640); assert.equal(thumbnailInfo.height, 360); assert.ok(thumbnailInfo.bright > 100)
  const codecs = await page.evaluate(() => window.creatorFixture.codecs())
  const decoded = {}
  for (const format of ["webm", ...(codecs.avc && codecs.aac ? ["mp4"] : [])]) {
    await page.getByLabel("Video export format", { exact: true }).selectOption(format)
    const event = page.waitForEvent("download")
    await page.getByRole("button", { name: "Export video", exact: true }).click()
    const download = await event; await download.saveAs(`${out}/captioned.${format}`)
    assert.equal(download.suggestedFilename().endsWith(`.${format}`), true)
    const data = await readFile(`${out}/captioned.${format}`)
    decoded[format] = await page.evaluate(({ base64, mime }) => window.creatorFixture.decode(base64, mime), { base64: data.toString("base64"), mime: `video/${format}` })
    const result = decoded[format]
    assert.equal(result.videoCodec, format === "mp4" ? "avc" : "vp9")
    assert.equal(result.audioCodec, format === "mp4" ? "aac" : "opus")
    assert.ok(Math.abs(result.duration - 2) < .1, JSON.stringify(result))
    assert.ok(result.frames[0].bright < 10 && result.frames[1].bright > 100 && result.frames[2].bright < 10, JSON.stringify(result))
    assert.ok(result.audioSamples > 80_000 && result.audioRms > .03 && result.audioRms < .12, JSON.stringify(result))
  }
  let cancelledDownloads = 0
  const onDownload = () => cancelledDownloads++
  page.on("download", onDownload)
  await page.getByRole("button", { name: "Export video", exact: true }).click()
  await page.getByRole("button", { name: "Cancel export", exact: true }).click()
  await page.getByRole("button", { name: "Cancel export", exact: true }).waitFor({ state: "hidden" })
  page.off("download", onDownload)
  assert.equal(cancelledDownloads, 0)
  assert.deepEqual(errors, [])
  await writeFile(`${out}/browser-report.json`, JSON.stringify({ passed: true, codecs, decoded, thumbnailInfo, cancelledDownloads, errors, checks: ["durable script/calendar", "draft remount recovery", "1440/415px layouts", "editable SRT captions", "decoded caption timing and audio", "PNG thumbnail", "cancelled export produces no download"] }, null, 2))
  console.log(JSON.stringify({ passed: true, codecs, formats: Object.keys(decoded), thumbnailInfo }))
} catch (error) {
  await writeFile(`${out}/browser-failure.json`, JSON.stringify({ error: String(error), errors, network, pending: [...pending], body: await page.locator("body").innerText().catch(() => "Unavailable") }, null, 2))
  await page.screenshot({ path: `${out}/failure.png`, fullPage: true }).catch(() => {})
  throw error
} finally { await browser.close() }
