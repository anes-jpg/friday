import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const root=dirname(fileURLToPath(import.meta.url));
const css=await readFile(join(root,'source/film.css'),'utf8');
let scenes=await readFile(join(root,'source/scenes.html'),'utf8');
const orb=`<svg class="orb-lines" viewBox="0 0 500 500" fill="none" aria-hidden="true">${Array.from({length:13},(_,i)=>`<ellipse cx="250" cy="250" rx="${145+i*5}" ry="${205-i*4}" transform="rotate(${i*8-45} 250 250)" stroke="#C9BCFF" stroke-opacity="${.12+i*.022}" stroke-width="1"/>`).join('')}</svg>`;
const wave=Array.from({length:26},(_,i)=>`<b class="wave-${i}"></b>`).join('');
scenes=scenes.replaceAll('{{ORB}}',orb).replaceAll('{{WAVE}}',wave).replaceAll('<br class="intentional-title-break">',' ').replaceAll('class="scene"','class="scene" data-layout-allow-occlusion').replaceAll('class="topline"','class="topline" data-layout-ignore').replaceAll('class="image-chrome"','class="image-chrome" data-layout-ignore');
const waveCss=Array.from({length:26},(_,i)=>`.wave-${i}{height:${Math.round(12+45*Math.abs(Math.sin(i*1.71)*Math.cos(i*.32)))}px}`).join('');
const animate=await readFile(join(root,'source/animate.js'),'utf8').catch(()=>null);
for(const format of ['landscape','reels']){
  const portrait=format==='reels',w=portrait?1080:1920,h=portrait?1920:1080,dir=join(root,format);
  await cp(join(root,'assets'),join(dir,'assets'),{recursive:true});
  await cp(join(root,'DESIGN.md'),join(dir,'DESIGN.md'));
  const head=`<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=${w},height=${h}"><title>FRIDAY — Make your next move</title><style>${css}\n${waveCss}</style><script src="assets/gsap.min.js"></script></head><body class="${portrait?'portrait':'landscape'}"><main id="film" data-composition-id="friday-launch" data-start="0" data-duration="36" data-width="${w}" data-height="${h}" data-fps="60">`;
  const tail=animate?`<script>${animate}</script>`:'';
  await writeFile(join(dir,'index.html'),`${head}${scenes}</main>${tail}</body></html>`);
  const heroCss='<style>.scene{opacity:0!important}.global-progress{display:none}';
  const heroHead=head.replace('data-composition-id="friday-launch"','data-layout-only="true"');
  const heroScenes=scenes.replace(/<audio[\s\S]*?<\/audio>/g,'');
  for(let scene=1;scene<=7;scene++)await writeFile(join(dir,`hero-${scene}.html`),`${heroHead}${heroScenes}</main>${heroCss}#s${scene}{opacity:1!important}</style></body></html>`);
  await writeFile(join(dir,'meta.json'),JSON.stringify({id:`friday-launch-${format}`,name:`FRIDAY — Make your next move (${portrait?'Instagram Reels':'Widescreen'})`},null,2));
}
console.log(`Built landscape and reels: ${animate?'animated compositions':'static hero layouts'}`);
