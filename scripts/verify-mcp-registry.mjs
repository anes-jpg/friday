import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
const {chromium}=createRequire(resolve(process.argv[2],"../package.json"))("playwright")
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]})
const page=await browser.newPage({viewport:{width:1440,height:1000}})
await page.addInitScript(()=>localStorage.setItem("friday_onboarded_v1_0","true"))
try {
  await page.goto(`${process.argv[4] || "http://127.0.0.1:1420"}/?surface=console`,{waitUntil:"domcontentloaded",timeout:90000})
  await page.getByRole("button",{name:"Library",exact:true}).click()
  await page.getByLabel("Extensions",{exact:true}).click()
  await page.getByRole("navigation",{name:"Filter library",exact:true}).getByRole("button",{name:/^MCPs(?:,|$)/}).click()
  await page.locator(".mcp-card").first().waitFor({timeout:45000})
  const firstCount=await page.locator(".mcp-card").count()
  assert.ok(firstCount>0)
  const more=page.getByRole("button",{name:"Load more servers",exact:true})
  if (await more.count()) {await more.click(); await page.waitForFunction(count=>document.querySelectorAll(".mcp-card").length>count,firstCount,{timeout:45000})}
  const names=await page.locator(".mcp-card h3").allTextContents()
  await mkdir("scratch/workbench-qa",{recursive:true})
  await page.screenshot({path:"scratch/workbench-qa/marketplace-live-registry.png"})
  await writeFile("scratch/workbench-qa/marketplace-live-registry.json",JSON.stringify({source:"https://registry.modelcontextprotocol.io/v0.1/servers",firstCount,afterPagination:names.length,names,connected:false},null,2))
  console.log(`Live official registry: ${firstCount} initial listings; ${names.length} after pagination. No servers connected.`)
} finally {await browser.close()}
