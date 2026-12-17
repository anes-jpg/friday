import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
const {chromium}=createRequire(resolve(process.argv[2],"../package.json"))("playwright")
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]})
const origin=process.argv[4] || "http://127.0.0.1:1446",out="scratch/video-studio-2026-11-11/motion"
await mkdir(out,{recursive:true})
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:"no-preference"}),errors=[],checks=[]
page.on("pageerror",error=>errors.push(error.message));page.setDefaultTimeout(30000)
const settled=()=>page.waitForTimeout(280)
async function audit(label) {
  const evidence=await page.evaluate(()=>document.getAnimations().map(animation=>({frames:animation.effect.getKeyframes(),duration:animation.effect.getTiming().duration,iterations:animation.effect.getTiming().iterations})))
  for(const entry of evidence){assert.equal(entry.iterations,1,label);assert.ok(entry.duration === 0 || entry.duration>=120 && entry.duration<=220,JSON.stringify(entry));for(const frame of entry.frames)for(const key of Object.keys(frame))assert.ok(["offset","computedOffset","easing","composite","transform","opacity"].includes(key),`${label}: ${key}`)}
  checks.push(label);return evidence
}
try {
  await page.goto(`${origin}/tests/fixtures/motion-ai.html`,{waitUntil:"networkidle"})
  await page.getByRole("heading",{name:"FRIDAY Motion verification"}).waitFor();await settled()
  await page.getByLabel("Retained draft").fill("Preserve my draft")
  await page.getByLabel("Panel draft").fill("Preserve the mounted panel")
  await page.getByRole("button",{name:"Second",exact:true}).click();await audit("Tab and retained-panel motion use finite transform/opacity tweens")
  assert.equal(await page.getByLabel("Panel draft").inputValue(),"Preserve the mounted panel")
  assert.equal(await page.getByLabel("Retained draft").inputValue(),"Preserve my draft");checks.push("Tab changes preserve input nodes and both drafts")
  await page.getByRole("button",{name:"Disclosure",exact:true}).click();await audit("Disclosure entrance avoids height animation")
  await page.getByRole("button",{name:"Disclosure action"}).focus();await page.getByRole("button",{name:"Disclosure",exact:true}).click()
  assert.equal(await page.getByRole("button",{name:"Disclosure",exact:true}).getAttribute("aria-expanded"),"false")
  await settled();assert.equal(await page.getByRole("button",{name:"Disclosure action"}).count(),0);checks.push("Disclosure dismissal removes its controls")
  await page.getByRole("switch",{name:"Toggle setting"}).focus();await page.keyboard.press("Space");assert.equal(await page.getByRole("switch").getAttribute("aria-checked"),"true");await audit("Switch and task completion retain keyboard semantics")
  await page.getByRole("slider",{name:"Test level"}).focus();await page.keyboard.press("End");assert.equal(await page.getByRole("slider",{name:"Test level"}).inputValue(),"100");await audit("Slider fill animates scale instead of width")
  const progress=page.getByRole("progressbar",{name:"Fixture progress"});assert.equal(await progress.getAttribute("aria-valuenow"),"100");assert.equal(await progress.getAttribute("aria-valuemax"),"200");await settled()
  assert.ok(await progress.locator('[data-slot=progress-indicator]').evaluate(element=>{const color=getComputedStyle(element).backgroundColor;return color !== "rgba(0, 0, 0, 0)" && color !== "transparent"}));checks.push("Progress uses visible FRIDAY theme colors")
  assert.ok(await progress.locator('[data-slot=progress-indicator]').evaluate(element=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(element).transform).m41 + element.getBoundingClientRect().width/2)<1));checks.push("Shared progress exposes value/max and animates the matching transform")
  await page.getByRole("button",{name:"Radix disclosure",exact:true}).click();await audit("Radix disclosure uses transform/opacity instead of content height")
  await page.getByRole("button",{name:"Radix disclosure action"}).waitFor();await page.getByRole("button",{name:"Radix disclosure",exact:true}).click();await settled();assert.equal(await page.getByRole("button",{name:"Radix disclosure action"}).count(),0)
  assert.equal(await page.getByTestId("legacy-transition").evaluate(element=>getComputedStyle(element).transitionProperty),"transform, scale, opacity");checks.push("Inherited utility transitions follow the shared property policy")
  await page.getByRole("button",{name:"Show notification"}).click();await audit("Overwatch notifications use finite tweens")
  await page.getByRole("button",{name:"Dismiss notification"}).click();await settled();assert.equal(await page.getByText("Local notification",{exact:true}).count(),0)
  const confirm=page.getByRole("slider",{name:"Fixture confirmation"});await confirm.focus();await page.keyboard.press("End");assert.equal(await page.getByText("Confirmations 0",{exact:true}).count(),1);await page.keyboard.press("Enter");assert.equal(await page.getByText("Confirmations 1",{exact:true}).count(),1);checks.push("Slide confirmation has an explicit keyboard confirmation")
  await page.getByRole("button",{name:"Tilt target"}).scrollIntoViewIfNeeded()
  const tilt=page.getByTestId("tilt"),box=await tilt.boundingBox();await page.mouse.move(box.x+box.width*.8,box.y+box.height*.8);await settled()
  assert.notEqual(await tilt.locator('[class*="transform-style"]').evaluate(element=>getComputedStyle(element).transform),"none");await audit("Pointer tilt stays within finite transform-only motion")
  await page.evaluate(()=>window.motionQa.mode("reduced"));await settled()
  assert.equal(await tilt.locator('[class*="transform-style"]').evaluate(element=>getComputedStyle(element).transform),"none")
  await page.mouse.move(box.x+20,box.y+20);await settled();assert.equal(await tilt.locator('[class*="transform-style"]').evaluate(element=>getComputedStyle(element).transform),"none");checks.push("Changing to Reduced stops active pointer motion immediately")
  await page.evaluate(()=>window.motionQa.mode("system"));await page.emulateMedia({reducedMotion:"reduce"});await settled();await page.mouse.move(box.x+box.width*.7,box.y+box.height*.7);await settled();assert.equal(await tilt.locator('[class*="transform-style"]').evaluate(element=>getComputedStyle(element).transform),"none");checks.push("System reduction suspends pointer transforms")
  await page.evaluate(()=>window.motionQa.mode("full"));await page.mouse.move(box.x+box.width*.9,box.y+box.height*.5);await settled();assert.notEqual(await tilt.locator('[class*="transform-style"]').evaluate(element=>getComputedStyle(element).transform),"none");checks.push("Explicit Full overrides the system preference")
  await page.mouse.move(1400,980);await settled();await page.evaluate(()=>window.motionQa.mode("system"));await page.emulateMedia({reducedMotion:"no-preference"});await settled()
  const idle=await page.evaluate(async()=>{let calls=0;const original=requestAnimationFrame;window.requestAnimationFrame=callback=>{calls++;return original(callback)};await new Promise(resolve=>setTimeout(resolve,400));window.requestAnimationFrame=original;return {calls,running:document.getAnimations().filter(animation=>animation.playState === "running").length}})
  assert.deepEqual(idle,{calls:0,running:0});checks.push("Idle motion components have no animation frames or running animations")
  await page.screenshot({path:`${out}/desktop.png`})
  await page.setViewportSize({width:415,height:900});await page.evaluate(()=>document.querySelector('main').scrollTo(0,0));await settled();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:`${out}/narrow.png`});checks.push("Narrow motion controls fit without document overflow")
  assert.deepEqual(errors,[]);await writeFile(`${out}/report.json`,JSON.stringify({checks,idle,errors},null,2));console.log(JSON.stringify({checks,errors}))
} catch(error){await page.screenshot({path:`${out}/failure.png`});await writeFile(`${out}/failure.json`,JSON.stringify({error:String(error),errors},null,2));throw error}finally{await browser.close()}
