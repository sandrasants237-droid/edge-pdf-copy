import { chromium } from 'playwright-core';
import { PDFDocument,StandardFonts,PDFName,PDFHexString,showText,beginText,endText,setFontAndSize,moveText } from 'pdf-lib';
import assert from 'node:assert/strict';
import path from 'node:path';
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const doc=await PDFDocument.create();
const font=await doc.embedFont(StandardFonts.Courier);
const page=doc.addPage([550,700]);
const code=['for i in range(3):','    if i > 0:','        print(i)','','x = 1    + 2'];
code.forEach((s,i)=>{
  if(!s)return;
  const x=50+(s.length-s.trimStart().length)*9;
  const y=610-20*i;
  if(i===4) {
    page.drawText('x = 1',{x,y,font,size:15});
    page.drawText('+ 2',{x:x+81,y,font,size:15});
  } else page.drawText(s.trimStart(),{x,y,font,size:15});
});
const cn=doc.context.obj({Type:'Font',Subtype:'Type0',BaseFont:'STSong-Light',Encoding:'UniGB-UCS2-H',DescendantFonts:[{Type:'Font',Subtype:'CIDFontType0',BaseFont:'STSong-Light',CIDSystemInfo:{Registry:PDFHexString.fromText('Adobe'),Ordering:PDFHexString.fromText('GB1'),Supplement:4}}]});
page.node.setFontDictionary(PDFName.of('CN'),doc.context.register(cn));
const chinese=['中文测试','保留换行'];
chinese.forEach((s,i)=>page.pushOperators(beginText(),setFontAndSize('CN',15),moveText(50,460-i*20),showText(PDFHexString.of(Buffer.from(s,'utf16le').swap16().toString('hex'))),endText()));
const file={name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())};
const dir=path.resolve('EdgePDF');
writeFileSync('sample.pdf',file.buffer);
const ctx=await chromium.launchPersistentContext('',{channel:'msedge',headless:true,args:['--disable-extensions-except='+dir,'--load-extension='+dir,'--headless=new']});
try {
const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:8000});
const origin=new URL(worker.url()).host;
const p=await ctx.newPage();
p.setDefaultTimeout(7000);
p.on('pageerror',e=>console.log(e.message,e.stack?.slice(0,500)));
p.on('console',m=>console.log(m.text().slice(0,200)));
await p.goto('chrome-extension://'+origin+'/reader.html');
console.log('Edge',ctx.browser()?.version());
console.log('file access',await p.evaluate(()=>chrome.extension.isAllowedFileSchemeAccess()));
await p.setInputFiles('#file',file);
await p.waitForSelector('.textLayer .endOfContent',{state:'attached'});
await p.screenshot({path:'preview.png'});
async function check(start,end,expected) {
  await p.evaluate(([start,end])=>{
    const nodes=Array.from(document.querySelectorAll('.textLayer span')).filter(n=>n.textContent.trim());
    const a=nodes.find(n=>n.textContent.startsWith(start));
    const b=nodes.find(n=>n.textContent.endsWith(end));
    const r=document.createRange();
    r.setStart(a.firstChild,0);
    r.setEnd(b.firstChild,b.firstChild.length);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  },[start,end]);
  const text=await p.evaluate(()=>{
    const data=new DataTransfer();
    getSelection().anchorNode.parentNode.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));
    return data.getData('text/plain');
  });
  console.log(JSON.stringify(text));
  assert.equal(text,expected);
}
await check('for','2',code.join('\n'));
await check('中','行',chinese.join('\n'));
await p.click('#plus');
await p.waitForTimeout(900);
await check('for','2',code.join('\n'));
// Inspect the payload of the real shortcut event.
await p.evaluate(()=>{
  DataTransfer.prototype.setData=function(type,value){
    window.copied=value;
  };
});
await p.keyboard.press('Control+c');
assert.equal(await p.evaluate(()=>window.copied),code.join('\n'));
const second=await ctx.newPage();
await second.goto('chrome-extension://'+origin+'/reader.html#'+encodeURIComponent(pathToFileURL(path.resolve('sample.pdf')).href));
await second.locator('.textLayer .endOfContent').waitFor({state:'attached',timeout:7000});
assert.match(await second.locator('.textLayer').innerText(),/中文测试/);
console.log('Ctrl+C and file URL passed');
// Use a generated document for multi-range tests; never depend on local PDFs.
const multi=await PDFDocument.load(file.buffer);
const face=await multi.embedFont(StandardFonts.Courier);
for (let i=2;i<=5;i++) {
  multi.addPage([550,700]).drawText('Page '+i,{x:50,y:610,font:face,size:15});
}
multi.getPages().forEach((sheet,i)=>{
  sheet.drawText('Example Handbook',{x:40,y:680,font:face,size:10});
  sheet.drawText('Example Publisher',{x:40,y:35,font:face,size:10});
  sheet.drawText((i+1)+' / 5',{x:260,y:16,font:face,size:10});
});
await p.bringToFront();
await p.setInputFiles('#file',{...file,buffer:Buffer.from(await multi.save())});
await p.waitForFunction(()=>document.querySelector('#count').textContent==='/ 5');
async function target(n=1) {
  const layer=p.locator('[data-page-number="'+n+'"] .textLayer');
  await layer.locator('.endOfContent').waitFor({state:'attached'});
  const r=await layer.boundingBox();
  return (x,y)=>p.mouse.move(r.x+x*r.width/550,r.y+y*r.height/700);
}
async function copied(expected) {
  await p.evaluate(()=>window.copied=null);
  await p.keyboard.press('Control+c');
  assert.equal(await p.evaluate(()=>window.copied),expected);
}
let move=await target();
async function pick(x,y,key,end) {
  if(key) await p.keyboard.down(key);
  await move(x,y);
  await p.mouse.down();
  if(end) await move(...end);
  await p.mouse.up();
  if(key) await p.keyboard.up(key);
}
assert.ok(await p.isChecked('#margins'));
await pick(30,17,null,[200,17]);
await copied('Example Handbook');
await pick(48,85);
await pick(165,165,'Shift');
await copied(code.join('\n'));
await pick(180,105,'Shift');
await copied(code.slice(0,2).join('\n'));
await pick(165,165,null,[48,165]);
await pick(48,85,'Control',[220,85]);
await copied(code[0]+'\n'+code[4]);
await pick(95,85,'Control',[220,85]);
await copied(code[0]+'\n'+code[4]);
await pick(130,125,'Control');
await copied(code[0]+'\nprint\n'+code[4]);
await p.keyboard.press('Escape');
assert.equal(await p.locator('.pickOverlay i').count(),0);
await p.selectOption('#pick',{index:1});
await pick(220,112);
await pick(48,78,'Shift');
await copied(code.slice(0,2).join('\n'));
await pick(48,155,'Control',[175,175]);
await copied([...code.slice(0,2),code[4]].join('\n'));
await p.selectOption('#pick',{index:0});
await pick(48,255);
await p.fill('#page','5');
await p.press('#page','Enter');
move=await target(5);
await pick(160,85,'Shift');
await p.waitForTimeout(350);
await copied('保留换行\nPage 2\nPage 3\nPage 4\nPage 5');
await p.uncheck('#margins');
await p.keyboard.press('Control+c');
const raw=await p.evaluate(()=>window.copied);
assert.ok(raw.includes('Example Publisher') && raw.includes('Example Handbook') && raw.includes('1 / 5'));
console.log('Single-page header preserved, cross-page headers, footers and folios filtered, opt-out passed');
console.log('Shift, Ctrl, overlap, rectangle, Escape and jump across five pages passed');
} finally {await ctx.close()}
