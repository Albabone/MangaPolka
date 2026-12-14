'use strict';

const SourceManager=(()=>{
  const key='mangaSourcesV1', statusKey='mangaSourceStatusV1';
  const all=()=>sources.filter(source=>source&&typeof source.search==='function'&&typeof source.chapters==='function');
  const defaults={disabled:[],priority:[],language:'ru'};
  let config={...defaults};
  let savedStatuses={};
  try{
    const old=JSON.parse(localStorage.getItem(key)||'null');
    if(old)config={...defaults,...old};
    else config.priority=JSON.parse(localStorage.getItem('sourcePins')||'[]');
    savedStatuses=JSON.parse(localStorage.getItem(statusKey)||'{}');
  }catch{}
  const language=()=>config.language;
  const langs={ru:'Русский',en:'Английский',ja:'Японский',ko:'Корейский',zh:'Китайский','zh-hk':'Китайский (традиц.)',uk:'Украинский',es:'Испанский',fr:'Французский',pt:'Португальский',de:'Немецкий',id:'Индонезийский',vi:'Вьетнамский',th:'Тайский'};
  const defaultLanguage={'Mango Lite':'ru','MangaLib':'ru','ReManga':'ru','ReadManga':'ru','Авторский Комикс':'ru','MangaTL':'ru','Desu':'ru','Manga-Shi':'ru','МангаПоиск':'ru','MangaHub':'ru'};
  const labelLang=code=>langs[code]||(code?code.toUpperCase():'Язык неизвестен');
  const lookupRows=new Map(),checking=new Map();
  let settingsRevision=0;
  let cacheStatusTimer=0,searchController=null;
  function cancelSearch(){searchController?.abort();searchController=null;generation++;}
  const date=value=>value&&!Number.isNaN(Date.parse(value))?new Date(value).toLocaleDateString('ru-RU'):'';
  const normalized=t=>titles(t).map(normalizeTitle).filter(Boolean);
  function number(value){
    const raw=String(value??'').trim().replace(',','.');
    if(!raw)return '';
    return /^\d+(?:\.\d+)?$/.test(raw)?String(Number(raw)):raw.toLocaleLowerCase('ru');
  }
  function editionId(source,t){
    return source.name+'|'+t.id;
  }
  function order(){
    return unique([...config.priority,...all().filter(s=>s.openApi).map(s=>s.name),...all().map(source=>source.name)],value=>value).filter(name=>all().some(s=>s.name===name));
  }
  function enabled(){
    return order().filter(name=>!config.disabled.includes(name)).map(name=>all().find(s=>s.name===name));
  }
  function sourcePriority(source){
    const index=order().indexOf(source.name);
    return index<0?Number.MAX_SAFE_INTEGER:index;
  }
  function rankLang(code,t){
    const wanted=config.language==='original'?t.originalLanguage:config.language;
    if(!wanted)return 0;
    return code===wanted?0:code==='ru'?1:code==='en'?2:3;
  }
  function compare(a,b){
    return Number(!a.rows.length)-Number(!b.rows.length)||rankLang(a.language,a.t)-rankLang(b.language,b.t)
      ||sourcePriority(a.s)-sourcePriority(b.s)||b.rows.length-a.rows.length||String(b.updated).localeCompare(String(a.updated));
  }
  function saveSettings(){
    localStorage.setItem(key,JSON.stringify(config));lookupRows.clear();settingsRevision++;
    window.personalChanged?.();window.LibraryPlus?.scheduleBackup();window.LibraryPlus?.syncWatches?.();
  }
  function rememberStatus(source,error,sourceResult=false){
    const prior=savedStatuses[source.name];
    if(!error&&sourceResult&&prior?.ok&&Date.now()-prior.at<3600000)return;
    savedStatuses[source.name]={...prior,ok:!error,at:Date.now(),message:error?message(error):''};
    clearTimeout(cacheStatusTimer);
    cacheStatusTimer=setTimeout(()=>{try{localStorage.setItem(statusKey,JSON.stringify(savedStatuses));}catch{}},350);
  }
  const proofKey='mangaRecentReadProofsV1';
  let proofs={};
  try{proofs=JSON.parse(localStorage.getItem(proofKey))||{};}catch{}
  function hasReadProof(t){
    const row=proofs[catalogIdentity([t])];
    return !!row&&row.at>Date.now()-14*86400000&&enabled().some(s=>s.name===row.source);
  }
  function recordReadCheck(source,lang,title){
    if(!all().includes(source))return;
    if(title?.title){
      const key=catalogIdentity([title]),now=Date.now();
      if(!proofs[key]||proofs[key].source!==source.name||now-proofs[key].at>3600000){
        const recent=Object.entries(proofs).filter(([id,p])=>id!==key&&p.at>now-14*86400000);
        proofs=Object.fromEntries([...recent.slice(-199),[key,{source:source.name,at:now,language:lang}]]);
        try{localStorage.setItem(proofKey,JSON.stringify(proofs));}catch{}
      }
    }
    const previous=savedStatuses[source.name];
    if(previous?.readLanguage===lang&&Date.now()-previous.readAt<3600000)return;
    savedStatuses[source.name]={...previous,readAt:Date.now(),readLanguage:lang};
    clearTimeout(cacheStatusTimer);
    cacheStatusTimer=setTimeout(()=>{try{localStorage.setItem(statusKey,JSON.stringify(savedStatuses));}catch{}},350);
  }
  async function check(source,force=false){
    if(checking.has(source.name))return checking.get(source.name);
    const previous=savedStatuses[source.name];
    if(!force&&previous?.at&&Date.now()-previous.at<6*3600000)return previous;
    const job=(async()=>{
      try{
        if(source.check)await source.check();
        else await source.search(source.name==='MangaTL'?'Боевой континент':'Наруто');
        rememberStatus(source,null);
      }catch(error){rememberStatus(source,error);}
      return savedStatuses[source.name];
    })().finally(()=>checking.delete(source.name));
    checking.set(source.name,job);return job;
  }
  function extendsTitle(main,base){
    const words=main.replaceAll(' ','');
    const prefix=base.replaceAll(' ','');
    return main.startsWith(base+' ')||(prefix.length>=7&&words!==prefix&&words.startsWith(prefix));
  }
  function workRecord(t){
    const direct=knownTitle(t.title);
    if(direct)return direct;
    const matches=unique(titles(t).map(knownTitle).filter(Boolean),item=>item.title);
    if(matches.length!==1)return null;
    const keys=normalized(matches[0]),main=normalizeTitle(t.title);
    return keys.some(key=>extendsTitle(main,key))?null:matches[0];
  }
  function externalIds(t){
    const id=value=>String(value||'').trim().replace(/^kitsu:/,'');
    return {mal:id(t.malId),kitsu:id(t.kitsu?t.id:t.kitsuId),dex:id(t.mangaDexId),shikimori:id(t.catalogId||t.shikimoriId)};
  }
  function authorKeys(t){
    return strings([t.author,t.authors||[]].flat(Infinity).map(author=>typeof author==='string'?author:author?.name)).map(normalizeTitle);
  }
  function compatible(a,b){
    if(/\+\s*$/.test(a.title)!==/\+\s*$/.test(b.title))return false;
    const left=externalIds(a),right=externalIds(b);
    if(Object.keys(left).some(key=>left[key]&&right[key]&&left[key]!==right[key]))return false;
    const first=workRecord(a),second=workRecord(b);
    if(first&&second&&first!==second)return false;
    const fa=a.format||publication(a.year,a.kind).format,fb=b.format||publication(b.year,b.kind).format;
    if(fa&&fb&&fa!==fb)return false;
    if(a.year&&b.year&&Math.abs(Number(a.year)-Number(b.year))>1)return false;
    const creators=authorKeys(a),otherCreators=authorKeys(b);
    // Compare author lists when the names use the same script.
    const latin=key=>/^[\p{Script=Latin} 0-9]+$/u.test(key);
    const cyrillic=key=>/^[\p{Script=Cyrillic} 0-9]+$/u.test(key);
    if([latin,cyrillic].some(check=>creators.some(check)&&otherCreators.some(check)&&
      !creators.some(name=>otherCreators.includes(name)||otherCreators.includes(name.split(' ').reverse().join(' ')))))return false;
    return true;
  }
  function sameWork(t,other){
    if(!compatible(t,other))return false;
    const a=externalIds(t),b=externalIds(other);
    if(Object.keys(a).some(key=>a[key]&&a[key]===b[key]))return true;
    const first=workRecord(t),second=workRecord(other);
    if(first&&first===second)return true;
    const main=normalizeTitle(t.title),otherMain=normalizeTitle(other.title);
    if(main===otherMain)return !!main;
    // A broad franchise alias must not collapse entries for distinct stories.
    if(first&&!second&&normalized(first).some(key=>extendsTitle(otherMain,key)))return false;
    if(second&&!first&&normalized(second).some(key=>extendsTitle(main,key)))return false;
    const qualifier=/\b(?:sequel|spin off|side story|gaiden|prequel|zero|quest|extra|web ?comic|redraw|remake)\b|(?:квест|спин офф|гайдэн|предыстория|продолжение|история|веб ?комикс|ремейк)/i;
    if((qualifier.test(main)||qualifier.test(otherMain))&&
      !(normalized(t).includes(otherMain)&&normalized(other).includes(main)))return false;
    return normalized(t).some(key=>normalized(other).includes(key));
  }
  function workMatcher(t){
    const names=new Set(normalized(t)),known=workRecord(t);
    const ids=Object.entries(externalIds(t)).filter(([,value])=>value);
    return other=>{
      const named=normalized(other).some(name=>names.has(name));
      if(!named&&!(known&&known===workRecord(other))){
        if(!ids.length)return false;
        const candidate=externalIds(other);
        if(!ids.some(([key,value])=>candidate[key]===value))return false;
      }
      return sameWork(t,other);
    };
  }
  function catalogIdentity(rows){
    const known=rows.map(workRecord).find(Boolean);
    if(known)return 'series:'+normalizeTitle(known.title);
    const ids=rows.map(externalIds);
    for(const key of ['mal','shikimori','kitsu','dex']){
      const value=ids.find(row=>row[key])?.[key];
      if(value)return key+':'+value;
    }
    const names=unique(rows.flatMap(normalized),value=>value).sort();
    const format=rows.map(t=>t.format).find(Boolean)||'';
    const year=rows.map(t=>Number(t.year)).filter(Boolean).sort((a,b)=>a-b)[0]||'';
    return ['names',names[0],format,year].join(':');
  }
  let catalogLinks={};
  let catalogWrite;
  try{catalogLinks=JSON.parse(localStorage.getItem('mangaCatalogLinksV1')||'{}')||{};}catch{}
  function catalogIdFor(entries){
    const rows=entries.map(e=>e.t);
    const calculated=catalogIdentity(rows);
    const keys=entries.map(e=>editionId(e.s,e.t));
    // Provider IDs are only linked after the metadata compatibility check in mergeHits.
    const previous=unique(keys.map(key=>catalogLinks[key]).filter(Boolean),value=>value);
    const id=calculated.startsWith('series:')||previous.length!==1?calculated:previous[0];
    if(keys.some(key=>catalogLinks[key]!==id)){
      for(const key of keys)catalogLinks[key]=id;
      for(const key of Object.keys(catalogLinks).slice(0,Math.max(0,Object.keys(catalogLinks).length-1200)))delete catalogLinks[key];
      clearTimeout(catalogWrite);
      catalogWrite=setTimeout(()=>{try{localStorage.setItem('mangaCatalogLinksV1',JSON.stringify(catalogLinks));}catch{}},600);
    }
    return id;
  }
  async function limited(items,task,width=3){
    let next=0;
    const output=[];
    await Promise.all(Array.from({length:Math.min(width,items.length)},async()=>{
      while(next<items.length){
        const index=next++;
        output[index]=await task(items[index]);
      }
    }));
    return output;
  }
  function mergeHits(hits,query){
    const groups=[];
    const key=normalizeTitle(query);
    for(const entry of hits){
      const t=entry.t;
      if(!t?.title||excludedTitle(t.title))continue;
      const candidates=groups.filter(g=>g.entries.some(e=>sameWork(t,e.t))&&g.entries.every(e=>compatible(t,e.t)));
      const group=candidates.length===1?candidates[0]:{entries:[]};
      if(!group.entries.length)groups.push(group);
      if(!group.entries.some(e=>editionId(e.s,e.t)===editionId(entry.s,t)))group.entries.push(entry);
    }
    for(const group of groups){
      const orderEntries=group.entries;
      group.exact=orderEntries.some(e=>normalized(e.t).includes(key)||workRecord(e.t)===knownTitle(query)&&!!knownTitle(query));
      orderEntries.sort((a,b)=>Number(normalized(b.t).includes(key))-Number(normalized(a.t).includes(key))
        ||Number(!!b.t.cover)-Number(!!a.t.cover)||sourcePriority(a.s)-sourcePriority(b.s));
      const picked=orderEntries[0];
      const docs=orderEntries.map(entry=>entry.t);
      const known=docs.map(workRecord).find(Boolean);
      group.t={...picked.t,title:known?.title||picked.t.title,
        names:strings([known?.names,docs.map(titles)]),canonicalId:catalogIdFor(orderEntries)};
      group.canonicalId=group.t.canonicalId;
      group.coverSource=picked.s;
    }
    return groups.sort((a,b)=>Number(b.exact)-Number(a.exact)||b.entries.length-a.entries.length||a.t.title.localeCompare(b.t.title,'ru'));
  }
  async function aliases(query,seed,knownDocs=[]){
    const q=normalizeTitle(query);
    const original=seed||{title:query};
    const candidates=[...knownDocs,...(window.GitHubCatalog?.metadata(query)||[])];
    const lookupName=workRecord(original)&&/^[^a-z]+$/i.test(query)?titles(workRecord(original)).find(name=>/[a-z]{3}/i.test(name)):null;
    const meta=await Promise.allSettled([
      OpenCatalogs.kitsu(lookupName||query),
      typeof Catalog!=='undefined'?Catalog.resolve(original):Promise.resolve(null)
    ]);
    if(meta[0].status==='fulfilled')candidates.push(...meta[0].value);
    if(meta[1].status==='fulfilled'&&meta[1].value){
      const fromCatalog=meta[1].value;
      candidates.push({...fromCatalog,description:fromCatalog.summary});
    }
    const exact=candidates.filter(t=>sameWork(t,original));
    const result=exact.every(a=>exact.every(b=>compatible(a,b)))?exact:[];
    return {terms:strings([query,titles(original),result.map(t=>titles(t))]).slice(0,8),
      metadata:result.find(t=>t.description||t.cover)||null,q};
  }
  async function findMatches(source,seeds,expected,signal){
    const results=[];
    let error=null;
    for(const q of seeds){
      try{
        const rows=await lookup(source,q,signal);
        const exact=rows.filter(t=>sameWork(t,expected));
        results.push(...exact.map(t=>({s:source,t})));
        if(exact.length)break;
      }catch(e){error=e;if(e.name==='AbortError'||e.access||e.sourceUnavailable||/HTTP 40[13]|UnknownHost/.test(e.message))break;}
    }
    if(!results.length&&error)throw error;
    return results;
  }
  function deadline(task,milliseconds){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Время ожидания источника истекло')),milliseconds);
      Promise.resolve(task).then(result=>{clearTimeout(timer);resolve(result);},
        error=>{clearTimeout(timer);reject(error);});
    });
  }
  function sourceOptions(s,t){
    const cacheKey=editionId(s,t)+'|'+config.language;
    const now=Date.now();
    const previous=lookupRows.get(cacheKey);
    if(previous&&previous.expires>now)return previous.job;
    const job=deadline(s.editions?s.editions({...t},config.language):(async()=>{
      const work={...t},rows=await s.chapters(work);
      const lang=work.language||rows.find(c=>c.language)?.language||defaultLanguage[s.name]||'';
      const updated=rows.map(c=>c.updated||c.published||'').sort().at(-1)||work.updated||'';
      return [{key:s.name+'|'+lang,label:s.name,language:lang,rows,updated,title:work}];
    })(),22000).then(result=>{
      if(result.length&&result.every(edition=>edition.error))rememberStatus(s,result[0].error,true);
      else rememberStatus(s,null,true);
      if(!result.length)return [{s,t,rows:[],key:s.name,label:s.name,language:'',updated:''}];
      return result.map(e=>({...e,s,t:{...t,...e.title}}));
    }).catch(error=>{
      if(!error.access)rememberStatus(s,error,true);
      if(lookupRows.get(cacheKey)?.job===job)lookupRows.delete(cacheKey);
      return [{s,t,rows:[],key:s.name,label:s.name,language:'',error}];
    });
    lookupRows.set(cacheKey,{job,expires:now+5*60000});
    if(lookupRows.size>80)lookupRows.delete(lookupRows.keys().next().value);
    return job;
  }
  function describe(edition){
    const dateLabel=date(edition.updated);
    const when=dateLabel?'обновлено '+dateLabel:'дата неизвестна';
    if(edition.error)return message(edition.error);
    if(edition.url&&!edition.rows.length)return 'Чтение у издателя · число глав неизвестно';
    return labelLang(edition.language)+' · '+edition.rows.length+' гл. в списке · '+when;
  }
  function optionsFor(work){
    return limited(work.entries.filter(v=>enabled().includes(v.s)),v=>sourceOptions(v.s,v.t))
      .then(rows=>rows.flat().sort(compare));
  }
  function seriesTitle(work,edition){
    const identity=window.ReadingStatsKey?.(work.t)||normalizeTitle(work.t.title);
    return {...edition.t,title:work.t.title,names:strings([titles(work.t),titles(edition.t)]),
      editionLanguage:edition.language,editionKey:edition.key,workKey:identity,canonicalId:work.canonicalId||work.t.canonicalId,sourceWork:work,description:edition.t.description||work.t.description||work.metadata?.description};
  }
  function openEdition(work,edition){
    if(edition.url&&(!edition.rows.length||edition.error)){App.openSite(edition.url);return;}
    if(!edition.rows.length)return;
    const t=seriesTitle(work,edition);
    const parent=screen==='history'||screen==='saved'?screen:'home';
    work.selected=edition;
    return openTitle(edition.s,t,edition.rows,[],parent);
  }
  function listRow(edition,fn,selectedEdition){
    const row=text('div','','sourceEdition');
    const label=edition.label;
    const info=text('div','','sourceEditionInfo');
    info.append(text('strong',label),text('small',describe(edition),'note'));
    row.append(info);
    if(edition.rows.length||edition.url){
      const button=action(edition===selectedEdition&&!edition.error?'Выбран':edition.url&&(!edition.rows.length||edition.error)?'На сайте':'Выбрать',fn,'suiteButton');
      if(edition===selectedEdition&&!edition.error)button.disabled=true;
      row.append(button);
    }
    return row;
  }
  function searchWorks(hits,query,metadata,localRows=window.GitHubCatalog?.results(query)||[]){
    const groups=mergeHits(hits,query);
    if(metadata?.title&&!groups.some(work=>sameWork(work.t,metadata))&&!excludedTitle(metadata.title)){
      const known=workRecord(metadata);
      const adapter={name:metadata.kitsu?'Kitsu · метаданные':'Shikimori · метаданные',
        ref:metadata.kitsu?'https://kitsu.app/':'https://shikimori.io/'};
      groups.unshift({t:{...metadata,title:known?.title||metadata.title,canonicalId:catalogIdentity([metadata])},
        coverSource:adapter,entries:[],metadata,exact:true});
    }
    const catalogSource={name:'Каталог GitHub · сведения',ref:'https://github.com/'};
    for(const entry of localRows){
      if(!groups.some(group=>sameWork(group.t,entry))&&!excludedTitle(entry.title)){
        groups.push({t:{...entry,discoveryHint:true,
          canonicalId:catalogIdentity([entry])},coverSource:catalogSource,entries:[],exact:false});
      }
    }
    return groups;
  }
  function overviewOf(work){
    const primary=work.entries[0];
    const detailsMeta=work.metadata;
    const t={...work.t,
      description:work.t.description||detailsMeta?.description,
      cover:work.t.cover||detailsMeta?.cover};
    overview(primary?.s||work.coverSource,t,work.t.title);
  }
  function waitingDialog(title,label){
    const indicator=text('p',label,'note');
    openInfo(title,body=>body.append(indicator));
    return indicator;
  }
  async function openWork(work){
    if(!work.entries.length){
      await openTitle(work.coverSource,{...work.t,metadataOnly:true},[]);
      $('chapterEmpty').textContent='Найдены сведения о произведении. Списка глав в подключённых источниках пока нет.';
      return;
    }
    overviewOf(work);
    const revision=navigationVersion;
    const indicator=waitingDialog('Источники · '+work.t.title,'Проверяем списки глав…');
    const active=()=>revision===navigationVersion&&indicator.isConnected&&$('infoDialog').open;
    const requestedLanguage=entry=>entry.t.language||(entry.t.languages?.includes(config.language)?config.language:defaultLanguage[entry.s.name]||'');
    const entries=work.entries.filter(entry=>enabled().includes(entry.s)).sort((a,b)=>
      rankLang(requestedLanguage(a),a.t)-rankLang(requestedLanguage(b),b.t)||sourcePriority(a.s)-sourcePriority(b.s));
    let onEdition=()=>{};
    const settled=new Map();
    function loadEntry({s,t}){
      const id=editionId(s,t);
      return sourceOptions(s,t).then(editions=>{
        settled.set(id,editions);
        work.editions=[...settled.values()].flat().filter(e=>enabled().includes(e.s)).sort(compare);
        onEdition();return editions;
      });
    }
    const jobs=entries.map(loadEntry);
    const discovery=navigator.onLine!==false&&entries.length&&(work.pendingSearch||window.UnifiedChapters?.expected(work.t))
      ?deadline(getWork(entries[0].s,{...work.t,sourceWork:work}),16000).catch(()=>work)
      :Promise.resolve(work);
    const allJobs=Promise.all([
      Promise.all(jobs),
      discovery.then(found=>{
        const started=new Set(entries.map(({s,t})=>editionId(s,t)));
        return Promise.all(found.entries.filter(({s,t})=>enabled().includes(s)&&!started.has(editionId(s,t)))
          .map(loadEntry));
      })
    ]).then(()=>work.editions||[]);
    const usable=rows=>[...(rows||[])].sort(compare).find(e=>e.rows.length);
    let first=jobs.length?usable(await Promise.race([jobs[0],pause(3500).then(()=>null)])):null;
    if(!active())return;
    if(!first&&jobs.length){
      first=await Promise.any([...jobs,allJobs].map(async job=>{
        const item=usable(await job);
        if(!item)throw Error('Список пуст');
        return item;
      })).catch(()=>null);
    }
    if(!active())return;
    $('infoDialog').close();
    if(first){
      const combined=()=>window.UnifiedChapters?.merge(work.editions||[first])||first.rows;
      const t=seriesTitle(work,first);work.selected=first;t.unified=true;
      let rendered=work.editions;
      await openTitle(first.s,t,combined());
      const owner=selected;
      function updateRows(){
        if(selected!==owner||selected?.t!==t||rendered===work.editions)return;
        rendered=work.editions;
        if(screen==='details'){
          selected.rows=combined();renderChapters(selected.s,selected.t,selected.rows,true);
        }else if(screen==='reader')owner.updatedRows=combined();
      }
      onEdition=updateRows;updateRows();
      void allJobs.then(updateRows);
      return;
    }
    const editions=await allJobs;
    openInfo('Источники · '+work.t.title,body=>{
      if(!editions.length)body.append(text('p','Подключённые источники не вернули главы.','note'));
      for(const row of editions)body.append(listRow(row,()=>{$('infoDialog').close();openEdition(work,row);}));
      if(editions.every(e=>!e.rows.length&&!e.url))body.append(action('Повторить поиск',()=>{$('infoDialog').close();lookupRows.clear();$('search').requestSubmit();},'suiteButton'));
    });
  }
  const settledSearches=new Map();
  async function search(event){
    event.preventDefault();
    const input=$('query').value.trim();if(!input)return;
    cancelSearch();const controller=new AbortController();searchController=controller;
    window.Experience?.beginSearch(input);
    const seed=chosen||currentHints.find(t=>normalized(t).includes(normalizeTitle(input)))||knownTitle(input)||{title:input};
    const query=chosen&&input.includes(' / ')?chosen.title:input;
    const list=enabled(), token=++generation;
    const cacheKey=JSON.stringify([normalizeTitle(query),normalizeTitle(seed.title),window.SearchPlus?.adultEnabled(),list.map(s=>s.name)]);
    const recentSearch=settledSearches.get(cacheKey);
    const cached=recentSearch&&Date.now()-recentSearch.at<90000?recentSearch:null;
    const catalogEntries=window.GitHubCatalog?.entries(query,true)||[];
    const hits=new Map(catalogEntries.map(entry=>[editionId(entry.s,entry.t),entry]));
    const catalogKeys=new Set(hits.keys());
    function addHits(entries){
      for(const entry of entries){
        const key=editionId(entry.s,entry.t);
        if(!catalogKeys.has(key))hits.set(key,entry);
      }
    }
    if(cached&&Date.now()-cached.at<90000)addHits(cached.hits);
    $('query').value=query;hideHints();$('query').blur();clearOverview();
    if(hits.size){
      revealTitlePanel();$('titlePanel').classList.remove('revealed');
    }else prepareTitlePanel();
    $('personalHome').hidden=true;$('support').hidden=true;$('homeShortcuts').hidden=true;$('welcome').hidden=true;$('resultsHeading').hidden=false;
    const results=$('results'), count=$('count');
    results.replaceChildren();count.textContent='Ищем по источникам…';
    count.classList.add('searching');
    if(!list.length){count.classList.remove('searching');count.textContent='Источники выключены';revealTitlePanel();
      results.append(action('Настроить источники',showSettings,'suiteButton'));return;}
    const first=new Map(),errors=new Map(cached?.errors),cards=new Map();
    let aliasResult=cached?.expanded,completed=0,timer=0,searchComplete=false;
    const filteredDocs=new Map();
    let localPage=window.GitHubCatalog?.page?.(query,null,40);
    const localRows=localPage?.rows.slice()||window.GitHubCatalog?.results(query)||[];
    let visible=40,remote=null,remoteSlots=[],remoteBusy=false;
    const remoteIds=new Set(localRows.map(row=>row.id));
    const failedPages=new Set();
    let dexOffset=cached?.dexOffset||0,dexBusy=false,filterBusy=false,manifestFailed=false;
    const dex=list.find(s=>s.name==='MangaDex');
    const docKey=w=>JSON.stringify([w.canonicalId||w.t.canonicalId,w.entries.map(e=>editionId(e.s,e.t)).sort()]);
    const groupsNow=()=>searchWorks(hits.values(),query,aliasResult?.metadata,localRows);
    const unchecked=groups=>window.SearchPlus?.hasFilters()?groups.filter(w=>!filteredDocs.has(docKey(w))):[];
    async function checkBatch(){
      if(filterBusy||!window.SearchPlus?.hasFilters())return;
      filterBusy=true;
      try{
        const batch=unchecked(groupsNow()).slice(0,40);
        await SearchPlus.enrich(batch,controller.signal);
        if(token!==generation||controller.signal.aborted)return;
        for(const work of batch)filteredDocs.set(docKey(work),{filterMeta:work.filterMeta,editions:work.editions});
      }finally{filterBusy=false;}
    }
    const retry=action('Поиск неполный · повторить загрузку каталога',()=>{
      if(manifestFailed){manifestFailed=false;void directory();}
      if(failedPages.size){remoteSlots.unshift(...failedPages);failedPages.clear();void readRemote();}
      retry.remove();
    },'suiteButton');
    async function directory(){
      try{
        const manifest=await GitHubCatalog.browseSegments(GitHubCatalog.repo(),controller.signal);
        if(token!==generation||controller.signal.aborted)return;
        remote=manifest;remoteSlots=remote.candidates(query);await readRemote();
      }catch{if(token===generation&&!controller.signal.aborted){manifestFailed=true;paint();}}
    }
    async function readRemote(){
      if(remoteBusy||!remoteSlots.length||controller.signal.aborted)return;
      remoteBusy=true;
      const batch=remoteSlots.splice(0,2);
      try{
        const results=await Promise.allSettled(batch.map(i=>remote.read(i)));
        if(token!==generation||controller.signal.aborted)return;
        for(const [index,result] of results.entries()){
          if(result.status!=='fulfilled'){failedPages.add(batch[index]);continue;}
          const find=DiscoveryIndex.build(result.value);
          let cursor=null;
          do{
            const page=find.page(query,cursor,100);
            for(const row of page.rows)if(!remoteIds.has(row.id)){remoteIds.add(row.id);localRows.push(row);}
            cursor=page.next;
          }while(cursor);
        }
      }finally{remoteBusy=false;if(token===generation)paint();}
    }
    const more=action('Ещё результаты',async()=>{
      if(filterBusy||remoteBusy||dexBusy)return;
      more.disabled=true;
      if(unchecked(groupsNow()).length){
        await checkBatch();visible+=40;paint();return;
      }
      if(token!==generation)return;
      if(localPage?.next){
        localPage=GitHubCatalog.page(query,localPage.next,40);
        localRows.push(...localPage.rows);
      }
      if(remoteSlots.length)await readRemote();
      if(dexOffset&&dex&&token===generation){
        dexBusy=true;
        try{
          const rows=await deadline(dex.search(query,controller.signal,dexOffset),16000);
          if(token!==generation||controller.signal.aborted)return;
          addHits(rows.map(t=>({t,s:dex})));
          dexOffset=rows.nextOffset||0;
          errors.delete(dex);
        }catch(error){errors.set(dex,error);count.textContent='Не удалось загрузить страницу MangaDex. Повторите попытку.';}
        finally{dexBusy=false;}
      }
      if(token!==generation||controller.signal.aborted)return;
      await checkBatch();
      visible+=40;
      paint();
    },'suiteButton');
    function paint(){
      if(token!==generation||screen!=='home')return;
      const groups=searchWorks(hits.values(),query,aliasResult?.metadata,localRows);
      for(const work of groups){const cache=filteredDocs.get(docKey(work));if(cache){work.filterMeta=cache.filterMeta;work.editions=cache.editions;}}
      const filtered=groups.filter(work=>(!window.Experience||Experience.catalogFormat(work.t,work))&&(!window.SearchPlus||SearchPlus.accept(work.t,work)));
      const shown=SearchPlus.sorted(filtered,query).slice(0,visible);
      window.SearchPlus?.results(shown);
      const active=new Set();
      let previous=null;
      for(const work of shown){
        if(work.exact)work.metadata=aliasResult?.metadata;
        work.pendingSearch=!searchComplete;
        let key=work.canonicalId||work.t.canonicalId||work.t.title;
        if(active.has(key))key+='|'+work.entries.map(entry=>editionId(entry.s,entry.t)).join(',');
        active.add(key);
        let view=cards.get(key);
        if(!view){
          const card=text('section','','card multiWork');
          const cover=text('span','','matchCover'), title=text('span','','matchTitle');
          const layout=action('',()=>openWork(view.work),'matchLayout browseResultButton');
          layout.dataset.access='3';
          layout.append(cover,title);card.append(layout);
          view={card,layout,cover,title};cards.set(key,view);
        }
        view.work=work;
        if(view.title.textContent!==work.t.title){
          view.title.textContent=work.t.title;
          view.layout.setAttribute('aria-label','Открыть '+work.t.title);
        }
        const covers=work.entries.map(({s,t})=>coverLocation(t.coverSmall||t.cover,s.ref)).filter(Boolean);
        paintCover(view.cover,{...work.t,cover:work.t.cover||work.metadata?.cover,alternateCovers:covers},work.coverSource);
        const next=previous?previous.nextElementSibling:results.firstElementChild;
        if(next!==view.card)results.insertBefore(view.card,next);
        previous=view.card;
      }
      for(const [key,view] of cards)if(!active.has(key)){view.card.remove();cards.delete(key);}
      const pending=unchecked(groups).length;
      const incomplete=manifestFailed||failedPages.size;
      const canPage=filtered.length>visible||localPage?.next||remoteSlots.length||dexOffset||pending;
      if(canPage)results.append(more);else more.remove();
      if(incomplete)results.append(retry);else retry.remove();
      if(shown.length||canPage||incomplete)revealTitlePanel();
      more.disabled=remoteBusy||filterBusy||dexBusy||!searchComplete;
      more.textContent=pending?'Проверить ещё · осталось '+pending:'Ещё результаты';
      if(searchComplete&&!shown.length&&(pending||incomplete))count.textContent='Проверены не все результаты';
      if(shown.length)results.querySelector('.noSearchResults')?.remove();
      if(searchComplete&&shown.length)count.textContent=shown.length+' тайтл(ов) · '+(list.length-errors.size)+' из '+list.length+' источников ответили';
      return shown.length;
    }
    function repaint(){if(!timer)timer=setTimeout(()=>{timer=0;paint();},cards.size?100:0);}
    paint();
    if(query.length>=2&&window.GitHubCatalog?.repo()&&GitHubCatalog.browseSegments){
      void directory();
    }
    const main=cached?Promise.resolve():limited(list,async s=>{
      if(controller.signal.aborted)return;
      try{
        const rows=await deadline(lookup(s,query,controller.signal),16000);
        if(s===dex)dexOffset=rows.nextOffset||0;
        first.set(s,rows);
        addHits(rows.map(t=>({t,s})));
        rememberStatus(s,null,true);
      }catch(error){if(!controller.signal.aborted){errors.set(s,error);rememberStatus(s,error,true);}}
      if(token!==generation||screen!=='home')return;
      completed++;count.textContent='Проверено '+completed+' из '+list.length;repaint();
    },4);
    const aliasesJob=cached?Promise.resolve(cached.expanded):aliases(query,seed).catch(()=>({terms:[query],metadata:null}));
    const [expanded]=await Promise.all([aliasesJob,main]);
    if(token!==generation||screen!=='home')return;
    aliasResult=expanded;
    const named={...seed,names:strings([titles(seed),expanded.terms])};
    const terms=expanded.terms.filter(name=>normalizeTitle(name)!==normalizeTitle(query)).slice(0,4);
    if(!cached&&terms.length){
      count.textContent='Ищем по альтернативным названиям…';
      await limited(list.filter(s=>!errors.has(s)&&!(first.get(s)||[]).some(t=>sameWork(t,named))),async s=>{
        if(controller.signal.aborted)return;
        try{addHits(await deadline(findMatches(s,terms,named,controller.signal),16000));repaint();}catch{}
      },4);
    }
    if(token!==generation||screen!=='home')return;
    clearTimeout(timer);
    if(window.SearchPlus?.hasFilters()){
      count.textContent='Сверяем фильтры…';
      await checkBatch();
      if(token!==generation||screen!=='home')return;
    }
    searchComplete=true;
    if(hits.size&&hits.size<=160&&!errors.size){
      settledSearches.delete(cacheKey);
      settledSearches.set(cacheKey,{at:cached?.at||Date.now(),errors,expanded,dexOffset,hits:[...hits.values()]});
      if(settledSearches.size>12)settledSearches.delete(settledSearches.keys().next().value);
    }
    const total=paint();
    count.classList.remove('searching');
    count.textContent=total?total+' тайтл(ов) · '+(list.length-errors.size)+' из '+list.length+' источников ответили':'Совпадений нет';
    if(!total&&(more.isConnected||retry.isConnected))count.textContent='Проверены не все результаты';
    else if(!total){
      revealTitlePanel();
      const fix=window.SearchPlus?.correction(query);if(fix)results.append(fix);
      results.append(text('p',errors.size?'Часть источников сейчас недоступна. Попробуйте другое название или проверьте подключения.':'Попробуйте русское, английское или оригинальное название.','note noSearchResults'));
    }
    if(errors.size){
      const summary=text('details','','sourceErrors');
      summary.append(text('summary','Не удалось подключиться: '+errors.size));
      for(const [s,error] of errors)summary.append(text('p',s.name+' · '+message(error),'note'));
      results.append(summary);
    }
    const last=latestReading(named);
    if(last&&readingSource(last)&&total){
      const matched=mergeHits(hits.values(),query).find(work=>sameWork(work.t,named));
      if(matched){
        overviewOf(matched);
        const resume=$('savedContinue');resume.hidden=false;resume.textContent='Продолжить';
        resume.setAttribute('aria-label','Продолжить · '+last.label);resume.onclick=()=>resumeAt(last,'home');
      }
    }
  }
  async function getWork(s,t){
    const base=t.sourceWork||{t,entries:[{s,t}],coverSource:s};
    for(const link of window.GitHubCatalog?.entries(t)||[])if(!base.entries.some(entry=>entry.s===link.s&&entry.t.id===link.t.id))base.entries.push(link);
    const already=new Set(base.entries.map(row=>row.s.name));
    if(enabled().every(source=>already.has(source.name)))return base;
    if(!enabled().length)return base;
    const extra=await aliases(t.title,t).catch(()=>({terms:[]}));
    const requested=strings([titles(t),extra.terms]).slice(0,3);
    const expected={...t,names:requested};
    const found=await limited(enabled().filter(source=>!already.has(source.name)),source=>deadline(findMatches(source,requested,expected),9000).catch(()=>[]));
    base.entries.push(...found.flat());
    base.t={...base.t,names:strings([titles(t),base.entries.map(entry=>titles(entry.t)),requested])};
    base.metadata=extra.metadata;return base;
  }
  function showSourcePicker(s,t){
    const stamp=navigationVersion;
    const indicator=waitingDialog('Источники · '+t.title,'Ищем другие издания…');
    void (async()=>{
      const work=await getWork(s,t);
      const options=await optionsFor(work);
      if(stamp!==navigationVersion||!indicator.isConnected||!$('infoDialog').open)return;
      work.editions=options;const box=$('dialogBody');box.replaceChildren();
      if(!options.length)box.append(text('p','Нет включённых источников для этого тайтла.','note'));
      for(const edition of options){
        box.append(listRow(edition,()=>{$('infoDialog').close();openEdition(work,edition);},work.selected));
      }
    })();
  }
  async function findChapterAlternatives(s,t,snap,active){
    if(s===window.LibraryPlus?.offline||!enabled().length||!snap.n||navigator.onLine===false)return null;
    const known=knownTitle(cleanReadingTitle(t));
    const queryTitle={...t,title:known?.title||cleanReadingTitle(t),names:strings([titles(t),known?.names])};
    const base=[...(t.sourceWork?.entries||[{s,t:queryTitle}]),...(window.GitHubCatalog?.entries(queryTitle)||[])];
    const bySource=new Map();
    for(const entry of base)if(enabled().includes(entry.s)&&sameWork(entry.t,queryTitle)){
      if(!bySource.has(entry.s))bySource.set(entry.s,[]);
      bySource.get(entry.s).push(entry);
    }
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),23000);
    try{
      const meta=await deadline(aliases(queryTitle.title,queryTitle),3500).catch(()=>({terms:[]}));
      const terms=strings([titles(queryTitle),meta.terms]).slice(0,4);
      const expected={...queryTitle,names:terms};
      const gathered=[];
      const collect=limited(enabled(),async source=>{
        if(!active()||controller.signal.aborted)return [];
        const entries=bySource.get(source)||await deadline(findMatches(source,terms,expected,controller.signal),7500).catch(()=>[]);
        if(!active()||controller.signal.aborted)return [];
        const rows=await Promise.all(entries.slice(0,2).map(entry=>deadline(sourceOptions(entry.s,entry.t),9500).catch(()=>[])));
        gathered.push(...rows.flat());
      });
      const linked=window.LinkImport?.linkedEditions(queryTitle).then(rows=>gathered.push(...rows)).catch(()=>{})||Promise.resolve();
      await deadline(Promise.all([collect,linked]),20000).catch(()=>{});
      if(!active())return null;
      const editions=gathered.sort(compare);
      const rows=UnifiedChapters.merge(editions);
      const candidate=matchChapter(snap,snap.from||[snap],rows);
      return candidate?{work:{t:queryTitle,entries:base,editions},rows,candidate}:null;
    }finally{clearTimeout(timer);controller.abort();}
  }
  async function recoverChapter(s,t,snap,active){
    const result=await findChapterAlternatives(s,t,snap,active);
    if(!active())return true;
    if(!result)return false;
    const {work,rows,candidate}=result;
    const internal=candidate.variants.filter(v=>!v.row.url&&!v.s.siteReader&&!v.t.webReader&&
      (v.s.name!==snap.s||v.row.id!==snap.c));
    const wanted=snap.lang||UnifiedChapters.wantedLanguage({s,t},snap);
    const alternative=internal.find(v=>UnifiedChapters.variantLanguage(v)===wanted);
    if(!alternative)return false;
    const title={...t,webReader:false,sourceWork:work,unified:true};
    const owner=selected={s,t:title,rows,seriesKey:snap.seriesKey};
    owner.readingLanguage=wanted;
    UnifiedChapters.pick(owner,candidate,alternative);
    renderChapters(s,title,rows);
    start(rows.indexOf(candidate),{...snap,switchRatio:positionRatio(snap)});
    return true;
  }
  function synopsis(description){
    const target=$('editionSynopsis'),body=$('editionSynopsisBody');
    if(!description){target.hidden=true;target.open=false;body.textContent='';return;}
    body.textContent=plainDescription(description);target.hidden=!body.textContent;
  }
  function detail(s,t){
    const root=$('titleSources');root.replaceChildren();root.hidden=!s?.chapters;
    synopsis(t.description);
    if(root.hidden)return;
    const work=t.sourceWork;
    const current=work?.selected;
    if(current)root.append(text('p',t.unified?'Общий список · '+(work.editions?.filter(e=>e.rows.length).length||1)+' изданий':current.label+' · '+describe(current),'note'));
    const count=new Set(work?.entries?.map(entry=>entry.s.name)||[s.name]).size;
    if(!current&&count>1)root.append(text('p',count+' '+(count===2||count===3||count===4?'источника':'источников'),'note'));
    root.append(action('Источники и переводы',()=>showSourcePicker(s,t),'suiteButton'));
  }
  const linkKey='mangaEditionChapterLinksV1';
  let linked={};
  try{linked=JSON.parse(localStorage.getItem(linkKey)||'{}')||{};}catch{}
  function identityKey(t,source,chapter){
    return source.name+'|'+t.id+'|'+chapter.id;
  }
  function identity(t,c,s){
    return linked[identityKey(t,s,c)]||'';
  }
  function setIdentity(origin,c,edition,next){
    const part=identity(origin.t,c,origin.s)||(String(c.v||'').replace(',','.')+'|'+String(c.n).replace(',','.'));
    const last=identityKey(origin.t,origin.s,c),target=identityKey(edition.t,edition.s,next);
    if(linked[last]===part&&linked[target]===part)return;
    linked[last]=part;linked[target]=part;
    const keys=Object.keys(linked);
    for(const key of keys.slice(0,Math.max(0,keys.length-800)))delete linked[key];
    try{localStorage.setItem(linkKey,JSON.stringify(linked));}catch{}
  }
  function matchChapter(c,from,to){
    const n=number(c.n),v=number(c.v);
    if(!n)return null;
    const candidates=to.filter(row=>number(row.n)===n);
    const exact=candidates.filter(row=>number(row.v)===v);
    if(exact.length===1)return exact[0];
    if(candidates.length!==1||from.filter(row=>number(row.n)===n).length!==1)return null;
    const candidate=candidates[0];
    return v&&number(candidate.v)?null:candidate;
  }
  function positionRatio(snap){
    if(Number.isFinite(snap.switchRatio))return snap.switchRatio;
    return snap.pageCount?Math.max(0,Math.min(.999,((snap.page||0)+(snap.fraction||0))/snap.pageCount)):0;
  }
  function resumeSpot(owner){
    const work=owner?.t.sourceWork,snap=work?latestReading(work.t):null;
    if(!snap||!snap.n)return null;
    const prev=work.editions?.find(e=>e.s.name===snap.s&&e.t.id===snap.id&&(!snap.lang||!e.language||e.language===snap.lang));
    const exact=owner.rows.filter(c=>number(c.n)===number(snap.n)&&number(c.v)===number(snap.v));
    const match=exact.length===1?exact[0]:prev?matchChapter(snap,prev.rows,owner.rows):null;
    if(!match)return null;
    if(snap.s===owner.s.name&&snap.c===match.id)return {index:owner.rows.indexOf(match),snap};
    const source=readingSource(snap);
    if(source)setIdentity({s:source,t:{id:snap.id}},{...snap,id:snap.c},{s:owner.s,t:owner.t},match);
    return {index:owner.rows.indexOf(match),snap:{...snap,switchRatio:positionRatio(snap)}};
  }
  function switchPicker(chapter){
    const origin=selected;
    const updated=chapter&&origin?.updatedRows&&matchChapter(chapter,origin.rows,origin.updatedRows);
    if(updated?.variants?.length>chapter?.variants?.length){
      chapter.variants=updated.variants;
      UnifiedChapters.pick(origin,chapter,updated.variants.find(v=>v.row.id===mark?.c&&v.s.name===mark?.s)||updated.variants[0]);
    }
    if(window.UnifiedChapters?.choose(chapter))return;
    if(!origin||!chapter)return;
    const stamp=session;
    const indicator=waitingDialog('Переводы · '+chapter.label,'Подбираем ту же главу…');
    void (async()=>{
      const work=await getWork(origin.s,origin.t);
      const editions=await optionsFor(work);
      if(stamp!==session||screen!=='reader'||!indicator.isConnected||!$('infoDialog').open)return;
      const body=$('dialogBody');body.replaceChildren();
      const others=editions.filter(e=>!(e.s===origin.s&&e.t.id===origin.t.id&&
        (!origin.t.editionKey||e.key===origin.t.editionKey)));
      if(!others.length)body.append(text('p','Других доступных переводов пока не найдено.','note'));
      for(const edition of others){
        const row=text('div','','sourceEdition'),info=text('div','','sourceEditionInfo');
        info.append(text('strong',edition.label),text('small',describe(edition),'note'));row.append(info);
        const match=matchChapter(chapter,origin.rows,edition.rows);
        if(match){
          const button=action('Перейти к главе',async()=>{
            button.disabled=true;button.textContent='Проверяем…';
            try{if(!edition.s.siteReader&&!match.url)await probeChapter(edition.s,match);}
            catch(e){if(button.isConnected){button.disabled=false;button.textContent='Повторить';info.append(text('small',message(e),'error'));}return;}
            if(stamp!==session||screen!=='reader'||!button.isConnected||!$('infoDialog').open)return;
            save();
            const samePosition=mark?.s===origin.s.name&&mark.c===chapter.id?mark:null;
            const ratio=samePosition?positionRatio(samePosition):0;
            const snap=samePosition?{...samePosition,switchRatio:ratio}:null;
            setIdentity(origin,chapter,edition,match);
            $('infoDialog').close();work.selected=edition;
            const t=seriesTitle(work,edition);
            selected={s:edition.s,t,rows:edition.rows,seriesKey:t.workKey};
            renderChapters(edition.s,t,edition.rows);
            if(edition.s.siteReader||match.url)show('details');
            start(edition.rows.indexOf(match),snap);
          },'suiteButton');
          row.append(button);
        }else if(edition.rows.length||edition.url){
          row.append(action(edition.rows.length?'К списку глав':'На сайте',()=>{
            save();$('infoDialog').close();openEdition(work,edition);
          },'suiteButton'));
        }
        body.append(row);
      }
    })();
  }
  function chapterCredit(c,source,variantLabel){
    const slot=$('readerSourceCredit');
    const display=c?source.name+'|'+c.id:'';
    if(slot.dataset.currentCredit===display)return;
    slot.dataset.currentCredit=display;slot.replaceChildren();
    slot.hidden=!display;
    if(slot.hidden)return;
    if(source.name==='MangaDex')slot.append(action('MangaDex',()=>App.openSite(source.chapterUrl(c)),'creditLink'));
    else slot.append(text('span',variantLabel||source.name,'note'));
    for(const group of c.credits||[])slot.append(group.url?action(group.name,()=>App.openSite(group.url),'creditLink'):text('span',group.name,'note'));
  }
  async function checks(force){
    const stamp=settingsRevision;
    const list=enabled();
    let next=0;
    const worker=async()=>{
      for(let i=next++;i<list.length;i=next++){
        if(document.hidden||stamp!==settingsRevision)return;
        const source=list[i];
        await check(source,force);
        if(screen==='sourceSettings')drawStatus(source.name);
      }
    };
    return Promise.all(Array.from({length:Math.min(3,list.length)},worker));
  }
  function drawStatus(name){
    const node=[...$('sourceSettingsBody').querySelectorAll('[data-health]')].find(el=>el.dataset.health===name);
    if(!node)return;
    const state=savedStatuses[name];
    node.textContent=config.disabled.includes(name)?'Выключен':checking.has(name)?'Проверяем…':!state?.at?'Каталог ещё не проверяли'
      :(state.ok?'Каталог отвечает':state.message||'Нет ответа')+' · '+new Date(state.at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
    if(state?.readAt&&!config.disabled.includes(name))node.textContent+=' · Страница '+labelLang(state.readLanguage)+': '+new Date(state.readAt).toLocaleDateString('ru-RU');
  }
  function settings(){
    const body=$('sourceSettingsBody');body.replaceChildren();
    const prefs=text('label','','sourceLanguage');
    const select=document.createElement('select');select.setAttribute('aria-label','Предпочитаемый язык');
    for(const [code,label] of [['ru','Русский'],['en','Английский'],['original','Язык оригинала'],['','Любой'],...Object.entries(langs).filter(([code])=>code!=='ru'&&code!=='en')])select.add(new Option(label,code));
    select.value=config.language;
    select.onchange=()=>{config.language=select.value;saveSettings();};
    prefs.append(text('strong','Предпочитаемый язык'),select);body.append(prefs);
    body.append(text('p','Меняйте порядок стрелками. Язык имеет приоритет. Если его нет, показываются другие переводы. Проверка оценивает доступность каталога.','note'));
    const tools=text('div','','graphTools');
    tools.append(action('Проверить все',async()=>{
      await checks(true);for(const s of all())drawStatus(s.name);
    },'suiteButton'),action('Обновить список',async()=>{
      searchCache.clear();settledSearches.clear();lookupRows.clear();settings();await checks(true);for(const s of all())drawStatus(s.name);
    },'suiteButton'));body.append(tools);
    for(const [index,name] of order().entries()){
      const source=all().find(s=>s.name===name);
      const card=text('section','','suiteCard sourceSetting');
      const header=text('label','','sourceToggle'),checkbox=document.createElement('input');checkbox.type='checkbox';
      checkbox.checked=!config.disabled.includes(name);
      checkbox.onchange=()=>{
        config.disabled=config.disabled.filter(item=>item!==name);
        if(!checkbox.checked)config.disabled.push(name);
        saveSettings();settings();
        if(checkbox.checked)void check(source).then(()=>drawStatus(name));
      };
      header.append(checkbox,text('strong',name));
      const health=text('p','','note');health.dataset.health=name;
      const buttons=text('div','','graphTools');
      for(const [offset,label] of [[-1,'Выше'],[1,'Ниже']]){
        const button=action(label,()=>{
          const sequence=order(),i=sequence.indexOf(name),j=i+offset;
          [sequence[i],sequence[j]]=[sequence[j],sequence[i]];config.priority=sequence;saveSettings();settings();
        },'suiteButton');
        button.disabled=offset<0?!index:index===order().length-1;
        button.setAttribute('aria-label',name+' · '+label);buttons.append(button);
      }
      buttons.append(action('Проверить',async()=>{
        const job=check(source,true);drawStatus(name);await job;drawStatus(name);
      },'suiteButton'));
      const remoteIssue=window.GitHubCatalog?.issue(name);
      if(remoteIssue)card.append(text('small','Проверка GitHub · '+remoteIssue.reason,'note'));
      card.append(header,health,text('small',source.openApi?(source.siteReader?'Главы на сайтах издателей':'Открытый API · чтение в приложении'):'Подключение из прежней версии','note'),buttons);
      body.append(card);drawStatus(name);
    }
  }
  async function findTitleEditions(item){
    const names=titles(item).slice(0,3);
    const hits=await Promise.all(enabled().slice(0,5).map(source=>findMatches(source,names,item).catch(()=>[])));
    const candidates=unique([...(window.GitHubCatalog?.entries(item)||[]),...hits.flat()],({s,t})=>editionId(s,t));
    const batches=await Promise.all(candidates.slice(0,5).map(({s,t})=>sourceOptions(s,t)));
    return batches.flat();
  }
  async function recent(item){
    const known=latestReading(item);
    const names=titles(item).slice(0,2);
    const selected=enabled().slice(0,3);
    const hits=await Promise.all(selected.map(async source=>{
      if(known&&known.s===source.name)return [{s:source,t:{...item,id:known.id,editionLanguage:known.lang}}];
      return findMatches(source,names,item).catch(()=>[]);
    }));
    const [rows,linked]=await Promise.all([
      Promise.all(hits.flat().slice(0,4).map(({s,t})=>sourceOptions(s,t))),
      window.LinkImport?.linkedEditions(item)||[]
    ]);
    rows.push(linked);
    return window.UnifiedChapters?.merge(rows.flat().filter(e=>e.rows.length))||[];
  }
  function showSettings(){
    show('sourceSettings');settings();void checks(false);
  }
  $('sourceSettingsToggle').onclick=showSettings;
  $('readerSource').onclick=()=>switchPicker(selected?.rows[currentIndex]);
  addEventListener('online',()=>{if(screen==='sourceSettings')void checks(false);});
  setInterval(()=>{if(screen==='home'&&!$('welcome').hidden&&!document.hidden)void checks(false);},30*60000);
  function diagnosticLines(){
    return all().map(source=>{
      const status=savedStatuses[source.name];
      const result=status?.at?(status.ok?'поиск ответил':(String(status.message).match(/HTTP [0-9]{3}/)?.[0]||'ошибка подключения')):'ещё не проверен';
      return 'Устройство · '+source.name+' · '+result+(status?.readAt?' · открытие главы '+new Date(status.readAt).toLocaleDateString('ru'):'');
    });
  }
  return {hasReadProof,diagnosticLines,cancelSearch,enabled,explicitSource:s=>config.priority.includes(s.name),sourcePriority,sameWork,workMatcher,catalogIdentity,search,language,labelLang,recordReadCheck,detail,switchPicker,matchChapter,mergeHits,identity,chapterCredit,showSettings,showSourcePicker,synopsis,resumeSpot,recent,openWork,editions:optionsFor,knownLanguage:s=>defaultLanguage[s.name],findTitleEditions,recoverChapter,findChapterAlternatives,loadEdition:sourceOptions};
})();
window.SourceManager=SourceManager;
