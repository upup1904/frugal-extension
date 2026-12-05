const $ = id => document.getElementById(id);
const STORAGE_KEY = "frugalQueueV2";
const DEFAULT_SERVER_ADDRESS = "localhost";
const DEFAULT_PORT = 8765;
const DEFAULT_TIMEOUT = 5;
let serverAddress = DEFAULT_SERVER_ADDRESS;
let serverPort = DEFAULT_PORT;
let configuredTimeoutSeconds = DEFAULT_TIMEOUT;
let API = `http://${serverAddress}:${serverPort}`;
let state = {unresolved:[], resolved:[], preview:null, recent:[]};
let processing = false;
const id = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const clean = s => String(s || "").trim();
const esc = s => String(s || "");
function text(tag, value, cls) { const n=document.createElement(tag); n.textContent=esc(value); if(cls)n.className=cls; return n; }
function save(){ return browser.storage.local.set({[STORAGE_KEY]:state}); }
function subjectFor(b){ const creator=b.selectedCreator || "Creator needed"; const price=b.price || "Price needed"; const format=b.retailer === "Amazon" ? "Kindle" : (b.retailer || "Ebook"); return `${b.title || "Title needed"}; ${creator}; (${format}; ${price})`; }
function setStatus(s){$("status").textContent=s;}
function addRecent(item){ state.recent.unshift(item); state.recent=state.recent.slice(0,5); }
function normalizeUrl(raw){ let m=raw.match(/https?:\/\/[^\s<>"']+/i); if(!m)return ""; return m[0].replace(/[),.;]+$/g,""); }
function parseUrls(value){ return value.split(/[\s<>"']+/).map(normalizeUrl).filter(Boolean); }
function itemForRecent(b,status,extra={}){ return {title:b.title,creator:b.selectedCreator,status,url:b.url,book:{...b},at:new Date().toISOString(),...extra}; }
function render(){
  $("pasteCount").textContent=`${state.unresolved.length} queued`;
  $("unresolvedCount").textContent=state.unresolved.length;
  $("resolvedCount").textContent=state.resolved.length;
  $("previewCount").textContent=state.preview?"1 active":"None active";
  const u=$("unresolved");u.replaceChildren();
  if(!state.unresolved.length)u.append(text("div","No unresolved URLs.","empty"));
  state.unresolved.forEach(item=>{const card=text("div","","queue-item");card.append(text("strong",item.url));card.append(text("div",`Failed attempts: ${item.attempts}${item.lastError?` · ${item.lastError}`:""}`,"subline error"));const actions=text("div","","queue-actions");const retry=text("button","Retry now");retry.onclick=()=>resolveQueue(true);const remove=text("button","Remove");remove.onclick=async()=>{state.unresolved=state.unresolved.filter(x=>x.id!==item.id);await save();render();};actions.append(retry,remove);card.append(actions);u.append(card);});
  const r=$("resolved");r.replaceChildren();
  if(!state.resolved.length)r.append(text("div","Nothing resolved yet.","empty"));
  state.resolved.forEach(b=>{const card=text("div","","queue-item");card.append(text("strong",b.title||"Title not found"));card.append(text("div",`${b.selectedCreator||"Creator needed"} · ${b.retailer||"Unknown retailer"} · ${b.price||"Price unresolved"}`,`subline ${!b.price?"warning":""}`));const actions=text("div","","queue-actions");const preview=text("button","Preview post");preview.className="primary";preview.onclick=()=>openPreview(b.id);actions.append(preview);card.append(actions);r.append(card);});
  const p=$("previews");p.replaceChildren();
  if(!state.preview)p.append(text("div","Choose a book from Resolved / unposted, or return an item from Recent, to open one focused preview here.","empty"));
  else p.append(renderPreview(state.preview));
  const recent=$("recent");recent.replaceChildren();
  if(!state.recent.length)recent.append(text("div","No recent activity.","empty"));
  state.recent.forEach((item,index)=>{const row=text("div","","recent-item");const left=text("div","");left.append(text("strong",item.title||item.url||"Book"));left.append(text("div",`${item.creator||""}${item.postId?` · Reddit ID: ${item.postId}`:""}${item.permalink?` · ${item.permalink}`:""}${item.error?` · ${item.error}`:""}`,"subline"));const right=text("div","","recent-right");right.append(text("span",item.status,"recent-status "+(item.status==="POSTED"?"ok":item.status==="FAILED"?"fail":"discard")));if((item.status==="FAILED"||item.status==="DISCARDED")&&!item.returnedAt&&item.book){const back=text("button","Return to preview");back.onclick=()=>returnRecentToPreview(index);right.append(back);}row.append(left,right);recent.append(row);});
}
function renderPreview(b){
  const card=text("article","","preview-card"+(b.price&&b.selectedCreator?"":" needs-attention"));
  card.append(text("h3",`${b.title||"Title unresolved"} · ${b.retailer||"Unknown retailer"}`));
  if(!b.price)card.append(text("div","PRICE NOT RESOLVED — enter the purchase price before posting.","warning"));
  if((b.creators||[]).length>1)card.append(text("div","MULTIPLE CREATOR CANDIDATES — confirm the correct name.","warning"));
  card.append(text("label","Reddit post subject"));const subject=document.createElement("input");subject.type="text";subject.value=b.subject||subjectFor(b);subject.addEventListener("input",()=>{b.subject=subject.value;b.subjectEdited=true;save();});card.append(subject);
  card.append(text("label","Creator"));
  if((b.creators||[]).length>1){const opts=text("div","","creator-options");b.creators.forEach(c=>{const label=text("label","","creator-choice");const radio=document.createElement("input");radio.type="radio";radio.name=`creator-${b.id}`;radio.checked=b.selectedCreator===c.name;radio.onchange=()=>{b.selectedCreator=c.name;if(!b.subjectEdited)b.subject=subjectFor(b);save();render();};label.append(radio,document.createTextNode(`${c.name} (${c.role})`));opts.append(label);});card.append(opts);}
  const creator=document.createElement("input");creator.type="text";creator.value=b.selectedCreator||"";creator.placeholder="Enter creator name";creator.addEventListener("input",()=>{b.selectedCreator=creator.value;if(!b.subjectEdited){b.subject=subjectFor(b);subject.value=b.subject;}save();});card.append(creator);
  card.append(text("label","Purchase price (required)"));const priceRow=text("div","","price-row");const price=document.createElement("input");price.type="text";price.value=b.price||"";price.placeholder="$1.99";price.addEventListener("input",()=>{b.price=price.value.trim();if(!b.subjectEdited){b.subject=subjectFor(b);subject.value=b.subject;}card.classList.toggle("needs-attention",!b.price||!b.selectedCreator);save();});priceRow.append(price, text("span",b.retailer==="Amazon"?"Kindle purchase price":"Retailer price","subline"));card.append(priceRow);
  card.append(text("label","Resolved retailer URL"));const url=document.createElement("input");url.type="url";url.value=b.url||"";url.addEventListener("input",()=>{b.url=url.value;save();});card.append(url);
  const actions=text("div","","actions");const post=text("button","Post to Reddit");post.className="primary";post.disabled=!clean(b.price)||!clean(b.selectedCreator)||!clean(b.title)||!clean(b.url);post.onclick=()=>postBook(b.id,post);const discard=text("button","Discard");discard.onclick=()=>discardBook(b.id);const close=text("button","Back to resolved");close.onclick=closePreview;actions.append(post,discard,close);card.append(actions);
  if(b.postingError)card.append(text("div",b.postingError,"error"));
  return card;
}
async function openPreview(bookId){
  const target=state.resolved.find(x=>x.id===bookId);if(!target)return;
  if(state.preview){state.resolved.unshift(state.preview);}
  state.resolved=state.resolved.filter(x=>x.id!==bookId);state.preview=target;await save();render();$("previews").scrollIntoView({behavior:"smooth",block:"start"});
}
async function closePreview(){if(!state.preview)return;state.resolved.unshift(state.preview);state.preview=null;await save();render();}
async function returnRecentToPreview(index){
  const item=state.recent[index];if(!item?.url)return;
  if(state.preview)state.resolved.unshift(state.preview);
  try{
    const restored=item.book?{...item.book,id:item.book.id||id()}:await fetchOne(item.url);
    state.preview=restored;item.returnedAt=new Date().toISOString();await save();render();$("previews").scrollIntoView({behavior:"smooth",block:"start"});
  }catch(err){setStatus(`Could not restore item to preview: ${err.message||err}`);}
}
async function waitForTab(tabId, timeoutMs){
  const tab=await browser.tabs.get(tabId);if(tab.status==="complete")return;
  await new Promise((resolve,reject)=>{let done=false;const finish=(err)=>{if(done)return;done=true;clearTimeout(timer);browser.tabs.onUpdated.removeListener(listener);err?reject(err):resolve();};const timer=setTimeout(()=>finish(new Error(`Page load timed out after ${Math.round(timeoutMs/1000)} seconds`)),timeoutMs);function listener(id,info){if(id===tabId&&info.status==="complete")finish();}browser.tabs.onUpdated.addListener(listener);});
}
function timeoutMs(){return configuredTimeoutSeconds*1000;}
async function fetchOne(url){
  const tab=await browser.tabs.create({url,active:false});
  try{await waitForTab(tab.id,timeoutMs());await new Promise(resolve=>setTimeout(resolve,700));const finalTab=await browser.tabs.get(tab.id);const finalUrl=finalTab.url||url;const data=await browser.tabs.sendMessage(tab.id,{type:"FRUGAL_EXTRACT"});if(!data||!data.title)throw new Error("Could not extract a book title (possibly a checkpoint page)");data.id=id();data.sourceUrl=url;data.finalUrl=finalUrl;data.url=finalUrl;if(!data.retailer){try{const host=new URL(finalUrl).hostname.toLowerCase();data.retailer=host.includes("kobo")?"Kobo":host.includes("barnesandnoble")?"B&N":host.includes("play.google")?"Google Play":host.includes("books.apple")?"Apple":"";}catch(_){}}data.creators=data.creators||[];const authors=data.creators.filter(c=>/^author$/i.test(c.role));data.selectedCreator=authors[0]?.name||data.creators[0]?.name||"";data.subject=subjectFor(data);data.subjectEdited=false;return data;
  }finally{await browser.tabs.remove(tab.id).catch(()=>{});}
}
async function resolveQueue(){if(processing)return;processing=true;try{for(const item of [...state.unresolved]){if(!state.unresolved.some(x=>x.id===item.id))continue;setStatus(`Resolving URL · attempt ${item.attempts+1}…`);try{const b=await fetchOne(item.url);state.unresolved=state.unresolved.filter(x=>x.id!==item.id);state.resolved.unshift(b);await save();render();}catch(err){item.attempts=(item.attempts||0)+1;item.lastError=String(err.message||err).slice(0,160);await save();render();setStatus(`Could not resolve ${item.url}. It remains queued for retry.`);}}if(!state.unresolved.length)setStatus("All queued URLs have been resolved.");}finally{processing=false;}}
async function addUrls(){const urls=[...new Set(parseUrls($("urlInput").value))];if(!urls.length){setStatus("Paste one or more complete URLs first.");return;}let added=0;for(const url of urls){if(!/^https?:\/\//i.test(url))continue;const duplicate=state.unresolved.some(x=>x.url===url)||state.resolved.some(x=>x.sourceUrl===url||x.url===url)||state.preview?.sourceUrl===url||state.recent.some(x=>x.url===url);if(!duplicate){state.unresolved.push({id:id(),url,attempts:0,lastError:""});added++;}}$("urlInput").value="";await save();render();setStatus(`${added} URL(s) added to unresolved queue.`);resolveQueue();}
async function discardBook(bookId){const b=state.preview;if(!b||b.id!==bookId)return;state.preview=null;addRecent(itemForRecent(b,"DISCARDED"));await save();render();}
async function postBook(bookId,button){const b=state.preview;if(!b||b.id!==bookId)return;button.disabled=true;button.textContent="Posting…";const subreddit=$("subreddit").value;try{const response=await fetch(`${API}/post`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:clean(b.subject||subjectFor(b)),url:clean(b.url),subreddit})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.detail||`HTTP ${response.status}`);addRecent(itemForRecent(b,"POSTED",{postId:data.id||"",permalink:data.permalink||"",subreddit:data.subreddit||subreddit}));}catch(err){addRecent(itemForRecent(b,"FAILED",{postId:"",error:String(err.message||err)}));}state.preview=null;await save();render();}
function serverButton(message,offline){const b=$("serverStatus");b.textContent=message;b.classList.toggle("offline",!!offline);b.disabled=true;}
function normalizeServerAddress(value){let host=clean(value||DEFAULT_SERVER_ADDRESS).replace(/^https?:\/\//i,"").replace(/\/$/,"");if(host.includes("/")||host.includes("@"))return DEFAULT_SERVER_ADDRESS;return host||DEFAULT_SERVER_ADDRESS;}
async function checkServer(){
  const probeBase=`http://${serverAddress}:${serverPort}`;
  try{
    const r=await fetch(`${probeBase}/status`,{cache:"no-store"});if(!r.ok)throw new Error(`HTTP ${r.status}`);const d=await r.json();
    // Future config-reader responses may expose server_address/address and port.
    const cfg=d.config||d.server||d;
    const nextAddress=normalizeServerAddress(cfg.server_address||cfg.serverAddress||cfg.address||cfg.host||serverAddress);
    const nextPort=Number(cfg.port||serverPort);
    if(Number.isInteger(nextPort)&&nextPort>0&&nextPort<=65535){serverAddress=nextAddress;serverPort=nextPort;API=`http://${serverAddress}:${serverPort}`;}
    const nextTimeout=Number(cfg.timeout||cfg.timeout_seconds||cfg.timeoutSeconds);
    if(Number.isInteger(nextTimeout)&&nextTimeout>0)configuredTimeoutSeconds=nextTimeout;
    await browser.storage.local.set({frugalServerSettings:{address:serverAddress,port:serverPort,timeout:configuredTimeoutSeconds}});
    serverButton(d.credentials_configured===false?`Posting service connected · credentials not configured (${serverPort})`:`Posting service connected (${serverAddress}:${serverPort})`,false);
  }catch(_){API=probeBase;serverButton(`Posting service not running on port: ${serverPort}`,true);}
}
async function init(){try{const saved=await browser.storage.local.get([STORAGE_KEY,"frugalSubreddit","frugalServerSettings"]);if(saved.frugalServerSettings){const cfg=saved.frugalServerSettings;serverAddress=normalizeServerAddress(cfg.address);const p=Number(cfg.port);if(Number.isInteger(p)&&p>0&&p<=65535)serverPort=p;const t=Number(cfg.timeout);if(Number.isInteger(t)&&t>0)configuredTimeoutSeconds=t;API=`http://${serverAddress}:${serverPort}`;}if(saved[STORAGE_KEY]){const old=saved[STORAGE_KEY];state={...state,...old};if(Array.isArray(old.previews)){const have=new Set((old.resolved||[]).map(b=>b.id));state.resolved=[...(old.resolved||[]),...old.previews.filter(b=>!have.has(b.id))];}if(!Object.prototype.hasOwnProperty.call(old,"preview"))state.preview=null;delete state.previews;}if(saved.frugalSubreddit==="r/test")$("subreddit").value="r/test";}catch(e){console.warn(e);}render();await checkServer();resolveQueue();setInterval(checkServer,15000);setInterval(resolveQueue,60000);}
$("addUrls").addEventListener("click",addUrls);$("urlInput").addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter")addUrls();});$("subreddit").addEventListener("change",()=>browser.storage.local.set({frugalSubreddit:$("subreddit").value}));init();
