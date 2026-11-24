import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"

const {chromium}=createRequire(process.argv[2]||"C:/Users/anesx/package.json")("playwright")
const executablePath=process.argv[3]||"C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"
const origin=process.argv[4]||"http://127.0.0.1:1477"
const output=process.argv[5]||"scratch/service-downloads-2026-11-16"
await mkdir(output,{recursive:true})
const browser=await chromium.launch({headless:true,executablePath}),checks=[],errors=[],downloads=[],scenarios=[]
const check=(name,value=true)=>{assert.ok(value,name);checks.push(name)}
const text="  # Proposition · عرض\r\n[Contenu fourni] <literal>&\nhttps://example.invalid/quoted-data\n\n"
const originalBytes=Buffer.from([0,255,13,10,60,104,116,109,108,62,128])
const originalName="Pièce · ملف original.html"
const hash=bytes=>createHash("sha256").update(bytes).digest("hex")
async function records(page){return page.evaluate(()=>JSON.parse(localStorage.getItem("service-fixture-records")||"[]"))}
async function start(page,save=true){
  await page.getByRole("button",{name:/Bilingual copy pack/}).click()
  if(save){await page.getByRole("button",{name:"Save engagement",exact:true}).click();await page.getByText("Engagement saved on this device.",{exact:true}).waitFor()}
  await page.getByRole("button",{name:"Deliverables",exact:true}).click()
}
async function attachment(page){
  await page.getByRole("button",{name:"Delivery",exact:true}).click()
  await page.locator('.service-file-input input[type="file"]').setInputFiles({name:originalName,mimeType:"text/html",buffer:originalBytes})
  await page.getByRole("button",{name:`Download original ${originalName}`,exact:true}).waitFor()
}
async function download(page,button,label){
  const pending=page.waitForEvent("download")
  await button.click()
  const value=await pending,filename=value.suggestedFilename(),path=`${output}/${label}-${filename}`
  await value.saveAs(path)
  const bytes=await readFile(path)
  downloads.push({label,filename,path,bytes:bytes.length,sha256:hash(bytes)})
  return {value,filename,bytes}
}
async function scenario(name,run){
  const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true})
  page.setDefaultTimeout(15000)
  let downloaded=0;page.on("download",()=>{downloaded++});page.on("pageerror",error=>errors.push(String(error)))
  try{await page.goto(`${origin}/tests/fixtures/services.html`,{waitUntil:"domcontentloaded",timeout:45000});await run(page,()=>downloaded);scenarios.push({name,passed:true})}
  catch(error){scenarios.push({name,passed:false,error:String(error)});await page.screenshot({path:`${output}/failed-${scenarios.length}.png`,fullPage:true})}
  finally{await page.close()}
}
try{
  await scenario("save first, exact current text and stable unchanged download",async(page,count)=>{
    await start(page,false)
    const button=page.getByRole("button",{name:"Save & download Arabic copy",exact:true}),editor=page.getByRole("textbox",{name:"Arabic copy",exact:true})
    check("Blank deliverable cannot download",await button.isDisabled())
    const entered=text.replaceAll("\r\n","\n") // A textarea uses normalized LF; export must match its saved value exactly.
    await editor.fill(text)
    check("Initial engagement is still only a recovery draft",(await records(page)).length===0)
    await page.evaluate(()=>window.servicesFixture.failWrites(true))
    await button.click();await page.getByRole("alert").filter({hasText:"Fixture disk save failed"}).waitFor()
    check("Failed draft save produces no download or saved record",count()===0&&(await records(page)).length===0)
    check("Failed save retains exact editable text",await editor.inputValue()===entered)
    await page.evaluate(()=>window.servicesFixture.failWrites(false))
    const first=await download(page,button,"exact-draft"),saved=await records(page),draft=JSON.parse(saved[0].description)
    check("Download starts after actual fixture persistence",saved.length===1&&draft.deliverables[0].text===entered)
    check("Downloaded UTF-8 Markdown is the exact saved deliverable",first.bytes.equals(Buffer.from(draft.deliverables[0].text,"utf8")))
    check("Saved text is not wrapped in a heading or transformed into HTML",first.bytes.toString("utf8")===entered)
    check("Filename includes the saved deliverable identity",first.filename.endsWith(`-${draft.deliverables[0].id.slice(0,8)}.md`))
    const before=await page.evaluate(()=>window.servicesFixture.counts()),second=await download(page,button,"unchanged-draft")
    check("Unchanged repeat returns identical filename and content",second.filename===first.filename&&second.bytes.equals(first.bytes))
    check("Unchanged download does not write another revision",(await page.evaluate(()=>window.servicesFixture.counts())).writes===before.writes)
    check("Export does not record acceptance or mark work completed",!draft.acceptance&&saved[0].status==="todo")
    check("Quoted URL data did not navigate the page",page.url()===`${origin}/tests/fixtures/services.html`)
    await page.setViewportSize({width:415,height:740});await page.emulateMedia({reducedMotion:"reduce"})
    await button.scrollIntoViewIfNeeded()
    check("Save & download remains reachable in a narrow pane",await button.evaluate(element=>{const r=element.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth&&element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
    await page.screenshot({path:`${output}/deliverable-narrow.png`})
  })
  await scenario("delayed save cannot download after project switch",async(page,count)=>{
    await start(page)
    await page.getByRole("textbox",{name:"Arabic copy",exact:true}).fill("Saved only to originating client")
    await page.evaluate(()=>window.servicesFixture.holdNextWrite())
    await page.getByRole("button",{name:"Save & download Arabic copy",exact:true}).click()
    await page.waitForFunction(()=>window.servicesFixture.isWritePending())
    check("Pending save produces no early download",count()===0)
    await page.getByRole("button",{name:"Switch fixture project",exact:true}).click()
    await page.evaluate(()=>window.servicesFixture.releaseWrite())
    await page.waitForFunction(()=>!window.servicesFixture.isWritePending());await page.waitForTimeout(150)
    check("Project switch suppresses the late deliverable download",count()===0)
    const saved=await records(page)
    check("Completed save retains originating project identity",saved.length===1&&saved[0].projectId==="550e8400-e29b-41d4-a716-446655440001"&&JSON.parse(saved[0].description).deliverables[0].text==="Saved only to originating client")
    check("New project receives no late notice",await page.getByRole("status").count()===0)
  })
  await scenario("stale editor save cannot download an old draft",async(page,count)=>{
    await start(page)
    await page.getByRole("textbox",{name:"Arabic copy",exact:true}).fill("Old editor text")
    await page.evaluate(()=>window.servicesFixture.changeSavedBrief("Concurrent saved facts"))
    await page.getByRole("button",{name:"Save & download Arabic copy",exact:true}).click()
    await page.getByRole("alert").filter({hasText:"changed elsewhere"}).waitFor()
    check("Stale save produces no download",count()===0)
    check("Stale export preserves current saved facts",JSON.parse((await records(page))[0].description).brief==="Concurrent saved facts")
  })
  await scenario("delayed save cannot download after leaving the editor in the same project",async(page,count)=>{
    await start(page)
    await page.getByRole("textbox",{name:"Arabic copy",exact:true}).fill("Origin saved after leaving services")
    await page.evaluate(()=>window.servicesFixture.holdNextWrite())
    await page.getByRole("button",{name:"Save & download Arabic copy",exact:true}).click()
    await page.waitForFunction(()=>window.servicesFixture.isWritePending())
    await page.getByRole("button",{name:"Brand fixture",exact:true}).click()
    await page.evaluate(()=>window.servicesFixture.releaseWrite())
    await page.waitForFunction(()=>!window.servicesFixture.isWritePending());await page.waitForTimeout(150)
    check("Leaving the editor alone suppresses a late deliverable download",count()===0)
    check("Leaving the editor still retains the completed originating save",JSON.parse((await records(page))[0].description).deliverables[0].text==="Origin saved after leaving services")
  })
  await scenario("verified originals and failed-save/corrupt-byte gates",async(page,count)=>{
    await start(page);await attachment(page)
    const button=page.getByRole("button",{name:`Download original ${originalName}`,exact:true}),before=await page.evaluate(()=>window.servicesFixture.counts())
    const first=await download(page,button,"original"),saved=await records(page),file=JSON.parse(saved[0].description).files[0]
    check("Original attachment filename is retained exactly",first.filename===originalName)
    check("Original download bytes and hash match saved metadata",first.bytes.equals(originalBytes)&&hash(first.bytes)===file.sha256&&first.bytes.length===file.bytes)
    check("Original MIME remains the saved MIME",file.mime==="text/html")
    check("Clean attachment download does not change the saved record",(await page.evaluate(()=>window.servicesFixture.counts())).writes===before.writes)
    check("Original HTML download does not execute or navigate",page.url()===`${origin}/tests/fixtures/services.html`)
    await page.getByRole("textbox",{name:"Run instructions, scope and unresolved decisions",exact:true}).fill("Current delivery instructions")
    await page.evaluate(()=>window.servicesFixture.failWrites(true));const failedBefore=await page.evaluate(()=>window.servicesFixture.counts())
    await button.click();await page.getByRole("alert").filter({hasText:"Fixture disk save failed"}).waitFor()
    check("Failed dirty save blocks attachment reading and download",count()===1&&(await page.evaluate(()=>window.servicesFixture.counts())).assetReads===failedBefore.assetReads)
    await page.evaluate(()=>window.servicesFixture.failWrites(false));const second=await download(page,button,"original-after-save")
    check("Successful retry saves instructions before exact attachment download",second.bytes.equals(first.bytes)&&JSON.parse((await records(page))[0].description).instructions==="Current delivery instructions")
    await page.setViewportSize({width:415,height:740});await button.scrollIntoViewIfNeeded()
    check("Download original remains reachable in a narrow pane",await button.evaluate(element=>{const r=element.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
    await page.screenshot({path:`${output}/attachment-narrow.png`})
    await page.evaluate(()=>{const key=Object.keys(localStorage).find(value=>value.startsWith("service-fixture-asset:"));const bytes=JSON.parse(localStorage.getItem(key));bytes[0]^=1;localStorage.setItem(key,JSON.stringify(bytes))})
    await button.click();await page.getByRole("alert").filter({hasText:"missing or changed"}).waitFor()
    check("Equal-size hash-corrupt original produces no download",count()===2)
  })
  await scenario("async attachment read rechecks saved revision",async(page,count)=>{
    await start(page);await attachment(page)
    await page.evaluate(()=>window.servicesFixture.holdNextAssetRead())
    await page.getByRole("button",{name:`Download original ${originalName}`,exact:true}).click()
    await page.waitForFunction(()=>window.servicesFixture.isAssetReadPending())
    await page.evaluate(()=>{window.servicesFixture.changeSavedBrief("Changed during original read");window.servicesFixture.releaseAssetRead()})
    await page.getByRole("alert").filter({hasText:"workspace or engagement changed"}).waitFor()
    check("Changed saved revision blocks the awaited attachment download",count()===0)
  })
  await scenario("async attachment read cannot download after project switch",async(page,count)=>{
    await start(page);await attachment(page)
    await page.evaluate(()=>window.servicesFixture.holdNextAssetRead())
    await page.getByRole("button",{name:`Download original ${originalName}`,exact:true}).click()
    await page.waitForFunction(()=>window.servicesFixture.isAssetReadPending())
    await page.getByRole("button",{name:"Switch fixture project",exact:true}).click()
    await page.evaluate(()=>window.servicesFixture.releaseAssetRead())
    await page.waitForFunction(()=>!window.servicesFixture.isAssetReadPending());await page.waitForTimeout(150)
    check("Project switch suppresses the awaited original download",count()===0)
    check("New project receives no late attachment notice",await page.getByRole("status").count()===0)
  })
  await scenario("async attachment read cannot download after leaving the editor in the same project",async(page,count)=>{
    await start(page);await attachment(page)
    await page.evaluate(()=>window.servicesFixture.holdNextAssetRead())
    await page.getByRole("button",{name:`Download original ${originalName}`,exact:true}).click()
    await page.waitForFunction(()=>window.servicesFixture.isAssetReadPending())
    await page.getByRole("button",{name:"Brand fixture",exact:true}).click()
    await page.evaluate(()=>window.servicesFixture.releaseAssetRead())
    await page.waitForFunction(()=>!window.servicesFixture.isAssetReadPending());await page.waitForTimeout(150)
    check("Leaving the editor alone suppresses an awaited original download",count()===0)
  })
  const report={checks,scenarios,downloads,errors}
  await writeFile(`${output}/report.json`,JSON.stringify(report,null,2))
  console.log(JSON.stringify(report,null,2))
  assert.equal(scenarios.filter(value=>!value.passed).length,0)
  assert.equal(errors.length,0)
}finally{await browser.close()}
