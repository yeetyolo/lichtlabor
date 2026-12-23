/* Lichtlabor – experimentelle Kamera
   Modi: Spaltenscan (Slit-Scan), Fokus-Belichtung, Zeitversatz, Scanlinie */
(() => {
'use strict';
const $ = s => document.querySelector(s);

/* ================= Einstellungen ================= */
const DEF = {
  ui:{mode:'slit', facing:'environment', grid:false, haptic:true, quality:'std'},
  slit:{orient:'v', pos:0.5, width:1, motion:false, maxLen:4000},
  focus:{src:'auto', eyes:true, nose:true, mouth:true, min:2, max:60, core:0.35, radius:2.5, curve:'log', k:6, bright:0, overlay:true},
  warp:{frames:40, dir:'down'},
  sweep:{dir:'down', sec:8}
};
let S = loadSettings();
function loadSettings(){
  const s = JSON.parse(JSON.stringify(DEF));
  try{ const j = JSON.parse(localStorage.getItem('lichtlabor-settings')||'null'); if(j) for(const m in s) if(j[m]) Object.assign(s[m], j[m]); }catch(e){}
  return s;
}
let saveT; function saveSettings(){ clearTimeout(saveT); saveT=setTimeout(()=>{ try{ localStorage.setItem('lichtlabor-settings', JSON.stringify(S)); }catch(e){} }, 300); }

let fps = 30;
const pct = v => Math.round(v*100)+' %';
const px = v => v+' px';
const frames = v => `${v} F · ${(v/fps).toFixed(1)} s`;
const fac = v => '× '+(+v).toFixed(2);
const sec = v => v+' s';
const num = v => (+v).toFixed(2);

const MODES = [
  {id:'slit', name:'Spaltenscan'},
  {id:'focus', name:'Fokus'},
  {id:'warp', name:'Zeitversatz'},
  {id:'sweep', name:'Scanlinie'}
];
const SCHEMA = {
  slit:[
    {k:'orient', t:'sel', l:'Linie', o:[['v','senkrecht'],['h','waagerecht']], chip:1, help:'Senkrecht für seitliches Gehen/Drehen/Autofenster, waagerecht für hoch/runter oder Drohne.'},
    {k:'pos', t:'range', l:'Position', min:0, max:1, step:.01, f:pct, chip:1},
    {k:'motion', t:'bool', l:'Ausgleich', chip:1, help:'Streifenbreite folgt der gemessenen Bewegung – Ergebnis unabhängig vom Tempo.'},
    {k:'width', t:'range', l:'Breite', min:1, max:12, step:1, f:px, chip:1},
    {k:'maxLen', t:'range', l:'Max. Länge', min:500, max:8000, step:500, f:px}
  ],
  focus:[
    {k:'max', t:'range', l:'Dauer', min:5, max:240, step:1, f:frames, chip:1},
    {k:'curve', t:'sel', l:'Kurve', o:[['lin','linear'],['log','log'],['exp','exp'],['step','Stufe']], chip:1},
    {k:'core', t:'range', l:'Zone', min:0, max:1.5, step:.05, f:fac, chip:1},
    {k:'radius', t:'range', l:'Verlauf', min:.5, max:8, step:.1, f:fac, chip:1},
    {k:'bright', t:'range', l:'Aufhellen', min:0, max:1, step:.05, f:num, chip:1},
    {k:'min', t:'range', l:'Kürzeste', min:1, max:20, step:1, f:frames, chip:1},
    {k:'k', t:'range', l:'Kurvenstärke', min:1, max:20, step:.5, f:num},
    {k:'overlay', t:'bool', l:'Karte', chip:1, help:'Zeigt die Belichtungskarte im Sucher: hell = kurz belichtet.'},
    {k:'src', t:'sel', l:'Punkte', o:[['auto','Gesicht + Tippen'],['manual','nur Tippen']]},
    {k:'eyes', t:'bool', l:'Augen'},
    {k:'nose', t:'bool', l:'Nase'},
    {k:'mouth', t:'bool', l:'Mund'}
  ],
  warp:[
    {k:'frames', t:'range', l:'Tiefe', min:4, max:60, step:1, f:frames, chip:1},
    {k:'dir', t:'sel', l:'Richtung', o:[['down','oben jetzt'],['up','unten jetzt'],['right','links jetzt'],['left','rechts jetzt'],['radial','Mitte/Punkte jetzt']], chip:1}
  ],
  sweep:[
    {k:'sec', t:'range', l:'Dauer', min:2, max:30, step:1, f:sec, chip:1},
    {k:'dir', t:'sel', l:'Richtung', o:[['down','nach unten'],['right','nach rechts']], chip:1}
  ]
};
const HELP = {
  slit:'Auslöser startet, nochmal tippen stoppt. Tippe ins Bild, um die Linie zu setzen. Vorher Belichtung sperren (Sonnen-Symbol), sonst flackert das Ergebnis.',
  focus:'Augen, Nase und Mund werden kurz belichtet, nach außen immer länger. Tippe ins Bild für eigene scharfe Punkte.',
  warp:'Läuft live – jede Bildzone zeigt einen anderen Moment. Auslöser speichert das aktuelle Bild.',
  sweep:'Eine Linie wandert übers Bild, alles Überfahrene friert ein. Bewege dich mit der Linie.'
};

/* ================= Canvas & Quelle ================= */
const view = $('#view'), vctx = view.getContext('2d', {willReadFrequently:true});
const work = document.createElement('canvas'), wctx = work.getContext('2d', {willReadFrequently:true});
const full = document.createElement('canvas'), fctx = full.getContext('2d');
const small = document.createElement('canvas'), smctx = small.getContext('2d', {willReadFrequently:true});
const ov = document.createElement('canvas'), octx = ov.getContext('2d');
const live = $('#live'), lctx = live.getContext('2d');
const video = document.createElement('video');
video.playsInline = true; video.muted = true; video.setAttribute('playsinline','');

let stream=null, source='none', mirror=false, mode=S.ui.mode;
let rec=false, W=0, H=0, lastT=0, frameNo=0, loopId=0, aeLocked=false, recT0=0, wakeLock=null;

/* ================= kleine Helfer ================= */
let toastT;
function toast(t, ms=2400){ const e=$('#toast'); e.textContent=t; e.classList.add('on'); clearTimeout(toastT); toastT=setTimeout(()=>e.classList.remove('on'), ms); }
function prog(p){ $('#prog').style.width=(p*100).toFixed(1)+'%'; }
function buzz(ms=12){ if(S.ui.haptic && navigator.vibrate) try{ navigator.vibrate(ms); }catch(e){} }
function newCanvas(w,h){ const c=document.createElement('canvas'); c.width=w; c.height=h; return c; }
function drawSrc(ctx,w,h){ ctx.save(); if(mirror){ ctx.translate(w,0); ctx.scale(-1,1); } ctx.drawImage(video,0,0,w,h); ctx.restore(); }
function setRec(on){
  rec=on; $('#shutter').classList.toggle('rec', on && (mode==='slit'||mode==='focus'||mode==='sweep'));
  if(on) recT0=performance.now();
  if(!on){ prog(0); }
  updatePill();
}
function updatePill(){
  const p=$('#pill');
  if(rec){ p.classList.add('rec'); p.textContent='● '+((performance.now()-recT0)/1000).toFixed(1)+' s'; return; }
  p.classList.remove('rec');
  const m=MODES.find(x=>x.id===mode).name;
  p.textContent = (source==='file'?'Video · ':'') + m + (W? ` · ${Math.round(fps)} fps`:'' );
}

/* ================= Kamera / Video ================= */
async function startCamera(){
  stopSource();
  try{
    stream = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:S.ui.facing, width:{ideal:1920}, height:{ideal:1080}, frameRate:{ideal:60}}});
  }catch(e){
    const m='Kamera nicht verfügbar ('+(e.name||e.message)+'). Prüfe die Kamera-Berechtigung in den Browser-Einstellungen.';
    $('#startMsg').textContent=m; $('#start').hidden=false; return false;
  }
  video.srcObject=stream; video.loop=false; source='cam'; mirror = S.ui.facing==='user';
  try{ await video.play(); }catch(e){}
  setup(); requestWake(); return true;
}
function startVideo(file){
  stopSource();
  video.srcObject=null; video.src=URL.createObjectURL(file); video.loop=true; source='file'; mirror=false;
  video.onloadedmetadata=async()=>{ try{ await video.play(); }catch(e){} setup(); toast('Video läuft in Schleife – Spaltenscan stoppt am Ende'); };
}
function stopSource(){
  if(stream){ stream.getTracks().forEach(t=>t.stop()); stream=null; }
  if(source==='file' && video.src){ try{ URL.revokeObjectURL(video.src); }catch(e){} video.removeAttribute('src'); }
  aeLocked=false; $('#aeBtn').classList.remove('on');
}
video.addEventListener('ended', ()=>{ if(rec && mode==='slit') finishSlit(); });
video.addEventListener('seeked', ()=>{ if(rec && mode==='slit' && source==='file' && video.currentTime<0.2) finishSlit(); });

