// FRIDAY launch film. All motion is deterministic and seekable; the player owns time.
window.__timelines = window.__timelines || {};
const tl = gsap.timeline({paused:true});
const portrait = document.body.classList.contains('portrait');
const width = portrait ? 1080 : 1920;
const sceneTimes = [0,4,8,13,18,24,30];
const sceneEnds = [4,8,13,18,24,30,36];
// Incoming content must be visible while the scene transition covers the old scene.
// Waiting until its nominal scene time leaves a dark frame in zooms and pushes.
const enter = (selector,vars,at) => tl.from(selector,{...vars},at-(selector.startsWith('#s1 ')?0:.5));

// The preceding scene is still populated when each transition begins.
// Directional pushes are the primary transition; scale is the hero accent.
function push(from,to,at,vertical=false){
 const axis=vertical?'y':'x',distance=vertical?(portrait?1920:1080):width;
 tl.fromTo(to,{[axis]:distance,opacity:1},{[axis]:0,opacity:1,duration:.58,ease:'power4.inOut'},at);
 tl.to(from,{[axis]:-distance*.3,duration:.58,ease:'power4.inOut'},at);
 tl.set(from,{opacity:0},at+.59);
}
function zoom(from,to,at){
 tl.to(from,{scale:1.32,opacity:0,duration:.52,ease:'power3.in'},at);
 tl.fromTo(to,{scale:.86,opacity:0},{scale:1,opacity:1,duration:.58,ease:'power3.out'},at+.06);
}
zoom('#s1','#s2',3.65);
push('#s2','#s3',7.65);
push('#s3','#s4',12.65);
push('#s4','#s5',17.65,true);
push('#s5','#s6',23.65);
zoom('#s6','#s7',29.65);

for(let i=0;i<7;i++){
 const s=`#s${i+1}`,at=sceneTimes[i]+.15,span=sceneEnds[i]-sceneTimes[i];
 enter(`${s} .topline > :first-child`,{opacity:0,x:-22,duration:.42,ease:'power2.out'},at);
 enter(`${s} .topline > :last-child`,{opacity:0,x:24,duration:.38,ease:'sine.out'},at+.1);
 enter(`${s} .light`,{opacity:0,scale:.8,duration:.85,ease:'sine.out'},at);
 tl.to(`${s} .light`,{x:i%2?55:-55,y:i%2?-35:35,scale:1.08,duration:span-1.1,ease:'sine.inOut'},at+1);
 if([0,1,6].includes(i)){
  enter(`${s} .orb-wrap`,{scale:.58,opacity:0,rotation:-14,duration:1.05,ease:'expo.out'},at+.22);
  tl.to(`${s} .orb-lines`,{rotation:i%2?19:-19,duration:span-.5,ease:'sine.inOut'},at+.3);
  tl.to(`${s} .orb-wrap`,{y:-20,duration:span-1.7,ease:'sine.inOut'},at+1.35);
 }
 if([1,4].includes(i)){
  enter(`${s} .hairline-orbit`,{scale:.8,opacity:0,duration:.95,ease:'power1.out'},at+.15);
  tl.to(`${s} .hairline-orbit`,{rotation:12,duration:span-1.2,ease:'sine.inOut'},at+1.1);
 }
 if([0,3,5,6].includes(i))enter(`${s} .edge-dots`,{opacity:0,y:24,duration:.85,ease:'sine.out'},at+.3);
 if([0,1,2,5].includes(i))enter(`${s} .scene-bottom > *`,{opacity:0,y:14,duration:.44,stagger:.08,ease:'power1.out'},at+.9);
}

enter('#s1 .first',{scale:portrait?1.06:1.22,y:portrait?28:75,duration:.68,ease:'expo.out',transformOrigin:'0% 50%'},.15);
enter('#s1 .second',{x:-100,opacity:0,duration:.67,ease:'power3.out'},.52);
enter('#s1 .deck',{y:25,opacity:0,duration:.48,ease:'sine.out'},1.05);
enter('#s1 .fragment',{y:70,scale:.7,opacity:0,duration:.7,stagger:.065,ease:'power2.out'},.25);
tl.to('#s1 .fragment',{x:i=>[0,-38,45,65,-35][i],y:i=>[-20,-25,24,-30,20][i],rotation:i=>[5,-4,2,-3,6][i],duration:2.35,ease:'sine.inOut'},1.2);

enter('#s2 .reveal-brand',{scale:.78,opacity:0,duration:.68,ease:'expo.out',transformOrigin:'0% 50%'},4.14);
enter('#s2 .reveal-heading',{x:-60,opacity:0,duration:.6,ease:'power3.out'},4.43);
enter('#s2 .reveal-copy .deck',{y:30,opacity:0,duration:.5,ease:'sine.out'},4.68);
enter('#s2 .badge',{scale:.86,opacity:0,duration:.45,ease:'back.out(1.2)',transformOrigin:'0% 50%'},4.91);
enter('#s2 .image-frame',{x:130,y:40,rotation:5,scale:.9,opacity:0,duration:.9,ease:'power4.out'},4.3);
tl.to('#s2 .image-frame',{y:-16,rotation:-1,duration:2.5,ease:'sine.inOut'},5.25);

