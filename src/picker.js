import {layout,codeGutter} from './layout.js';

// Split mixed Chinese/Latin spans by relative advance, anchored to the PDF width.
function glyphs(layer) {
  const list=[];
  const gutter=codeGutter(layer);
  for (const span of layer.querySelectorAll('span')) {
    const box=span.pdfBox;
    if (!box?.h || !box.w || Math.abs(box.angle)>.01 || !span.textContent.trim()) continue;
    const chars=Array.from(span.textContent);
    const widths=chars.map(c=>/[^\x00-\xff]/.test(c)?1:.56);
    const unit=box.w/widths.reduce((sum,v)=>sum+v,0);
    let x=box.x;
    chars.forEach((text,i)=>{
      const w=unit*widths[i];
      list.push({x,y:box.y,w,h:box.h,text,cx:x+w/2,cy:box.y-box.h*.34,
        lineNumber:gutter.has(span),codeLeft:gutter.get(span)});
      x+=w;
    });
  }
  return list;
}

function select(chars,a,b,rect) {
  const left=Math.min(a.x,b.x), right=Math.max(a.x,b.x);
  if (!rect && (a.y>b.y)) [a,b]=[b,a];
  return chars.filter(c=>{
    if (rect) return c.cx>=left && c.cx<=right && c.cy>=Math.min(a.y,b.y) && c.cy<=Math.max(a.y,b.y);
    const first=Math.abs(c.cy-a.y)<c.h*.65;
    const last=Math.abs(c.cy-b.y)<c.h*.65;
    if (first && last) return c.cx>=left && c.cx<=right;
    if (first) return c.cx>=a.x;
    if (last) return c.cx<=b.x;
    return c.cy>a.y && c.cy<b.y;
  });
}