function setup(){
  $('#start').hidden=true;
  const vw=video.videoWidth, vh=video.videoHeight; if(!vw) return;
  const PROC = S.ui.quality==='high'? 1080 : 720;
  const s=Math.min(1, PROC/Math.max(vw,vh));
  W=Math.round(vw*s); H=Math.round(vh*s);
  for(const c of [view, work, ov]){ c.width=W; c.height=H; }
  full.width=vw; full.height=vh;
  ring=[]; delayMap=null; lmDirty=true; setRec(false);
  const id=++loopId;
  const step=()=>{ if(id!==loopId) return; tick(); sched(step); };
  sched(step);
}
function sched(f){ if(video.requestVideoFrameCallback) video.requestVideoFrameCallback(f); else requestAnimationFrame(f); }

async function requestWake(){ try{ if('wakeLock' in navigator && !wakeLock){ wakeLock=await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release',()=>wakeLock=null); } }catch(e){} }
document.addEventListener('visibilitychange', ()=>{
  if(document.hidden){ if(source==='cam'){ if(rec) abortRec(); stream&&stream.getTracks().forEach(t=>t.stop()); stream=null; source='paused'; } }
  else { if(source==='paused') startCamera(); }
});

function tick(){
  if(video.readyState<2 || !W) return;
  const now=performance.now();
  if(lastT){ const dt=now-lastT; if(dt>0 && dt<500) fps=fps*0.92+0.08*(1000/dt); }
  lastT=now; frameNo++;
  drawSrc(wctx,W,H);
  if(mode==='slit') doSlit(); else if(mode==='focus') doFocus(); else if(mode==='warp') doWarp(); else doSweep();
  if(S.ui.grid) drawGrid();
  if(rec || frameNo%20===0) updatePill();
}
function drawGrid(){
  vctx.strokeStyle='rgba(255,255,255,.35)'; vctx.lineWidth=1; vctx.beginPath();
  for(let i=1;i<3;i++){ vctx.moveTo(W*i/3,0); vctx.lineTo(W*i/3,H); vctx.moveTo(0,H*i/3); vctx.lineTo(W,H*i/3); }
  vctx.stroke();
}

/* =====================================================
   1) SPALTENSCAN – pro Frame ein Streifen an der Linie.
   Ausgleich: Verschiebung per Blockvergleich (SAD + Subpixel)
   schätzen und genau so breit schneiden.
   ===================================================== */
let slitOut=null, sctx=null, slitX=0, prevG=null, motionAcc=0, dirVotes=0;
function startSlit(){
  const vw=full.width, vh=full.height, st=S.slit, vert=st.orient==='v';
  const len=vert?vh:vw, maxLen=Math.min(st.maxLen, Math.floor(16e6/len));
  slitOut = vert? newCanvas(maxLen,vh) : newCanvas(vw,maxLen);
  sctx=slitOut.getContext('2d'); slitX=0; prevG=null; motionAcc=0; dirVotes=0;
  live.width=720; live.height=200; live.style.display='block';
  setRec(true);
  if(source==='file'){ video.currentTime=0; video.loop=false; video.play(); }
}
function smallGray(){
  const sw=160, sh=Math.max(8, Math.round(160*full.height/full.width));
  if(small.width!==sw||small.height!==sh){ small.width=sw; small.height=sh; }
  smctx.drawImage(full,0,0,sw,sh);
  const d=smctx.getImageData(0,0,sw,sh).data, g=new Float32Array(sw*sh);
  for(let i=0;i<sw*sh;i++) g[i]=d[4*i]*.3+d[4*i+1]*.59+d[4*i+2]*.11;
  return {g,sw,sh};
}
function estShift(a,b,horiz){
  const {sw,sh}=a, R=Math.min(24, (horiz?sw:sh)/4|0), E=[];
  let best=0, bestE=Infinity;
  for(let d=-R; d<=R; d++){
    let e=0, n=0;
    if(horiz){ for(let y=(sh*.2)|0; y<sh*.8; y+=2){ const r=y*sw; for(let x=R; x<sw-R; x+=2){ e+=Math.abs(b.g[r+x]-a.g[r+x-d]); n++; } } }
    else { for(let y=R; y<sh-R; y+=2){ for(let x=(sw*.2)|0; x<sw*.8; x+=2){ e+=Math.abs(b.g[y*sw+x]-a.g[(y-d)*sw+x]); n++; } } }
    e/=n||1; E[d+R]=e; if(e<bestE){ bestE=e; best=d; }
  }
  const i=best+R;
  if(i>0 && i<2*R){ const l=E[i-1], c=E[i], r=E[i+1], den=l-2*c+r; if(den>0) return best+0.5*(l-r)/den; }
  return best;
}
function slitStep(){
  const st=S.slit, vw=full.width, vh=full.height, vert=st.orient==='v';
  let step=st.width, sign=0;
  if(st.motion){
    const cur=smallGray();
    if(!prevG){ prevG=cur; return; }
    const d=estShift(prevG,cur,vert); prevG=cur;
    motionAcc += Math.abs(d)*(vert? vw/cur.sw : vh/cur.sh);
    step=Math.floor(motionAcc); motionAcc-=step;
    if(step<1) return;
    step=Math.min(step,256); sign=d>0?1:-1; dirVotes+=sign*step;
  }
  const cap = vert? slitOut.width : slitOut.height;
  step=Math.min(step, cap-slitX);
  if(step<=0){ finishSlit(); return; }
  const L=vert?vw:vh, c=Math.round(st.pos*L);
  let s0 = sign>0? c-step : sign<0? c : c-(step>>1);
  s0=Math.max(0, Math.min(L-step, s0));
  sctx.save();
  if(vert){
    if(sign>0){ sctx.translate(slitX+step,0); sctx.scale(-1,1); sctx.drawImage(full,s0,0,step,vh,0,0,step,vh); }
    else sctx.drawImage(full,s0,0,step,vh,slitX,0,step,vh);
  }else{
    if(sign>0){ sctx.translate(0,slitX+step); sctx.scale(1,-1); sctx.drawImage(full,0,s0,vw,step,0,0,vw,step); }
    else sctx.drawImage(full,0,s0,vw,step,0,slitX,vw,step);
  }
  sctx.restore();
  slitX+=step; prog(slitX/cap);
  if(slitX>=cap) finishSlit();
}
function drawLive(){
  const vert=S.slit.orient==='v';
  lctx.fillStyle='#000'; lctx.fillRect(0,0,live.width,live.height);
  if(vert){ const sc=live.height/slitOut.height, vis=live.width/sc, n=Math.min(vis,slitX), x0=Math.max(0,slitX-vis); if(n>0) lctx.drawImage(slitOut,x0,0,n,slitOut.height,0,0,n*sc,live.height); }
  else { const sc=live.width/slitOut.width, vis=live.height/sc, n=Math.min(vis,slitX), y0=Math.max(0,slitX-vis); if(n>0) lctx.drawImage(slitOut,0,y0,slitOut.width,n,0,0,live.width,n*sc); }
}
function doSlit(){
  const st=S.slit;
  if(rec){ drawSrc(fctx, full.width, full.height); slitStep(); }
  vctx.drawImage(work,0,0);
  vctx.strokeStyle='#ffd23f'; vctx.lineWidth=2; vctx.shadowColor='rgba(0,0,0,.7)'; vctx.shadowBlur=4; vctx.beginPath();
  if(st.orient==='v'){ const x=st.pos*W; vctx.moveTo(x,0); vctx.lineTo(x,H); } else { const y=st.pos*H; vctx.moveTo(0,y); vctx.lineTo(W,y); }
  vctx.stroke(); vctx.shadowBlur=0;
  if(rec && slitOut) drawLive();
}
function finishSlit(){
  if(!rec || !slitOut) return;
  setRec(false); live.style.display='none';
  if(source==='file') video.loop=true;
  const vert=S.slit.orient==='v';
  if(slitX<2){ toast('Noch nichts aufgenommen – bewegt sich das Bild?'); return; }
  const c = vert? newCanvas(slitX, slitOut.height) : newCanvas(slitOut.width, slitX);
  const x=c.getContext('2d');
  if(S.slit.motion && dirVotes>0){ if(vert){ x.translate(c.width,0); x.scale(-1,1); } else { x.translate(0,c.height); x.scale(1,-1); } }
  x.drawImage(slitOut,0,0,c.width,c.height,0,0,c.width,c.height);
  storeShot(c, `Spaltenscan · ${c.width}×${c.height} px${S.slit.motion?' · Ausgleich':''}`);
}

/* =====================================================
   2) FOKUS-BELICHTUNG – jeder Pixel hat eine eigene
   Belichtungsdauer n(i). Alle starten beim Auslösen; ein
   Pixel sammelt Frames, solange k < n(i).
   ===================================================== */
let landmarker=null, faceTried=false, autoPts=[], manualPts=[], Lmap=null, ovImg=null, lmDirty=true, acc=null, fk=0, lastTs=0;
async function loadFace(){
  if(faceTried) return; faceTried=true;
  try{
    const V='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
    const vision=await import(V);
    const fs=await vision.FilesetResolver.forVisionTasks(V+'/wasm');
    landmarker=await vision.FaceLandmarker.createFromOptions(fs,{
      baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', delegate:'GPU'},
      runningMode:'VIDEO', numFaces:3
    });
    if(mode==='focus') toast('Gesichtserkennung bereit');
  }catch(e){
    if(mode==='focus') toast('Gesichtserkennung nicht verfügbar – tippe Augen, Nase, Mund an', 3500);
  }
}
function detect(){
  try{
    let ts=performance.now(); if(ts<=lastTs) ts=lastTs+1; lastTs=ts;
    const r=landmarker.detectForVideo(work, ts), f=S.focus, np=[];
    for(const lm of (r.faceLandmarks||[])){
      const P=i=>({x:lm[i].x*W, y:lm[i].y*H});
      const avg=(a,b)=>{ const A=P(a), B=P(b); return {x:(A.x+B.x)/2, y:(A.y+B.y)/2}; };
      const le=avg(33,133), re=avg(362,263), s=Math.max(4, Math.hypot(le.x-re.x, le.y-re.y));
      const add=p=>np.push({x:p.x, y:p.y, s});
      if(f.eyes){ add(le); add(re); }
      if(f.nose){ add(P(1)); add(P(168)); }
      if(f.mouth){ add(avg(13,14)); add(P(61)); add(P(291)); }
    }
    autoPts=np; lmDirty=true;
  }catch(e){}
}
function allPts(){ return (S.focus.src==='auto'? autoPts : []).concat(manualPts); }
function curve(t){
  const f=S.focus, k=f.k;
  if(f.curve==='lin') return t;
  if(f.curve==='log') return Math.log(1+k*t)/Math.log(1+k);
  if(f.curve==='exp') return (Math.exp(k*t/4)-1)/(Math.exp(k/4)-1);
  return t<0.5?0:1;
}
function buildLmap(){
  const f=S.focus, P=allPts(), N=W*H, mn=Math.max(1,f.min), mx=Math.max(mn,f.max), span=Math.max(1,mx-mn);
  if(!Lmap || Lmap.length!==N){ Lmap=new Uint16Array(N); ovImg=new ImageData(W,H); }
  const od=ovImg.data;
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){
    let t=1;
    for(const p of P){
      const core=f.core*p.s, R=Math.max(core+1, f.radius*p.s);
      const tp=Math.min(1, Math.max(0, (Math.hypot(x-p.x,y-p.y)-core)/(R-core)));
      if(tp<t) t=tp;
    }
    const i=y*W+x, L=Math.round(mn+(mx-mn)*curve(t)); Lmap[i]=L;
    const u=(L-mn)/span, j=i*4; od[j]=255; od[j+1]=210; od[j+2]=63; od[j+3]=(1-u)*120;
  }
  octx.putImageData(ovImg,0,0);
}
function startFocus(){
  buildLmap(); lmDirty=false; acc=new Float32Array(W*H*3); fk=0; setRec(true);
  if(!allPts().length) toast('Keine Punkte – alles wird lang belichtet');
}
function focusImage(){
  const f=S.focus, img=new ImageData(W,H), d=img.data, nmin=Math.max(1,f.min), a=f.bright;
  for(let i=0,j=0,p=0;i<W*H;i++,j+=4,p+=3){
    const n=Math.max(1, Math.min(Lmap[i], fk)), g=(a>0? Math.pow(n/nmin,a):1)/n;
    d[j]=acc[p]*g; d[j+1]=acc[p+1]*g; d[j+2]=acc[p+2]*g; d[j+3]=255;
  }
  return img;
}
function doFocus(){
  if(rec){
    const d=wctx.getImageData(0,0,W,H).data;
    for(let i=0,j=0,p=0;i<W*H;i++,j+=4,p+=3){ if(Lmap[i]>fk){ acc[p]+=d[j]; acc[p+1]+=d[j+1]; acc[p+2]+=d[j+2]; } }
    fk++;
    const mx=Math.max(S.focus.min, S.focus.max); prog(fk/mx);
    if(fk>=mx){ finishFocus(); return; }
    if(fk%4===1) vctx.putImageData(focusImage(),0,0);
    return;
  }
  if(S.focus.src==='auto' && landmarker && frameNo%3===0) detect();
  if(lmDirty){ buildLmap(); lmDirty=false; }
  vctx.drawImage(work,0,0);
  if(S.focus.overlay) vctx.drawImage(ov,0,0);
  vctx.fillStyle='#ffd23f';
  for(const p of allPts()){ vctx.beginPath(); vctx.arc(p.x,p.y,3,0,7); vctx.fill(); }
}
function finishFocus(){
  if(!rec) return;
  setRec(false);
  const c=newCanvas(W,H); c.getContext('2d').putImageData(focusImage(),0,0);
  storeShot(c, `Fokus · ${fk} Frames ≈ ${(fk/fps).toFixed(1)} s · Kurve ${S.focus.curve}`);
}

/* =====================================================
   3) ZEITVERSATZ – Ringpuffer der letzten N Frames,
   jeder Pixel zeigt den Frame von vor d(i) Frames.
   ===================================================== */
let ring=[], head=-1, filled=0, delayMap=null, delayDirty=true;
function buildDelay(){
  const N=S.warp.frames, dir=S.warp.dir, P=allPts();
  delayMap=new Uint8Array(W*H);
  const cx=W/2, cy=H/2, maxR=Math.hypot(cx,cy);
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){
    let f;
    if(dir==='down') f=y/(H-1); else if(dir==='up') f=1-y/(H-1);
    else if(dir==='right') f=x/(W-1); else if(dir==='left') f=1-x/(W-1);
    else if(P.length){ let m=1e9; for(const p of P){ const d=Math.hypot(x-p.x,y-p.y); if(d<m) m=d; } f=Math.min(1, m/(maxR*0.8)); }
    else f=Math.hypot(x-cx,y-cy)/maxR;
    delayMap[y*W+x]=Math.round(f*(N-1));
  }
  delayDirty=false;
}
function doWarp(){
  const N=S.warp.frames, img=wctx.getImageData(0,0,W,H), src=new Uint32Array(img.data.buffer);
  if(ring.length!==N || ring[0].length!==W*H){ ring=[]; for(let i=0;i<N;i++) ring.push(new Uint32Array(W*H)); head=-1; filled=0; delayDirty=true; }
  if(delayDirty || !delayMap) buildDelay();
  head=(head+1)%N; ring[head].set(src); filled=Math.min(N,filled+1);
  for(let i=0;i<W*H;i++){ let dl=delayMap[i]; if(dl>=filled) dl=filled-1; let k=head-dl; if(k<0) k+=N; src[i]=ring[k][i]; }
  vctx.putImageData(img,0,0);
}

/* =====================================================
   4) SCANLINIE – Linie wandert, alles dahinter friert ein.
   ===================================================== */
let sweepBuf=null, sweepPos=0, sweepT0=0;
function startSweep(){ sweepBuf=new Uint32Array(W*H); sweepPos=0; sweepT0=performance.now(); setRec(true); }
function doSweep(){
  const down=S.sweep.dir==='down';
  if(!rec){ vctx.drawImage(work,0,0); sweepLine(0,down); return; }
  const img=wctx.getImageData(0,0,W,H), px=new Uint32Array(img.data.buffer);
  const L=down?H:W, np=Math.min(L, L*(performance.now()-sweepT0)/(S.sweep.sec*1000));
  const a=Math.floor(sweepPos), b=Math.floor(np);
  if(down){ for(let y=a;y<b;y++) sweepBuf.set(px.subarray(y*W,(y+1)*W), y*W); }
  else { for(let y=0;y<H;y++){ const r=y*W; for(let x=a;x<b;x++) sweepBuf[r+x]=px[r+x]; } }
  sweepPos=np;
  if(down) px.set(sweepBuf.subarray(0,b*W));
  else for(let y=0;y<H;y++){ const r=y*W; for(let x=0;x<b;x++) px[r+x]=sweepBuf[r+x]; }
  vctx.putImageData(img,0,0); sweepLine(np,down); prog(np/L);
  if(np>=L){
    setRec(false);
    const c=newCanvas(W,H), out=new ImageData(W,H);
    new Uint32Array(out.data.buffer).set(sweepBuf); c.getContext('2d').putImageData(out,0,0);
    storeShot(c, `Scanlinie · ${S.sweep.sec} s`);
  }
}
function sweepLine(p,down){
  vctx.strokeStyle='#36d7ff'; vctx.lineWidth=2.5; vctx.shadowColor='#36d7ff'; vctx.shadowBlur=8; vctx.beginPath();
  if(down){ vctx.moveTo(0,p); vctx.lineTo(W,p); } else { vctx.moveTo(p,0); vctx.lineTo(p,H); }
  vctx.stroke(); vctx.shadowBlur=0;
}

/* ================= Galerie (IndexedDB) ================= */
const memShots=[];
const DB = new Promise(res=>{
  try{
    const r=indexedDB.open('lichtlabor',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('shots',{keyPath:'id'});
    r.onsuccess=()=>res(r.result); r.onerror=()=>res(null);
  }catch(e){ res(null); }
});
async function dbPut(o){ const db=await DB; if(!db){ memShots.push(o); return; } return new Promise(r=>{ const t=db.transaction('shots','readwrite'); t.objectStore('shots').put(o); t.oncomplete=r; t.onerror=()=>{ memShots.push(o); r(); }; }); }
async function dbAll(){ const db=await DB; let list=memShots.slice(); if(db){ list=list.concat(await new Promise(r=>{ const q=db.transaction('shots').objectStore('shots').getAll(); q.onsuccess=()=>r(q.result||[]); q.onerror=()=>r([]); })); } return list.sort((a,b)=>b.id-a.id); }
async function dbDel(id){ const i=memShots.findIndex(s=>s.id===id); if(i>=0) memShots.splice(i,1); const db=await DB; if(db) await new Promise(r=>{ const t=db.transaction('shots','readwrite'); t.objectStore('shots').delete(id); t.oncomplete=r; t.onerror=r; }); }

let thumbURL=null;
function setThumb(blob){
  const img=$('#thumbImg');
  if(thumbURL) URL.revokeObjectURL(thumbURL);
  if(!blob){ img.hidden=true; return; }
  thumbURL=URL.createObjectURL(blob); img.src=thumbURL; img.hidden=false;
  const t=$('#thumb'); t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop');
}
async function storeShot(canvas, info){
  buzz(25); const fl=$('#flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
  const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.94));
  if(!blob){ toast('Bild zu groß zum Speichern'); return; }
  const shot={id:Date.now(), mode, info, blob, w:canvas.width, h:canvas.height};
  await dbPut(shot); setThumb(blob); toast(info, 2800);
}
(async()=>{ const l=await dbAll(); if(l[0]) setThumb(l[0].blob); })();

let galList=[], galURLs=[], viewIdx=0, viewURL=null;
async function openGallery(){
  galList=await dbAll();
  galURLs.forEach(u=>URL.revokeObjectURL(u)); galURLs=[];
  const g=$('#grid'); g.innerHTML='';
  galList.forEach((s,i)=>{
    const b=document.createElement('button'), im=document.createElement('img');
    const u=URL.createObjectURL(s.blob); galURLs.push(u); im.src=u; im.alt=''; im.loading='lazy';
    b.appendChild(im); b.onclick=()=>openViewer(i); g.appendChild(b);
  });
  $('#empty').hidden = galList.length>0;
  $('#galTitle').textContent = `Galerie · ${galList.length}`;
  $('#gallery').classList.remove('hide');
}
function openViewer(i){
  viewIdx=i; const s=galList[i]; if(!s) return;
  if(viewURL) URL.revokeObjectURL(viewURL);
  viewURL=URL.createObjectURL(s.blob); $('#vImg').src=viewURL;
  const d=new Date(s.id);
  $('#vTitle').textContent=`${i+1} / ${galList.length}`;
  $('#vinfo').textContent=`${s.info||''} · ${d.toLocaleDateString('de-DE')} ${d.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})}`;
  $('#viewer').classList.remove('hide');
}
function fileOf(s){ return new File([s.blob], `lichtlabor-${s.mode}-${s.id}.jpg`, {type:'image/jpeg'}); }
$('#thumb').onclick=openGallery;
$('#galBack').onclick=()=>$('#gallery').classList.add('hide');
$('#vBack').onclick=()=>$('#viewer').classList.add('hide');
$('#vShare').onclick=async()=>{
  const f=fileOf(galList[viewIdx]);
  try{ if(navigator.canShare && navigator.canShare({files:[f]})){ await navigator.share({files:[f]}); return; } }catch(e){ if(e.name==='AbortError') return; }
  $('#vSave').onclick();
};
$('#vSave').onclick=()=>{
  const f=fileOf(galList[viewIdx]), a=document.createElement('a');
  a.href=URL.createObjectURL(f); a.download=f.name; document.body.appendChild(a); a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },3000);
  toast('Gespeichert in Downloads');
};
let delArm=0;
$('#vDel').onclick=async()=>{
  if(Date.now()-delArm>2500){ delArm=Date.now(); toast('Nochmal tippen zum Löschen'); return; }
  delArm=0; await dbDel(galList[viewIdx].id);
  await openGallery();
  if(galList.length){ openViewer(Math.min(viewIdx, galList.length-1)); } else $('#viewer').classList.add('hide');
  setThumb(galList[0]?.blob);
};
// Wischen im Viewer
(()=>{ let x0=null; const v=$('#vimg');
  v.addEventListener('touchstart',e=>{ if(e.touches.length===1) x0=e.touches[0].clientX; },{passive:true});
  v.addEventListener('touchend',e=>{ if(x0==null) return; const dx=e.changedTouches[0].clientX-x0; x0=null;
    if(Math.abs(dx)>60){ const n=viewIdx+(dx<0?1:-1); if(n>=0 && n<galList.length) openViewer(n); } });
})();

