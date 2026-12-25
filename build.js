import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
mkdirSync('EdgePDF', {recursive:true});
cpSync('src','EdgePDF',{recursive:true});
for (const file of ['build/pdf.mjs','build/pdf.worker.mjs','web/pdf_viewer.mjs','web/pdf_viewer.css','web/images','cmaps','standard_fonts','wasm','iccs','LICENSE']) {
  cpSync('node_modules/pdfjs-dist/'+file,'EdgePDF/lib/'+file,{recursive:true});
}
// Retain PDF point measurements before the browser substitutes and rounds fonts.
const dest='EdgePDF/lib/build/pdf.mjs';
const lib=readFileSync(dest,'utf8');
const anchor='textDiv.textContent = geom.str;';
if (lib.split(anchor).length!==2) throw Error('Review PDF.js TextLayer integration');
writeFileSync(dest,lib.replace(anchor,anchor+`
    // Modified by Edge PDF Copy: keep source geometry for clipboard layout.
    textDiv.pdfBox = {x:tx[4], y:tx[5], w:geom.width, h:fontHeight, angle};`));
