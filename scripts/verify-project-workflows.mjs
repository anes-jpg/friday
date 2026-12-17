import assert from "node:assert/strict"
import {createRequire} from "node:module"
import {resolve} from "node:path"
import {mkdir,writeFile} from "node:fs/promises"
const {chromium}=createRequire(resolve(process.argv[2],"../package.json"))("playwright")
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]})
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:"reduce"})
const origin=process.argv[4]||"http://127.0.0.1:1426",out="scratch/product-workflows-2026-11-10/work",errors=[]
page.on("pageerror",error=>errors.push(error.message));page.setDefaultTimeout(20000)
await mkdir(out,{recursive:true})
try{
 await page.goto(`${origin}/tests/fixtures/project-workflows.html`,{waitUntil:"domcontentloaded",timeout:90000})
 const returnToWorkspace=async()=>{const back=page.getByRole("button",{name:"Back to workspace",exact:true});if(await back.count())await back.click()}
 const openTool=async(name,category)=>{await returnToWorkspace();await page.getByRole("button",{name:category,exact:true}).click();await page.locator(".project-tool-card").filter({hasText:name}).click()}
 await page.getByLabel("Search this project",{exact:true}).fill("keyboard")
 await page.getByRole("button",{name:"Search",exact:true}).click()
 await page.getByText("README.md:4",{exact:true}).waitFor()
 assert.ok((await page.locator(".project-main").boundingBox()).width>900,"Work must occupy its desktop route")
 await page.getByRole("button",{name:"Open source",exact:true}).click()
 await page.getByText("Source opened beside your work.",{exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>window.projectFixture.documents().some(doc=>doc.readOnly&&doc.projectId==="project-qa")),true)
 await page.getByRole("button",{name:"Add excerpt to context",exact:true}).click()
 await page.getByText("Excerpt saved and selected in project context.",{exact:true}).waitFor()
 await page.screenshot({path:`${out}/knowledge-desktop.png`,fullPage:true})
 await page.setViewportSize({width:415,height:900})
 await page.screenshot({path:`${out}/knowledge-narrow.png`,fullPage:true})
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
 for(const [name,selector,view] of [["Clients",".client-acquisition","clients"],["Website care",".website-caretaker","care"],["Creator",".creator-pipeline","creator"]]){
  await openTool(name,name==="Clients"||name==="Creator"?"Create":"Workspace tools")
  await page.locator(selector).waitFor()
  await page.waitForFunction(value=>window.projectFixture.view()===value,view)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
 }
 await openTool("Knowledge","Workspace tools")
 await page.evaluate(()=>window.projectFixture.slow())
 await page.getByLabel("Search this project",{exact:true}).fill("keyboard")
 await page.getByRole("button",{name:"Search",exact:true}).click()
 await page.getByRole("button",{name:"Cancel",exact:true}).click()
 await page.evaluate(()=>window.projectFixture.release())
 await page.getByText("Search cancelled.",{exact:true}).waitFor()
 assert.equal(await page.locator(".knowledge-result").count(),0)
 assert.deepEqual(errors,[])
 await writeFile(`${out}/report.json`,JSON.stringify({passed:true,checks:["integrated Work navigation and saved view preferences","knowledge source references/open/attach","late cancelled output suppression","desktop and narrow layouts"],errors},null,2))
 console.log("Project workflows browser checks passed at1440px and415px.")
}finally{await browser.close()}