/* ================= Bedienoberfläche ================= */
let dialKey=null;
function valText(p, obj){
  const v=obj[p.k];
  if(p.t==='bool') return v?'an':'aus';
  if(p.t==='sel') return (p.o.find(o=>o[0]===v)||p.o[0])[1];
  return p.f? p.f(v) : String(v);
}
function onParam(m,k){
  saveSettings();
  if(m==='focus') lmDirty=true;
  if(m==='warp' || (m==='focus' && S.warp.dir==='radial')) delayDirty=true;
  if(m==='ui' && k==='quality' && W) setup();
}
function renderChips(){
  const el=$('#chips'); el.innerHTML='';
  for(const p of SCHEMA[mode]){
    if(!p.chip) continue;
    const b=document.createElement('button');
    b.className='chip'+(p.t==='bool'&&S[mode][p.k]?' on':'')+(dialKey===p.k?' active':'');
    const cl=document.createElement('span'); cl.className='cl'; cl.textContent=p.l;
    const cv=document.createElement('span'); cv.className='cv'; cv.textContent=valText(p,S[mode]);
    b.append(cl,cv); b.onclick=()=>chipTap(p); el.appendChild(b);
  }
  if((mode==='focus'||(mode==='warp'&&S.warp.dir==='radial')) && manualPts.length){
    const b=document.createElement('button'); b.className='chip act';
    b.textContent=`${manualPts.length} Punkte ✕`;
    b.onclick=()=>{ manualPts=[]; lmDirty=true; delayDirty=true; buzz(); renderChips(); };
    el.appendChild(b);
  }
}
function chipTap(p){
  buzz(8);
  const o=S[mode];
  if(p.t==='bool'){ o[p.k]=!o[p.k]; closeDial(); onParam(mode,p.k); renderChips(); return; }
  if(p.t==='sel'){ const i=p.o.findIndex(x=>x[0]===o[p.k]); o[p.k]=p.o[(i+1)%p.o.length][0]; closeDial(); onParam(mode,p.k); renderChips(); toast(`${p.l}: ${valText(p,o)}`,1200); return; }
  if(dialKey===p.k){ closeDial(); return; }
  openDial(p);
}
function openDial(p){
  dialKey=p.k;
  const inp=$('#dialIn'); inp.min=p.min; inp.max=p.max; inp.step=p.step; inp.value=S[mode][p.k];
  $('#dialLab').textContent=p.l; $('#dialVal').textContent=valText(p,S[mode]);
  inp.oninput=()=>{
    const v=parseFloat(inp.value); if(S[mode][p.k]===v) return;
    S[mode][p.k]=v;
    if(mode==='focus' && p.k==='min' && S.focus.max<v) S.focus.max=v;
    if(mode==='focus' && p.k==='max' && S.focus.min>v) S.focus.min=v;
    $('#dialVal').textContent=valText(p,S[mode]); onParam(mode,p.k); renderChips();
    if(navigator.vibrate && S.ui.haptic && Math.round(v/p.step)%5===0) try{ navigator.vibrate(3); }catch(e){}
  };
  $('#dial').classList.remove('hide'); renderChips();
}
function closeDial(){ if(dialKey==null) return; dialKey=null; $('#dial').classList.add('hide'); renderChips(); }

