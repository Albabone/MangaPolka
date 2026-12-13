'use strict';

const UnifiedChapters=(()=>{
  function numeric(value){
    const raw=String(value??'').trim().replace(',','.');
    return /^\d+(?:\.\d+)?$/.test(raw)?String(Number(raw)):raw;
  }
  function expected(t){
    const names=titles(t);
    const known=names.map(knownTitle).find(work=>work?.chapterTotal&&(!t.year||t.year===work.year));
    if(known)return known.chapterTotal;
    const keys=names.map(normalizeTitle);
    const sequel=['токийский гуль re','tokyo ghoul re','toukyou kushu re','tokyo kushu re'];
    if(keys.some(key=>sequel.includes(key)))return 179;
    return keys.some(key=>['токийский гуль','tokyo ghoul','toukyou kushu','tokyo kushu'].includes(key))?143:0;
  }
  function merge(editions){
    const numbered=new Map(), extras=[];
    for(const [rank,edition] of editions.entries()){
      for(const row of edition.rows||[]){
        const variant={s:edition.s,t:edition.t,row,label:edition.label,language:edition.language,key:edition.key,rank};
        const n=numeric(row.n),v=numeric(row.v);
        if(n===''){
          if(!extras.some(c=>c.variants[0].s===variant.s&&c.variants[0].row.id===row.id))
            extras.push({...row,id:edition.s.name+'|'+row.id,variants:[variant]});
          continue;
        }
        if(!numbered.has(n))numbered.set(n,new Map());
        const volumes=numbered.get(n);
        if(!volumes.has(v))volumes.set(v,[]);
        if(!volumes.get(v).some(item=>item.s===variant.s&&item.row.id===row.id))volumes.get(v).push(variant);
      }
    }
    const rows=[];
    for(const [n,volumes] of numbered){
      const described=[...volumes.keys()].filter(Boolean);
      if(described.length===1&&volumes.has('')){
        const key=described[0];
        volumes.set(key,[...volumes.get(key),...volumes.get('')]);volumes.delete('');
      }
      for(const [v,variants] of volumes){
        variants.sort((a,b)=>Number(!canRead(a))-Number(!canRead(b))
          ||a.rank-b.rank);
        const first=variants[0].row;
        rows.push({...first,id:'merged:'+v+'|'+n,n,v,label:first.label||'Глава '+n,variants});
      }
    }
    const reset=[...numbered.values()].some(volumes=>[...volumes.keys()].filter(Boolean).length>1);
    if(reset)return ordered([...rows,...extras]);
    return rows.sort((a,b)=>{
      const left=Number(a.n),right=Number(b.n);
      return Number.isFinite(left)&&Number.isFinite(right)?left-right:chapterCollator.compare(a.n,b.n);
    }).concat(ordered(extras));
  }
  function missing(rows,t){
    const volumes=new Map();
    for(const row of rows){
      const n=numeric(row.n),v=numeric(row.v);
      if(!n||!v)continue;
      if(volumes.has(n)&&volumes.get(n)!==v)return [];
      volumes.set(n,v);
    }
    const values=[...new Set(rows.map(c=>Number(numeric(c.n))).filter(n=>n>=1&&Number.isInteger(n)))].sort((a,b)=>a-b);
    const end=expected(t);
    if(!end||end>10000||!values.length)return [];
    const start=1,available=new Set(values);
    const gaps=[];
    for(let n=start;n<=end;n++)if(!available.has(n))gaps.push(n);
    return gaps;
  }
  function route(owner,c){
    if(c?.variants?.length)return owner.routeChoices?.get(c.id)||c.variants[0];
    return {s:owner.s,t:owner.t,row:c,label:owner.s.name};
  }
  function pick(owner,c,variant){
    owner.routeChoices??=new Map();
    owner.routeChoices.set(c.id,variant);
  }
  function label(variant){
    const groups=(variant.row.credits||[]).map(g=>g.name).join(', ');
    return [variant.label,variant.language?.toUpperCase(),groups].filter(Boolean).join(' · ');
  }
  function choose(c){
    const origin=selected;
    if(!origin||!c?.variants?.length)return false;
    openInfo('Источник · '+c.label,box=>{
      if(origin.lastChoice?.id===c.id)box.append(text('p',origin.lastChoice.reason,'note'));
      if(c.variants.length===1)box.append(text('p','Других переводов для этой главы пока нет.','note'));
      for(const variant of c.variants){
        const button=action(label(variant)+(variant.row.url?' · сайт':' · в читалке'),()=>{
          const reading=screen==='reader';
          if(reading)save();
          const last=mark;
          const previous=route(origin,c);
          const ratio=reading&&last?.c===previous.row.id&&last?.pageCount?
            (Number(last.page||0)+Number(last.fraction||0))/last.pageCount:null;
          origin.rejectedRoutes?.delete(c.id);
          origin.readingLanguage=variantLanguage(variant)||null;
          origin.explicitRoute=c.id;
          pick(origin,c,variant);
          $('infoDialog').close();
          start(origin.rows.indexOf(c),ratio===null?null:{...last,switchRatio:Math.max(0,Math.min(.999,ratio))});
        },'suiteButton');
        button.setAttribute('aria-pressed',String(variant===route(origin,c)));
        box.append(button);
      }
    });
    return true;
  }
  function variantLanguage(v){
    return v.row.language||v.language||v.t.editionLanguage||window.SourceManager?.knownLanguage(v.s)||'';
  }
  function wantedLanguage(owner,c){
    const preferred=window.SourceManager?.language()??'ru';
    const current=route(owner,c);
    return owner.readingLanguage||(!owner.t.unified&&current.t.editionLanguage)||
      (preferred==='original'?owner.t.originalLanguage||'ru':preferred||variantLanguage(current)||'ru');
  }
  function sameLanguage(owner,c,v){
    const target=wantedLanguage(owner,c),actual=variantLanguage(v);
    return !actual&&(v===route(owner,c)||v.s===owner.s)||actual===target;
  }
  function rejectRoute(owner,c,variant){
    const inline=(c.variants||[variant]).filter(canRead);
    owner.rejectedRoutes??=new Map();
    const rejected=owner.rejectedRoutes.get(c.id)||new Set();
    rejected.add(variant);owner.rejectedRoutes.set(c.id,rejected);
    return inline.some(v=>sameLanguage(owner,c,v)&&!rejected.has(v));
  }
  function canRead(v){
    return !v.row.url&&!v.s.siteReader&&!v.t.webReader&&typeof v.s.pages==='function';
  }
  const cooldown=new Map();
  let remembered={};
  try{remembered=JSON.parse(localStorage.getItem('workingChapterSourcesV1')||'{}')||{};}catch{}
  const series=owner=>owner.t.canonicalId||window.SourceManager?.catalogIdentity([owner.t])||owner.seriesKey||owner.t.title;
  function persist(owner,variant){
    const key=series(owner)+'|'+variantLanguage(variant);
    const now=Date.now();
    const value={source:variant.s.name,at:now};
    if(remembered[key]?.source===value.source&&now-remembered[key].at<3600000)return;
    const entries=Object.entries(remembered).filter(([id,data])=>id!==key&&now-data.at<14*86400000);
    remembered=Object.fromEntries([...entries.slice(-119),[key,value]]);
    try{localStorage.setItem('workingChapterSourcesV1',JSON.stringify(remembered));}catch{}
  }
  function timeout(job,ms){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Время ожидания источника истекло')),ms);
      Promise.resolve(job).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
    });
  }
  async function resolve(owner,c,token,opening){
    const current=route(owner,c),wanted=wantedLanguage(owner,c);
    const rememberedRoute=remembered[series(owner)+'|'+wanted];
    const until=Date.now()+24000;
    const active=()=>token===session&&Date.now()<until;
    const enabled=window.SourceManager?.enabled();
    const candidates=[current,...(c.variants||[]).filter(v=>v!==current)].filter(v=>
      canRead(v)&&sameLanguage(owner,c,v)&&!owner.rejectedRoutes?.get(c.id)?.has(v)&&
      (!enabled||!sources.includes(v.s)||enabled.includes(v.s)));
    const explicit=v=>v===current&&owner.explicitRoute===c.id;
    const pinned=v=>window.SourceManager?.explicitSource(v.s);
    const recent=v=>rememberedRoute?.source===v.s.name&&Date.now()-rememberedRoute.at<14*86400000;
    candidates.sort((a,b)=>Number(explicit(b))-Number(explicit(a))||
      Number(pinned(b))-Number(pinned(a))||
      (pinned(a)&&pinned(b)?window.SourceManager.sourcePriority(a.s)-window.SourceManager.sourcePriority(b.s):0)||
      Number((cooldown.get(a.s.name)||0)>Date.now())-Number((cooldown.get(b.s.name)||0)>Date.now())||
      Number(recent(b))-Number(recent(a)));
    let failure;
    async function check(variant){
      if(!active())return null;
      try{
        const supplied=variant===current&&opening?.pages?.length;
        const pages=supplied?opening.pages:await timeout(chapterPages(variant.s,variant.row,token,false),7000);
        if(!active())return null;
        if(!pages.length)throw Error('Источник не вернул страницы главы');
        const validation=await verifyChapterPage(variant,pages,opening?.snap,token);
        return {pages,variant,...validation};
      }catch(error){
        failure||=error;
        if(transient(error))cooldown.set(variant.s.name,Date.now()+60000);
        return null;
      }
    }
    function accept(result){
      if(!result||!active())return null;
      if(c.variants)pick(owner,c,result.variant);
      owner.lastChoice={id:c.id,reason:result.variant.s.name+' · '+(
        explicit(result.variant)?'выбран вручную':pinned(result.variant)?'в списке приоритетных источников':
        recent(result.variant)?'недавно открывался для этого произведения':'изображение страницы проверено'
      )};
      cooldown.delete(result.variant.s.name);
      if(!result.variant.row.local){
        persist(owner,result.variant);
        window.SourceManager?.recordReadCheck(result.variant.s,variantLanguage(result.variant),owner.t);
      }
      return result;
    }
    const primary=candidates.shift();
    const first=primary&&accept(await check(primary));
    if(first)return first;
    // Alternate editions are probed in small batches. Keep ordering by preference when both work.
    for(let i=0;i<candidates.length&&active();i+=2){
      const batch=await timeout(Promise.all(candidates.slice(i,i+2).map(check)),Math.max(1,until-Date.now()));
      const successful=accept(batch.find(Boolean));
      if(successful)return successful;
    }
    if(failure)throw failure;
    throw Error('Нет страниц на выбранном языке: '+(window.SourceManager?.labelLang(wanted)||wanted));
  }
  return {merge,missing,route,pick,label,choose,resolve,rejectRoute,numeric,expected,variantLanguage,wantedLanguage,sameLanguage};
})();
window.UnifiedChapters=UnifiedChapters;
