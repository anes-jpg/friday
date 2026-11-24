import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, writeFile } from "node:fs/promises"
const { chromium }=createRequire(process.argv[2]||"C:/Users/anesx/package.json")("playwright")
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]||"C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"})
const origin=process.argv[4]||"http://127.0.0.1:1441",checks=[],errors=[]
const output="scratch/integrated-services-2026-11-10"
await mkdir(output,{recursive:true})
async function scenario(name,run){
  const page=await browser.newPage({viewport:{width:1100,height:900}})
  page.on("pageerror",error=>errors.push(String(error)))
  try{await page.goto(`${origin}/tests/fixtures/services.html`);await run(page);checks.push({name,passed:true})}
  catch(error){checks.push({name,passed:false,error:String(error)});await page.screenshot({path:`${output}/recovery-${checks.length}.png`,fullPage:true})}
  finally{await page.close()}
}
try{
  await scenario("Failed manual check save retains the evidence for retry",async page=>{
    await page.getByRole("button",{name:/Proposal & quotation/}).click()
    await page.getByRole("button",{name:"Save engagement",exact:true}).click()
    await page.getByRole("button",{name:"Delivery",exact:true}).click()
    await page.getByRole("combobox",{name:"Observed result",exact:true}).selectOption("pass")
    const evidence=page.getByRole("textbox",{name:"Evidence and steps actually tried",exact:true})
    await evidence.fill("Tabbed through every contact link and checked its focus state.")
    await page.evaluate(()=>window.servicesFixture.failWrites(true))
    await page.getByRole("button",{name:"Save manual result",exact:true}).click()
    await page.getByRole("alert").filter({hasText:"Fixture disk save failed"}).waitFor()
    assert.equal(await evidence.inputValue(),"Tabbed through every contact link and checked its focus state.")
    await page.evaluate(()=>window.servicesFixture.failWrites(false))
    await page.getByRole("button",{name:"Save manual result",exact:true}).click()
    await page.getByText("Passed · manual",{exact:true}).waitFor()
    assert.equal(await evidence.inputValue(),"")
  })
  await scenario("A late brand save preserves a newer recovery draft",async page=>{
    await page.getByRole("button",{name:"Brand fixture",exact:true}).click()
    const name=page.getByRole("textbox",{name:"Brand / business name",exact:true})
    await name.fill("Original brand")
    await page.getByRole("button",{name:"Confirm facts & save",exact:true}).click()
    await page.getByText("Reviewed brand",{exact:true}).waitFor()
    await name.fill("Submitted brand")
    await page.evaluate(()=>window.servicesFixture.holdNextWrite())
    await page.getByRole("button",{name:"Save draft",exact:true}).click()
    await page.waitForFunction(()=>window.servicesFixture.isWritePending())
    await page.getByRole("button",{name:"Services fixture",exact:true}).click()
    await page.getByRole("button",{name:"Brand fixture",exact:true}).click()
    await name.fill("Newer unsaved brand")
    await page.evaluate(()=>window.servicesFixture.releaseWrite())
    await page.waitForFunction(()=>!window.servicesFixture.isWritePending())
    await page.waitForTimeout(100)
    const recovery=await page.evaluate(()=>Object.entries(localStorage).find(([key])=>key.startsWith("friday-brand-recovery-v1:"))?.[1])
    assert.equal(JSON.parse(recovery||"{}").draft?.name,"Newer unsaved brand")
    await page.reload();await page.getByRole("button",{name:"Brand fixture",exact:true}).click()
    await page.getByRole("button",{name:"Export recovery",exact:true}).waitFor()
    await page.getByRole("button",{name:"Discard recovery & open saved brand",exact:true}).click()
    await name.fill("Another unfinished brand")
    await page.getByRole("button",{name:"Reopen saved brand",exact:true}).click()
    const dialog=page.getByRole("dialog",{name:"Reopen the saved brand?",exact:true})
    await dialog.getByRole("button",{name:"Keep editing",exact:true}).click()
    assert.equal(await name.inputValue(),"Another unfinished brand")
    await page.getByRole("button",{name:"Reopen saved brand",exact:true}).click()
    await dialog.getByRole("button",{name:"Discard draft & reopen",exact:true}).click()
    assert.equal(await name.inputValue(),"Submitted brand")
  })
  await writeFile(`${output}/recovery-report.json`,JSON.stringify({checks,errors},null,2))
  console.log(JSON.stringify({checks,errors},null,2))
  assert.equal(checks.filter(check=>!check.passed).length,0)
  assert.equal(errors.length,0)
}finally{await browser.close()}