function renderModes(){
  const tr=$('#modeTrack'); tr.innerHTML='';
  MODES.forEach(m=>{ const b=document.createElement('button'); b.textContent=m.name; b.dataset.m=m.id; b.className=m.id===mode?'on':''; b.onclick=()=>setMode(m.id); tr.appendChild(b); });
  requestAnimationFrame(centerMode);
}
function centerMode(){
  const tr=$('#modeTrack'), b=tr.querySelector(`[data-m="${mode}"]`); if(!b) return;
  const wrap=$('#modes').clientWidth;
  tr.style.transform=`translateX(${wrap/2-(b.offsetLeft+b.offsetWidth/2)}px)`;
  tr.querySelectorAll('button').forEach(x=>x.classList.toggle('on', x.dataset.m===mode));
}
function abortRec(){ if(!rec) return; setRec(false); live.style.display='none'; if(source==='file') video.loop=true; }
function setMode(m){
  if(m===mode){ return; }
  abortRec(); closeDial(); mode=m; S.ui.mode=m; saveSettings(); buzz(8);
  if(m==='focus'){ loadFace(); lmDirty=true; }
  if(m==='warp') delayDirty=true;
  centerMode(); renderChips(); updatePill();
  if($('#sheet').classList.contains('on')) renderSheet();
}
window.addEventListener('resize', ()=>requestAnimationFrame(centerMode));

