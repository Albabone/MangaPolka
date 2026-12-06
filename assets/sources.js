'use strict';
const pending=new Map();
const apiSlots=new Map();
async function pace(url){
  const host=new URL(url).hostname;
  const interval=host==='api.mangadex.org'?250:host==='shikimori.io'?700:0;
  if(!interval)return;
  const now=Date.now(),slot=Math.max(now,apiSlots.get(host)||now);
  apiSlots.set(host,slot+interval);
  if(slot>now)await new Promise(resolve=>setTimeout(resolve,slot-now));
}

let seq=0;
const accessLabels={
  rights:'Удалено по требованию правообладателя',
  restricted:'Источник ограничил доступ к материалу',
  paid:'Для чтения требуется оплата у источника',
  ageLogin:'Для чтения войди на сайт и подтверди возраст 18+',
  login:'Для чтения нужна авторизация на сайте',
  age:'Сайт запрашивает подтверждение возраста 18+'
};
function accessError(kind){return Object.assign(Error(accessLabels[kind]),{access:kind});}
function checkAccess(raw,url=''){
  let value=raw||'';
  if(value.trimStart().startsWith('<')){
    const doc=new DOMParser().parseFromString(value,'text/html');
    doc.querySelectorAll('script,style,footer,nav,header,aside,[hidden],.comments,#comments,.reviewList').forEach(el=>el.remove());
    if(doc.querySelector('.error_with_login .errorPanel'))throw accessError(/возраст|18\s*\+/.test(doc.querySelector('.errorPanel').textContent)?'ageLogin':'login');
    value=doc.body.textContent;
  }
  value=value.replace(/\s+/g,' ');
  if(/(?:удален|удалён|убран|заблокирован|ограничен|недоступ|скрыт|снят).{0,85}(?:правообладател|лицензиат)|(?:по (?:требованию|просьбе|запросу) (?:издател|правообладател|лицензиат))|removed.{0,50}copyright/i.test(value))throw accessError('rights');
  const login=/для (?:чтения|просмотра|доступа).{0,50}(?:войд|войти|авториз|зарегистр)|(?:войдите|авторизуйтесь).{0,60}(?:прочитать|чтения|читать|возраст)|только (?:для )?(?:авторизованных|зарегистрированных)|authentication required|not authenticated/i.test(value)||/\/(?:login|sign-in)(?:\/|[?#]|$)/i.test(url);
  const age=/подтверди.{0,40}(?:возраст|18)|(?:мне|вам) (?:уже )?(?:есть |исполнилось )?18|мне больше 18|достиг.{0,20}18.{0,8}лет/i.test(value);
  if(login||age)throw accessError(login?(age||/18\s*\+/.test(value)?'ageLogin':'login'):'age');
}
function replyPart(id,text){pending.get(id)?.chunks.push(text);}
function reply(id,body,url,error){
  const job=pending.get(id); if(!job)return; pending.delete(id);
  clearTimeout(job.timer);job.cleanup?.();
  const content=job.chunks.join('')+body;
  if(error){
    if(/(^|\.)readmanga\.(?:me|live)$/i.test(new URL(job.url).hostname)&&/^\s*NOT FOUND IN THE ADDRESS\s*$/i.test(content)){
      job.reject(Object.assign(Error('ReadManga не отдаёт страницу по этому адресу'),{sourceUnavailable:true,httpStatus:402}));return;
    }
    try{checkAccess(content,url);}catch(e){job.reject(e);return;}
    job.reject(/HTTP 401\b/.test(error)?accessError('login'):Error(error));
  }else job.resolve({body:content,url});
}
const mirrorOrigins=[
  ['https://desu.uno','https://desu.me'],
  ['https://readmanga.live','https://readmanga.me'],
  ['https://api.cdnlibs.org','https://api.lib.social']
];
const activeOrigins=new Map();
function onOrigin(url,origin){const u=new URL(url);return origin+u.pathname+u.search+u.hash;}
function usesGroupReader(name){return name==='ReadManga';}
function workingUrl(url){
  if(!url)return url;
  const primary=new URL(url).origin,active=activeOrigins.get(primary);
  return active?onOrigin(url,active):url;
}
async function request(url,ref='',site='',signal){
  if(signal?.aborted)throw new DOMException('Поиск отменён','AbortError');
  await pace(url);
  const origin=new URL(url).origin,group=mirrorOrigins.find(g=>g.includes(origin));
  if(!group)return fetchOne(url,site==='image-check'?ref:workingUrl(ref),site,signal);
  const primary=group[0],active=activeOrigins.get(primary);
  const preferred=active||origin;
  const attempts=[preferred,...group.filter(v=>v!==preferred)];
  let last;
  for(const host of attempts){
    const referer=ref&&group.includes(new URL(ref).origin)?onOrigin(ref,host):workingUrl(ref);
    try{
      const response=await fetchOne(onOrigin(url,host),referer,site,signal);
      if(primary==='https://readmanga.live'&&/^\s*NOT FOUND(?: IN THE ADDRESS)?\s*$/i.test(response.body))throw Error('IOException: зеркало не вернуло страницу');
      response.finalUrl=response.url;
      if(response.url&&group.includes(new URL(response.url).origin))response.url=onOrigin(response.url,primary);
      activeOrigins.set(primary,host);return response;
    }catch(e){
      const transient=/UnknownHost|ConnectException|Socket(?:Timeout)?Exception|IOException|Timeout|SSL|Время ожидания|HTTP (?:408|500|502|503|504)\b/i.test(e.message);
      if(e.access){activeOrigins.set(primary,host);throw e;}
      if(primary==='https://readmanga.live'&&host!==attempts.at(-1)&&/HTTP 404/.test(e.message)&&new URL(url).pathname.startsWith('/search/')){last=e;continue;}
      if((/HTTP \d{3}/.test(e.message)&&!/HTTP (?:408|500|502|503|504)\b/.test(e.message))||!transient)throw e;
      last=e;
    }
  }
  activeOrigins.delete(primary);
  throw Object.assign(Error('Не удалось подключиться: '+attempts.map(x=>new URL(x).hostname).join(', ')),{mirrorsDown:true,cause:last});
}
function fetchOne(url,ref='',site='',signal){
  return new Promise((resolve,reject)=>{
    const aborted=()=>new DOMException('Поиск отменён','AbortError');
    if(signal?.aborted){reject(aborted());return;}
    const id=++seq;
    const cleanup=()=>signal?.removeEventListener('abort',cancel);
    function cancel(){
      clearTimeout(timer);pending.delete(id);cleanup();App.cancelFetch?.(id);reject(aborted());
    }
    const timer=setTimeout(()=>{
      pending.delete(id);cleanup();App.cancelFetch?.(id);
      reject(Error('Время ожидания истекло · '+new URL(url).hostname));
    },45000);
    signal?.addEventListener('abort',cancel,{once:true});
    pending.set(id,{resolve,reject,timer,cleanup,url,chunks:[]});App.fetch(id,url,ref,site);
  });
}
const enc=encodeURIComponent;
function metadata(x,base){
  const path=(typeof x.cover==='string'?x.cover:x.cover?.original||x.cover?.default||x.cover?.high||x.cover?.md||x.cover?.mid||x.cover?.low)||x.img?.high||x.img?.mid||x.img?.medium;
  const cover=typeof path==='string'?abs(path,base):null;
  return {cover,cleanCover:abs(x.cover?.textless||x.cover?.clean,base),description:plainDescription(x.summary||x.description)};
}
function plainDescription(value){
  if(typeof value!=='string')return '';
  const doc=new DOMParser().parseFromString(value,'text/html');
  return doc.body.textContent.replace(/\s+/g,' ').trim();
}
function tenPointRating(value,maximum,count){
  const numeric=x=>Number(String(x??'').trim().replace(',','.'));
  const score=numeric(value),scale=numeric(maximum);
  if(!Number.isFinite(score)||!Number.isFinite(scale)||score<=0||scale<=0||score>scale||(count!=null&&numeric(count)<=0))return null;
  return 10*score/scale;
}
function publication(year,kind){
  const y=String(year||'').match(/^(?:18|19|20)\d{2}(?=$|[-./])/);
  const raw=String(kind?.label||kind?.name||kind||'').toLowerCase().trim();
  const type={manga:'манга',manhwa:'манхва',manhua:'маньхуа',comic:'комикс',oel:'комикс',манга:'манга',манхва:'манхва',маньхуа:'маньхуа',комикс:'комикс'}[raw];
  return {...(y?{year:Number(y[0])}:{}),...(type?{format:type}:{})};
}
function catalogueTitle(t){
  const names=strings([t.title,t.names||[]].flat(Infinity).filter(v=>typeof v==='string').flatMap(v=>v.split(/\s+\/\s+/)));
  return {...t,title:names[0]||t.title,names};
}
function documentMeta(p){
  const field=key=>p.doc.querySelector('meta[property="'+key+'"]')?.content;
  let cover=null,rating=null,ratingScale=null,facts={};
  for(const script of p.doc.querySelectorAll('script[type="application/ld+json"]')){
    let data;
    try{data=JSON.parse(script.textContent);}catch{continue;}
    const works=[data].flat().flatMap(node=>node?.['@graph']||node||[]);
    const work=works.find(node=>[node['@type']].flat().some(type=>['Book','ComicSeries','ComicStory','CreativeWorkSeries','Manga'].includes(type)));
    if(!work)continue;
    const image=[work.image].flat()[0];
    cover=abs(image?.url||image?.contentUrl||image,p.url);
    facts=publication(work.datePublished,work.bookFormat);
    const r=work.aggregateRating;
    if(r){ratingScale=Number(r.bestRating??5);rating=tenPointRating(r.ratingValue,ratingScale,r.ratingCount);}
    break;
  }
  if(!cover)cover=abs(p.doc.querySelector('img[itemprop="image"]')?.getAttribute('src'),p.url);
  if(ratingScale!==10||rating==null){
    const value=p.doc.querySelector('[itemprop="ratingValue"]');
    const scope=value?.closest('[itemtype*="AggregateRating"]')||value?.parentElement;
    const prop=key=>{const el=scope?.querySelector('[itemprop="'+key+'"]');return el?.getAttribute('content')??el?.textContent;};
    const scale=Number(prop('bestRating')??5);
    const candidate=tenPointRating(prop('ratingValue'),scale,prop('ratingCount'));
    if(candidate!=null&&(rating==null||scale===10)){rating=candidate;ratingScale=scale;}
  }
  const description=p.doc.querySelector('[itemprop="description"]')?.textContent||field('og:description')||p.doc.querySelector('meta[name="description"]')?.content;
  return {...facts,...(cover?{cover}:{}),...(rating!=null?{rating,ratingScale}:{}),description:plainDescription(description)};
}
async function json(url,ref='',site='',signal){
  const response=await request(url,ref,site,signal),body=response.body;
  if(body.trimStart().startsWith('<')){checkAccess(body,response.url);throw Error('Сайт вернул веб-страницу вместо данных');}
  const data=JSON.parse(body);
  if(data?.error||data?.detail||data?.message)checkAccess(JSON.stringify([data.error,data.detail,data.message]));
  return data;
}
function chapter(id,n,v='',label=''){
  return {id:String(id),n:n==null?'':String(n),v:v==null?'':String(v),label:label||('Глава '+(n??'без номера'))};
}
function chapterCaption(c){
  const number=String(c.n??'').trim();
  const volume=String(c.v??'').trim();
  const label=String(c.label||'').trim();
  if(!number)return {heading:label||'Спецглава',subtitle:volume?'Том '+volume:''};
  const subtitle=label.replace(/^(?:(?:том|vol(?:ume)?\.?)\s*\d+(?:[.,]\d+)?\s*[·:–—-]?\s*)?(?:глава|chapter|ch\.?)\s*\d+(?:[.,]\d+)?(?:\s*[:·–—-]\s*|\s*\/\s*|\s*)/i,'').trim();
  return {heading:'Глава '+number+(volume?' · Том '+volume:''),subtitle:subtitle===number?'':subtitle};
}
const chapterCollator=new Intl.Collator('ru',{numeric:true});
function ordered(chapters,descending=false){
  const direction=descending?-1:1;
  const number=chapter=>parseFloat(String(chapter.n??'').replace(',','.'));
  return chapters.sort((a,b)=>{
    const volume=chapterCollator.compare(a.v||'0',b.v||'0');
    const left=number(a),right=number(b);
    return volume*direction||Number(Number.isNaN(left))-Number(Number.isNaN(right))
      ||(left-right)*direction||chapterCollator.compare(a.label,b.label)*direction;
  });
}
function unique(items,key){const seen=new Set();return items.filter(x=>{let k=key(x);if(seen.has(k))return false;seen.add(k);return true;});}
function cleanChapters(a){return ordered(unique(a,x=>x.n?x.v+'|'+x.n:x.id));}
function excludedFormat(x){
  const formats=[x.type,x.kind,x.media_type,x.content_type,x.category].flatMap(v=>typeof v==='object'&&v?[v.name,v.label,v.slug,v.title]:[v]);
  return formats.some(v=>typeof v==='string'&&/раноб[эе]|новелл|дорам|сериал|аниме|novel|dorama|anime|live.action|tv.series|^drama$/i.test(v));
}
function excludedTitle(title){return /[(\[]\s*(?:раноб[эе]|новелла|дорама|аниме|роман|novel|light novel|tv series)\s*[)\]]/i.test(title||'');}
function requireComic(info){
  if(excludedFormat(info))throw Object.assign(Error('Другой тип произведения'),{excluded:true});
}
async function html(url,ref,signal){
  const r=await request(url,ref,'',signal);const doc=new DOMParser().parseFromString(r.body,'text/html');
  if(/just a moment|проверка браузера|access denied|ddos.guard/i.test(doc.title))throw Error('Сайт запрашивает проверку браузера');
  return {doc,url:r.url,finalUrl:r.finalUrl||r.url,base:abs(doc.querySelector('base[href]')?.getAttribute('href'),r.url)||r.url,body:r.body};
}
function abs(s,base){if(typeof s!=='string'||!s.trim())return null;try{const u=new URL(s,base);return u.protocol==='https:'?u.href:null;}catch(e){return null;}}
function titleLinks(page,selector,pattern){
  let list=[];for(const a of page.doc.querySelectorAll(selector)){
    const id=abs(a.getAttribute('href'),page.url);
    if(!id||new URL(id).host!==new URL(page.url).host||!pattern.test(new URL(id).pathname))continue;
    const title=(a.getAttribute('title')||a.textContent.trim()||a.querySelector('img')?.alt||'').trim();
    if(title&&!/^(новинки!?|случайная манга|каталог|читать|подробнее)$/i.test(title))list.push({id,title});
  }return unique(list,x=>x.id);
}
function htmlSource(name,ref,path,list,pattern,chapterPattern){
  return {name,ref,
    async search(q,signal){const p=await html(ref+path+enc(q),ref,signal);
      let hits=titleLinks(p,list,pattern);
      if(!hits.length && !/ничего не найдено|нет результатов|по вашему запросу|совпадений не найдено/i.test(p.doc.body.textContent))throw Error('Не удалось разобрать выдачу сайта');
      const words=normalizeTitle(q).split(' ').filter(w=>w.length>1);
      return hits.filter(h=>words.every(w=>normalizeTitle(h.title).includes(w)));
    },
    async chapters(t){const p=await html(t.id,ref);checkAccess(p.body,p.url);Object.assign(t,documentMeta(p));let out=[];
      for(const a of p.doc.querySelectorAll('a[href]')){
        const url=abs(a.getAttribute('href'),p.base);if(!url||!chapterPattern.test(new URL(url).pathname))continue;
        let label=(a.title||a.textContent).trim().replace(/\s+/g,' ');
        const pair=label.match(/^(\d+)\s*[-–—]\s*(\d+(?:[.,]\d+)?)/);
        const n=label.match(/(?:глава|выпуск|chapter|главу|гл\.)\s*[№#]?\s*(\d+(?:[.,]\d+)?)/i)?.[1]||pair?.[2]||new URL(url).pathname.match(/\/(?:c)?([\d.]+)\/?$/)?.[1];
        if(n)out.push(chapter(url,n,label.match(/том\s*(\d+)/i)?.[1]||pair?.[1]||'',label));
      }
      if(!out.length)throw Error('Список глав недоступен');
      return cleanChapters(out);
    },
    async pages(c,loadPage=html){const p=await loadPage(c.id,ref);
      if(usesGroupReader(name))c.readerRef=p.finalUrl||p.url;
      if(name==='Desu'){
        const config=p.body.match(/window\.MangaReader\s*=\s*(\{[^\n]+\})\s*;/);
        if(config){
          const reader=JSON.parse(config[1]);
          if(/^\d+$/.test(reader.manga?.id)&&/^\d+$/.test(reader.chapter?.id)){
            const data=await json(ref+'/api/manga/'+reader.manga.id+'/chapters/'+reader.chapter.id,p.url);
            const ch=data.chapter;
            if(ch?.is_readable===false){checkAccess(ch.reason||ch.message||'');throw Error('Сайт ограничил доступ к главе');}
            const pages=(ch?.pages||[]).map(x=>abs(x.url,p.base)).filter(Boolean);
            if(pages.length)return pages;
          }
        }
      }
      let nodes=p.doc.querySelectorAll('.reader__pages img,.reader img,.reading-content img,.page-break img,#manga-reader img,#reader img,img#mainImage,.reader__item img,.chapter-container img');
      let urls=Array.from(nodes,img=>img.dataset.original||img.dataset.src||img.dataset.url||img.getAttribute('src')).filter(Boolean).map(u=>abs(u,p.url)).filter(Boolean);
      for(const script of p.doc.scripts){
        const group=script.textContent.match(/(?:rm_h|rm_y)\s*\.\s*(readerInit|init)\s*\(\s*(?:chapterInfo\s*,\s*)?(\[\s*\[[\s\S]*?\]\s*,?\s*\])/);
        if(!group)continue;
        const normalized=group[2].replace(/'((?:\\.|[^'\\])*)'/g,(_,v)=>JSON.stringify(v.replace(/\\(['\\/])/g,'$1'))).replace(/,\s*]/g,']');
        let rows;
        try{rows=JSON.parse(normalized);}catch(e){continue;}
        const images=rows.filter(x=>Array.isArray(x)&&typeof x[2]==='string').map(([a,b,path])=>{
          const prefix=group[1]==='readerInit'?a:(b||'')+(a||'');
          return abs((prefix+path).replace(/^http:/,'https:'),p.url);
        }).filter(Boolean);
        if(images.length){urls=images;break;}
      }
      if(usesGroupReader(name))urls=urls.filter(url=>!/^\/static\/deleted\d*(?:[-.])/i.test(new URL(url).pathname));
      if(!urls.length&&usesGroupReader(name)){
        const view=p.doc.cloneNode(true);
        view.querySelectorAll('template,[aria-hidden="true"],.modal:not(.show):not(.in),dialog:not([open]),[style*="display:none"],[style*="display: none"]').forEach(el=>el.remove());
        checkAccess(view.documentElement.outerHTML,p.url);
        const reader=view.querySelector('#reader,.reader,#manga-reader,#mangaBox,#rm_reader')||
          [...p.doc.scripts].some(el=>/readerInit|rm_[hy]\s*\.|\/(?:manga[-.]?)?reader[./-]/i.test(el.src+' '+el.textContent));
        if(reader)throw Object.assign(Error('Глава открывается в читалке сайта'),{siteReader:true});
      }else if(!urls.length)checkAccess(p.body,p.url);
      if(!urls.length)throw Error('Страницы не найдены');return [...new Set(urls)];
    }
  };
}
const normalizeTitle=s=>String(s||'').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function strings(items){return unique(items.flat(Infinity).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()),normalizeTitle);}
function titles(t){return catalogueTitle(t).names;}
const knownSeries=[
  {title:'Хвост Феи',names:['Fairy Tail','Фейри Тейл','Хвост Фей','Сказка о Хвосте Феи','フェアリーテイル'],
    year:2006,format:'манга',chapterTotal:545},
  {title:'Хвост Феи: 100-летний квест',names:['Fairy Tail: 100 Years Quest','Fairy Tail 100 Years Quest','Хвост Феи: Столетний квест','フェアリーテイル 100年クエスト'],year:2018,format:'манга'},
  {title:'Токийский гуль',names:['Tokyo Ghoul','Toukyou Kushu','Tokyo Kushu','東京喰種トーキョーグール']},
  {title:'Токийский гуль:re',names:['Tokyo Ghoul:re','Toukyou Kushu:re','Tokyo Kushu:re','東京喰種トーキョーグール:re']},
  {title:'Берсерк',names:['Berserk','ベルセルク']},
  {title:'Вагабонд',names:['Vagabond','Бродяга','Bagabondo','バガボンド']},
  {title:'Человек-бензопила',names:['Chainsaw Man','Chainsawman','チェンソーマン']},
  {title:'Младший сын мастера меча',names:['Младший сын мечника','Swordmaster’s Youngest Son','Swordmaster’s Youngest Child','Geomsulmyeong-ga Magnaeadeul']},
  {title:'Я стал графским ублюдком',names:["Trash of the Count's Family","Lout of Count’s Family","Lout of Count's Family","Отброс графской семьи"]},
  {title:'Поднятие уровня в одиночку',names:['Solo Leveling','Только я возьму новый уровень','Я поднимаю уровень в одиночку','I Alone Level Up','Na Honjaman Level Up','나 혼자만 레벨업']},
  {title:'Фогленд',names:['Fog Land','Fogland']}
];
const knownSeriesByTitle=new Map();
for(const work of knownSeries){
  for(const name of titles(work)){
    const key=normalizeTitle(name);
    if(!knownSeriesByTitle.has(key))knownSeriesByTitle.set(key,work);
  }
}
function knownTitle(q){return knownSeriesByTitle.get(normalizeTitle(q));}
function cleanReadingTitle(t){
  const name=String(t.title||'').trim().replace(/^(?:читать(?: онлайн)?|read)\s+/i,'')
    .split(/\s+[–—-]\s+(?=(?:том|глава|chapter|volume)\s)/i)[0]
    .replace(/\s+(?:читать онлайн|read online).*$/i,'').trim();
  const localized=name.match(/\(([^()]*[а-яё][^()]*)\)\s*$/i);
  if(localized&&!/[а-яё]/i.test(name.slice(0,localized.index)))return localized[1].trim();
  return knownTitle(name)?.title||name;
}


