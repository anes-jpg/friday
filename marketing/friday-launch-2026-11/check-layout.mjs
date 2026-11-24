import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const {chromium}=createRequire(resolve(process.argv[2]))('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.argv[3]});
const findings=[];
for(const [format,width,height] of [['landscape',1920,1080],['reels',1080,1920]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
 await mkdir(`qa/${format}`,{recursive:true});
 for(let s=1;s<=7;s++){
  await page.goto(`http://127.0.0.1:1420/marketing/friday-launch-2026-11/${format}/hero-${s}.html`,{waitUntil:'networkidle'});
  await page.evaluate(()=>document.fonts.ready);
  const issues=await page.locator(`#s${s}`).evaluate(scene=>Array.from(scene.querySelectorAll('*')).filter(el=>el.children.length===0&&el.textContent?.trim()&&!el.closest('[data-layout-ignore]')).flatMap(el=>{
   const b=el.getBoundingClientRect(),text=el.textContent.trim(),over=el.scrollWidth>el.clientWidth+3&&el.clientWidth>0;
   return b.left<0||b.right>innerWidth+2||b.top<0||b.bottom>innerHeight+2||over?[{text,bounds:{x:b.x,y:b.y,width:b.width,height:b.height},over}]:[];
  }));
  findings.push({format,scene:s,issues});
  await page.screenshot({path:`qa/${format}/hero-${s}.png`});
 }
 await page.close();
}
await browser.close();await writeFile('qa/layout.json',JSON.stringify(findings,null,2));
console.log(JSON.stringify(findings.filter(f=>f.issues.length),null,2));