/* Sucher: Tippen = Linie/Punkt setzen, Wischen = Modus wechseln */
function toCanvas(cx,cy){
  const r=view.getBoundingClientRect(), sc=Math.min(r.width/W, r.height/H);
  const ox=r.left+(r.width-W*sc)/2, oy=r.top+(r.height-H*sc)/2;
  return {x:(cx-ox)/sc, y:(cy-oy)/sc};
}
(()=>{
  let p0=null; const vf=$('#vf');
  vf.addEventListener('pointerdown', e=>{ p0={x:e.clientX, y:e.clientY, t:performance.now()}; });
  vf.addEventListener('pointerup', e=>{
    if(!p0) return; const dx=e.clientX-p0.x, dy=e.clientY-p0.y, dt=performance.now()-p0.t; p0=null;
    if(Math.abs(dx)>55 && Math.abs(dx)>Math.abs(dy)*1.4 && dt<600){
      if(rec) return;
      const i=MODES.findIndex(m=>m.id===mode), n=i+(dx<0?1:-1);
      if(n>=0 && n<MODES.length) setMode(MODES[n].id);
      return;
    }
    if(Math.abs(dx)>12 || Math.abs(dy)>12) return;
    if(dialKey!=null){ closeDial(); return; }
    if(!W || rec) return;
    const p=toCanvas(e.clientX, e.clientY);
    if(p.x<0||p.y<0||p.x>W||p.y>H) return;
    const rg=$('#ring'); rg.style.left=e.clientX+'px'; rg.style.top=e.clientY+'px'; rg.classList.remove('go'); void rg.offsetWidth; rg.classList.add('go');
    buzz(6);
    if(mode==='slit'){ S.slit.pos=Math.round((S.slit.orient==='v'? p.x/W : p.y/H)*100)/100; onParam('slit','pos'); renderChips(); }
    else if(mode==='focus' || (mode==='warp' && S.warp.dir==='radial')){ manualPts.push({x:p.x, y:p.y, s:0.15*Math.min(W,H)}); lmDirty=true; delayDirty=true; renderChips(); }
  });
})();

