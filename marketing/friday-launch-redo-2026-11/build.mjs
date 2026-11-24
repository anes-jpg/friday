import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const root=dirname(fileURLToPath(import.meta.url));
const exporting=process.argv.includes('--export');
const css=await readFile(join(root,'source/film.css'),'utf8');
const scenes=await readFile(join(root,'source/scenes.html'),'utf8');
const animate=await readFile(join(root,'source/animate.js'),'utf8');
for(const format of ['landscape','reels']){
  const portrait=format==='reels',width=portrait?1080:1920,height=portrait?1920:1080,dir=exporting?join(root,'qa/render-inputs',format):join(root,format);
  await mkdir(dir,{recursive:true});
  await cp(join(root,'assets'),join(dir,'assets'),{recursive:true});
  await cp(join(root,'DESIGN.md'),join(dir,'DESIGN.md'));
  const content=portrait?scenes.replace('assets/detail-workspace.png','assets/detail-workspace-portrait.png'):scenes;
  const head=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=${width},height=${height}"><title>FRIDAY — A thought, in motion</title><style>${css}</style><script src="assets/gsap.min.js"></script></head><body class="${portrait?'portrait':'landscape'}"><main id="film" data-composition-id="friday-signal" data-start="0" data-duration="24" data-width="${width}" data-height="${height}" data-fps="60"${exporting?' data-export-motion="full"':''}>`;
  await writeFile(join(dir,'index.html'),`${head}${content}</main><script>${animate}</script></body></html>`);
  const heroHead=head.replace('data-composition-id="friday-signal"','data-layout-only="true"');
  const heroScenes=content.replace(/<audio[\s\S]*?<\/audio>/g,'');
  for(let scene=1;scene<=11;scene++)await writeFile(join(dir,`hero-${scene}.html`),`${heroHead}${heroScenes}</main><style>.scene{opacity:0!important}#s${scene}{opacity:1!important}</style></body></html>`);
  await writeFile(join(dir,'meta.json'),JSON.stringify({id:`friday-signal-${format}`,name:`FRIDAY — A thought, in motion (${portrait?'Reels':'Widescreen'})`},null,2));
}
console.log(exporting?'Built both full-motion MP4 render inputs in qa/render-inputs.':'Built both 24s FRIDAY signal films and 22 static hero frames.');
