import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"

const { chromium }=createRequire(resolve(process.argv[2]||"C:/Users/anesx/package.json"))("playwright")
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]})
const origin=process.argv[4]||"http://127.0.0.1:1447",output=process.argv[5]||"scratch/ui-consistency-2026-11-11"
await mkdir(output,{recursive:true})
const page=await browser.newPage({viewport:{width:1100,height:900}}),errors=[]
page.on("pageerror",error=>errors.push(error.message))
page.setDefaultTimeout(10000)
try {
  await page.goto(`${origin}/tests/fixtures/services.html`,{waitUntil:"domcontentloaded",timeout:45000})
  await page.getByRole("button",{name:/Bilingual copy pack/}).click()
  await page.getByRole("textbox",{name:"Agreed brief",exact:true}).fill("Use the selected owner-confirmed facts.")
  await page.getByRole("checkbox",{name:/Owner-confirmed facts/}).check()
  await page.getByRole("button",{name:"Save engagement",exact:true}).click()
  await page.getByRole("button",{name:"Deliverables",exact:true}).click()
  await page.getByRole("textbox",{name:"Arabic copy",exact:true}).fill("نسخة راجعها صاحب العمل")
  await page.getByRole("button",{name:"Save engagement",exact:true}).click()
  await page.getByRole("button",{name:"Delivery",exact:true}).click()
  await page.getByRole("textbox",{name:"Client / reviewer name",exact:true}).fill("Owner")
  await page.getByRole("textbox",{name:"Actual acceptance evidence",exact:true}).fill("Owner accepted this copy and the selected facts during review.")
  await page.getByRole("button",{name:"Record received acceptance",exact:true}).click()
  await page.getByText("Acceptance recorded for this exact revision.",{exact:true}).waitFor()
  await page.evaluate(()=>window.servicesFixture.changeSource("Owner revised these facts after acceptance."))
  await page.getByText("Prior acceptance is out of date. Review the current pack with the client.",{exact:true}).waitFor()
  await page.getByRole("button",{name:"Export draft handoff ZIP",exact:true}).waitFor()
  assert.deepEqual(errors,[])
  await page.screenshot({path:`${output}/service-source-acceptance.png`})
  await writeFile(`${output}/service-source-acceptance.json`,JSON.stringify({checks:["Accepted badge updates when selected source facts change without reopening the editor","Export label changes to draft for the stale acceptance"],errors},null,2))
  console.log("Selected-source acceptance display and export-label checks passed.")
} finally { await browser.close() }
