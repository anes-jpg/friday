import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=dirname(fileURLToPath(import.meta.url));
const require=createRequire('C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe'});
const results=[];
try{
  for(const [format,width,height] of [['landscape',1920,1080],['reels',1080,1920]]){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
    const directory=join(root,'qa/static',format);
    await mkdir(directory,{recursive:true});
    for(let scene=1;scene<=11;scene++){
      const runtimeErrors=[];
      const onError=error=>runtimeErrors.push(error.message);
      page.on('pageerror',onError);
      await page.goto(pathToFileURL(join(root,format,`hero-${scene}.html`)).href,{waitUntil:'load'});
      await page.evaluate(()=>document.fonts.ready);
      const layout=await page.locator(`#s${scene}`).evaluate(element=>{
        const texts=Array.from(element.querySelectorAll('*')).filter(item=>item.children.length===0&&item.textContent.trim()&&!item.closest('[data-layout-ignore]')).map(item=>{
          const range=document.createRange();range.selectNodeContents(item);
          const bounds=range.getBoundingClientRect();
          return {text:item.textContent.trim(),selector:item.className||item.tagName.toLowerCase(),bounds:{x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height},overflow:item.clientWidth>0&&item.scrollWidth>item.clientWidth+3,offscreen:bounds.left<-1||bounds.right>innerWidth+1||bounds.top<-1||bounds.bottom>innerHeight+1};
        });
        const overlaps=[];
        for(let first=0;first<texts.length;first++)for(let second=first+1;second<texts.length;second++){
          const a=texts[first].bounds,b=texts[second].bounds;
          const dx=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x),dy=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
          if(dx>6&&dy>6)overlaps.push({texts:[texts[first].text,texts[second].text],intersection:{width:dx,height:dy}});
        }
        const missingImages=Array.from(element.querySelectorAll('img')).filter(item=>!item.complete||item.naturalWidth===0).map(item=>item.getAttribute('src'));
        const frames=Array.from(element.querySelectorAll('.product-frame')).map(item=>{const b=item.getBoundingClientRect();return {class:item.className,width:b.width,height:b.height};});
        return {texts,issues:texts.filter(item=>item.overflow||item.offscreen),overlaps,missingImages,frames};
      });
      await page.screenshot({path:join(directory,`hero-${String(scene).padStart(2,'0')}.png`)});
      results.push({format,scene,runtimeErrors,...layout});
      page.off('pageerror',onError);
    }
    await page.close();
  }
}finally{await browser.close();}
await writeFile(join(root,'qa/static/layout.json'),JSON.stringify(results,null,2));
console.log(JSON.stringify(results.filter(result=>result.issues.length||result.overlaps.length||result.missingImages.length||result.runtimeErrors.length).map(({texts,...result})=>result),null,2));
process.exitCode=results.some(result=>result.issues.length||result.missingImages.length||result.runtimeErrors.length)?1:0;