export function installPicker(viewer,mode) {
  const root=viewer.container;
  const pages=new Map();
  let drag,frame;
  function stop() {
    cancelAnimationFrame(frame);
    frame=null;
    drag=null;
  }
  function clear() {
    stop();
    for (const page of pages.values()) page.overlay.remove();
    pages.clear();
  }
  function sync() {
    clear();
    getSelection().removeAllRanges();
    root.classList.toggle('visual',mode.selectedIndex!==2);
    root.classList.toggle('rect',mode.selectedIndex===1);
  }
  mode.onchange=sync;
  sync();
  document.addEventListener('keydown',e=>{if(e.key==='Escape') clear();});
  viewer.eventBus.on('scalechanging',clear);
  root.addEventListener('pointerdown',e=>{
    if (e.button!==0 || mode.selectedIndex===2 || !e.isPrimary) return;
    clear();
    const layer=e.target.closest('.page')?.querySelector('.textLayer');
    if (!layer) return;
    const start=pageFor(layer);
    e.preventDefault();
    getSelection().removeAllRanges();
    root.focus({preventScroll:true});
    root.setPointerCapture(e.pointerId);
    const a=start.point(e);
    drag={id:e.pointerId,start,a,rect:mode.selectedIndex===1 || e.altKey};
  },true);
  function pageFor(layer) {
    const index=Number(layer.closest('.page').dataset.pageNumber)-1;
    const cached=pages.get(index);
    if (cached?.layer===layer) return cached;
    const {pageWidth:w,pageHeight:h}=viewer.getPageView(index).viewport.rawDims;
    const overlay=document.createElement('div');
    overlay.className='pickOverlay';
    layer.parentElement.append(overlay);
    const point=event=>{
      const r=layer.getBoundingClientRect();
      return {x:(event.clientX-r.left)*w/r.width,y:(event.clientY-r.top)*h/r.height};
    };
    const page={index,layer,overlay,w,h,point,chars:glyphs(layer),parts:[],div:layer.closest('.page')};
    pages.set(index,page);
    return page;
  }
  function draw(e) {
    if (!drag || drag.id!==e.pointerId) return;
    const {start,a,rect}=drag;
    // Pages may finish rendering while the pointer stays still at the edge.
    for (const end of root.querySelectorAll('.textLayer .endOfContent')) {
      const layer=end.parentElement;
      const r=layer.getBoundingClientRect();
      const index=Number(layer.closest('.page').dataset.pageNumber)-1;
      if (r.width && (index===start.index || (index>start.index ? r.top<=e.clientY : r.bottom>=e.clientY))) pageFor(layer);
    }
    for (const page of pages.values()) {
      if (!page.layer.isConnected) {
        const r=page.div.getBoundingClientRect();
        if ((page.index>start.index && r.top>e.clientY) || (page.index<start.index && r.bottom<e.clientY)) page.parts=[];
        continue;
      }
      const b=page.point(e);
      const from=page.index===start.index ? a : {
        x:a.x*page.w/start.w,y:page.index>start.index ? -1 : page.h+1
      };
      if ((page.index>start.index && b.y<0) || (page.index<start.index && b.y>page.h)) {
        page.parts=[];
        page.overlay.replaceChildren();
        continue;
      }
      paint(page,from,b,rect,e.type==='pointermove');
    }
  }
  function paint(page,a,b,rect,moving) {
    const {w,h,chars,overlay}=page;
    overlay.replaceChildren();
    const parts=page.parts=Math.hypot(a.x-b.x,a.y-b.y)<1 ? [] : select(chars,a,b,rect);
    function mark(x,y,width,height,cls='') {
      const node=document.createElement('i');
      node.className=cls;
      Object.assign(node.style,{left:x/w*100+'%',top:y/h*100+'%',width:width/w*100+'%',height:height/h*100+'%'});
      overlay.append(node);
    }
    if (rect && moving) mark(Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(a.x-b.x),Math.abs(a.y-b.y),'outline');
    // Merge adjacent glyphs so the highlight follows each visible line, not DOM order.
    let run;
    const flush=()=>{if(run) mark(run.x,run.y-run.h,run.end-run.x,run.h*1.34);};
    for (const c of parts.slice().sort((u,v)=>u.y-v.y || u.x-v.x)) {
      if (!run || Math.abs(c.y-run.y)>c.h*.15 || c.x-run.end>c.h*.85 || c.x<run.x) {
        flush();
        run={x:c.x,y:c.y,h:c.h,end:c.x+c.w};
      } else run.end=Math.max(run.end,c.x+c.w);
    }
    flush();
  }
  function tick(now) {
    frame=null;
    if (!drag?.event) return;
    const {top,bottom}=root.getBoundingClientRect();
    const y=drag.event.clientY;
    const speed=Math.max(-1,Math.min(1,y<top+48 ? (y-top-48)/48 : Math.max(0,(y-bottom+48)/48)));
    const dt=Math.min(40,now-drag.time);
    drag.time=now;
    if (!speed) return;
    const before=root.scrollTop;
    root.scrollTop+=Math.sign(speed)*Math.max(1,dt*.85*speed*speed);
    if (root.scrollTop!==before) frame=requestAnimationFrame(tick);
  }
  root.addEventListener('pointermove',e=>{
    if (drag?.id!==e.pointerId) return;
    drag.event=e;
    draw(e);
    if (frame==null) {
      drag.time=performance.now();
      frame=requestAnimationFrame(tick);
    }
  });
  function refresh() { if (drag?.event) draw(drag.event); }
  root.addEventListener('scroll',refresh);
  viewer.eventBus.on('textlayerrendered',refresh);
  root.addEventListener('pointerup',e=>{
    if (drag?.id!==e.pointerId) return;
    draw(e);
    stop();
  });
  root.addEventListener('pointercancel',clear);
  root.addEventListener('lostpointercapture',e=>{if (drag?.id===e.pointerId) clear();});
  window.addEventListener('blur',()=>{if (drag) clear();});
  return {clear,value:(modeIndex,strip)=>{
    return [...pages.values()].sort((a,b)=>a.index-b.index)
      .filter(page=>page.parts.length)
      .map(({parts})=>modeIndex===2 ? parts.filter(p=>!strip || !p.lineNumber).map(p=>p.text).join('') : layout(parts.slice(),modeIndex===0,strip))
      .join('\n');
  }};
}
