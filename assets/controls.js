'use strict';
const one=(s,p=document)=>p.querySelector(s), all=(s,p=document)=>Array.from(p.querySelectorAll(s));
const theme=one('.theme'), doc=document.documentElement;
function setTheme(dark){
  doc.classList.toggle('night',dark);
  theme.setAttribute('aria-pressed',String(dark));
}
try{setTheme(localStorage.getItem('mattgrabar-colors')==='night')}catch{}
theme.onclick=()=>{setTheme(!doc.classList.contains('night'));try{localStorage.setItem('mattgrabar-colors',doc.classList.contains('night')?'night':'day')}catch{}};
const dialog=one('dialog'),zoom=one('#zoom'),closeBtn=one('#close'),reduced=matchMedia('(prefers-reduced-motion:reduce)');
let active=null,origin=null,closing=0;
function switchShot(group,k,focus=false){
  const g=all('.frame',group),bs=all('.shotnav button',group);
  k=(k+g.length)%g.length;
  const key=group.dataset.gallery;
  for (const parent of all('[data-gallery="'+key+'"]')){
    parent.dataset.index=String(k);
    all('.frame',parent).forEach((el,i)=>{el.classList.toggle('on',i===k);el.setAttribute('aria-hidden',String(i!==k))});
    all('.shotnav button',parent).forEach((el,i)=>el.setAttribute('aria-pressed',String(i===k)));
    const name=one('.photo',parent);
    if(name.tagName==='BUTTON') name.setAttribute('aria-label','Увеличить кадр. '+g[k].alt);
    else name.setAttribute('aria-label',g[k].alt);
  }
  if(focus)bs[k].focus({preventScroll:true});
}
function closeLarge(){
  if(!dialog.open||closing)return;
  const finish=()=>{
    clearTimeout(closing);closing=0;dialog.close();zoom.replaceChildren();active=null;
    origin?.focus({preventScroll:true});origin=null;
  };
  dialog.classList.remove('shown');
  if(reduced.matches)return finish();
  const delay=parseFloat(getComputedStyle(doc).getPropertyValue('--dur-base'));
  closing=setTimeout(finish,delay+12);
}
function showLarge(fig,el){
  clearTimeout(closing);closing=0;origin=el;
  one('#light-title').textContent=one('h3',fig.parentNode).textContent;
  zoom.className=fig.className;zoom.dataset.gallery=fig.dataset.gallery;
  zoom.dataset.index=fig.dataset.index;
  const hero=document.createElement('div');hero.className='photo';hero.setAttribute('role','group');
  for (const frame of all('.frame',fig))hero.append(frame.cloneNode());
  zoom.replaceChildren(hero,one('.shotnav',fig).cloneNode(true));active=zoom;
  bindGallery(zoom);
  const point=el.getBoundingClientRect();
  if(!dialog.open)dialog.showModal();
  const rect=dialog.getBoundingClientRect();
  dialog.style.setProperty('--ox',point.x+point.width/2-rect.left+'px');
  dialog.style.setProperty('--oy',point.y+point.height/2-rect.top+'px');
  dialog.classList.add('shown');
  closeBtn.focus({preventScroll:true});
}
function bindGallery(fig){
  const photo=one('.photo',fig), controls=all('.shotnav button',fig);
  controls.forEach((el,k)=>el.onclick=()=>switchShot(fig,k));
  let start,handled=false;
  photo.onpointerdown=e=>{if(!e.isPrimary)return;start=[e.clientX,e.clientY];handled=false;photo.setPointerCapture(e.pointerId)};
  photo.onpointercancel=()=>{start=null};
  photo.onpointerup=e=>{
    if(!start||!e.isPrimary)return;
    const dx=e.clientX-start[0],dy=e.clientY-start[1];start=null;
    if(Math.abs(dx)>34&&Math.abs(dx)>Math.abs(dy)*1.2){
      switchShot(fig,Number(fig.dataset.index)+(dx<0?1:-1));handled=true;
    }
  };
  if(fig!==zoom){
    photo.onclick=e=>{if(!handled||!e.detail)showLarge(fig,photo);handled=false};
    const more=one('.more',fig.parentNode);
    if(more)more.onclick=()=>showLarge(fig,more);
  }
  switchShot(fig,+fig.dataset.index);
}
all('figure').forEach(bindGallery);
document.addEventListener('keydown',e=>{
  if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
  const group=active||e.target.closest('[data-gallery]');
  if(!group)return;
  if(closing){clearTimeout(closing);closing=0;dialog.classList.add('shown')}
  e.preventDefault();switchShot(group,Number(group.dataset.index)+(e.key==='ArrowRight'?1:-1),!!e.target.closest('.shotnav'));
});
dialog.addEventListener('cancel',e=>{e.preventDefault();closeLarge()});
dialog.addEventListener('click',e=>{
  if(e.target!==dialog)return;
  const r=dialog.getBoundingClientRect();
  if(e.clientX<r.x||e.clientX>r.right||e.clientY<r.y||e.clientY>r.bottom)closeLarge()
});
closeBtn.onclick=closeLarge;
const view=one('.view'),v=one('canvas',view),poster=one('img',view),hint=one('#note');
let painter=null,failure=false,loading=false,angle=0,drag=null,frame=0;
const clamp=x=>Math.max(-30,Math.min(30,x));
function noWebgl(){
  failure=true;painter=null;v.hidden=true;poster.hidden=false;
  view.setAttribute('aria-disabled','true');view.tabIndex=-1;
  one('span',hint).textContent='моя комната';
}
async function prepRoom(){
  if(loading||failure||painter)return;
  loading=true;
  const w=Math.min(1080,Math.round(view.clientWidth*Math.max(1.5,devicePixelRatio)));
  v.width=v.height=Math.max(640,w);
  try{
    painter=await renderRoom(v);
    if(failure)return;
    if(angle)painter(angle/30);
    v.hidden=false;poster.hidden=true;
  }catch{noWebgl()}finally{loading=false}
}
function rotate(next){
  angle=clamp(next);
  view.setAttribute('aria-valuenow',String(Math.round(angle)));
  if(!painter){prepRoom();return}
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(painter)painter(angle/30)});
}
v.addEventListener('webglcontextlost',noWebgl);
view.addEventListener('pointerdown',e=>{
  if(failure||!e.isPrimary||e.button!==0)return;
  view.setPointerCapture(e.pointerId);drag={left:e.clientX,from:angle,width:view.clientWidth,id:e.pointerId};
  prepRoom()
});
view.addEventListener('pointermove',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  rotate(drag.from-(e.clientX-drag.left)*90/drag.width);
});
view.addEventListener('lostpointercapture',()=>{drag=null});
view.addEventListener('dblclick',()=>rotate(0));
view.addEventListener('keydown',e=>{
  const values={ArrowLeft:angle-5,ArrowRight:angle+5,Home:-30,End:30,' ':0,Enter:0};
  if(e.key in values){e.preventDefault();rotate(values[e.key])}
});
window.addEventListener('load',()=>{
 if('requestIdleCallback'in window)requestIdleCallback(prepRoom,{timeout:1300});
 else setTimeout(prepRoom,200);
},{once:true});
