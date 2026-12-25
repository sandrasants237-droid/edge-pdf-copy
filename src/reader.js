import * as pdf from './lib/build/pdf.mjs';
import {selectedText} from './layout.js';
import {installPicker} from './picker.js';
const {PDFViewer,EventBus} = await import('./lib/web/pdf_viewer.mjs');
const $ = s => document.querySelector(s);
const eventBus = new EventBus();
const viewer = new PDFViewer({
  container:$('#container'), eventBus, annotationMode:pdf.AnnotationMode.DISABLE,
  enableSelectionRendering:false
});
pdf.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/build/pdf.worker.mjs');
let task, timer;
function tip(text) {
  const box = $('output');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(()=>box.hidden=true,2100);
}
eventBus.on('pagesinit',()=>viewer.currentScaleValue='auto');
eventBus.on('pagechanging',e=>$('#page').value=e.pageNumber);
eventBus.on('scalechanging',e=>$('#scale').textContent=Math.round(e.scale*100)+'%');
$('#page').onchange=e=>{
  if (!viewer.pagesCount) return;
  viewer.currentPageNumber=Math.min(viewer.pagesCount,Math.max(1,Math.round(+e.target.value)));
  e.target.value=viewer.currentPageNumber;
};
$('#scale').onclick=()=>viewer.currentScaleValue='page-width';
$('#plus').onclick=()=>viewer.increaseScale();
$('#minus').onclick=()=>viewer.decreaseScale();

const picker=installPicker(viewer,$('#pick'),tip);
function copyValue() {
  const strip=$('#strip').checked;
  const clean=$('#margins').checked;
  const picked=picker.value($('#mode').selectedIndex,strip,clean);
  if (picked!=='') return picked;
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return '';
  const mode = $('#mode').selectedIndex;
  return mode===2 ? selection.toString() : selectedText(selection.getRangeAt(0),mode===0,strip,clean,viewer);
}
document.addEventListener('copy',e=>{
  if (e.target.closest('input:not([type=checkbox]),select')) return;
  const value = copyValue();
  if (value===null) return e.preventDefault();
  if (!value) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  e.clipboardData.setData('text/plain',value);
  tip('已复制 '+value.split('\n').length+' 行');
},true);
$('#copy').onmousedown=e=>e.preventDefault();
$('#copy').onclick=async()=>{
  const value=copyValue();
  if (value===null) return;
  if (!value) return tip('请先选中 PDF 文字');
  try {
    await navigator.clipboard.writeText(value);
    tip('已复制 '+value.split('\n').length+' 行');
  } catch { tip('请用 Ctrl+C 复制'); }
};

function message(text) {
  $('#welcome').hidden=false;
  $('#message').textContent=text;
  $('#access').hidden=true;
}
async function load(source) {
  picker.clear();
  message('正在打开 PDF…');
  viewer.setDocument(null);
  task?.destroy();
  const current = task = pdf.getDocument({
    ...(typeof source==='string'?{url:source}:{data:await source.arrayBuffer()}),
    cMapUrl:chrome.runtime.getURL('lib/cmaps/'), cMapPacked:true,
    standardFontDataUrl:chrome.runtime.getURL('lib/standard_fonts/'),
    wasmUrl:chrome.runtime.getURL('lib/wasm/'),iccUrl:chrome.runtime.getURL('lib/iccs/'),
    isEvalSupported:false
  });
  current.onPassword=update=>{
    const password=prompt('请输入 PDF 密码');
    if (password===null) { current.destroy(); message('已取消打开'); }
    else update(password);
  };
  try {
    const doc = await current.promise;
    if (current!==task) return;
    $('#welcome').hidden=true;
    $('#count').textContent='/ '+doc.numPages;
    $('#page').max=doc.numPages;
    $('#page').value=1;
    viewer.setDocument(doc);
    $('#container').focus();
  } catch (error) {
    if (current!==task) return;
    console.warn(error.name);
    message('无法读取 PDF，请选择已下载的 PDF 文件');
  }
}
$('#browse').onclick=$('#open').onclick=()=>$('#file').click();
function local(file) {
  if (!file) return;
  history.replaceState(null,'',location.pathname);
  document.title=file.name+' · 原行 PDF';
  load(file).catch(()=>message('无法打开文件'));
}
$('#file').onchange=e=>{local(e.target.files[0]);e.target.value='';};
document.ondragover=e=>e.preventDefault();
document.ondrop=e=>{e.preventDefault();local(e.dataTransfer.files[0]);};

if (location.hash) {
  const url = new URL(decodeURIComponent(location.hash.slice(1)));
  if (['http:','https:','file:'].includes(url.protocol)) {
    const page = Number(new URLSearchParams(url.hash.slice(1)).get('page'));
    if (Number.isInteger(page) && page>1) eventBus.on('pagesinit',()=>viewer.currentPageNumber=page,{once:true});
    url.hash='';
    const file = url.protocol==='file:';
    const origins=[file?'file:///*':url.protocol+'//'+url.hostname+'/*'];
    if (file ? await chrome.extension.isAllowedFileSchemeAccess() : await chrome.permissions.contains({origins})) await load(url.href);
    else if (file) message('请选择此文件，或在扩展详情中允许访问文件网址后重新打开');
    else {
      message('打开来自 '+url.hostname+' 的 PDF');
      $('#access').hidden=false;
      $('#access').textContent='授权此网站并打开';
      $('#access').onclick=async()=>{
        if (await chrome.permissions.request({origins})) await load(url.href);
        else message('未授权，请选择本地文件');
      };
    }
  }
}
