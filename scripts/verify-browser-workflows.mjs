import assert from "node:assert/strict"
import {createRequire} from "node:module"
import {mkdir,writeFile} from "node:fs/promises"
const {chromium}=createRequire(process.argv[2]||"C:/Users/anesx/package.json")("playwright")
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]||"C:/Users/anesx/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe"})
const origin=process.argv[4]||"http://127.0.0.1:1442",out="scratch/browser-workflows-2026-11-11",checks=[],errors=[]
await mkdir(out,{recursive:true});const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:"reduce"});page.on("pageerror",error=>errors.push(String(error)))
const check=(name,value)=>{assert.ok(value,name);checks.push(name)}
let submittedCount=0
const call=async()=>{
  await page.waitForFunction(count=>window.browserWorkflowFixture.calls.filter(call=>call.command==="submit_utterance").length>count,submittedCount)
  const result=await page.evaluate(()=>({count:window.browserWorkflowFixture.calls.filter(call=>call.command==="submit_utterance").length,last:window.browserWorkflowFixture.calls.filter(call=>call.command==="submit_utterance").at(-1)}))
  submittedCount=result.count;return result.last
}
try{
  await page.goto(`${origin}/tests/fixtures/browser-workflows.html`)
  await page.locator("#browser-window option").nth(1).waitFor({state:"attached"})
  await page.getByRole("button",{name:"Read page",exact:true}).click()
  await page.getByRole("heading",{name:"Atelier Atlas · contact"}).waitFor()
  check("Readable and inaccessible frame evidence",await page.getByText("Contact form · Controls included",{exact:true}).isVisible()&&await page.getByText("Client portal · Inspection unavailable",{exact:true}).isVisible())
  await page.getByRole("button",{name:/Pièce jointe/}).click()
  check("Upload cannot review before selection",await page.getByRole("button",{name:"Review upload",exact:true}).isDisabled())
  await page.getByRole("button",{name:"Choose file",exact:true}).click()
  await page.getByText("résumé · ملف.pdf",{exact:true}).waitFor()
  check("Exact file metadata is readable",await page.getByText(/231,456 bytes/).isVisible()&&await page.getByText(`SHA-256 ${"b".repeat(64)}`,{exact:true}).isVisible())
  await page.setViewportSize({width:415,height:1000});
  await page.getByRole("button",{name:"Review upload",exact:true}).scrollIntoViewIfNeeded();
  check("Narrow upload metadata has no horizontal overflow",await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:`${out}/browser-upload-narrow.png`,fullPage:true});await page.setViewportSize({width:1440,height:1000});
  await page.getByRole("button",{name:"Review upload",exact:true}).click()
  let submitted=await call();check("Upload stages Red native tool with captured project",submitted.args.projectId==="starting-project"&&submitted.args.toolCall.name==="browser.interact"&&submitted.args.toolCall.args.uploadToken==="selected-by-native-picker"&&submitted.args.toolCall.args.files[0].name==="résumé · ملف.pdf")
  await page.evaluate(()=>window.browserWorkflowFixture.cancelPicker(true));await page.getByRole("button",{name:"Choose file",exact:true}).click()
  check("Cancelled picker removes reviewable files",await page.getByRole("button",{name:"Review upload",exact:true}).isDisabled());await page.evaluate(()=>window.browserWorkflowFixture.cancelPicker(false))
  await page.evaluate(()=>window.browserWorkflowFixture.holdPicker());await page.getByRole("button",{name:"Choose file",exact:true}).click();await page.evaluate(()=>{window.browserWorkflowFixture.switchProject();window.browserWorkflowFixture.releasePicker()})
  await page.getByRole("alert").filter({hasText:"project changed during file selection"}).waitFor();check("Project switch rejects delayed picker result",await page.getByRole("button",{name:"Review upload",exact:true}).isDisabled());await page.evaluate(()=>window.browserWorkflowFixture.resetProject())
  await page.getByRole("button",{name:/Ouvrir la confirmation/}).click();await page.getByRole("button",{name:"Use popup address",exact:true}).click();await page.getByRole("button",{name:"Review click",exact:true}).click()
  submitted=await call();check("Popup review contains exact expected URL",submitted.args.toolCall.args.popupUrl==="https://example.test/confirmation")
  await page.getByRole("button",{name:"Use download address",exact:true}).click();await page.locator("#browser-download-name").fill("reçu · إيصال.pdf");await page.getByRole("button",{name:"Review download",exact:true}).click()
  submitted=await call();check("Download review contains URL filename and snapshot",submitted.args.toolCall.name==="browser.download"&&submitted.args.toolCall.args.downloadUrl==="https://example.test/receipt.pdf"&&submitted.args.toolCall.args.filename==="reçu · إيصال.pdf"&&submitted.args.toolCall.args.snapshotId==="snapshot-1")
  await page.getByRole("button",{name:"Use frame address",exact:true}).click();check("Cross-origin address can be inspected separately",await page.locator("#browser-address").inputValue()==="https://portal.example.test/widget")
  await page.locator(".browser-workspace").evaluate(element=>{element.scrollTop=0});await page.screenshot({path:`${out}/browser-desktop.png`,fullPage:true})
  await page.setViewportSize({width:415,height:1000});check("Narrow pane has no horizontal overflow",await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.locator(".browser-workspace").evaluate(element=>{element.scrollTop=0});await page.screenshot({path:`${out}/browser-narrow.png`,fullPage:true})
  await page.getByRole("button",{name:"Toggle light theme",exact:true}).click();await page.screenshot({path:`${out}/browser-light.png`,fullPage:true})
  await page.locator("#browser-window").selectOption("browser-session-550e8400-e29b-41d4-a716-446655440008");check("Window switch clears old page",await page.getByRole("heading",{name:"Atelier Atlas · contact"}).count()===0)
  check("No browser exceptions",errors.length===0);await writeFile(`${out}/ui-report.json`,JSON.stringify({checks,errors},null,2));console.log(`PASS ${checks.length} browser UI checks`)
}catch(error){await page.screenshot({path:`${out}/ui-failure.png`,fullPage:true});await writeFile(`${out}/ui-failure.json`,JSON.stringify({error:String(error),checks,errors,body:await page.locator("body").innerText()},null,2));throw error}finally{await browser.close()}
