import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,extname} from 'node:path';
const here=dirname(fileURLToPath(import.meta.url));
const project=resolve(here,'..');
const repo=resolve(project,'../..');
const require=createRequire('C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname;
  const source=path.startsWith('/three/')?resolve(repo,'node_modules/three',path.slice(7)):resolve(here,path.slice(1)||'sculptures.html');
  if(!source.startsWith(here)&&!source.startsWith(resolve(repo,'node_modules/three')))throw new Error('Invalid path');
  const data=await readFile(source);
  res.setHeader('Content-Type',extname(source)==='.html'?'text/html':'text/javascript');res.end(data);
 }catch{res.statusCode=404;res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port;
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1600,height:1600},deviceScaleFactor:1});
const errors=[];page.on('pageerror',error=>errors.push(error.message));
await mkdir(resolve(project,'assets'),{recursive:true});
const report=[];
try{
 await page.goto(`http://127.0.0.1:${port}/sculptures.html`,{waitUntil:'networkidle'});
 await page.waitForFunction(()=>window.artworkReady===true);
 for(const pose of ['ring','bloom','petals']){
  const info=await page.evaluate(pose=>window.renderPose(pose),pose);
  const path=resolve(project,`assets/sculpture-${pose}.png`);
  await page.locator('canvas').screenshot({path,omitBackground:true});
  report.push({...info,path});
 }
 await writeFile(resolve(here,'render-report.json'),JSON.stringify({errors,report},null,2));
 console.log(JSON.stringify({errors,report},null,2));
 if(errors.length)throw new Error(errors.join('; '));
}finally{await browser.close();server.close();}