enter('#s3 .display span:first-child',{x:-60,opacity:0,duration:.64,ease:'expo.out'},8.12);
enter('#s3 .display .soft',{y:42,opacity:0,duration:.65,ease:'power3.out'},8.31);
enter('#s3 .voice-copy .deck',{opacity:0,y:22,duration:.48,ease:'sine.out'},8.56);
enter('#s3 .badge',{x:-22,scale:.92,opacity:0,duration:.46,ease:'power1.out'},8.82);
enter('#s3 .voice-console',{y:80,scale:.93,opacity:0,duration:.75,ease:'power4.out'},8.18);
enter('#s3 .voice-console-head',{scale:.85,opacity:0,duration:.55,ease:'back.out(1.1)'},8.46);
enter('#s3 .voice-request',{x:22,opacity:0,duration:.6,ease:'sine.out'},8.72);
enter('#s3 .contract-line',{scaleX:0,duration:.65,ease:'power2.out'},9.04);
for(let i=0;i<4;i++)enter(`#s3 .contract-row:nth-child(${i+1})`,{x:i%2?20:-20,opacity:0,duration:.52,ease:['power3.out','expo.out','sine.out','power2.out'][i]},9.24+i*.34);
enter('#s3 .voice-foot',{opacity:0,y:10,duration:.5,ease:'sine.out'},10.65);
for(let i=0;i<26;i++)tl.to(`#s3 .wave-${i}`,{scaleY:.18+(i%5)*.065,duration:.16+(i%4)*.035,repeat:12,yoyo:true,ease:'sine.inOut'},8.7+(i%3)*.04);

enter('#s4 .display span:first-child',{y:54,opacity:0,duration:.6,ease:'expo.out'},13.13);
enter('#s4 .display .soft',{x:75,opacity:0,duration:.62,ease:'power3.out'},13.35);
enter('#s4 .project-heading .deck',{opacity:0,x:28,duration:.52,ease:'sine.out'},13.61);
enter('#s4 .image-frame',{y:90,scale:.92,rotation:2,opacity:0,duration:.85,ease:'power4.out'},13.39);
enter('#s4 .project-label',{x:-35,opacity:0,duration:.52,stagger:.12,ease:'power2.out'},13.82);
tl.to('#s4 .image-frame',{rotationY:0,rotationX:0,y:-14,duration:2.9,ease:'sine.inOut'},14.35);

enter('#s5 .display',{scale:1.2,y:30,opacity:0,duration:.65,ease:'expo.out',transformOrigin:'0% 50%'},18.13);
enter('#s5 .creative-heading .deck',{x:36,opacity:0,duration:.58,ease:'sine.out'},18.44);
enter('#s5 .creative-main',{x:-95,y:45,rotation:-7,opacity:0,scale:.9,duration:.84,ease:'power4.out'},18.38);
enter('#s5 .creative-secondary',{x:110,y:60,rotation:10,opacity:0,scale:.82,duration:.86,ease:'back.out(1.1)'},18.75);
enter('#s5 .creative-modes',{scaleX:.9,opacity:0,duration:.5,ease:'sine.out'},19.25);
enter('#s5 .creative-mode',{y:22,opacity:0,duration:.42,stagger:.07,ease:'power2.out'},19.35);
tl.to('#s5 .creative-main',{rotation:.5,y:-12,duration:3.2,ease:'sine.inOut'},19.5);
tl.to('#s5 .creative-secondary',{rotation:1,y:-22,duration:3.1,ease:'sine.inOut'},19.72);

enter('#s6 .display span:nth-child(1)',{x:-65,opacity:0,duration:.6,ease:'expo.out'},24.15);
enter('#s6 .display span:nth-child(2)',{y:55,opacity:0,duration:.65,ease:'power3.out'},24.4);
enter('#s6 .display span:nth-child(3)',{scale:.87,opacity:0,duration:.68,ease:'back.out(1.05)',transformOrigin:'0% 50%'},24.68);
enter('#s6 .tools-copy .deck',{opacity:0,y:24,duration:.5,ease:'sine.out'},25.01);
enter('#s6 .tools-copy .badge',{x:-35,opacity:0,duration:.46,ease:'power2.out'},25.26);
enter('#s6 .image-frame',{x:95,rotation:5,scale:.9,opacity:0,duration:.92,ease:'power4.out'},24.45);
enter('#s6 .tool-tags .badge',{y:28,opacity:0,duration:.48,stagger:.075,ease:'sine.out'},25.29);
tl.to('#s6 .image-frame',{y:-16,rotation:0,duration:3.3,ease:'sine.inOut'},25.53);

enter('#s7 .display span:first-child',{x:-55,opacity:0,duration:.75,ease:'expo.out'},30.17);
enter('#s7 .display .soft',{y:45,opacity:0,duration:.85,ease:'power3.out'},30.45);
enter('#s7 .final-wordmark',{scale:.88,opacity:0,duration:.95,ease:'power4.out',transformOrigin:'0% 50%'},30.93);
enter('#s7 .cta',{y:32,scale:.96,opacity:0,duration:.65,ease:'back.out(1.05)'},31.9);
enter('#s7 .repo',{x:32,opacity:0,duration:.6,ease:'sine.out'},32.03);
enter('#s7 .final-meta',{opacity:0,y:12,duration:.65,ease:'power1.out'},32.18);
tl.to('#s7',{opacity:0,duration:.25,ease:'sine.inOut'},35.75);
tl.from('.global-progress',{scaleX:0,duration:35.6,ease:'none'},.15);
window.__timelines['friday-launch']=tl;
tl.seek(0);
