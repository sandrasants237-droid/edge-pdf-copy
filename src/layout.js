function median(values) {
  const a = values.sort((a,b)=>a-b);
  return a[Math.floor(a.length/2)];
}

function groupRows(parts) {
  const rows = [];
  for (const p of parts.sort((a,b)=>a.y-b.y)) {
    let row = rows.at(-1);
    if (!row || p.y-row.y > Math.min(row.h,p.h)*0.46) {
      row = {y:p.y,h:p.h,items:[]};
      rows.push(row);
    }
    row.items.push(p);
  }
  return rows;
}

// Inspect the full page, including adjacent lines outside a partial selection.
const gutters=new WeakMap();
export function codeGutter(layer) {
  if (gutters.has(layer)) return gutters.get(layer);
  const spans=[];
  for (const node of layer.querySelectorAll('span')) {
    const text=node.textContent.trim();
    if (node.pdfBox?.h && text) spans.push({...node.pdfBox,text,node});
  }
  const result=new Map();
  let run=[];
  function finish() {
    if (run.length>=2 && run.some(r=>/[=(){};]|<-|^#/.test(r.body))) {
      const base=run.reduce((x,r)=>Math.min(x,r.bodyX),Infinity);
      for (const r of run) result.set(r.node,base);
    }
    run=[];
  }
  for (const row of groupRows(spans)) {
    const [first,...rest]=row.items.sort((a,b)=>a.x-b.x);
    const right=first.x+first.w;
    if (!/^\d{1,6}$/.test(first.text) || (rest.length && rest[0].x-right<first.h*.65)) {
      finish();
      continue;
    }
    const prev=run.at(-1);
    if (prev && (+first.text!==prev.n+1 || first.y-prev.y>first.h*2.6 ||
        Math.min(Math.abs(first.x-prev.x),Math.abs(right-prev.right))>first.h*.35)) finish();
    run.push({...first,right,n:+first.text,bodyX:rest[0]?.x ?? Infinity,body:rest.map(p=>p.text).join('')});
  }
  finish();
  gutters.set(layer,result);
  return result;
}

// Use PDF points, independently of the zoom and Windows font substitutions.
export function layout(parts, indent=true, strip=false) {
  const rows=groupRows(parts);
  if (strip) parts=parts.filter(p=>!p.lineNumber);
  if (!parts.length) return '';
  const height = median(rows.map(r=>r.h));
  const widths = parts.filter(p=>/^[ -~]+$/.test(p.text) && p.text.trim())
    .map(p=>p.w/p.text.length).filter(w=>w>height*.18 && w<height);
  const cell = median(widths) || height*.55;
  const gaps = rows.slice(1).map((r,i)=>r.y-rows[i].y);
  const step = median(gaps.filter(d=>d>height*.75 && d<height*2.1)) || height*1.2;
  const left = parts.reduce((min,p)=>Math.min(min,p.origin ?? p.x),Infinity);
  let result = '';
  for (const [i,row] of rows.entries()) {
    if (i) result += '\n'.repeat(indent ? Math.min(12,Math.max(1,Math.round(gaps[i-1]/step))) : 1);
    const numbered=strip && row.items.find(p=>p.lineNumber);
    const items=(numbered ? row.items.filter(p=>!p.lineNumber) : row.items).sort((a,b)=>a.x-b.x);
    let end = numbered ? numbered.codeLeft : left;
    for (const [j,p] of items.entries()) {
      const spaces = Math.min(512,Math.round((p.x-end)/cell));
      if (spaces>0 && (indent || j) && !p.partialStart) result += ' '.repeat(indent ? spaces : 1);
      result += p.text;
      end = p.x+p.w;
    }
  }
  return result;
}

// Compare full margin lines even when only a fraction of a page was selected.
export function marginBoxes(layer,height) {
  return Array.from(layer.querySelectorAll('span'),node=>({box:node.pdfBox,text:node.textContent.trim()}))
    .filter(({box,text})=>text && box && Math.min(box.y,height-box.y)<height*.09);
}

export function pageFurniture(pages) {
  const omit=new Set(),seen=new Map();
  if (pages.length<2) return omit;
  function compare(page,items,key) {
    const y=items[0].y/page.h;
    const signature=Math.round(y*200)+':'+key;
    const prior=seen.get(signature);
    if (!prior) seen.set(signature,{page,items});
    else if (prior.page!==page) {
      for (const item of prior.items) omit.add(item.box);
      for (const item of items) omit.add(item.box);
    }
  }
  for (const page of pages) {
    const spans=page.margin.map(({box,text})=>({...box,box,text}));
    for (const row of groupRows(spans)) {
      const items=row.items.sort((a,b)=>a.x-b.x);
      const text=items.map(i=>i.text).join('').replace(/\s+/g,'');
      const edge=Math.min(row.y,page.h-row.y)/page.h;
      // Isolated folios only: a numeric token within a code line is not a page number.
      if (/^(?:[-–—]?(\d{1,5})[-–—]?|(?:page|p\.?)?\d+(?:\/|of)\d+|第?\d+页(?:共\d+页)?|page\d+)$/i.test(text)
          && (edge<.055 || !/^\d+$/.test(text))) {
        items.forEach(i=>omit.add(i.box));
        continue;
      }
      const folio=items.at(-1);
      if (edge<.055 && items.length>1 && folio.x>page.w*.75 &&
          /^(?:page\s*)?\d+\s*(?:\/|of)\s*\d+$/i.test(folio.text)) omit.add(folio.box);
      if (text.length>=2 && !/[={};]/.test(text)) compare(page,items,'row:'+text);
      for (const item of items) {
        // A repeated banner can overlap the first code line. Match only its own span.
        if (item.text.length>=8 && !/[=;{}]/.test(item.text.replace(/^https?:\/\/.*/,''))
            && (edge<.04 || item.h<page.h*.011)) {
          compare(page,[item],'span:'+Math.round(item.x/page.w*100)+':'+item.text);
        }
      }
    }
  }
  return omit;
}

export function selectedText(range,indent,strip,clean,viewer) {
  const pages = [];
  const layers=[...document.querySelectorAll('.textLayer')].filter(layer=>range.intersectsNode(layer));
  const omit=pageFurniture(clean && layers.length>1 ? layers.map(layer=>{
    const h=viewer.getPageView(Number(layer.closest('.page').dataset.pageNumber)-1).viewport.rawDims.pageHeight;
    return {h,margin:marginBoxes(layer,h)};
  }) : []);
  for (const layer of layers) {
    const gutter=strip && codeGutter(layer);
    const parts = [];
    const walker = document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node) || !node.data.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(node);
      if (node === range.startContainer) r.setStart(node,range.startOffset);
      if (node === range.endContainer) r.setEnd(node,range.endOffset);
      const box = node.parentElement.pdfBox;
      if (!box?.h || r.collapsed || omit.has(box)) continue;
      if (Math.abs(box.angle)>0.01) return range.toString();
      const unit=box.w/node.length;
      parts.push({text:r.toString(),x:box.x+unit*r.startOffset,y:box.y,origin:box.x,partialStart:r.startOffset>0,
        w:unit*(r.endOffset-r.startOffset),h:box.h,lineNumber:gutter && gutter.has(node.parentElement),
        codeLeft:gutter && gutter.get(node.parentElement)});
    }
    if (parts.length) pages.push(layout(parts,indent,strip));
  }
  return pages.join('\n');
}