const sources=[];
const searchCache=new Map();
function lookup(s,q,signal){
  const key=s.name+'|'+Number(!!window.SearchPlus?.adultEnabled())+'|'+normalizeTitle(q),now=Date.now(),hit=searchCache.get(key);
  if(hit&&now-hit.time<90000&&(!hit.signal||hit.signal===signal))return hit.promise;
  const search=async()=>{
    if(signal?.aborted)throw new DOMException('Поиск отменён','AbortError');
    try{return await s.search(q,signal);}catch(error){
      if(error.access||globalThis.navigator?.onLine===false||!/HTTP (?:408|429|50[0234])\b|Timeout|timeout/.test(error.message))throw error;
      await new Promise(resolve=>setTimeout(resolve,/HTTP 429/.test(error.message)?3000:1000));
      if(signal?.aborted)throw new DOMException('Поиск отменён','AbortError');
      return s.search(q,signal);
    }
  };
  const promise=search().catch(e=>{if(searchCache.get(key)?.promise===promise)searchCache.delete(key);throw e;});
  searchCache.set(key,{time:now,promise,signal});
  if(signal)void promise.then(()=>{if(searchCache.get(key)?.promise===promise)searchCache.get(key).signal=null;},()=>{});
  if(searchCache.size>160)searchCache.delete(searchCache.keys().next().value);
  return promise;
}
function publicTitle(s,t){
  if(s.publicTitle)return s.publicTitle(t);
  if(s===lib)return 'https://mangalib.org/ru/manga/'+enc(t.id);
  if(s===re)return 'https://recomics.org/manga/'+enc(t.id)+'/main';
  return /^https:\/\//.test(t.id)?t.id:null;
}
