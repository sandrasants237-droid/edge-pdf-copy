import {layout,codeGutter,marginBoxes,pageFurniture} from './layout.js';
import {TextLayer} from './lib/build/pdf.mjs';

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
      list.push({box,x,y:box.y,w,h:box.h,text,cx:x+w/2,cy:box.y-box.h*.34,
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

function wordAt(chars,point) {
  const hit=chars.find(c=>Math.abs(c.cy-point.y)<c.h*.6 && Math.abs(c.cx-point.x)<=c.w/2);
  if (!hit) return [];
  const word=c=>/[\p{L}\p{N}_]/u.test(c.text);
  if (!word(hit)) return [hit];
  const row=chars.filter(c=>Math.abs(c.y-hit.y)<hit.h*.35).sort((a,b)=>a.x-b.x);
  let l=row.indexOf(hit),r=l;
  while (l && word(row[l-1]) && row[l].x-row[l-1].x-row[l-1].w<hit.h*.2) l--;
  while (r+1<row.length && word(row[r+1]) && row[r+1].x-row[r].x-row[r].w<hit.h*.2) r++;
  return row.slice(l,r+1);
}

// Store endpoints in page coordinates so Shift can move either way after scrolling.
function bounds(page,range) {
  let {a,b}=range;
  if (a.index>b.index) [a,b]=[b,a];
  if (page.index<a.index || page.index>b.index) return null;
  return [
    page.index===a.index ? a : {x:a.x*page.w/a.w,y:-1},
    page.index===b.index ? b : {x:b.x*page.w/b.w,y:page.h+1}
  ];
}

function fragments(page,ranges) {
  const groups=[];
  for (const range of ranges) {
    const ends=bounds(page,range);
    if (!ends) continue;
    const [a,b]=ends;
    const click=Math.hypot(a.x-b.x,a.y-b.y)<1;
    const chars=click ? (range.word ? wordAt(page.chars,a) : []) : select(page.chars,a,b,range.rect);
    if (!chars.length) continue;
    // Combine intersecting ranges by glyph identity, not by repeated text.
    const group=new Set(chars);
    for (let i=groups.length-1;i>=0;i--) {
      if (!chars.some(c=>groups[i].has(c))) continue;
      groups[i].forEach(c=>group.add(c));
      groups.splice(i,1);
    }
    groups.push(group);
  }
  const order=(a,b)=>Math.abs(a.y-b.y)<a.h*.4 ? a.x-b.x : a.y-b.y;
  return groups.map(g=>[...g].sort(order)).sort((a,b)=>order(a[0],b[0]));
}

export function installPicker(viewer,mode,tip) {
  const root=viewer.container;
  const pages=new Map();
  const ranges=[];
  let drag,frame,generation=0,pending=false;
  function stop() {
    cancelAnimationFrame(frame);
    frame=null;
    drag=null;
  }
  function clear() {
    stop();
    generation++;
    pending=false;
    ranges.length=0;
    for (const page of pages.values()) page.overlay?.remove();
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
    const layer=e.target.closest('.page')?.querySelector('.textLayer');
    if (!e.ctrlKey && !e.shiftKey) clear();
    if (!layer) return;
    e.preventDefault();
    getSelection().removeAllRanges();
    root.focus({preventScroll:true});
    root.setPointerCapture(e.pointerId);
    const point=pageFor(layer).point(e);
    const extend=e.shiftKey && ranges.length;
    const range=extend ? ranges.at(-1) : {a:point,rect:mode.selectedIndex===1 || e.altKey};
    if (!extend) ranges.push(range);
    range.b=point;
    range.word=e.ctrlKey && !extend;
    generation++;
    pending=false;
    drag={id:e.pointerId,range};
    repaint();
  },true);
  function pageFor(layer) {
    const index=Number(layer.closest('.page').dataset.pageNumber)-1;
    const cached=pages.get(index);
    if (cached?.layer===layer) return cached;
    cached?.overlay?.remove();
    const {pageWidth:w,pageHeight:h}=viewer.getPageView(index).viewport.rawDims;
    const overlay=document.createElement('div');
    overlay.className='pickOverlay';
    layer.parentElement.append(overlay);
    const point=event=>{
      const r=layer.getBoundingClientRect();
      return {index,w,x:(event.clientX-r.left)*w/r.width,y:(event.clientY-r.top)*h/r.height};
    };
    const page={index,layer,overlay,w,h,point,chars:glyphs(layer),margin:marginBoxes(layer,h)};
    pages.set(index,page);
    return page;
  }
  function draw(e) {
    if (!drag || drag.id!==e.pointerId) return;
    let nearest=Infinity;
    for (const end of root.querySelectorAll('.textLayer .endOfContent')) {
      const layer=end.parentElement;
      const r=layer.getBoundingClientRect();
      const distance=Math.max(0,r.top-e.clientY,e.clientY-r.bottom);
      if (!r.width || distance>=nearest) continue;
      nearest=distance;
      drag.range.b=pageFor(layer).point(e);
    }
    repaint(e.type==='pointermove');
  }
  function repaint(moving=false) {
    for (const end of root.querySelectorAll('.textLayer .endOfContent')) {
      const layer=end.parentElement;
      const index=Number(layer.closest('.page').dataset.pageNumber)-1;
      if (!pages.has(index) && !ranges.some(r=>index>=Math.min(r.a.index,r.b.index) && index<=Math.max(r.a.index,r.b.index))) continue;
      paint(pageFor(layer),moving);
    }
  }
  function paint(page,moving) {
    const {w,h,overlay}=page;
    overlay.replaceChildren();
    const parts=fragments(page,ranges).flat();
    function mark(x,y,width,height,cls='') {
      const node=document.createElement('i');
      node.className=cls;
      Object.assign(node.style,{left:x/w*100+'%',top:y/h*100+'%',width:width/w*100+'%',height:height/h*100+'%'});
      overlay.append(node);
    }
    const active=ranges.at(-1);
    const ends=bounds(page,active);
    if (ends) {
      const [a,b]=ends;
      if (active.rect && moving) mark(Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(a.x-b.x),Math.abs(a.y-b.y),'outline');
      if (!active.word && Math.hypot(a.x-b.x,a.y-b.y)<1) mark(a.x,a.y-6,1.3,12,'anchor');
    }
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
  viewer.eventBus.on('textlayerrendered',()=>{
    if (drag?.event) refresh();
    else if (ranges.length) repaint();
  });
  // A page-number jump can skip pages that PDF.js never rendered.
  async function fillGaps(version) {
    const missing=new Set();
    for (const {a,b} of ranges) {
      for (let i=Math.min(a.index,b.index)+1;i<Math.max(a.index,b.index);i++) {
        if (!pages.has(i)) missing.add(i);
      }
    }
    if (!missing.size) return;
    pending=true;
    try {
      for (const index of missing) {
        const pdfPage=await viewer.pdfDocument.getPage(index+1);
        if (version!==generation) return;
        const viewport=pdfPage.getViewport({scale:1});
        const container=document.createElement('div');
        const text=new TextLayer({container,viewport,textContentSource:pdfPage.streamTextContent()});
        await text.render();
        if (version!==generation) return;
        const {pageWidth:w,pageHeight:h}=viewport.rawDims;
        if (!pages.has(index)) pages.set(index,{index,w,h,chars:glyphs(container),margin:marginBoxes(container,h)});
      }
      pending=false;
      tip('跨页选区已就绪');
    } catch {
      if (version===generation) {
        clear();
        tip('中间页读取失败，请分段选择');
      }
    }
  }
  root.addEventListener('pointerup',e=>{
    if (drag?.id!==e.pointerId) return;
    draw(e);
    stop();
    fillGaps(generation);
  });
  root.addEventListener('pointercancel',clear);
  root.addEventListener('lostpointercapture',e=>{if (drag?.id===e.pointerId) clear();});
  window.addEventListener('blur',()=>{if (drag) clear();});
  return {clear,value:(modeIndex,strip,clean)=>{
    if (pending) {
      tip('正在读取中间页，请稍后再复制');
      return null;
    }
    const selected=[...pages.values()].sort((a,b)=>a.index-b.index)
      .map(page=>({page,groups:fragments(page,ranges)})).filter(entry=>entry.groups.length);
    const omit=pageFurniture(clean ? selected.map(entry=>entry.page) : []);
    return selected.flatMap(entry=>entry.groups)
      .map(parts=>parts.filter(p=>!omit.has(p.box)))
      .filter(parts=>parts.length)
      .map(parts=>modeIndex===2 ? parts.filter(p=>!strip || !p.lineNumber).map(p=>p.text).join('') : layout(parts,modeIndex===0,strip))
      .filter(Boolean)
      .join('\n');
  }};
}
