const $ = id => document.getElementById(id);
const STORAGE_KEY = "frugalQueueV2";
const PENDING_LINK_PREFIX = "frugalPendingLink_";
const DEFAULT_TIMEOUT = 5;
let configuredTimeoutSeconds = DEFAULT_TIMEOUT;
let state = {unresolved:[], resolved:[], preview:null, recent:[]};
let processing = false;
let drainingPendingLinks = false;
let pendingDrainKeys = new Set();
let saveTimer = null;
let saveQueue = Promise.resolve();
let verificationProcessing = false;
let recentVisibleCount = 5;
let redditPostUrlTemplate = "https://www.reddit.com/r/ebookdeals/comments/{postid}/";
const id = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const clean = s => String(s || "").trim();
const normalizeBookTitle = value => String(value || "").trim().replace(/:\s*(?:A Novel|Stories)\s*$/i, "").trim();
const validPrice = value => /^(?:free|(?:[$£€]\s*)?\d+(?:[.,]\d{1,2})?)$/i.test(clean(value));
const esc = s => String(s || "");
function text(tag, value, cls) { const n=document.createElement(tag); n.textContent=esc(value); if(cls)n.className=cls; return n; }
function stripHtmlFields(value){
  if(!value||typeof value!=="object")return false;
  let changed=false;
  if(Array.isArray(value)){for(const item of value)changed=stripHtmlFields(item)||changed;return changed;}
  if(Object.prototype.hasOwnProperty.call(value,"html")){delete value.html;changed=true;}
  for(const child of Object.values(value))changed=stripHtmlFields(child)||changed;
  return changed;
}
function enqueueSave(){
  stripHtmlFields(state);
  const snapshot=JSON.parse(JSON.stringify(state));
  saveQueue=saveQueue.catch(()=>{}).then(()=>chrome.storage.local.set({[STORAGE_KEY]:snapshot}));
  return saveQueue;
}
function save(){
  if(saveTimer!==null){clearTimeout(saveTimer);saveTimer=null;}
  return enqueueSave();
}
function scheduleSave(){
  if(saveTimer!==null)clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{saveTimer=null;enqueueSave().catch(error=>console.warn("Frugal save failed:",error));},400);
}
window.addEventListener("pagehide",()=>{
  if(saveTimer!==null){clearTimeout(saveTimer);saveTimer=null;enqueueSave().catch(error=>console.warn("Frugal final save failed:",error));}
});
function subjectFor(b){ const creator=b.selectedCreator || "Creator needed"; const price=b.price || "Price needed"; const format=b.retailer === "Amazon" ? "Kindle" : (b.retailer || "Ebook"); return `${normalizeBookTitle(b.title) || "Title needed"}; ${creator}; (${format}; ${price})`; }
function setStatus(s){$("status").textContent=s;}
function addRecent(item){ item.historyId=item.historyId||id(); state.recent.unshift(item); state.recent=state.recent.slice(0,100); }
function normalizeUrl(raw){ let m=String(raw||"").match(/https?:\/\/[^\s<>"']+/i); if(!m)return ""; return m[0].replace(/[),.;]+$/g,""); }

// Conservative, retailer-agnostic removal of analytics and affiliate parameters.
// Unknown parameters are retained because retailer product identifiers may use them.
function cleanBookUrl(raw){
  const candidate=normalizeUrl(raw)||String(raw||"").trim();
  try{
    const url=new URL(candidate);
    if(!/^https?:$/.test(url.protocol))return candidate;

    // Amazon product pages have a stable ASIN. Reduce them to the canonical
    // /dp/ASIN form so search-session paths, referral paths, and query tracking
    // never leak into a Reddit submission.
    if(/(^|\.)amazon\./i.test(url.hostname)){
      const path=url.pathname;
      const match=path.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i)
        || path.match(/\/exec\/obidos\/ASIN\/([A-Z0-9]{10})(?:\/|$)/i);
      if(match){
        let host=url.hostname.toLowerCase().replace(/^m\./,"www.");
        if(host.startsWith("amazon."))host=`www.${host}`;
        return `https://${host}/dp/${match[1].toUpperCase()}`;
      }
    }

    const exact=new Set([
      "fbclid","gclid","dclid","gbraid","wbraid","msclkid","yclid","ttclid","twclid",
      "mc_cid","mc_eid","mkt_tok","oly_anon_id","oly_enc_id","vero_id","vero_conv",
      "ref","ref_","tag","linkcode","camp","creative","creativeasin","ascsubtag",
      "aff","affid","afftrack","affiliate","affiliate_id","affiliateid","affiliateid2",
      "affiliate_code","affiliatecode","aff_sub","aff_sub2","aff_sub3","aff_sub4","aff_sub5",
      "partner","partnerid","partner_id","irclickid","irgwc","clickid","click_id","ranmid",
      "raneaid","ransiteid","zanpid","srsltid","igshid","siteid","site_id","u1",
      "mkevt","mkcid","mkrid","campid","creativeid","adid","referral_code"
    ]);
    for(const key of [...url.searchParams.keys()]){
      const lower=key.toLowerCase();
      if(exact.has(lower)||lower.startsWith("utm_")||lower.startsWith("pk_")||lower.startsWith("mc_")||lower.startsWith("aff_")||lower.startsWith("affiliate_"))url.searchParams.delete(key);
    }
    return url.href;
  }catch(_){return candidate;}
}
function parseUrls(value){ return value.split(/[\s<>"']+/).map(normalizeUrl).filter(Boolean); }
function itemForRecent(b,status,extra={}){ const book={...b};stripHtmlFields(book);return {historyId:id(),title:b.title,creator:b.selectedCreator,status,url:b.url,retailer:b.retailer,price:b.price,verifiedAt:b.verifiedAt,book,at:new Date().toISOString(),...extra}; }
function vendorName(b){return b?.retailer||"retailer";}
function addVendorLink(parent,b){
  if(!b?.url)return;
  const a=document.createElement("a");a.href=b.url;a.textContent=`View on ${vendorName(b)}`;a.className="vendor-link";a.target="_blank";a.rel="noopener noreferrer";
  a.addEventListener("click",event=>{
    if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    const outerWidth=window.outerWidth||1200,outerHeight=window.outerHeight||800;
    const width=Math.round(outerWidth*0.75),height=Math.round(outerHeight*0.75);
    const left=Math.max(0,Math.round((window.screenX||0)+(outerWidth-width)/2)),top=Math.max(0,Math.round((window.screenY||0)+(outerHeight-height)/2));
    window.open(a.href,"frugalVendorWindow",`popup=yes,width=${width},height=${height},left=${left},top=${top}`);
  });
  parent.append(a);
}
function verificationAge(b){
  if(!b?.verifiedAt)return "";
  const age=Math.max(0,Date.now()-new Date(b.verifiedAt).getTime());
  if(!Number.isFinite(age)||age<=5*60*1000)return "";
  const mins=Math.floor(age/60000);
  if(mins<60)return `Price verified ${mins} minutes ago`;const hours=Math.floor(mins/60);return `Price verified ${hours} ${hours===1?"hour":"hours"} ago`;
}
function priceSummary(parent,b){if(b?.price)parent.append(text("div",`price is ${b.price}`,"subline price-summary"));}
function verificationLine(parent,b){
  const line=text("div",b?.verificationStatus==="trying"?`Verifying... ${b.verificationAttempts||0}`:verificationAge(b),"subline verification-line");
  if(b?.verificationStatus==="failed")line.textContent=`Verification failed after 3 attempts${b.verificationError?`: ${b.verificationError}`:""}`;
  parent.append(line);
}
function addVerifyButton(parent,ref,b){
  const btn=text("button",b?.verificationStatus==="trying"?`Verifying... ${b.verificationAttempts||0}`:"Reverify price");
  btn.disabled=b?.verificationStatus==="trying";
  btn.onclick=()=>beginVerification(ref);
  parent.append(btn);
}
function findVerificationBook(ref){
  if(ref.kind==="resolved")return state.resolved.find(x=>x.id===ref.id);
  if(ref.kind==="preview")return state.preview?.id===ref.id?state.preview:null;
  if(ref.kind==="recent"){
    const item=state.recent.find(x=>x.historyId===ref.id);
    if(!item)return null;
    if(!item.book)item.book={id:item.historyId,title:item.title||"",url:item.url||"",retailer:item.retailer||"",price:item.price||""};
    return item.book;
  }
  return null;
}
async function beginVerification(ref){
  const b=findVerificationBook(ref);if(!b||b.verificationStatus==="trying")return;
  b.verificationStatus="trying";b.verificationAttempts=0;b.verificationError="";b.verificationNextAt=Date.now();
  await save();render();runVerification(ref);
}
async function runVerification(ref){
  if(verificationProcessing)return;
  const b=findVerificationBook(ref);if(!b||b.verificationStatus!=="trying")return;
  verificationProcessing=true;
  try{
    const fresh=await fetchOne(b.url||b.sourceUrl);
    if(!validPrice(fresh.price))throw new Error("No reliable purchase price was found");
    const current=findVerificationBook(ref);if(!current)return;
    current.price=fresh.price;current.verifiedAt=new Date().toISOString();current.verificationStatus="idle";current.verificationAttempts=0;current.verificationError="";delete current.verificationNextAt;
    if(!current.subjectEdited)current.subject=subjectFor(current);
    if(ref.kind==="recent"){
      const history=state.recent.find(x=>x.historyId===ref.id);
      if(history){history.price=fresh.price;history.verifiedAt=current.verifiedAt;history.book=current;}
    }
    setStatus(`Verification complete: price is ${fresh.price}.`);
  }catch(error){
    const current=findVerificationBook(ref);if(!current)return;
    current.verificationAttempts=(current.verificationAttempts||0)+1;current.verificationError=String(error.message||error).slice(0,140);
    if(current.verificationAttempts>=3){current.verificationStatus="failed";delete current.verificationNextAt;}
    else{current.verificationStatus="trying";current.verificationNextAt=Date.now()+60000;}
    setStatus(`Price verification attempt failed: ${current.verificationError}`);
  }finally{verificationProcessing=false;await save();render();}
}
async function processVerificationRetries(){
  if(verificationProcessing)return;
  const refs=[];
  state.resolved.forEach(b=>{if(b.verificationStatus==="trying"&&b.verificationNextAt<=Date.now())refs.push({kind:"resolved",id:b.id});});
  if(state.preview?.verificationStatus==="trying"&&state.preview.verificationNextAt<=Date.now())refs.push({kind:"preview",id:state.preview.id});
  state.recent.forEach(item=>{const b=item.book;if(b?.verificationStatus==="trying"&&b.verificationNextAt<=Date.now())refs.push({kind:"recent",id:item.historyId});});
  for(const ref of refs){if(verificationProcessing)break;await runVerification(ref);}
}
function redditPostUrl(postId,config={}){
  const template=config.reddit_post_url_template||config.redditPostUrlTemplate||config.post_url_template||redditPostUrlTemplate;
  return String(template).replaceAll("{postid}",encodeURIComponent(String(postId||"")));
}
function addRedditPostLink(parent,item){
  if(!item?.postId)return;
  const a=document.createElement("a");a.href=redditPostUrl(item.postId);a.textContent="View Reddit post";a.target="_blank";a.rel="noopener noreferrer";a.className="reddit-link";parent.append(a);
}
function render(){
  $("pasteCount").textContent=`${state.unresolved.length} queued`;
  $("unresolvedCount").textContent=state.unresolved.length;
  $("resolvedCount").textContent=state.resolved.length;
  $("previewCount").textContent=state.preview?"1 active":"None active";
  const u=$("unresolved");u.replaceChildren();
  if(!state.unresolved.length)u.append(text("div","No unresolved URLs.","empty"));
  state.unresolved.forEach(item=>{const card=text("div","","queue-item");card.append(text("strong",item.url));card.append(text("div",`Failed attempts: ${item.attempts}${item.lastError?` · ${item.lastError}`:""}`,"subline error"));const actions=text("div","","queue-actions");const retry=text("button","Retry now");retry.onclick=()=>resolveQueue(true);const discard=text("button","Discard");discard.onclick=()=>discardUnresolved(item.id);actions.append(retry,discard);card.append(actions);u.append(card);});
  const r=$("resolved");r.replaceChildren();
  if(!state.resolved.length)r.append(text("div","Nothing resolved yet.","empty"));
  state.resolved.forEach(b=>{const card=text("div","","queue-item");card.append(text("strong",b.title||"Title not found"));card.append(text("div",`${b.selectedCreator||"Creator needed"} · ${b.retailer||"Unknown retailer"} · ${b.price||"Price unresolved"}`,`subline ${!b.price?"warning":""}`));addVendorLink(card,b);priceSummary(card,b);verificationLine(card,b);const actions=text("div","","queue-actions");addVerifyButton(actions,{kind:"resolved",id:b.id},b);const preview=text("button","Preview post");preview.className="primary";preview.onclick=()=>openPreview(b.id);const discard=text("button","Discard");discard.onclick=()=>discardResolved(b.id);actions.append(preview,discard);card.append(actions);r.append(card);});
  const p=$("previews");p.replaceChildren();
  if(!state.preview)p.append(text("div","Choose a book from Resolved / unposted, or return an item from Recent, to open one focused preview here.","empty"));
  else p.append(renderPreview(state.preview));
  const recent=$("recent");recent.replaceChildren();
  if(!state.recent.length)recent.append(text("div","No recent activity.","empty"));
  state.recent.slice(0,recentVisibleCount).forEach((item,index)=>{item.historyId=item.historyId||`legacy-${index}-${item.at||""}`;if(!item.book&&item.url&&!item.unresolvedOnly)item.book={id:item.historyId,title:item.title||"",url:item.url,retailer:item.retailer||"",price:item.price||"",verifiedAt:item.verifiedAt||""};const row=text("div","","recent-item");const left=text("div","");left.append(text("strong",item.title||item.url||"Book"));left.append(text("div",`${item.creator||""}${item.postId?` · Reddit ID: ${item.postId}`:""}${item.attempts?` · Failed attempts: ${item.attempts}`:""}${item.error?` · ${item.error}`:""}`,"subline"));if(item.book){addVendorLink(left,item.book);priceSummary(left,item.book);verificationLine(left,item.book);}else if(item.url)addVendorLink(left,{url:item.url,retailer:item.retailer||"retailer"});addRedditPostLink(left,item);const right=text("div","","recent-right");right.append(text("span",item.status,"recent-status "+(item.status==="POSTED"?"ok":item.status==="FAILED"?"fail":"discard")));if(item.book)addVerifyButton(right,{kind:"recent",id:item.historyId},item.book);if((item.status==="FAILED"||item.status==="DISCARDED")&&!item.returnedAt&&item.book){const back=text("button","Return to preview");back.onclick=()=>returnRecentToPreview(index);right.append(back);}row.append(left,right);recent.append(row);});
  const more=$("recentMore");more.replaceChildren();if(state.recent.length>5){const remaining=state.recent.length-Math.min(recentVisibleCount,state.recent.length);if(remaining>0){const reveal=text("button",`${remaining} more available`);reveal.onclick=()=>{recentVisibleCount=state.recent.length;render();};more.append(reveal);}const wrap=text("span","");const field=document.createElement("input");field.type="text";field.placeholder=`1–${state.recent.length}`;field.value=String(recentVisibleCount);field.setAttribute("aria-label","Number of recent items to show");const show=text("button","Show");const message=text("span","","subline");show.onclick=()=>{const raw=field.value.trim();const n=Number(raw);if(!/^\d+$/.test(raw)||!Number.isInteger(n)||n<1||n>state.recent.length){message.textContent=`Enter number between 1 and ${state.recent.length}`;return;}recentVisibleCount=n;render();};wrap.append(field,show,message);more.append(wrap);}
}
function renderPreview(b){
  const card=text("article","","preview-card"+(b.price&&b.selectedCreator?"":" needs-attention"));
  card.append(text("h3",`${b.title||"Title unresolved"} · ${b.retailer||"Unknown retailer"}`));addVendorLink(card,b);priceSummary(card,b);verificationLine(card,b);
  if(!validPrice(b.price))card.append(text("div","PURCHASE PRICE REQUIRED — enter a valid price (for example $1.99 or FREE).","warning"));
  if((b.creators||[]).length>1)card.append(text("div","MULTIPLE CREATOR CANDIDATES — confirm the correct name.","warning"));
  card.append(text("label","Reddit post subject"));const subject=document.createElement("input");subject.type="text";subject.value=b.subjectEdited?(b.subject??""):(b.subject||subjectFor(b));subject.addEventListener("input",()=>{b.subject=subject.value;b.subjectEdited=true;scheduleSave();});card.append(subject);
  card.append(text("label","Creator"));
  if((b.creators||[]).length>1){const opts=text("div","","creator-options");b.creators.forEach(c=>{const label=text("label","","creator-choice");const radio=document.createElement("input");radio.type="radio";radio.name=`creator-${b.id}`;radio.checked=b.selectedCreator===c.name;radio.onchange=()=>{b.selectedCreator=c.name;if(!b.subjectEdited)b.subject=subjectFor(b);save();render();};label.append(radio,document.createTextNode(`${c.name} (${c.role})`));opts.append(label);});card.append(opts);}
  const creator=document.createElement("input");creator.type="text";creator.value=b.selectedCreator||"";creator.placeholder="Enter creator name";creator.addEventListener("input",()=>{b.selectedCreator=creator.value;if(!b.subjectEdited){b.subject=subjectFor(b);subject.value=b.subject;}scheduleSave();});card.append(creator);
  card.append(text("label","Purchase price (required)"));const priceRow=text("div","","price-row");const price=document.createElement("input");price.type="text";price.value=b.price||"";price.placeholder="$1.99";price.addEventListener("input",()=>{b.price=price.value.trim();if(!b.subjectEdited){b.subject=subjectFor(b);subject.value=b.subject;}card.classList.toggle("needs-attention",!validPrice(b.price)||!b.selectedCreator);scheduleSave();});priceRow.append(price, text("span",b.retailer==="Amazon"?"Kindle purchase price":"Retailer price","subline"));card.append(priceRow);
  card.append(text("label","Resolved retailer URL"));const url=document.createElement("input");url.type="url";url.value=b.url||"";url.addEventListener("input",()=>{b.url=url.value;scheduleSave();});card.append(url);
  const actions=text("div","","actions");addVerifyButton(actions,{kind:"preview",id:b.id},b);const post=text("button","Post to Reddit");post.className="primary";post.disabled=!validPrice(b.price)||!clean(b.selectedCreator)||!clean(b.title)||!clean(b.url);post.onclick=()=>postBook(b.id,post);const discard=text("button","Discard");discard.onclick=()=>discardBook(b.id);const close=text("button","Back to resolved");close.onclick=closePreview;actions.append(post,discard,close);card.append(actions);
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
  const tab=await chrome.tabs.get(tabId);if(tab.status==="complete")return;
  await new Promise((resolve,reject)=>{let done=false;const finish=(err)=>{if(done)return;done=true;clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);err?reject(err):resolve();};const timer=setTimeout(()=>finish(new Error(`Page load timed out after ${Math.round(timeoutMs/1000)} seconds`)),timeoutMs);function listener(id,info){if(id===tabId&&info.status==="complete")finish();}chrome.tabs.onUpdated.addListener(listener);});
}
function timeoutMs(){return configuredTimeoutSeconds*1000;}
async function fetchOne(url){
  const tab=await chrome.tabs.create({url,active:false});
  try{await waitForTab(tab.id,timeoutMs());await new Promise(resolve=>setTimeout(resolve,700));const finalTab=await chrome.tabs.get(tab.id);const finalUrl=finalTab.url||url;const data=await chrome.tabs.sendMessage(tab.id,{type:"FRUGAL_EXTRACT"});if(!data||!data.title||data.checkpoint)throw new Error("Could not extract a book title (possibly a checkpoint page)");stripHtmlFields(data);data.id=id();data.title=normalizeBookTitle(data.title);data.sourceUrl=url;data.rawFinalUrl=finalUrl;data.finalUrl=cleanBookUrl(finalUrl);data.url=data.finalUrl;if(!data.retailer){try{const host=new URL(finalUrl).hostname.toLowerCase();data.retailer=host.includes("kobo")?"Kobo":host.includes("barnesandnoble")?"B&N":host.includes("play.google")?"Google Play":host.includes("books.apple")?"Apple":"";}catch(_){}}data.creators=data.creators||[];const authors=data.creators.filter(c=>/^author$/i.test(c.role));data.selectedCreator=authors[0]?.name||data.creators[0]?.name||"";data.subject=subjectFor(data);data.subjectEdited=false;data.verifiedAt=new Date().toISOString();data.verificationStatus="idle";data.verificationAttempts=0;return data;
  }finally{await chrome.tabs.remove(tab.id).catch(()=>{});}
}
async function resolveQueue(){if(processing)return;processing=true;try{for(const item of [...state.unresolved]){if(!state.unresolved.some(x=>x.id===item.id))continue;setStatus(`Resolving URL · attempt ${item.attempts+1}…`);try{const b=await fetchOne(item.sourceUrl||item.url);state.unresolved=state.unresolved.filter(x=>x.id!==item.id);state.resolved.unshift(b);await save();render();}catch(err){item.attempts=(item.attempts||0)+1;item.lastError=String(err.message||err).slice(0,160);await save();render();setStatus(`Could not resolve ${item.url}. It remains queued for retry.`);}}if(!state.unresolved.length)setStatus("All queued URLs have been resolved.");}finally{processing=false;}}
async function enqueueUrls(rawUrls,{status=true}={}){
  const urls=[...new Set(rawUrls.map(raw=>({raw:normalizeUrl(raw),url:cleanBookUrl(raw)})).filter(x=>/^https?:\/\//i.test(x.url)))];
  let added=0;
  for(const entry of urls){
    const canonical=entry.url;
    const duplicate=state.unresolved.some(x=>cleanBookUrl(x.url)===canonical)||state.resolved.some(x=>cleanBookUrl(x.sourceUrl||x.url)===canonical||cleanBookUrl(x.url)===canonical)||cleanBookUrl(state.preview?.sourceUrl||state.preview?.url||"")===canonical||state.recent.some(x=>cleanBookUrl(x.url||"")===canonical);
    if(!duplicate){state.unresolved.push({id:id(),url:canonical,sourceUrl:entry.raw,attempts:0,lastError:""});added++;}
  }
  if(added){await save();render();if(status)setStatus(`${added} URL(s) added to unresolved queue.`);resolveQueue();}
  else if(status){render();setStatus("No new URLs added (invalid or already queued).");}
  return added;
}
async function addUrls(){const urls=parseUrls($("urlInput").value);if(!urls.length){setStatus("Paste one or more complete URLs first.");return;}$("urlInput").value="";await enqueueUrls(urls);}
async function drainPendingLinks(keys=null){
  if(keys){for(const key of keys)if(key.startsWith(PENDING_LINK_PREFIX))pendingDrainKeys.add(key);}
  else {
    // One startup enumeration; subsequent storage-change events provide exact keys.
    const all=await chrome.storage.local.get(null);
    for(const [key,value] of Object.entries(all))if(key.startsWith(PENDING_LINK_PREFIX)&&value?.url)pendingDrainKeys.add(key);
  }
  if(drainingPendingLinks||!pendingDrainKeys.size)return;
  drainingPendingLinks=true;
  let totalAdded=0;
  try{
    while(pendingDrainKeys.size){
      const keysToRead=[...pendingDrainKeys];pendingDrainKeys.clear();
      const stored=await chrome.storage.local.get(keysToRead);
      const entries=keysToRead.map(key=>[key,stored[key]]).filter(([,value])=>value?.url);
      if(!entries.length)continue;
      await chrome.storage.local.remove(entries.map(([key])=>key));
      totalAdded+=await enqueueUrls(entries.map(([,value])=>value.url),{status:false});
    }
  }finally{
    drainingPendingLinks=false;
  }
  if(totalAdded)setStatus(`${totalAdded} link(s) received from the browser context menu.`);
}
async function discardResolved(bookId){const b=state.resolved.find(x=>x.id===bookId);if(!b)return;state.resolved=state.resolved.filter(x=>x.id!==bookId);addRecent(itemForRecent(b,"DISCARDED"));await save();render();}
async function discardUnresolved(itemId){const item=state.unresolved.find(x=>x.id===itemId);if(!item)return;state.unresolved=state.unresolved.filter(x=>x.id!==itemId);addRecent({historyId:id(),title:item.url,url:item.sourceUrl||item.url,status:"DISCARDED",unresolvedOnly:true,at:new Date().toISOString(),attempts:item.attempts||0,error:item.lastError||""});await save();render();}
async function discardBook(bookId){const b=state.preview;if(!b||b.id!==bookId)return;state.preview=null;addRecent(itemForRecent(b,"DISCARDED"));await save();render();}
async function postBook(bookId,button){
  const b=state.preview;if(!b||b.id!==bookId)return;
  if(!validPrice(b.price)){setStatus("Enter a valid purchase price (for example $1.99 or FREE) before posting.");return;}
  button.disabled=true;button.textContent="Posting…";const subreddit=$("subreddit").value;
  try{
    b.url=cleanBookUrl(b.url);
    const data=await chrome.runtime.sendMessage({type:"FRUGAL_POST",payload:{title:clean(b.subject||subjectFor(b)),url:b.url,subreddit}});
    if(!data?.ok)throw new Error(data?.error||"Reddit submission failed.");
    addRecent(itemForRecent(b,"POSTED",{postId:data.id||"",permalink:data.permalink||"",subreddit:data.subreddit||subreddit}));
  }catch(err){addRecent(itemForRecent(b,"FAILED",{postId:"",error:String(err.message||err)}));}
  state.preview=null;await save();render();
}
async function refreshCredentialStatus(){
  const status=$("serverStatus");
  try{
    const result=await chrome.runtime.sendMessage({type:"FRUGAL_CREDENTIAL_STATUS"});
    status.textContent=result?.configured?"Reddit credentials configured":"Reddit credentials not configured";
    status.classList.toggle("offline",!result?.configured);
    $("settingsSummary").textContent=result?.configured?"Credentials saved in this browser profile.":"Add credentials to enable Reddit posting.";
  }catch(_){status.textContent="Reddit credentials status unavailable";status.classList.add("offline");}
}
async function loadCredentials(){
  const key="frugalRedditCredentials";
  const saved=await chrome.storage.local.get(key);
  const c=saved[key]||{};
  $("redditClientId").value=c.client_id||"";
  $("redditClientSecret").value=c.client_secret||"";
  $("redditUsername").value=c.username||"";
  $("redditPassword").value=c.password||"";
  $("redditUserAgent").value=c.user_agent||"";
}
function parseRedditToml(source){
  const values={};let section="";
  for(const [index,raw] of source.split(/\r?\n/).entries()){
    const line=raw.trim();if(!line||line.startsWith("#"))continue;
    const header=line.match(/^\[([A-Za-z0-9_-]+)\]$/);
    if(header){section=header[1];continue;}
    if(section!=="reddit")continue;
    const match=line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*("(?:\\.|[^"\\])*"|'[^']*')\s*(?:#.*)?$/);
    if(!match)throw new Error(`Invalid TOML value on line ${index+1}. Expected a quoted string.`);
    const key=match[1];
    if(!["client_id","client_secret","username","password","user_agent"].includes(key))continue;
    if(Object.hasOwn(values,key))throw new Error(`Duplicate [reddit] key: ${key}.`);
    const literal=match[2];
    values[key]=literal[0]==='"'?JSON.parse(literal):literal.slice(1,-1);
  }
  if(!Object.keys(values).length)throw new Error('No credentials found in a [reddit] section.');
  return values;
}
function loadTomlCredentials(){
  const message=$("tomlMessage");
  try{
    const values=parseRedditToml($("credentialsToml").value);
    const fields={client_id:"redditClientId",client_secret:"redditClientSecret",username:"redditUsername",password:"redditPassword",user_agent:"redditUserAgent"};
    for(const [key,id] of Object.entries(fields))if(Object.hasOwn(values,key))$(id).value=values[key];
    message.textContent=`Loaded ${Object.keys(values).length} credential fields into the form. Review and click Save credentials.`;
  }catch(error){message.textContent=error.message||"Could not parse TOML.";}
}
async function saveCredentials(){
  const c={client_id:clean($("redditClientId").value),client_secret:clean($("redditClientSecret").value),username:clean($("redditUsername").value),password:clean($("redditPassword").value),user_agent:clean($("redditUserAgent").value)};
  const missing=Object.entries(c).filter(([,v])=>!v).map(([k])=>k);
  if(missing.length){$("credentialsMessage").textContent=`Please fill in: ${missing.join(", ")}.`;return;}
  const result=await chrome.runtime.sendMessage({type:"FRUGAL_SAVE_CREDENTIALS",credentials:c});
  if(!result?.ok){$("credentialsMessage").textContent=result?.error||"Could not save credentials.";return;}
  $("credentialsMessage").textContent="Credentials saved.";
  await refreshCredentialStatus();
}
async function clearCredentials(){
  const result=await chrome.runtime.sendMessage({type:"FRUGAL_CLEAR_CREDENTIALS"});
  if(!result?.ok){$("credentialsMessage").textContent=result?.error||"Could not clear credentials.";return;}
  ["redditClientId","redditClientSecret","redditUsername","redditPassword","redditUserAgent"].forEach(k=>$(k).value="");
  $("credentialsMessage").textContent="Credentials and cached token cleared.";
  await refreshCredentialStatus();
}
async function init(){
  try{
    const current=await chrome.tabs.getCurrent();
    if(current?.id!=null){
      const tabs=await chrome.tabs.query({});
      const appTabs=tabs.filter(tab=>typeof tab.url==="string"&&tab.url.startsWith(chrome.runtime.getURL("app.html"))).sort((a,b)=>a.id-b.id);
      if(appTabs.length&&appTabs[0].id!==current.id){await chrome.tabs.remove(current.id);return;}
    }
  }catch(_){}
  try{const saved=await chrome.storage.local.get([STORAGE_KEY,"frugalSubreddit","frugalConfig","frugalConfigs"]);let queueChanged=false;if(saved[STORAGE_KEY]){const old=saved[STORAGE_KEY];state={...state,...old};if(Array.isArray(old.previews)){const have=new Set((old.resolved||[]).map(b=>b.id));state.resolved=[...(old.resolved||[]),...old.previews.filter(b=>!have.has(b.id))];queueChanged=true;}if(!Object.prototype.hasOwnProperty.call(old,"preview"))state.preview=null;delete state.previews;state.recent=(state.recent||[]).slice(0,100);state.recent.forEach((item,i)=>{item.historyId=item.historyId||`legacy-${i}-${item.at||""}`;item.title=normalizeBookTitle(item.title);if(item.book)item.book.title=normalizeBookTitle(item.book.title);});const books=[...state.resolved,...(state.preview?[state.preview]:[]),...state.recent.map(x=>x.book).filter(Boolean)];books.forEach(b=>{b.title=normalizeBookTitle(b.title);if(b.url)b.url=cleanBookUrl(b.url);if(b.finalUrl)b.finalUrl=cleanBookUrl(b.finalUrl);if(!b.subjectEdited&&b.subject)b.subject=subjectFor(b);if(b.verificationStatus==="trying"&&!Number.isFinite(b.verificationNextAt))b.verificationNextAt=Date.now();});state.unresolved.forEach(item=>{if(!item.sourceUrl)item.sourceUrl=item.url;item.url=cleanBookUrl(item.url);});state.recent.forEach(item=>{if(item.url)item.url=cleanBookUrl(item.url);});
      queueChanged=stripHtmlFields(state)||queueChanged;
      if(queueChanged)await save();
    }let config=saved.frugalConfig||saved.frugalConfigs||{};try{const payload=await chrome.runtime.sendMessage({type:"FRUGAL_GET_CONFIG"});if(payload?.config)config=payload.config;}catch(_){}redditPostUrlTemplate=config.reddit_post_url_template||config.redditPostUrlTemplate||config.post_url_template||redditPostUrlTemplate;if(saved.frugalSubreddit==="r/test")$("subreddit").value="r/test";}catch(e){console.warn(e);}render();await loadCredentials();await refreshCredentialStatus();await drainPendingLinks();resolveQueue();setInterval(resolveQueue,60000);setInterval(processVerificationRetries,60000);}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=="local")return;
  const keys=Object.keys(changes).filter(key=>key.startsWith(PENDING_LINK_PREFIX)&&changes[key].newValue?.url);
  if(keys.length)drainPendingLinks(keys);
});
$("addUrls").addEventListener("click",addUrls);$("urlInput").addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter")addUrls();});$("subreddit").addEventListener("change",()=>chrome.storage.local.set({frugalSubreddit:$("subreddit").value}));$("saveCredentials").addEventListener("click",saveCredentials);$("loadTomlCredentials").addEventListener("click",loadTomlCredentials);$("clearCredentials").addEventListener("click",clearCredentials);init();
