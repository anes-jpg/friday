// Seekable finite choreography. The HyperFrames player owns playback.
window.__timelines = window.__timelines || {};
// Fixed MP4 captures opt into the authored motion; interactive previews follow the viewer.
const reduced = document.getElementById('film').getAttribute('data-export-motion') !== 'full'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// Newton inversion of cubic-bezier(0.22, 1, 0.36, 1).
function fridayEase(progress) {
  let t=progress;
  for(let i=0;i<8;i++){
    const inv=1-t,x=3*inv*inv*t*.22+3*inv*t*t*.36+t*t*t;
    const slope=3*inv*inv*.22+6*inv*t*(.36-.22)+3*t*t*(1-.36);
    if(slope<.00001)break;
    t=Math.min(1,Math.max(0,t-(x-progress)/slope));
  }
  return 1-Math.pow(1-t,3);
}
const duration=reduced?0:.2;
const tl=gsap.timeline({paused:true,defaults:{duration,ease:fridayEase}});
const starts=[0,1.2,2.4,4,6.4,8.8,11.2,13.6,16,18.4,20.8];
const portrait=document.body.classList.contains('portrait');
for(let i=0;i<starts.length;i++){
  const id=`#s${i+1}`,at=starts[i],transition=i===0?.1:at-.1;
  tl.fromTo(id,{opacity:i===0?1:0,x:i===0||reduced?0:80},{opacity:1,x:0},transition);
  if(i>0){tl.to(`#s${i}`,{opacity:0,x:reduced?0:-80},transition);}
  const scene=document.querySelector(id);
  const nodes=scene.querySelectorAll('.instrument,h1,h2,.poster-footer,.reveal-bottom,.voice-brief,.voice-foot,.product-frame,.shot-footer,.node-caption,.editor-bottom,.setup-label,.setup-footer,.control-item,.control-foot,.final-tagline,.final-footer');
  // Populate the incoming plate before its fade covers the outgoing foreground.
  const entrance=transition-(i===0?0:.1);
  nodes.forEach((node,index)=>tl.from(node,{opacity:i===0&&node.matches('h1')?1:0,y:reduced?0:(index%2===0?24:-16),duration:reduced?0:.2},entrance+Math.min(index*.028,.14)));
}
tl.from('#s1 .thought-mark',{scale:reduced?1:.2,opacity:0},.12);
tl.to('#s1 .thought-mark',{x:reduced?0:-112,scale:reduced?1:1.2},.8);
tl.from('#s2 .motion-ring',{scale:reduced?1:.65,rotation:reduced?0:-28,opacity:0},1.12);
tl.to('#s2 .motion-ring',{rotation:reduced?0:16,scale:reduced?1:1.08},1.8);
tl.from('#s3 .reveal-bloom',{scale:reduced?1:.55,rotation:reduced?0:18,opacity:0},2.32);
tl.to('#s3 .reveal-bloom',{rotation:reduced?0:-8,scale:reduced?1:1.04},3.2);
['.heard','.plan','.doing','.result'].forEach((selector,i)=>{
  tl.from(`#s4 ${selector}`,{opacity:0,y:reduced?0:20},4.15+i*.4);
});
tl.from('#s4 .active-orb',{opacity:0,scale:reduced?1:.5},4.08);
// Brief, deliberate detail changes land on the score's edit beats.
tl.to('#s5 .product-image',{scale:reduced?1:1.04,x:reduced?0:(portrait?-20:-16)},7.2);
tl.to('#s5 .product-image',{scale:reduced?1:1.08,x:reduced?0:(portrait?-36:-32)},8);
tl.to('#s6 .product-image',{x:reduced?0:(portrait?-1120:-24)},9.6);
tl.to('#s6 .product-image',{x:reduced?0:(portrait?-2280:-48)},10.4);
tl.to('#s7 .product-image',{scale:reduced?1:1.08,x:reduced?0:32},12);
tl.fromTo('#s7 .state-two',{opacity:0},{opacity:1},12);
tl.to('#s7 .product-image',{scale:reduced?1:1.14,x:reduced?0:48},12.8);
tl.fromTo('#s7 .state-three',{opacity:0},{opacity:1},12.8);
tl.to('#s8 .product-image',{scale:reduced?1:1.05,y:reduced?0:-24},14.4);
tl.to('#s8 .product-image',{scale:reduced?1:1.08,y:reduced?0:-48},15.2);
tl.from('#s11 .final-sculpture',{opacity:0,scale:reduced?1:.65,rotation:reduced?0:-12},20.72);
tl.to('#s11 .final-sculpture',{rotation:reduced?0:8,scale:reduced?1:1.05},21.6);
tl.to('#s11 .final-sculpture',{rotation:reduced?0:18,scale:reduced?1:1.12},22.4);
tl.from('#s11 .final-tagline span',{opacity:0,y:reduced?0:16,stagger:reduced?0:.4},21.2);
tl.to('#s11',{opacity:0},23.8);
window.__timelines['friday-signal']=tl;
