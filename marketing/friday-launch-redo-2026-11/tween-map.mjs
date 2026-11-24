import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const require=createRequire('C:/Users/anesx/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium}=require('playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Users/anesx/.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe'});
const formats=[];
try{
  for(const [format,width,height] of [['landscape',1920,1080],['reels',1080,1920]]){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
    await page.goto(pathToFileURL(join(root,format,'index.html')).href,{waitUntil:'load'});
    const map=await page.evaluate(()=>{
      const timeline=window.__timelines['friday-signal'];
      const visualKeys=['x','y','z','xPercent','yPercent','scale','scaleX','scaleY','rotation','rotationX','rotationY','opacity'];
      const metadataKeys=['duration','ease','immediateRender','parent','overwrite','delay','runBackwards','startAt','stagger','lazy'];
      const targets=[],targetIds=new Map(),tweens=[],leaves=[];
      const selectorFor=target=>{
        if(targetIds.has(target))return targetIds.get(target);
        const id=targets.length;
        const scene=target.closest('.scene');
        const selector=target.id?`#${target.id}`:`${scene?`#${scene.id} `:''}${target.tagName.toLowerCase()}${Array.from(target.classList).map(value=>`.${value}`).join('')}`;
        targets.push({id,selector,text:target.textContent.trim().slice(0,100)});targetIds.set(target,id);return id;
      };
      const serialVars=vars=>Object.fromEntries(Object.entries(vars).filter(([key])=>key!=='parent'&&key!=='startAt').map(([key,value])=>[key,typeof value==='function'?`function:${value.name}`:typeof value==='object'?String(value):value]));
      function visit(tween,origin,group){
        const start=origin+tween.startTime(),duration=tween.duration();
        const nested=tween.timeline;
        const targetList=tween.targets().map(selectorFor);
        const properties=Object.keys(tween.vars).filter(key=>visualKeys.includes(key));
        const unknownProperties=Object.keys(tween.vars).filter(key=>!visualKeys.includes(key)&&!metadataKeys.includes(key)&&!key.startsWith('_'));
        const item={index:tweens.length,start_seconds:start,end_seconds:start+duration,duration_seconds:duration,repeat:tween.repeat(),target_ids:targetList,properties,unknown_properties:unknownProperties,vars:serialVars(tween.vars),stagger_group:group,aggregate_stagger:!!nested};
        tweens.push(item);
        if(nested){for(const child of nested.getChildren(false,true,false))visit(child,start,item.index);}
        else leaves.push(item);
      }
      for(const tween of timeline.getChildren(false,true,false))visit(tween,0,null);
      const conflicts=[];
      for(let first=0;first<leaves.length;first++)for(let second=first+1;second<leaves.length;second++){
        const a=leaves[first],b=leaves[second];
        const overlap=Math.min(a.end_seconds,b.end_seconds)-Math.max(a.start_seconds,b.start_seconds);
        if(overlap<=.000001)continue;
        const sharedTargets=a.target_ids.filter(id=>b.target_ids.includes(id));
        const sharedProperties=a.properties.filter(key=>b.properties.includes(key));
        if(sharedTargets.length&&sharedProperties.length)conflicts.push({tweens:[a.index,b.index],overlap_seconds:overlap,target_ids:sharedTargets,properties:sharedProperties});
      }
      const durationViolations=leaves.filter(tween=>Math.abs(tween.duration_seconds-.2)>.000001).map(tween=>({index:tween.index,duration_seconds:tween.duration_seconds}));
      const unknownProperties=tweens.flatMap(tween=>tween.unknown_properties.map(property=>({index:tween.index,property})));
      const infiniteRepeats=tweens.filter(tween=>tween.repeat<0||!Number.isFinite(tween.repeat));
      return {timeline_duration_seconds:timeline.duration(),timeline_repeat:timeline.repeat(),targets,tweens,leaf_tween_count:leaves.length,duration_violations:durationViolations,unknown_properties:unknownProperties,infinite_repeats:infiniteRepeats,conflicts};
    });
    formats.push({format,...map});
    await page.close();
  }
}finally{await browser.close();}
const samples=JSON.parse(await readFile(join(root,'qa/animated/frames.json'),'utf8'));
const finalSamples=JSON.parse(await readFile(join(root,'qa/animated/finale-frames.json'),'utf8'));
const report={method:'Local equivalent: actual registered GSAP timeline getChildren/targets/duration/startTime/repeat APIs; stagger wrappers expanded to leaf tweens. All APIs verified in assets/gsap.min.js.',formats,sample_count:samples.length,samples,finale_recheck_samples:finalSamples};
await writeFile(join(root,'qa/animated/tween-map.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(formats.map(({format,timeline_duration_seconds,leaf_tween_count,duration_violations,unknown_properties,infinite_repeats,conflicts})=>({format,timeline_duration_seconds,leaf_tween_count,duration_violations,unknown_properties,infinite_repeats,conflicts})),null,2));