/* Auslöser */
$('#shutter').onclick=()=>{
  if(!W){ $('#start').hidden=false; return; }
  buzz(15); closeDial();
  if(mode==='slit'){ rec? finishSlit() : startSlit(); }
  else if(mode==='focus'){ rec? finishFocus() : startFocus(); }
  else if(mode==='sweep'){ if(!rec) startSweep(); else sweepT0-=1e9; }
  else { const c=newCanvas(W,H); c.getContext('2d').drawImage(view,0,0); storeShot(c, `Zeitversatz · ${S.warp.frames} Frames`); }
};

/* Obere Knöpfe */
$('#gridBtn').classList.toggle('on', S.ui.grid);
$('#gridBtn').onclick=()=>{ S.ui.grid=!S.ui.grid; $('#gridBtn').classList.toggle('on',S.ui.grid); saveSettings(); buzz(8); };
$('#aeBtn').onclick=async()=>{
  const tr=stream?.getVideoTracks()[0];
  if(!tr){ toast('Nur mit Live-Kamera möglich'); return; }
  const caps=tr.getCapabilities? tr.getCapabilities():{}, want=!aeLocked, adv={};
  const pick=n=>{ const c=caps[n]; if(!c) return; if(want && c.includes('manual')) adv[n]='manual'; else if(!want && c.includes('continuous')) adv[n]='continuous'; };
  pick('exposureMode'); pick('whiteBalanceMode'); pick('focusMode');
  if(!Object.keys(adv).length){ toast('Dein Browser erlaubt kein Sperren der Belichtung (geht meist nur in Chrome auf Android)', 3800); return; }
  try{ await tr.applyConstraints({advanced:[adv]}); aeLocked=want; $('#aeBtn').classList.toggle('on',aeLocked); buzz(); toast(aeLocked?'AE/AWB gesperrt':'Automatik an'); }
  catch(e){ toast('Sperren fehlgeschlagen'); }
};
$('#flip').onclick=()=>{ buzz(10); S.ui.facing = S.ui.facing==='user'?'environment':'user'; saveSettings(); startCamera(); };

