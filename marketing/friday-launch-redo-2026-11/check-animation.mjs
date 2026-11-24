import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const require=createRequire('C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe'});
const heroes=[.6,1.8,3.1,5.1,7.5,10,12.4,14.8,17.2,19.6,22.5];
const boundaries=[1.2,2.4,4,6.4,8.8,11.2,13.6,16,18.4,20.8];
const finaleOnly=process.argv.includes('--finale');
const findings=[];
try{
  for(const [format,width,height] of [['landscape',1920,1080],['reels',1080,1920]]){
    if(finaleOnly&&format!=='reels')continue;
    const directory=join(root,'qa/animated',format);
    await mkdir(directory,{recursive:true});
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
    const runtimeErrors=[];
    page.on('pageerror',error=>runtimeErrors.push(error.message));
    await page.goto(pathToFileURL(join(root,format,'index.html')).href,{waitUntil:'load'});
    await page.evaluate(()=>document.fonts.ready);
    const samples=finaleOnly?[22.5,23.2].map(time=>({time,name:`finale-${time.toFixed(1)}`})):heroes.map((time,index)=>({time,name:`hero-${String(index+1).padStart(2,'0')}`}));
    if(!finaleOnly)for(let boundary=0;boundary<boundaries.length;boundary++)for(const offset of [-.09,0,.09,.16])samples.push({time:boundaries[boundary]+offset,name:`transition-${String(boundary+1).padStart(2,'0')}-${offset<0?'before':String(offset)}`});
    if(!finaleOnly&&format==='reels')for(const time of [9.4,9.8,10.6,12.5,13.0])samples.push({time,name:`detail-${time.toFixed(1)}`});
    samples.sort((first,second)=>first.time-second.time);
    for(const sample of samples){
      const state=await page.evaluate(time=>{
        window.__timelines['friday-signal'].time(time);
        const visible=Array.from(document.querySelectorAll('.scene')).filter(scene=>Number(getComputedStyle(scene).opacity)>.05).map(scene=>scene.id);
        const node=document.querySelector('#s6 .product-image'),frame=document.querySelector('#s6 .node-strip');
        const imageBounds=node.getBoundingClientRect(),frameBounds=frame.getBoundingClientRect();
        const nodeVisibleWidth=Math.max(0,Math.min(imageBounds.right,frameBounds.right)-Math.max(imageBounds.left,frameBounds.left));
        return {visible,nodeImageWidth:imageBounds.width,nodeFrameWidth:frameBounds.width,nodeVisibleWidth};
      },sample.time);
      await page.screenshot({path:join(directory,`${sample.name}-at-${sample.time.toFixed(2)}s.png`)});
      findings.push({format,...sample,...state,runtimeErrors:[...runtimeErrors]});
    }
    await page.close();
  }
}finally{await browser.close();}
await writeFile(join(root,`qa/animated/${finaleOnly?'finale-frames':'frames'}.json`),JSON.stringify(findings,null,2));
console.log(JSON.stringify({frames:findings.length,nodeSamples:findings.filter(sample=>sample.format==='reels'&&sample.time>=9.4&&sample.time<=10.6),runtimeErrors:findings.flatMap(sample=>sample.runtimeErrors)},null,2));
