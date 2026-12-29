import {getDocument, GlobalWorkerOptions} from './pdf.min.mjs';

GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).href;
const pdfUrl = new URL('../necerjazan.pdf', import.meta.url);
pdfUrl.searchParams.set('v', Date.now().toString());
const file = pdfUrl.href;
document.querySelector('.pdf-download').href = file;
const el = id => document.getElementById(id);
const scroll = el('pdf-scroll'), pages = el('pdf-pages'), loading = el('pdf-loading');
const pageInput = el('pdf-page'), total = el('pdf-total'), prev = el('pdf-prev'), next = el('pdf-next');
const zoomOut = el('pdf-zoom-out'), zoomFit = el('pdf-zoom-fit'), zoomIn = el('pdf-zoom-in');
const searchBox = el('pdf-search'), searchForm = el('pdf-search-form'), searchButton = el('pdf-find');
const resultPrev = el('pdf-search-prev'), resultNext = el('pdf-search-next'), resultStatus = el('pdf-search-status');
let doc, sheets = [], observer, current = 1, zoom = 1, fitWidth = 0, generation = 0;
let activeQuery = '', matchingPages = [], resultIndex = -1, searchRun = 0, searching = false, didSearch = false;
let textCache = new Map(), frame = 0;

const en = () => document.documentElement.lang === 'en';
const normalize = s => s.normalize('NFC').toLocaleLowerCase().replace(/\s+/g,' ').trim();
const getText = number => {
  if (!textCache.has(number)) textCache.set(number, doc.getPage(number).then(p => p.getTextContent()));
  return textCache.get(number);
};
function showStatus() {
  searchBox.placeholder = en() ? 'Search dictionary' : 'Поиск по словарю';
  resultPrev.hidden = resultNext.hidden = matchingPages.length < 2;
  resultStatus.textContent = searching ? (en()?'Searching…':'Поиск…') :
    !didSearch ? '' : matchingPages.length ? `${resultIndex+1} / ${matchingPages.length}` :
    (en()?'Not found':'Не найдено');
}
new MutationObserver(showStatus).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
showStatus();

function setCurrent(number) {
  current = Math.max(1,Math.min(doc.numPages,number));
  if (document.activeElement !== pageInput) pageInput.value = current;
  prev.disabled = current === 1;
  next.disabled = current === doc.numPages;
  // Retain the nearby pages only, so browsing the full PDF does not
  // accumulate all high-resolution canvases in memory on mobile.
  for(const item of sheets) if(item.rendered && !item.rendering && Math.abs(item.number-current)>2){
    item.node.replaceChildren();item.rendered=false;item.markLayer=null;item.viewport=null;
  }
}
function goTo(number) {
  const n = Math.max(1,Math.min(doc.numPages,Math.trunc(number)||1));
  pageInput.value = n;
  const item = sheets[n-1];
  scroll.scrollTop += item.node.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12;
  setCurrent(n);
  render(item).catch(showRenderError);
}
function locatePage() {
  const y = scroll.getBoundingClientRect().top + Math.min(scroll.clientHeight*.25,160);
  const item = sheets.find(item => item.node.getBoundingClientRect().bottom > y);
  if (item) setCurrent(item.number);
}
scroll.addEventListener('scroll',()=>{
  if (!frame) frame = requestAnimationFrame(()=>{frame=0;if(doc)locatePage();});
},{passive:true});
prev.addEventListener('click',()=>goTo(current-1));
next.addEventListener('click',()=>goTo(current+1));
pageInput.addEventListener('change',()=>goTo(Number(pageInput.value)));
pageInput.addEventListener('keydown',e=>{if(e.key==='Enter'){goTo(Number(pageInput.value));pageInput.blur();}});

function showRenderError(err) {
  console.error('PDF page rendering failed:',err);
}
function resize(force=false){
  if (!doc) return;
  const pageStyle=getComputedStyle(pages);
  const width=Math.max(1,scroll.clientWidth-parseFloat(pageStyle.paddingLeft)-parseFloat(pageStyle.paddingRight)-2);
  if (!force && Math.abs(width-fitWidth)<2) return;
  fitWidth = width;
  const at = current;
  generation++;
  sheets.forEach(item=>{
    if(item.task) item.task.cancel();
    item.task=null;item.rendering=null;item.rendered=false;item.markLayer=null;item.viewport=null;
    item.node.replaceChildren();
    item.node.style.width = Math.round(fitWidth*zoom)+'px';
    item.node.style.height = Math.round(fitWidth*zoom*item.ratio)+'px';
  });
  zoomFit.textContent=Math.round(zoom*100)+'%';
  zoomOut.disabled=zoom<=.6;
  zoomIn.disabled=zoom>=2.4;
  goTo(at);
  observe();
}
function changeZoom(value) {
  zoom=Math.max(.6,Math.min(2.4,value));
  resize(true);
}
zoomOut.addEventListener('click',()=>changeZoom(zoom-.2));
zoomIn.addEventListener('click',()=>changeZoom(zoom+.2));
zoomFit.addEventListener('click',()=>changeZoom(1));
function observe(){
  if(observer)observer.disconnect();
  observer=new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting)render(sheets[Number(entry.target.dataset.page)-1]).catch(showRenderError);
  },{root:scroll,rootMargin:'500px 0px'});
  sheets.forEach(item=>observer.observe(item.node));
}

