(() => {
  const clean = v => String(v || "").replace(/\s+/g, " ").trim();
  const uniq = arr => {
    const seen = new Set();
    return arr.filter(x => { const k = `${x.name.toLowerCase()}|${x.role.toLowerCase()}`; if (!x.name || seen.has(k)) return false; seen.add(k); return true; });
  };
  function retailerFor(host) {
    if (/(^|\.)amazon\.[a-z.]+$/i.test(host)) return "Amazon";
    if (/(^|\.)play\.google\.com$/i.test(host)) return "Google Play";
    if (/(^|\.)books\.apple\.com$/i.test(host)) return "Apple";
    if (/(^|\.)kobo\.com$/i.test(host)) return "Kobo";
    if (/(^|\.)barnesandnoble\.com$/i.test(host)) return "B&N";
    return "";
  }
  function title() {
    for (const sel of ["#ebooksProductTitle", "#productTitle", "#title h1", "main h1"]) {
      const n = document.querySelector(sel), v = clean(n?.textContent);
      if (v && v.length < 500 && !/^(chat history|amazon\.com|robot check|captcha)$/i.test(v)) return v;
    }
    return clean(document.querySelector('meta[property="og:title"]')?.content || document.title);
  }
  function creators() {
    const out = [], add = (name, role="Author", source="page") => {
      name = clean(name).replace(/^by\s+/i, "").replace(/\s*\([^)]*\)\s*$/, "");
      role = clean(role || "Contributor");
      if (name && name.length < 120 && !/^(see all|more|visit the)/i.test(name)) out.push({name, role, source});
    };
    const byline = document.querySelector("#bylineInfo");
    if (byline) {
      byline.querySelectorAll("a").forEach(a => {
        const m = clean(a.parentElement?.textContent).match(/\((Author|Editor|Translator|Illustrator|Narrator|Contributor)\)/i);
        add(a.textContent, m?.[1] || "Contributor", "byline");
      });
      if (!byline.querySelector("a")) {
        const re=/([^,()]+?)\s*\((Author|Editor|Translator|Illustrator|Narrator|Contributor)\)/gi;
        let m; const value=clean(byline.textContent).slice(0,4000);
        while((m=re.exec(value))) add(m[1],m[2],"byline");
      }
    }
    document.querySelectorAll(".authorNameLink, a.contributorNameID, #contributors a").forEach(a => {
      const m=clean(a.parentElement?.textContent).match(/\((Author|Editor|Translator|Illustrator|Narrator|Contributor)\)/i);
      add(a.textContent,m?.[1]||"Contributor","author-link");
    });

    // JSON-LD is useful, but bound both input size and traversal to avoid walking
    // arbitrarily large recommendation/product graphs on retailer pages.
    let visited=0;
    const walk=(o,depth=0)=>{
      if(!o||typeof o!=="object"||depth>8||visited++>1200)return;
      if(Array.isArray(o)){for(const item of o.slice(0,100))walk(item,depth+1);return;}
      for(const key of ["author","creator","contributor"]){
        if(!o[key])continue;
        const people=Array.isArray(o[key])?o[key].slice(0,30):[o[key]];
        for(const p of people)add(typeof p==="string"?p:p?.name,key==="author"?"Author":"Contributor","JSON-LD");
      }
      for(const [key,value] of Object.entries(o)){
        if(value&&typeof value==="object"&&!["offers","review","aggregateRating","image","potentialAction"].includes(key))walk(value,depth+1);
      }
    };
    document.querySelectorAll('script[type="application/ld+json"]').forEach(s=>{
      if(s.textContent.length>262144)return;
      try{walk(JSON.parse(s.textContent));}catch(_){}
    });

    // Role labels occur in the product-detail/contributor regions. Avoid a
    // document-wide scan of every span on pages with very large DOMs.
    const roleRoots=["#bylineInfo","#contributors","#detailBullets_feature_div","#bookDetails_feature_div","#productDetails_detailBullets_sections1"];
    for(const rootSelector of roleRoots){
      const root=document.querySelector(rootSelector);if(!root)continue;
      root.querySelectorAll("span").forEach(s=>{
        const m=clean(s.textContent).match(/^\((Author|Editor|Translator|Illustrator|Narrator|Contributor)\),?$/i);
        if(!m)return;
        let n=s.previousElementSibling;
        for(let i=0;n&&i<3;i++,n=n.previousElementSibling){const v=clean(n.textContent);if(v){add(v,m[1],"role-label");break;}}
      });
    }
    return uniq(out);
  }
  const excluded = n => !n || !!n.closest?.("#kindleRewardsRedemptionBalanceTrackerSection, [id^='sp_detail'], .sp_offerVertical, .s-sponsored, [data-component-type='sp-sponsored-result'], [id*='recommendation'], [class*='recommendation'], [id*='carousel'], [class*='carousel']");
  const amount = raw => { const s=clean(raw); const m=s.match(/(?:[$£€]\s*)?\d+(?:[.,]\d{1,2})?/); return m ? m[0].replace(/\s/g,"") : ""; };
  function price() {
    // Legacy BeautifulSoup method: locate kindlePriceLabel, then inspect following content.
    const legacy=document.querySelector(".kindlePriceLabel");
    if(legacy){ let text=clean(legacy.textContent); let p=amount(text); if(p)return p; let n=legacy; for(let i=0;i<8&&n;i++,n=n.nextElementSibling){p=amount(n?.textContent);if(p)return p;} }
    // Current selected Kindle format: the purchase price is in the "to buy" message,
    // not the slot-price span when Kindle Unlimited is offered.
    const selected=[...document.querySelectorAll('a.a-button-text[aria-checked="true"], .a-button-selected a.a-button-text')];
    for(const a of selected){
      const extra=a.querySelector(".slot-extraMessage, .kindleExtraMessage");
      const extraText=clean(extra?.textContent);
      const buy=extraText.match(/(?:or\s*)?([$£€]\s*\d+(?:[.,]\d{1,2})?)\s*to\s*buy/i);
      if(buy)return buy[1].replace(/\s/g,"");
      const slot=a.querySelector(".slot-price");
      const node=slot?.querySelector(".ebook-price-value, .a-color-price");
      if(node && !excluded(node)){const p=amount(node.getAttribute("aria-label")||node.textContent);if(p)return p;}
      if(slot){const p=amount(slot.textContent);if(p && !/0(?:\.00)?/.test(p))return p;}
    }
    for(const sel of [".ebook-price-value", 'input[name="displayedPrice"]', 'input[name$=".displayedPrice.value"]', "#price_inside_buybox", "#corePrice_feature_div .a-offscreen", "#corePriceDisplay_desktop_feature_div .a-offscreen", "#ebooksProductPrice"]) {
      for(const n of document.querySelectorAll(sel)){if(excluded(n))continue;const p=amount(n.getAttribute("aria-label")||n.value||n.content||n.getAttribute("content")||n.textContent);if(p)return p;}
    }
    // General selectors only after product-specific methods; exclude points/recommendations.
    for(const sel of [".kindlePriceLabel", "#kindle-price", "[itemprop='price']", "[data-a-color='price'] .a-offscreen", ".a-price .a-offscreen"]) {
      for(const n of document.querySelectorAll(sel)){if(excluded(n))continue;const p=amount(n.getAttribute("aria-label")||n.value||n.content||n.textContent);if(p)return p;}
    }
    return "";
  }
  function extract() {
    const retailer=retailerFor(location.hostname);
    const creatorsFound=creators();
    let finalPrice=price();
    return {title:title(), price:finalPrice, creators:creatorsFound, finalUrl:location.href, retailer,
      checkpoint:/captcha|robot check|sorry/i.test(document.title)};
  }
  chrome.runtime.onMessage.addListener(msg => msg?.type === "FRUGAL_EXTRACT" ? Promise.resolve(extract()) : undefined);
})();