/* ================= Einstellungs-Sheet ================= */
function control(obj, p, m){
  const row=document.createElement('div');
  if(p.t==='range'){
    row.className='row col';
    row.innerHTML='<div class="hd"><span class="lb"></span><span class="val"></span></div><input type="range">';
    row.querySelector('.lb').textContent=p.l;
    const val=row.querySelector('.val'), inp=row.querySelector('input');
    inp.min=p.min; inp.max=p.max; inp.step=p.step; inp.value=obj[p.k]; val.textContent=valText(p,obj);
    inp.oninput=()=>{ obj[p.k]=parseFloat(inp.value); val.textContent=valText(p,obj); onParam(m,p.k); renderChips(); };
  }else if(p.t==='bool'){
    row.className='row';
    row.innerHTML='<span class="lb"></span><button class="sw" role="switch"></button>';
    row.querySelector('.lb').textContent=p.l;
    const sw=row.querySelector('.sw'); sw.classList.toggle('on',!!obj[p.k]); sw.setAttribute('aria-checked',!!obj[p.k]);
    sw.onclick=()=>{ obj[p.k]=!obj[p.k]; sw.classList.toggle('on',obj[p.k]); sw.setAttribute('aria-checked',obj[p.k]); buzz(8); onParam(m,p.k); renderChips(); };
  }else{
    row.className='row col';
    row.innerHTML='<span class="lb"></span><div class="seg"></div>';
    row.querySelector('.lb').textContent=p.l;
    const seg=row.querySelector('.seg');
    p.o.forEach(([v,l])=>{ const b=document.createElement('button'); b.textContent=l; b.className=obj[p.k]===v?'on':''; b.onclick=()=>{ obj[p.k]=v; seg.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b)); buzz(8); onParam(m,p.k); renderChips(); }; seg.appendChild(b); });
  }
  if(p.help){ const n=document.createElement('p'); n.className='note'; n.textContent=p.help; row.appendChild(n); }
  return row;
}
const UI_SCHEMA=[
  {k:'grid', t:'bool', l:'Raster'},
  {k:'haptic', t:'bool', l:'Vibration'},
  {k:'quality', t:'sel', l:'Rechenauflösung', o:[['std','Standard (720)'],['high','Hoch (1080)']], help:'Hoch = schärfer, aber langsamer und mehr Speicher (Zeitversatz).'}
];
function renderSheet(){
  const b=$('#sheetBody'); b.innerHTML='';
  const h=document.createElement('h2'); h.textContent=MODES.find(x=>x.id===mode).name; b.appendChild(h);
  const hp=document.createElement('p'); hp.className='note'; hp.textContent=HELP[mode]; b.appendChild(hp);
  const h3=document.createElement('h3'); h3.textContent='Parameter'; b.appendChild(h3);
  const g=document.createElement('div'); g.className='grp'; SCHEMA[mode].forEach(p=>g.appendChild(control(S[mode],p,mode))); b.appendChild(g);
  const h4=document.createElement('h3'); h4.textContent='Kamera'; b.appendChild(h4);
  const g2=document.createElement('div'); g2.className='grp'; UI_SCHEMA.forEach(p=>g2.appendChild(control(S.ui,p,'ui'))); b.appendChild(g2);
  const h5=document.createElement('h3'); h5.textContent='Quelle'; b.appendChild(h5);
  const g3=document.createElement('div'); g3.className='grp';
  const mk=(t,fn,cls)=>{ const x=document.createElement('button'); x.className='btn'+(cls?' '+cls:''); x.textContent=t; x.onclick=fn; g3.appendChild(x); };
  mk('Video importieren …', ()=>{ closeSheet(); $('#file').click(); });
  if(source!=='cam') mk('Zurück zur Live-Kamera', ()=>{ closeSheet(); startCamera(); });
  mk('Parameter dieses Modus zurücksetzen', ()=>{ S[mode]=JSON.parse(JSON.stringify(DEF[mode])); onParam(mode,''); lmDirty=true; delayDirty=true; renderSheet(); renderChips(); }, 'red');
  b.appendChild(g3);
  const ab=document.createElement('p'); ab.className='note'; ab.style.textAlign='center'; ab.style.marginTop='16px';
  ab.textContent='Lichtlabor · funktioniert offline · Aufnahmen bleiben auf deinem Gerät'; b.appendChild(ab);
}
function openSheet(){ closeDial(); renderSheet(); $('#sheet').classList.add('on'); $('#scrim').classList.add('on'); buzz(8); }
function closeSheet(){ $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); }
$('#setBtn').onclick=openSheet;
$('#scrim').onclick=closeSheet;
(()=>{ let y0=null; const sh=$('#sheet');
  sh.addEventListener('touchstart',e=>{ if(sh.scrollTop<=0) y0=e.touches[0].clientY; else y0=null; },{passive:true});
  sh.addEventListener('touchend',e=>{ if(y0!=null && e.changedTouches[0].clientY-y0>70) closeSheet(); y0=null; });
})();

/* ================= Start ================= */
$('#goCam').onclick=()=>startCamera();
$('#goVid').onclick=()=>$('#file').click();
$('#file').onchange=e=>{ const f=e.target.files[0]; if(f) startVideo(f); e.target.value=''; };

renderModes(); renderChips(); updatePill();
if(mode==='focus') loadFace();
(async()=>{
  try{
    const p=await navigator.permissions?.query({name:'camera'});
    if(p && p.state==='granted'){ startCamera(); return; }
  }catch(e){}
})();

if('serviceWorker' in navigator){ window.addEventListener('load', ()=>navigator.serviceWorker.register('sw.js').catch(()=>{})); }
})();
