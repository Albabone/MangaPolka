'use strict';

const Catalog=(()=>{
  const host='https://shikimori.io';
  const cacheKey='mangaCatalogV2';
  let cache={};
  try{cache=JSON.parse(localStorage.getItem(cacheKey)||'{}')||{};}catch{}
  const pending=new Map();
  let queue=Promise.resolve(), nextRequest=0;
  const day=86400000;
  const formats=new Set(['manga','manhwa','manhua','one_shot','doujin']);
  const excluded=new Set(['hentai','erotica']);
  const knownGenres=new Map();
  const series=new Map();
  const aliases=new Map();
  const relationNames={
    prequel:'Предыстория',sequel:'Продолжение','spin off':'Спин-офф',
    'alternative version':'Альтернативная история','alternative setting':'Альтернативная история',
    'side story':'Дополнительная история',parent:'Основное произведение',other:'Другая связь',
    'bonus story':'Экстра','extra':'Экстра','full story':'Основное произведение'
  };
  const statusNames={anons:'Анонс',ongoing:'Выходит',released:'Завершено',paused:'Пауза',discontinued:'Прекращено'};
  const keyOf=t=>titles(t).map(normalizeTitle).filter(Boolean);
  function store(path,value,ttl){
    cache[path]={value,expires:Date.now()+ttl};
    const keys=Object.keys(cache).sort((a,b)=>(cache[b]?.expires||0)-(cache[a]?.expires||0));
    let used=0;
    for(const [index,key] of keys.entries()){
      used+=key.length+(JSON.stringify(cache[key])||'').length;
      if(index>=240||used>750000)delete cache[key];
    }
    try{localStorage.setItem(cacheKey,JSON.stringify(cache));}catch{}
  }
  function requestData(path,project,ttl=day){
    const old=cache[path];
    if(old?.expires>Date.now())return Promise.resolve(old.value);
    if(pending.has(path))return pending.get(path);
    const retrieve=async()=>{
      await pause(Math.max(0,nextRequest-Date.now()));
      nextRequest=Date.now()+650;
      try{
        const result=project(await json(host+'/api/'+path,host));
        store(path,result,ttl);return result;
      }catch(e){
        if(/HTTP 429/.test(e.message))nextRequest=Date.now()+3000;
        if(old)return old.value;
        throw e;
      }
    };
    const job=queue.then(retrieve).finally(()=>pending.delete(path));
    pending.set(path,job);queue=job.catch(()=>{});
    return job;
  }
  function genre(g){
    return {id:Number(g.id),name:g.russian||g.name,original:g.name,kind:g.kind};
  }
  function normalize(r){
    if(!r?.id||!formats.has(r.kind))return null;
    const genres=(r.genres||[]).map(genre);
    if(r.is_censored===true||r.is_hentai===true||['rx','r18'].includes(String(r.rating||'').toLowerCase())||genres.some(g=>excluded.has(normalizeTitle(g.original))))return null;
    const score=Number(r.score)||null;
    const votes=(r.rates_scores_stats||[]).reduce((sum,x)=>sum+(Number(x.value)||0),0);
    return {id:Number(r.id),title:r.russian||r.name,names:strings([r.name,r.russian,r.english,r.japanese,r.synonyms,r.license_name_ru]),
      cover:abs(r.image?.original,host),coverSmall:abs(r.image?.preview||r.image?.x96,host),kind:r.kind,status:r.status,score,votes,genres,contentRating:r.rating,popularityCount:(r.rates_statuses_stats||[]).reduce((sum,x)=>sum+(Number(x.value)||0),0),
      summary:String(r.description||'').replace(/\[[^\]]+\]/g,'').slice(0,850),
      year:Number(r.aired_on?.slice(0,4))||null,aired:r.aired_on,chapters:Number(r.chapters)||null};
  }
  function register(t){
    if(!t?.title)return t;
    for(const g of t.genres||[])knownGenres.set(g.id,g);
    const old=series.get(t.id);
    if(!old||t.genres.length||!old.genres.length)series.set(t.id,{...old,...t});
    for(const name of keyOf(t)){
      const previous=aliases.get(name);
      aliases.set(name,previous===undefined||previous===t.id?t.id:null);
    }
    return series.get(t.id);
  }
  async function list(params){
    const query=new URLSearchParams({limit:'24',kind:'manga,manhwa,manhua,one_shot',...params});
    return (await requestData('mangas?'+query,data=>data.map(normalize).filter(Boolean))).map(register);
  }
  async function get(id){
    return register(await requestData('mangas/'+Number(id),normalize,3*day));
  }
  async function resolve(t){
    if(t.catalogId)return get(t.catalogId);
    if(t.malId){
      try{const item=await get(t.malId);if(item)return item;}catch{}
    }
    const keys=keyOf(t);
    const hits=new Set(keys.map(key=>aliases.get(key)).filter(Boolean));
    if(hits.size===1)return get([...hits][0]);
    for(const query of titles(t).slice(0,3)){
      const matches=(await list({search:query,limit:'10'})).filter(row=>keyOf(row).some(key=>keys.includes(key))
        &&(!t.format||publication(row.year,row.kind).format===t.format||row.kind==='one_shot')
        &&(!t.year||!row.year||Math.abs(Number(t.year)-row.year)<=1));
      if(matches.length===1)return get(matches[0].id);
    }
    return null;
  }
  async function authors(id){
    return requestData('mangas/'+Number(id)+'/roles',data=>unique(data.filter(row=>row.person&&
      [...(row.roles||[]),...(row.roles_russian||[])].some(role=>/story|author|writer|original creator|сценар|автор/i.test(role)))
      .map(row=>({id:Number(row.person.id),name:row.person.russian||row.person.name})),row=>row.id),7*day);
  }
  function cachedAuthors(id){return cache['mangas/'+Number(id)+'/roles']?.value||[];}
  async function nearby(id,kind){
    const path='mangas/'+Number(id)+'/'+kind;
    if(kind==='related')return (await requestData(path,data=>data.flatMap(r=>{
      const t=normalize(r.manga),type=normalizeTitle(r.relation);
      return t&&relationNames[type]?[{t,type,label:relationNames[type]}]:[];
    }),3*day)).map(r=>({...r,t:register(r.t)}));
    return (await requestData(path,data=>data.map(normalize).filter(Boolean),3*day)).map(register);
  }
  async function genres(){
    const items=await requestData('genres',data=>data.filter(r=>r.entry_type==='Manga'&&!excluded.has(normalizeTitle(r.name))).map(genre),14*day);
    for(const g of items)knownGenres.set(g.id,g);
    return items;
  }
  const verifiedChronology={
    ids:[11,95210,160786],
    url:'https://www.viz.com/manga-books/shonenjump/section/naruto-boruto',
    label:'Основная история «Наруто» и «Боруто» · VIZ'
  };
  function chronology(id){
    return verifiedChronology.ids.includes(id)?verifiedChronology:null;
  }
  async function readingOrder(current,relations){
    const result={before:[],after:[],partial:false};
    for(const [type,side] of [['prequel','before'],['sequel','after']]){
      let edges=relations;
      const seen=new Set([current.id]);
      for(let limit=0;limit<4;limit++){
        const links=unique(edges.filter(r=>r.type===type&&!seen.has(r.t.id)),r=>r.t.id);
        if(links.length!==1){result.partial||=links.length>1;break;}
        const item=links[0].t;result[side].push(item);seen.add(item.id);
        if(limit===3){result.partial=true;break;}
        try{edges=await nearby(item.id,'related');}catch{result.partial=true;break;}
      }
    }
    const before=result.before.reverse();
    return {rows:[...before,current,...result.after],partial:result.partial};
  }
  const availableCacheKey='mangaAvailableV1';
  let availableCache={};
  try{availableCache=JSON.parse(localStorage.getItem(availableCacheKey)||'{}')||{};}catch{}
  const availabilityJobs=new Map();
  async function availability(t){
    const primary=(window.SourceManager?.enabled()||[lib,re,shi]).filter(s=>[lib,re,shi,OpenCatalogs.mangaDex,OpenCatalogs.official].includes(s));
    const cacheId=t.id+'|'+primary.map(source=>source.name).sort().join('|');
    const previous=availableCache[cacheId];
    if(previous&&previous.expires>Date.now())return previous.names;
    if(availabilityJobs.has(cacheId))return availabilityJobs.get(cacheId);
    const job=(async()=>{
      const keys=keyOf(t);
      const query=t.title;
      const hosts=await Promise.all(primary.map(async source=>{
        try{
          const hits=await lookup(source,query);
          return hits.some(row=>row.id&&row.count!==0&&keyOf(row).some(k=>keys.includes(k)))?source.name:null;
        }catch{return null;}
      }));
      const names=hosts.filter(Boolean);
      availableCache[cacheId]={names,expires:Date.now()+(names.length?2*day:3600000)};
      for(const id of Object.keys(availableCache).sort((a,b)=>availableCache[b].expires-availableCache[a].expires).slice(160))delete availableCache[id];
      try{localStorage.setItem(availableCacheKey,JSON.stringify(availableCache));}catch{}
      return names;
    })().finally(()=>availabilityJobs.delete(cacheId));
    availabilityJobs.set(cacheId,job);return job;
  }
  for(const entry of Object.values(cache)){
    if(entry?.value?.genres&&Array.isArray(entry.value.genres))register(entry.value);
  }
  return {host,list,get,resolve,nearby,authors,genres,readingOrder,chronology,availability,cachedAuthors,knownGenres,series,aliases,keyOf,statusNames};
})();