function marks(item,text,viewport) {
  if(!item.markLayer || !activeQuery)return;
  const layer=item.markLayer;
  layer.replaceChildren();
  if(!matchingPages.includes(item.number))return;
  for(const entry of text.items){
    if(!entry.str || !normalize(entry.str).includes(activeQuery))continue;
    const [x,y]=viewport.convertToViewportPoint(entry.transform[4],entry.transform[5]);
    const height=entry.height*viewport.scale;
    const mark=document.createElement('span');
    mark.className='pdf-mark';
    Object.assign(mark.style,{left:x+'px',top:(y-height)+'px',width:Math.max(entry.width*viewport.scale,4)+'px',height:Math.max(height*1.12,6)+'px'});
    layer.append(mark);
  }
}
async function render(item){
  if(item.rendered)return;
  if(item.rendering)return item.rendering;
  const g=generation;
  const promise=(async()=>{
    const page=await doc.getPage(item.number);
    if(g!==generation)return;
    const natural=page.getViewport({scale:1});
    item.ratio=natural.height/natural.width;
    const viewport=page.getViewport({scale:parseFloat(item.node.style.width)/natural.width});
    item.node.style.height=Math.round(viewport.height)+'px';
    const canvas=document.createElement('canvas'), markLayer=document.createElement('div');
    markLayer.className='pdf-marks';
    // Cap the bitmap size for high-DPI phones and large zoom levels.
    const dpr=Math.min(devicePixelRatio||1,2,Math.sqrt(6_000_000/(viewport.width*viewport.height)));
    canvas.width=Math.ceil(viewport.width*dpr);canvas.height=Math.ceil(viewport.height*dpr);
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label','PDF page '+item.number);
    const task=page.render({canvasContext:canvas.getContext('2d'),viewport,transform:[dpr,0,0,dpr,0,0]});
    item.task=task;
    try{await task.promise;}catch(err){if(err.name==='RenderingCancelledException')return;throw err;}
    if(g!==generation)return;
    item.node.replaceChildren(canvas,markLayer);
    item.markLayer=markLayer;item.viewport=viewport;item.rendered=true;
    if(activeQuery)marks(item,await getText(item.number),viewport);
  })();
  item.rendering=promise;
  try{await promise;}finally{if(g===generation){item.task=null;item.rendering=null;}}
}
function updateMatches(){
  for(const item of sheets){
    item.node.classList.toggle('is-match',matchingPages.includes(item.number));
    if(item.markLayer)item.markLayer.replaceChildren();
    if(item.rendered && matchingPages.includes(item.number))
      getText(item.number).then(text=>marks(item,text,item.viewport)).catch(showRenderError);
  }
}
function selectResult(index) {
  if(!matchingPages.length)return;
  resultIndex=(index+matchingPages.length)%matchingPages.length;
  showStatus();goTo(matchingPages[resultIndex]);
}
async function find(){
  const run=++searchRun;
  activeQuery=normalize(searchBox.value);matchingPages=[];resultIndex=-1;
  searching=!!activeQuery;didSearch=!!activeQuery;updateMatches();showStatus();
  if(!activeQuery)return;
  try{
    const query=activeQuery;
    const texts=await Promise.all(sheets.map(item=>getText(item.number)));
    if(run!==searchRun)return;
    matchingPages=texts.flatMap((text,i)=>normalize(text.items.map(x=>x.str||'').join(' ')).includes(query)?[i+1]:[]);
    searching=false;updateMatches();
    if(matchingPages.length)selectResult(0);else showStatus();
  }catch(err){
    if(run!==searchRun)return;
    searching=false;didSearch=false;showStatus();
    resultStatus.textContent=en()?'Search unavailable':'Поиск недоступен';
    console.error(err);
  }
}
searchForm.addEventListener('submit',e=>{e.preventDefault();find();});
searchBox.addEventListener('input',()=>{if(!searchBox.value)find();});
resultPrev.addEventListener('click',()=>selectResult(resultIndex-1));
resultNext.addEventListener('click',()=>selectResult(resultIndex+1));

async function open(){
  doc=await getDocument({url:file,standardFontDataUrl:new URL('./standard_fonts/',import.meta.url).href,isEvalSupported:false,useSystemFonts:true}).promise;
  const first=await doc.getPage(1), defaultViewport=first.getViewport({scale:1});
  total.textContent=doc.numPages;pageInput.max=doc.numPages;
  for(let n=1;n<=doc.numPages;n++){
    const node=document.createElement('div');
    node.className='pdf-sheet';node.dataset.page=n;
    pages.append(node);
    sheets.push({number:n,node,ratio:defaultViewport.height/defaultViewport.width});
  }
  loading.hidden=true;
  [pageInput,zoomOut,zoomFit,zoomIn,searchBox,searchButton].forEach(control=>control.disabled=false);
  setCurrent(1);resize(true);
  await render(sheets[0]);
  new ResizeObserver(()=>resize()).observe(scroll);
}
open().catch(err=>{
  console.error('PDF viewer could not start',err);
  loading.hidden=true;
  pages.hidden=true;pages.style.display='none';
  const fallback=document.createElement('iframe');
  fallback.className='pdf-native';
  fallback.title='Русско-нэцэрский словарь / Russian–Necer dictionary';
  fallback.src=file;
  scroll.append(fallback);
});
