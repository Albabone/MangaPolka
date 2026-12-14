'use strict';

const OpenCatalogs=(()=>{
  const api='https://api.mangadex.org',dexSite='https://mangadex.org',kitsuSite='https://kitsu.app';
  const ratings=['safe','suggestive'];
  const searchRatings=()=>window.SearchPlus?.adultEnabled()?ratings.concat('erotica','pornographic'):ratings;
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const mangaById=new Map(), queryCache=new Map(), feedCache=new Map(), recentCache=new Map();
  const publishers={
    'mangaplus.shueisha.co.jp':{name:'MANGA Plus',home:'https://mangaplus.shueisha.co.jp/'},
    'kmanga.kodansha.com':{name:'K MANGA',home:'https://kmanga.kodansha.com/'},
    'www.viz.com':{name:'VIZ',home:'https://www.viz.com/'},
    'www.webtoons.com':{name:'WEBTOON',home:'https://www.webtoons.com/'},
    'webtoons.com':{name:'WEBTOON',home:'https://www.webtoons.com/'}
  };
  function memo(cache,key,load,ttl,max=42){
    const previous=cache.get(key);
    if(previous&&previous.expires>Date.now())return previous.job;
    const job=load().catch(error=>{if(cache.get(key)?.job===job)cache.delete(key);throw error;});
    cache.delete(key);cache.set(key,{job,expires:Date.now()+ttl});
    if(cache.size>max)cache.delete(cache.keys().next().value);
    return job;
  }
  function params(values,lists={}){
    const p=new URLSearchParams(values);
    for(const [name,items] of Object.entries(lists))for(const item of items)p.append(name+'[]',item);
    return p;
  }
  function publisherLink(value,chapterOnly=false){
    const url=abs(value,dexSite);
    if(!url)return null;
    const parsed=new URL(url),host=parsed.hostname,path=parsed.pathname;
    if(!publishers[host]||path==='/')return null;
    if(host==='mangaplus.shueisha.co.jp'&&!(chapterOnly?/^\/viewer\/\d+\/?$/:/^\/(?:viewer|titles)\/\d+\/?$/).test(path))return null;
    if(host==='kmanga.kodansha.com'&&!(chapterOnly?/^\/title\/\d+\/episode\/\d+\/?$/:/^\/title\/\d+(?:\/episode\/\d+)?\/?$/).test(path))return null;
    if(host.endsWith('webtoons.com')&&(!parsed.searchParams.has('title_no')||(chapterOnly&&!parsed.searchParams.has('episode_no'))))return null;
    if(host==='www.viz.com'&&chapterOnly&&!/^\/(?:shonenjump|vizmanga)\/.+\/chapter\//.test(path))return null;
    return url;
  }
  function manga(row,allowed){
    const a=row.attributes||{};
    if(!uuid.test(row.id)||!allowed.includes(a.contentRating))return null;
    const translations=[a.title,...(a.altTitles||[])].filter(Boolean);
    const all=translations.flatMap(t=>Object.values(t));
    const find=key=>translations.find(t=>t[key])?.[key];
    const title=find('ru')||find('en')||Object.values(a.title||{})[0]||all[0];
    if(!title)return null;
    const filename=row.relationships?.find(item=>item.type==='cover_art')?.attributes?.fileName;
    const cover=filename?'https://uploads.mangadex.org/covers/'+row.id+'/'+enc(filename)+'.256.jpg':null;
    const language=a.originalLanguage;
    const format={ko:'манхва',ja:'манга',zh:'маньхуа','zh-hk':'маньхуа'}[language];
    const authors=row.relationships?.filter(link=>link.type==='author').map(link=>link.attributes?.name).filter(Boolean)||[];
    const t={id:row.id,mangaDexId:row.id,authors,title,names:strings([title,all]),cover,year:a.year,format,
      contentRating:a.contentRating,tags:(a.tags||[]).map(tag=>tag.attributes?.name?.en).filter(Boolean),demographic:a.publicationDemographic,originalLanguage:language,languages:(a.availableTranslatedLanguages||[]).filter(Boolean),
      description:a.description?.ru||a.description?.en||'',malId:Number(a.links?.mal)||null,
      publisherUrl:publisherLink(a.links?.engtl),publicUrl:dexSite+'/title/'+row.id};
    mangaById.set(t.id,t);if(mangaById.size>180)mangaById.delete(mangaById.keys().next().value);return t;
  }
  function searchDex(query,signal,offset=0){
    const allowed=searchRatings();
    const load=async()=>{
      const rows=await json(api+'/manga?'+params({title:query,limit:24,offset,'order[relevance]':'desc'},{contentRating:allowed,includes:['cover_art','author']}),'','',signal);
      if(!Array.isArray(rows.data))throw Error('MangaDex вернул неизвестный формат каталога');
      const q=normalizeTitle(query);
      const items=rows.data.map(row=>manga(row,allowed)).filter(Boolean).sort((a,b)=>Number(titles(b).some(n=>normalizeTitle(n)===q))-Number(titles(a).some(n=>normalizeTitle(n)===q)));
      if(rows.data.length&&offset+rows.data.length<Math.min(rows.total,10000))
        items.nextOffset=offset+rows.data.length;
      return items;
    };
    return signal?load():memo(queryCache,allowed.join()+normalizeTitle(query)+"|"+offset,load,180000);
  }
  async function getDex(t){
    if(!uuid.test(t.id))throw Error('Неизвестный идентификатор MangaDex');
    if(mangaById.has(t.id)&&searchRatings().includes(mangaById.get(t.id).contentRating))return mangaById.get(t.id);
    const data=await json(api+'/manga/'+t.id+'?'+params({},{includes:['cover_art','author']}));
    const entry=manga(data.data,searchRatings());
    if(!entry)throw Error('Тайтл недоступен в каталоге');
    return entry;
  }
  function groupRows(rows,external){
    const groups=new Map();
    for(const c of rows){
      const site=external?publishers[new URL(c.url).hostname]:null;
      const group=!external&&c.credits?.length?c.credits.map(team=>team.name).join(' / '):'';
      const key=(site?.name||'MangaDex')+'|'+c.language+(group?'|'+group:'');
      if(!groups.has(key))groups.set(key,{key,label:site?.name||(group?'MangaDex · '+group:'MangaDex'),language:c.language,rows:[],updated:''});
      const g=groups.get(key);
      g.rows.push(c);
      if(c.updated>g.updated)g.updated=c.updated;
    }
    for(const g of groups.values())g.rows=cleanChapters(g.rows.sort((a,b)=>String(b.updated).localeCompare(String(a.updated))));
    return [...groups.values()];
  }
  async function readFeed(t,preferred,externalOnly=false){
    const work=await getDex(t);
    const listed=work.languages;
    const wanted=preferred==='original'?work.originalLanguage:preferred;
    const selected=!wanted?[]:[...new Set([wanted,'ru','en',work.originalLanguage].filter(lang=>lang&&listed.includes(lang)))];
    if(wanted&&!selected.length&&listed[0])selected.push(listed[0]);
    const key=t.id+'|'+selected.join(',')+'|'+Number(externalOnly);
    return memo(feedCache,key,async()=>{
      let internal=[],external=[],offset=0;
      for(let page=0;page<20;page++){
        const query=params({limit:500,offset,includeExternalUrl:externalOnly?1:0,'order[chapter]':'asc'},
          {contentRating:[work.contentRating],includes:['scanlation_group'],translatedLanguage:selected});
        const data=await json(api+'/manga/'+t.id+'/feed?'+query);
        if(!Array.isArray(data.data))throw Error('MangaDex вернул неизвестный формат глав');
        for(const row of data.data){
          const a=row.attributes||{};
          if(!uuid.test(row.id)||!a.translatedLanguage||(a.readableAt&&Date.parse(a.readableAt)>Date.now()))continue;
          const link=publisherLink(a.externalUrl,true);
          if(a.externalUrl&&!link)continue;
          if(!link&&!a.pages)continue;
          const label=(a.chapter?'Глава '+a.chapter:'Глава без номера')+(a.title?' · '+a.title:'');
          const item={...chapter(link||row.id,a.chapter,a.volume,label),url:link,
            language:a.translatedLanguage,updated:a.publishAt||a.readableAt||'',
            credits:(row.relationships||[]).filter(g=>g.type==='scanlation_group'&&g.attributes?.name)
              .map(g=>({name:g.attributes.name,url:dexSite+'/group/'+g.id}))};
          if(link)external.push(item);else internal.push(item);
        }
        offset+=data.data.length;
        if(!data.data.length||offset>=data.total)break;
      }
      return {work,internal:groupRows(internal,false),external:groupRows(external,true)};
    },600000,24);
  }
  function byLanguage(groups,wanted,work){
    const preferred=wanted==='original'?work.originalLanguage:wanted;
    const order=[preferred,'ru','en',work.originalLanguage].filter(Boolean);
    const rank=lang=>order.includes(lang)?order.indexOf(lang):order.length;
    return [...groups].sort((a,b)=>rank(a.language)-rank(b.language)||b.rows.length-a.rows.length||a.key.localeCompare(b.key));
  }
  const mangaDex={
    name:'MangaDex',ref:dexSite+'/',openApi:true,
    search:searchDex,
    async check(){const data=await request(api+'/ping');if(data.body.trim()!=='pong')throw Error('Неизвестный ответ MangaDex');},
    async editions(t,wanted){const feed=await readFeed(t,wanted);return byLanguage(feed.internal,wanted,feed.work);},
    async chapters(t){
      const options=await this.editions(t,t.editionLanguage||window.SourceManager?.language()||'ru');
      return options.find(row=>row.key===t.editionKey)?.rows||options.find(row=>row.language===t.editionLanguage)?.rows||options[0]?.rows||[];
    },
    async pages(c){
      if(!uuid.test(c.id))throw Error('Неизвестный идентификатор главы');
      const data=await json(api+'/at-home/server/'+c.id);
      if(!data.chapter?.hash||!Array.isArray(data.chapter.data)||!data.chapter.data.length)throw Error('MangaDex не предоставил страницы главы');
      const root=abs(data.baseUrl,api);
      if(!root)throw Error('Недоступен сервер MangaDex@Home');
      return data.chapter.data.map(name=>root.replace(/\/$/,'')+'/data/'+enc(data.chapter.hash)+'/'+enc(name));
    },
    publicTitle:t=>t.publicUrl||dexSite+'/title/'+t.id,
    chapterUrl:c=>dexSite+'/chapter/'+c.id
  };
  // First-party pages confirmed directly on the publisher websites.
  const verifiedPublishers=[
    {id:'kodansha-fairy-tail',series:'Хвост Феи',label:'K MANGA',url:'https://kmanga.kodansha.com/title/10107',
      previews:['https://kmanga.kodansha.com/title/10107/episode/308531']},
    {id:'kodansha-us-fairy-tail',series:'Хвост Феи',label:'Kodansha',url:'https://kodansha.us/series/fairy-tail/',
      previews:['https://kodansha.us/series/fairy-tail/']},
    {id:'kodansha-us-fairy-tail-quest',series:'Хвост Феи: 100-летний квест',label:'Kodansha',
      url:'https://kodansha.us/book/fairy-tail-100-years-quest/'},
    {id:'viz-tokyo-ghoul-re',series:'Токийский гуль:re',label:'VIZ',url:'https://www.viz.com/shonenjump/chapters/tokyo-ghoul-re',
      previews:['https://www.viz.com/shonenjump/tokyo-ghoul-re-chapter-1/chapter/6178']},
    {id:'viz-tokyo-ghoul',series:'Токийский гуль',label:'VIZ',url:'https://www.viz.com/tokyo-ghoul',previews:[
      'https://www.viz.com/shonenjump/tokyo-ghoul-chapter-1/chapter/6283',
      'https://www.viz.com/shonenjump/tokyo-ghoul-chapter-2/chapter/6284',
      'https://www.viz.com/shonenjump/tokyo-ghoul-chapter-3/chapter/6286'
    ]},
    {id:'viz-vagabond',series:'Вагабонд',label:'VIZ',url:'https://www.viz.com/vagabond'},
    {id:'yen-solo-leveling',series:'Поднятие уровня в одиночку',label:'Yen Press',url:'https://yenpress.com/series/solo-leveling-comic'}
  ];
  function verifiedEdition(work){
    const rows=(work.previews||[]).map((url,index)=>({...chapter(url,index+1),url,language:'en'}));
    return {key:work.id,label:work.label,language:'en',rows,url:work.url,updated:''};
  }
  const official={
    name:'Официальные ссылки',ref:dexSite+'/',siteReader:true,publisherReader:true,openApi:true,
    async search(q,signal){
      const local=knownTitle(q);
      const verified=local?verifiedPublishers.filter(entry=>entry.series===local.title)
        .map(publisher=>({...local,id:publisher.id,publisherUrl:publisher.url})):[];
      const rows=await searchDex(q,signal).catch(error=>{if(verified.length&&error.name!=='AbortError')return [];throw error;});
      const known=verified.concat(rows.filter(t=>t.publisherUrl));
      const key=normalizeTitle(q);
      const exact=rows.filter(t=>!t.publisherUrl&&titles(t).some(name=>normalizeTitle(name)===key));
      if(exact.length===1){
        try{if((await readFeed(exact[0],'en',true)).external.length)known.push(exact[0]);}catch{}
      }
      return known;
    },
    async check(){
      const work=(await searchDex('Dandadan')).find(t=>t.publisherUrl);
      if(!work)throw Error('Каталог не вернул издательские ссылки');
      const feed=await readFeed(work,'en',true);
      const link=feed.external.find(group=>group.rows.length)?.rows[0].url||work.publisherUrl;
      const response=await request(link);
      if(!publisherLink(response.url)||!response.body.trim())throw Error('Издательская страница не ответила');
      checkAccess(response.body,response.url);
    },
    async editions(t,wanted){
      const verified=verifiedPublishers.find(work=>work.id===t.id);
      if(verified)return [verifiedEdition(verified)];
      const feed=await readFeed(t,wanted,true);
      const rows=byLanguage(feed.external,wanted,feed.work);
      if(feed.work.publisherUrl){
        const publisher=publishers[new URL(feed.work.publisherUrl).hostname];
        const existing=rows.find(group=>group.label===publisher.name);
        if(existing)existing.url=feed.work.publisherUrl;
        else rows.push({key:publisher.name+'|site',label:publisher.name,language:'',rows:[],updated:'',url:feed.work.publisherUrl});
      }
      return rows;
    },
    async chapters(t){
      const choices=await this.editions(t,t.editionLanguage||window.SourceManager?.language()||'ru');
      return (choices.find(row=>row.key===t.editionKey)||choices[0])?.rows||[];
    },
    publicTitle:t=>t.publisherUrl||null
  };
  async function kitsu(query){
    return requestKitsu(query);
  }
  const kitsuCache=new Map();
  function requestKitsu(query){
    return memo(kitsuCache,normalizeTitle(query),async()=>{
      const result=await json(kitsuSite+'/api/edge/manga?'+params({'filter[text]':query,'page[limit]':8}));
      if(!Array.isArray(result.data))return [];
      return result.data.flatMap(({attributes:a,id})=>{
        if(!a||a.nsfw||/novel/i.test(a.subtype||'')||a.ageRating==='R18')return [];
        const title=a.canonicalTitle;
        if(!title)return [];
        const names=strings([title,Object.values(a.titles||{}),a.abbreviatedTitles||[]]);
        return [{id:'kitsu:'+id,title,names,cover:a.posterImage?.medium||a.posterImage?.small,
          description:a.synopsis||a.description||'',year:Number(a.startDate?.slice(0,4))||null,
          format:publication(a.startDate?.slice(0,4),a.subtype).format,kitsu:true}];
      });
    },300000);
  }
  function recent(){
    if(!window.SourceManager?.enabled().includes(mangaDex))return Promise.resolve([]);
    return memo(recentCache,'chapters',async()=>{
      const rows=await json(api+'/manga?'+params({limit:16,'order[latestUploadedChapter]':'desc'},
        {contentRating:ratings,includes:['cover_art','author']}));
      return (rows.data||[]).map(row=>manga(row,ratings)).filter(Boolean);
    },600000);
  }
  function publisherAlternatives(title,number){
    const known=knownTitle(title);
    if(!known)return [];
    return verifiedPublishers.filter(work=>work.series===known.title).flatMap(work=>{
      const edition=verifiedEdition(work);
      return edition.rows.filter(row=>String(row.n)===String(number)).map(row=>({...edition,s:official,row}));
    });
  }
  async function chapterTitleId(id){
    if(!uuid.test(id))throw Error('Неверная ссылка на главу MangaDex.');
    const data=await json(api+'/chapter/'+id);
    const manga=data.data?.relationships?.find(row=>row.type==='manga')?.id;
    if(!uuid.test(manga||''))throw Error('Произведение для главы не найдено.');
    return manga;
  }
  return {mangaDex,getTitle:id=>getDex({id}),chapterTitleId,official,kitsu,recent,publisherAlternatives};
})();
sources.push(OpenCatalogs.mangaDex,OpenCatalogs.official);
