import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, readFile, writeFile } from "node:fs/promises"
const { chromium } = createRequire(resolve(process.argv[2], "../package.json"))("playwright")
const origin = process.argv[4] || "http://127.0.0.1:1445", out = process.argv[5] || "scratch/video-studio-2026-11-11"
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] })
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, acceptDownloads: true }), errors = [], checks = []
page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(30000)
await mkdir(out, { recursive: true })
try {
  await page.goto(`${origin}/tests/fixtures/video-studio.html`, { waitUntil: "networkidle", timeout: 90000 })
  await page.getByRole("heading", { name: "Video inspector", exact: true }).waitFor()
  await page.getByRole("status").filter({ hasText: "Loading preview" }).waitFor({ state: "hidden" })
  await page.screenshot({ path: `${out}/studio-before.png` })
  const shortExports = []
  for (const format of ["webm", "mp4"]) {
    await page.getByLabel("Video export format").selectOption(format)
    const pending = page.waitForEvent("download", { timeout: 180000 })
    await page.getByRole("button", { name: "Export video", exact: true }).click()
    const download = await pending; await download.saveAs(`${out}/fade-windows.${format}`)
    const bytes = await readFile(`${out}/fade-windows.${format}`)
    const decoded = await page.evaluate(({ base64, format }) => window.videoFixture.decode(base64, `video/${format}`, [.5, 3, 7.9, 9.95, 10.05, 11.5]), { base64: bytes.toString("base64"), format })
    assert.ok(Math.abs(decoded.duration - 12) < .12, JSON.stringify(decoded))
    assert.equal(decoded.frames.length, 6); assert.equal(decoded.sound.length, 6)
    assert.ok(decoded.frames[1].rgb[0] > 220, JSON.stringify(decoded))
    assert.ok(decoded.frames[0].rgb[0] > 40 && decoded.frames[0].rgb[0] < 85, JSON.stringify(decoded))
    assert.ok(decoded.frames[5].rgb[0] < 35, JSON.stringify(decoded))
    const baseline = decoded.sound[1].rms
    for (const sound of decoded.sound) assert.ok(sound.samples > 3000, JSON.stringify(decoded))
    assert.ok(baseline > .1 && baseline < .17, JSON.stringify(decoded))
    assert.ok(decoded.sound[0].rms / baseline > .24 && decoded.sound[0].rms / baseline < .32, JSON.stringify(decoded))
    assert.ok(decoded.sound[5].rms / baseline < .13, JSON.stringify(decoded))
    assert.ok(Math.abs(decoded.sound[3].rms - decoded.sound[4].rms) / baseline < .04, JSON.stringify(decoded))
    shortExports.push({ format, bytes: bytes.length, decoded }); checks.push(`${format}: decoded picture/audio fades, source split and 10s window continuity`)
  }
  await page.evaluate(()=>window.videoFixture.seed(600))
  await page.getByRole("status").filter({hasText:"Loading preview"}).waitFor({state:"hidden"})
  await page.getByLabel("Timeline zoom").fill("8")
  const dimensions=await page.locator('.opencut-timeline-canvas').evaluate(canvas=>({width:canvas.width,height:canvas.height,visible:canvas.getBoundingClientRect().width,extent:canvas.parentElement.scrollWidth}))
  assert.ok(dimensions.width<=1600 && dimensions.height<=320 && dimensions.extent>240000,JSON.stringify(dimensions));checks.push("Ten-minute maximum-zoom canvas is bounded to the viewport")
  await page.locator('.opencut-media-bin').getByRole("button",{name:"Caption 1",exact:true}).click()
  await page.getByLabel("Clip fade out").fill("1");assert.equal(await page.getByLabel("Clip fade out").inputValue(),"1")
  await page.getByRole("button",{name:"Undo creative edit"}).click();assert.equal(await page.getByLabel("Clip fade out").inputValue(),"0")
  await page.getByRole("button",{name:"Redo creative edit"}).click();assert.equal(await page.getByLabel("Clip fade out").inputValue(),"1")
  await page.getByRole("button",{name:"Save",exact:true}).click();await page.waitForFunction(()=>!window.videoFixture.state().dirty && !window.videoFixture.state().error)
  await page.evaluate(()=>window.videoFixture.reload());assert.equal(await page.getByLabel("Clip fade out").inputValue(),"1");checks.push("Late captions and fades survive undo, redo, save and reload")
  await page.getByLabel("Video clip timeline").focus();await page.keyboard.press("End");assert.ok(Number(await page.getByLabel("Video playhead").inputValue())>599*120000)
  await page.locator('.opencut-timeline-scroll').evaluate(element=>element.scrollLeft=element.scrollWidth)
  const canvas=await page.locator('.opencut-timeline-canvas').boundingBox()
  const placement=await page.locator('.opencut-timeline-canvas').evaluate(element=>({scroll:element.parentElement.scrollLeft,width:element.width}))
  const captionX=160+598*400-placement.scroll
  await page.mouse.move(canvas.x+captionX+10,canvas.y+65);await page.mouse.down();await page.mouse.move(canvas.x+captionX-90,canvas.y+65,{steps:6});await page.mouse.up()
  assert.equal(Number(await page.getByLabel("Clip start").inputValue()),597.75);await page.getByRole("button",{name:"Undo creative edit"}).click();checks.push("Scrolled high-zoom dragging preserves clip coordinates")
  await page.screenshot({path:`${out}/long-timeline.png`})
  const longExports=[]
  for(const format of ["webm","mp4"]){
    await page.getByLabel("Video export format").selectOption(format)
    const pending=page.waitForEvent("download",{timeout:360000});await page.getByRole("button",{name:"Export video",exact:true}).click();const download=await pending;await download.saveAs(`${out}/ten-minute.${format}`)
    const bytes=await readFile(`${out}/ten-minute.${format}`),decoded=await page.evaluate(({base64,format})=>window.videoFixture.decode(base64,`video/${format}`,[9.95,10.05,299.95,300.05,598.5,599.5]),{base64:bytes.toString("base64"),format})
    assert.ok(Math.abs(decoded.duration-600)<.12,JSON.stringify(decoded));assert.equal(decoded.sound.length,6);assert.ok(decoded.frames[0].rgb[0]>220 && decoded.frames[5].rgb[0]<35,JSON.stringify(decoded))
    const baseline=decoded.sound[0].rms;assert.ok(baseline>.1 && baseline<.17,JSON.stringify(decoded));for(const index of [1,2,3])assert.ok(Math.abs(decoded.sound[index].rms-baseline)/baseline<.04,JSON.stringify(decoded));assert.ok(decoded.sound[5].rms/baseline<.13,JSON.stringify(decoded))
    assert.ok(bytes.length<128000000);longExports.push({format,bytes:bytes.length,decoded});checks.push(`${format}: actual ten-minute decode, late fades and 10/300s audio window continuity`)
  }
  await page.getByRole("button",{name:"Export video",exact:true}).click();await page.getByRole("button",{name:"Cancel export"}).click();await page.getByRole("button",{name:"Cancel export"}).waitFor({state:"hidden"});checks.push("Long export cancellation returns controls")
  await page.evaluate(async()=>{await window.videoFixture.seed();window.videoFixture.silent()});await page.getByRole("status").filter({hasText:"Loading preview"}).waitFor({state:"hidden"})
  const silentPending=page.waitForEvent("download",{timeout:180000});await page.getByLabel("Video export format").selectOption("mp4");await page.getByRole("button",{name:"Export video",exact:true}).click();const silentDownload=await silentPending;await silentDownload.saveAs(`${out}/silent.mp4`)
  const silentBytes=await readFile(`${out}/silent.mp4`),silent=await page.evaluate(base64=>window.videoFixture.decode(base64,"video/mp4",[3]),silentBytes.toString("base64"));assert.equal(silent.audioCodec,null);checks.push("Muted audio exports a real silent MP4")
  const layouts=[]
  await page.getByRole("button",{name:"Local card",exact:true}).click()
  for(const [width,height,light,reduced] of [[1440,1000,false,false],[415,900,false,true],[800,740,true,false]]) {
    await page.setViewportSize({width,height});await page.emulateMedia({reducedMotion:reduced ? "reduce":"no-preference"})
    await page.evaluate(light=>window.videoFixture.theme(light),light);await page.waitForTimeout(300)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const editor=await page.locator('.opencut-editor').boundingBox();assert.ok(editor.width<=width)
    const fade=page.getByLabel("Clip fade in");await fade.scrollIntoViewIfNeeded();const hit=await fade.evaluate(element=>{const box=element.getBoundingClientRect();return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===element});assert.ok(hit)
    const timeline=page.locator('.opencut-timeline-canvas');await timeline.scrollIntoViewIfNeeded();const shape=await timeline.evaluate(canvas=>({width:canvas.width,height:canvas.height,visible:canvas.getBoundingClientRect().width}));assert.ok(shape.width<=width && shape.height<=320)
    assert.ok(await timeline.evaluate(canvas=>{const expected=document.createElement("canvas").getContext("2d");expected.fillStyle=getComputedStyle(canvas).backgroundColor;expected.fillRect(0,0,1,1);const actual=canvas.getContext("2d").getImageData(0,0,1,1).data,reference=expected.getImageData(0,0,1,1).data;return [...reference].every((value,index)=>Math.abs(value-actual[index])<2)}),"Timeline drawing must reflect the live theme")
    await page.screenshot({path:`${out}/layout-${width}-${light ? "light":"dark"}.png`,fullPage:true});layouts.push({width,height,light,reduced,shape})
  }
  checks.push("Desktop, narrow Reduced and compact light layouts retain reachable fades and bounded canvases")
  assert.deepEqual(errors, [])
  await writeFile(`${out}/export-report.json`, JSON.stringify({ checks, shortExports, longExports, dimensions, silent, layouts, errors }, null, 2))
  console.log(JSON.stringify({ checks, errors }))
} catch (error) {
  await page.screenshot({ path: `${out}/failure.png` }); await writeFile(`${out}/failure.json`, JSON.stringify({ error: String(error), alerts: await page.getByRole("alert").allTextContents(), errors }, null, 2)); throw error
} finally { await browser.close() }
