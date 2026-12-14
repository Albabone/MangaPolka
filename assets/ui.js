'use strict';
let navigationVersion=0;
const $=id=>document.getElementById(id);
const preference=localStorage.getItem('theme');
document.documentElement.dataset.theme=preference==='light'?'light':'dark';
let savedTitles=[];
try{const data=JSON.parse(localStorage.getItem('savedTitles')||'[]');if(Array.isArray(data))savedTitles=data.filter(v=>v&&typeof v.title==='string');}catch{}
function savedIndex(t){
  if(window.SourceManager)return savedTitles.findIndex(SourceManager.workMatcher(t));
  const names=new Set(titles(t).map(normalizeTitle));
  return savedTitles.findIndex(item=>titles(item).some(n=>names.has(normalizeTitle(n))));
}
const thumbnailJobs=new WeakMap();
function trimThumbnails(preferred){
  const limit=350000;
  let size=0;
  const keys=[];
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(key?.startsWith('thumb:')&&key!==preferred)keys.push(key);
  }
  if(preferred)keys.push(preferred);
  for(let i=keys.length-1;i>=0;i--){
    const key=keys[i],value=localStorage.getItem(key);
    if(!value)continue;
    size+=key.length+value.length;
    if(size>limit)localStorage.removeItem(key);
  }
}
try{trimThumbnails();}catch{}
function cacheThumbnail(key,data){
  try{
    localStorage.setItem(key,data);
    trimThumbnails(key);
  }catch{
    try{trimThumbnails();localStorage.setItem(key,data);trimThumbnails(key);}catch{}
  }
}
function ensureThumbnail(t){
  if(thumbnailJobs.has(t))return thumbnailJobs.get(t);
  const key='thumb:'+normalizeTitle(t.title);
  const cached=localStorage.getItem(key);
  if(cached)return Promise.resolve(cached);
  const job=(async()=>{
    const tried=new Set();
    async function fetchThumb(url){
      if(!url?.startsWith('/page?')||tried.has(url))return null;
      tried.add(url);
      const img=new Image();img.src=url;
      try{
        await img.decode();
        const canvas=document.createElement('canvas');canvas.width=84;canvas.height=118;
        const scale=Math.max(84/img.naturalWidth,118/img.naturalHeight);
        const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
        canvas.getContext('2d').drawImage(img,(84-w)/2,(118-h)/2,w,h);
        const data=canvas.toDataURL('image/jpeg',0.77);
        cacheThumbnail(key,data);
        if(savedTitles.includes(t)){
          t.cover=url;localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
        }
        return data;
      }catch{return null;}
    }
    let image=await fetchThumb(t.cover);
    if(image)return image;
    const names=titles(t).map(normalizeTitle);
    for(const source of [lib,shi,desu].filter(s=>!window.SourceManager||SourceManager.enabled().includes(s))){
      if(!savedTitles.includes(t)&&!viewed.some(v=>v===t)&&!library.some(e=>e.snap===t))break;
      try{
        const hit=(await lookup(source,t.title)).find(h=>titles(h).some(n=>names.includes(normalizeTitle(n))));
        if(!hit)continue;
        let cover=hit.cleanCover||hit.cover;
        if(!cover&&source===lib){
          const r=await json(libAPI+'/'+enc(hit.id)+'?fields%5B%5D=summary',lib.ref,'1');
          cover=metadata(r.data,lib.ref).cover;
        }
        if(cover){image=await fetchThumb('/page?u='+enc(cover)+'&ref='+enc(source.ref));if(image)return image;}
      }catch{}
    }
    return null;
  })().finally(()=>thumbnailJobs.delete(t));
  thumbnailJobs.set(t,job);return job;
}
function bindSave(button,t){
  button.refresh=()=>bindSave(button,t);
  const active=savedIndex(t)>=0;
  button.hidden=false;button.textContent=active?'✓ В закладках':'+ В закладки';button.setAttribute('aria-pressed',String(active));
  if(button.id==='saveOverview'){button.setAttribute('aria-label',active?'Убрать из закладок':'Добавить в закладки');button.title=button.getAttribute('aria-label');}
  button.setAttribute('aria-label',active?'Изменить группу закладки':'Добавить в закладки');
  button.title=button.getAttribute('aria-label');
  if(button.id==='detailSave')window.Experience?.iconControl(button,'heart',button.getAttribute('aria-label'));
  button.onclick=()=>{
    const i=savedIndex(t);
    openInfo(i<0?'Добавить в закладки':'Группа закладки', body=>{
      for(const shelf of (window.LibraryPlus?.categories()||shelves)){
        const choice=action(window.LibraryPlus?.categoryLabel(shelf)||shelf,()=>{
          if(i>=0){savedTitles[i].shelf=shelf;savedTitles[i].updatedAt=Date.now();}
          else{
            const poster=titles(t).some(n=>normalizeTitle(n)===overviewKey)?$('poster').getAttribute('src'):null;
            const item={title:t.title,names:titles(t),shelf,updatedAt:Date.now(),cover:(poster?.startsWith('/page?')?poster:null)||t.savedCover||null};
            savedTitles.unshift(item);ensureThumbnail(item);
          }
          finish();
        },'shelfChoice');
        choice.setAttribute('aria-pressed',String(i>=0&&(savedTitles[i].shelf||shelves[0])===shelf));
        body.append(choice);
      }
      if(i>=0)body.append(action('Убрать из закладок',()=>{
        savedTitles.splice(i,1);finish();
      },'shelfRemove'));
      function finish(){
        localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
        $('infoDialog').close();bindSave(button,t);window.personalChanged?.();window.LibraryPlus?.scheduleBackup();
      }
    });
  };
}
function latestReading(t){
  const names=titles(t).map(normalizeTitle);
  return library.filter(e=>names.includes(e.key)||names.includes(e.snap.seriesKey)||names.includes(normalizeTitle(e.snap.title)))
    .sort((a,b)=>b.time-a.time)[0]?.snap;
}
function bookmarkPosition(snap){
  if(!snap)return ' · Чтение не начато';
  const chapter=snap.n!=null&&snap.n!==''?'Глава '+snap.n:snap.label;
  return ' · '+chapter+(snap.total!=null?' из '+snap.total:'')+' · '+snap.s;
}
const pendingTotals=new WeakMap();
function loadSavedTotal(snap){
  if(pendingTotals.has(snap))return pendingTotals.get(snap);
  const job=(async()=>{
    const source=readingSource(snap);
    if(!source)return;
    const rows=await source.chapters({id:snap.id,title:snap.title,webReader:snap.web===true});
    if(rows.length&&library.some(entry=>entry.snap===snap)){
      const delta=snap.total==null?0:Math.max(0,rows.length-snap.total);
      if(snap.total!==rows.length){snap.total=rows.length;localStorage.setItem('readingHistory',JSON.stringify(library));}
      return delta;
    }
  })().catch(()=>{}).finally(()=>pendingTotals.delete(snap));
  pendingTotals.set(snap,job);return job;
}
function thumbnailObserver(){
  return new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries)if(isIntersecting&&target.loadThumbnail){
      target.thumbObserver.unobserve(target);target.loadThumbnail();delete target.loadThumbnail;delete target.thumbObserver;
    }
  },{rootMargin:'180px'});
}
const savedThumbObserver=thumbnailObserver(),historyThumbObserver=thumbnailObserver();
function titleThumbnail(t,observer){
  const thumb=text('span','','savedThumb');thumb.append(coverPlaceholder());
  thumb.setAttribute('aria-hidden','true');
  thumb.thumbObserver=observer;
  thumb.loadThumbnail=()=>{
    const img=new Image();img.alt='';
    img.onload=()=>thumb.replaceChildren(img);
    if(t.cover?.startsWith('/page?'))img.src=t.cover;
    ensureThumbnail(t).then(url=>{
      if(url&&img.getAttribute('src')!==url)img.src=url;
      else if(!url&&thumb.isConnected&&!thumb.querySelector('img'))paintCover(thumb,t,{ref:'https://shikimori.io'});
    });
  };
  observer.observe(thumb);
  return thumb;
}
const shelves=['Читаю','Буду читать','Прочитано','Отложено','Дроп','Избранное'];
let selectedShelf=shelves[0];
function renderSaved(){
  const tabs=$('shelves');tabs.replaceChildren();
  for(const shelf of (window.LibraryPlus?.categories()||shelves)){
    const tab=action(window.LibraryPlus?.categoryLabel(shelf)||shelf,()=>{window.Experience?.clearShelfSelection();selectedShelf=shelf;renderSaved();},'shelfTab');
    tab.setAttribute('aria-pressed',String(selectedShelf===shelf));tabs.append(tab);
  }
  const visible=window.LibraryPlus?.visible(savedTitles,selectedShelf)||savedTitles.filter(t=>(t.shelf||shelves[0])===selectedShelf);
  if(window.Experience){Experience.renderShelf(visible);return;}
  savedThumbObserver.disconnect();const box=$('savedList');box.replaceChildren();
  if(!visible.length)box.append(text('p','В этой группе пока нет закладок.','note'));
  for(const t of visible){
    const row=action('',()=>{
      goHome();chosen=t;$('query').value=t.title;syncClear();$('search').requestSubmit();
    },'savedRow');
    const thumb=titleThumbnail(t,savedThumbObserver);
    const snap=latestReading(t);
    const label=text('span',catalogueTitle(t).title);const facts=metaLine({...t,...profileFor(t)});if(facts)label.append(text('small',facts,'publication'));
    const note=text('small',bookmarkPosition(snap),'savedCount');
    label.append(note);
    if(snap&&navigator.onLine&&snap.s!=='Загрузки')loadSavedTotal(snap).then(delta=>{
      note.textContent=bookmarkPosition(snap);
      if(delta>0)label.append(text('small','+'+delta+' '+({one:'новая глава',few:'новые главы'}[new Intl.PluralRules('ru').select(delta)]||'новых глав'),'newChapters'));
    });
    row.append(thumb,label);
    const line=text('div','','savedLine');line.append(row);
    if(snap&&readingSource(snap)){
      const play=action('▶',()=>resumeAt(snap,'saved'),'savedPlay');
      play.setAttribute('aria-label','Продолжить · '+t.title+' · '+snap.label);line.append(play);
    }
    box.append(line);
  }
}
$('savedToggle').onclick=()=>{selectedShelf=shelves[0];renderSaved();show('saved');};
function syncClear(){$('clearQuery').hidden=!$('query').value.length;}
$('clearQuery').onclick=()=>{goHome();$('query').focus();};
let overviewKey='',overviewToken=0,currentIndex=0,coverTimer,coverBatch=0;
const covers=new Map(),testedCovers=new Set();
let bestCoverScore=-1;
const catalogueCards=new Map();
let catalogueTask=null;
function showDescription(value){
  if(!value)return;
  $('storyFull').textContent=$('storyTeaser').textContent=value;
  $('storyToggle').hidden=false;$('storyTeaser').hidden=!$('storyFull').hidden;revealReadyPanel();
}
function setDescriptionExpanded(expanded){
  $('storyFull').hidden=!expanded;$('storyTeaser').hidden=expanded;
  $('storyToggle').setAttribute('aria-expanded',String(expanded));
  $('storyToggle').textContent=expanded?'Свернуть описание':'Развернуть описание';
}
$('storyToggle').onclick=()=>setDescriptionExpanded($('storyFull').hidden);
function metaLine(t){return [t.year,t.format].filter(Boolean).join(', ');}
function setSeriesMeta(t){
  const el=$('seriesMeta');if(t.year)el.dataset.year=t.year;if(t.format)el.dataset.format=t.format;
  el.textContent=metaLine(el.dataset);el.hidden=!el.textContent;
}
function scoreText(score){return score==null?'Оценок пока нет':'★ '+score.toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1})+' / 10';}
function displayScore(score){
  $('rating').textContent=scoreText(score);
  $('rating').hidden=false;revealReadyPanel();
}
function catalogueInfo(series,hit){
  const token=overviewToken;
  const names=strings([series,titles(hit),chosen?titles(chosen):[]]);
  const keys=names.map(normalizeTitle);
  const guide=starterTitles[guideLookup(keys)];
  if(guide){
    if(catalogueTask?.guide===guide)return;
    catalogueTask={token,done:true,guide};
    setSeriesMeta(guide);showDescription(guide.description);
    return;
  }
  if(hit.description&&!$('storyFull').textContent)showDescription(hit.description);
  if(catalogueTask?.token!==token)catalogueTask={token,terms:new Set(),tried:new Set()};
  const task=catalogueTask;if(task.done)return;
  for(const name of names)task.terms.add(name);
  if(task.running)return;
  task.running=true;
  (async()=>{
    while(token===overviewToken&&!task.done){
      const q=[...task.terms].filter(n=>!task.tried.has(n)).sort((a,b)=>Number(/^[A-Za-z]/.test(b))-Number(/^[A-Za-z]/.test(a)))[0];
      if(!q||task.tried.size>=5)break;
      task.tried.add(q);
      try{
        let rows=catalogueCards.get(q);
        if(!rows){
          rows=(await json('https://api.mangabaka.org/v1/series/search?q='+enc(q),'https://mangabaka.org/')).data;
          if(!Array.isArray(rows))continue;
          if(catalogueCards.size>=40)catalogueCards.delete(catalogueCards.keys().next().value);
          catalogueCards.set(q,rows);
        }
        if(token!==overviewToken||task!==catalogueTask)return;
        const aliases=new Set([...task.terms].map(normalizeTitle));
        const matches=rows.filter(r=>['manga','manhwa','manhua','oel'].includes(r.type)&&r.state!=='merged'&&[r.title,r.native_title,r.romanized_title,...(r.titles||[]).map(x=>x.title)].some(n=>n&&aliases.has(normalizeTitle(n))));
        if(matches.length!==1)continue;
        const r=matches[0];setSeriesMeta(publication(r.year,r.type));
        task.done=true;
        if(!$('storyFull').textContent&&r.source?.my_anime_list?.id){
          try{const detail=await recDetail(r.source.my_anime_list.id);
            if(token===overviewToken&&!$('storyFull').textContent)showDescription(new DOMParser().parseFromString(detail.description_html||'','text/html').body.textContent.trim()||detail.description);
          }catch{}
        }
      }catch{}
    }

  })().finally(()=>{task.running=false;});
}
let panelTimer=0;
function revealTitlePanel(){
  clearTimeout(panelTimer);
  const panel=$('titlePanel');
  if(!panel.classList.contains('preparing'))return;
  panel.classList.remove('preparing');$('titleContent').inert=false;
  panel.classList.add('revealed');
}
function revealReadyPanel(){
  if(!$('titlePanel').classList.contains('preparing')||!$('results').childElementCount)return;
  if(!$('poster').hidden&&(!$('rating').hidden||!$('storyTeaser').hidden))revealTitlePanel();
}
function prepareTitlePanel(){
  clearTimeout(panelTimer);
  const panel=$('titlePanel');panel.classList.remove('revealed');panel.classList.add('preparing');
  $('titleContent').inert=true;panelTimer=setTimeout(revealTitlePanel,1150);
}
function clearOverview(){
  delete $('seriesMeta').dataset.year;delete $('seriesMeta').dataset.format;setSeriesMeta({});setDescriptionExpanded(false);$('storyToggle').hidden=true;catalogueTask=null;$('storyFull').textContent='';$('storyFull').hidden=$('storyTeaser').hidden=true;$('rating').textContent='';$('poster').onload=$('poster').onerror=null;
  bestCoverScore=-1;testedCovers.clear();$('savedContinue').hidden=true;$('rating').hidden=true;overviewKey='';overviewToken++;coverBatch=0;clearTimeout(coverTimer);covers.clear();$('overview').hidden=true;$('poster').hidden=true;
  $('poster').removeAttribute('src');
}
async function overview(s,t,series=t.title){
  const key=normalizeTitle(series);
  if(overviewKey&&overviewKey!==key)return;
  const firstTitle=overviewKey!==key;
  if(firstTitle){clearOverview();trackView(series,titles(t));}
  overviewKey=key;const token=overviewToken;
  bindSave($('saveOverview'),{title:series,names:strings([titles(t),chosen?titles(chosen):[]])});$('series').textContent=series;$('overview').hidden=false;
  const loadCover=async()=>{
    const img=$('poster');
    if(token!==overviewToken||coverBatch||!covers.size||!$('poster').hidden)return;
    coverBatch=1;
    const candidates=[...covers.entries()];covers.clear();
    for(const [url] of candidates)testedCovers.add(url);
    const images=await Promise.all(candidates.map(([url,priority])=>new Promise(resolve=>{
      const probe=new Image(),timer=setTimeout(()=>resolve(null),5000);
      probe.onload=()=>{clearTimeout(timer);const w=probe.naturalWidth,h=probe.naturalHeight;
        resolve(w>=80&&h>=100&&w/h>=0.4&&w/h<0.99?{url,score:priority+(h>=w?4:0)+Math.min(w,1200)/1200}:null);};
      probe.onerror=()=>{clearTimeout(timer);resolve(null);};probe.src=url;
    })));
    if(token!==overviewToken)return;
    coverBatch=0;
    const best=images.filter(Boolean).sort((a,b)=>b.score-a.score)[0];
    if(!best||best.score<=bestCoverScore){if(covers.size)loadCover();return;}
    img.onload=()=>{
      if(token!==overviewToken)return;
      img.hidden=false;revealReadyPanel();
      const visit=viewed.find(v=>v.key===key||normalizeTitle(v.title)===key);
      if(visit&&visit.cover!==best.url){visit.cover=best.url;localStorage.setItem('viewedTitles',JSON.stringify(viewed));}
      const i=savedIndex({title:series,names:titles(t)});
      if(i>=0&&savedTitles[i].cover!==best.url){savedTitles[i].cover=best.url;localStorage.setItem('savedTitles',JSON.stringify(savedTitles));}
    };
    img.onerror=()=>{if(token===overviewToken){bestCoverScore=-1;img.hidden=true;img.removeAttribute('src');loadCover();}};
    bestCoverScore=best.score;img.src=best.url;if(covers.size)loadCover();
  };
  const fill=data=>{
    if(token!==overviewToken||!data)return;
    setSeriesMeta({...profileFor(t),...data});catalogueInfo(series,{...t,...data});
    if(!$('poster').hidden)return;
    const candidates=[data.cleanCover,data.cover].filter(Boolean);
    for(const candidate of candidates){
      const cover=abs(candidate,s.ref);
      if(!cover||/placeholder|no[_-]?(?:cover|image)|opengraph|og[-_/]image|social[-_/](?:card|preview)/i.test(cover))continue;
      const score=candidate===data.cleanCover?10:s===lib?0.2:0;
      const url='/page?u='+enc(cover)+'&ref='+enc(s.ref);
      if(testedCovers.has(url))continue;
      covers.set(url,Math.max(score,covers.get(url)??0));
      clearTimeout(coverTimer);coverTimer=setTimeout(loadCover,100);
    }
  };
  if(firstTitle){
    const preview=t.hintCover||viewed.find(v=>v.key===key)?.cover;
    if(preview?.startsWith('/page?')){
      const params=new URLSearchParams(preview.slice(6)),url=params.get('u');
      if(url&&!/placeholder|opengraph|social[-_/](?:card|preview)/i.test(url))covers.set(preview,-1);
    }
    if(covers.size)coverTimer=setTimeout(loadCover,60);
  }
  fill(t);
  if(s===lib&&!t.cover&&t.id)try{
    const r=await json(libAPI+'/'+enc(t.id)+'?fields%5B%5D=summary',lib.ref,'1');fill(metadata(r.data,lib.ref));
  }catch(e){/* The chapter list remains usable when the metadata request fails. */}
}
const text=(tag,value,cls)=>{
  const n=document.createElement(tag);if(cls)n.className=cls;n.textContent=value;return n;
};
const action=(label,fn,cls='item')=>{let b=text('button',label,cls);b.onclick=fn;return b;};
const alternateCovers=new Map();
const artworkObserver=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
    artworkObserver.unobserve(entry.target);entry.target.loadArtwork?.();
  }
},{rootMargin:'160px'});
function coverPlaceholder(){
  const blank=text('span','','bookPlaceholder');
  blank.setAttribute('aria-hidden','true');blank.append(window.Experience?.icon('book')||text('span','▤'));return blank;
}
function coverLocation(url,reference){
  if(typeof url==='string'&&url.startsWith('/offline?'))return url;
  if(typeof url==='string'&&/^data:image\/(?:jpeg|png|webp);base64,/i.test(url))return url;
  try{
    const upstream=url?.startsWith('/page?')?new URLSearchParams(url.slice(6)).get('u'):url;
    if(!upstream)return '';
    const path=new URL(upstream,reference).pathname;
    if(/(?:^|\/)(?:404(?:[-_][^/]*)?|no[-_]?(?:cover|image)|placeholder|default[-_]?cover|deleted)(?:\.|\/|$)/i.test(path))return '';
  }catch{return '';}
  return hintImageUrl(url,reference);
}
function alternateArtwork(t){
  const names=titles(t).map(normalizeTitle);
  const key=JSON.stringify([names,t.year,t.format]);
  const old=alternateCovers.get(key);
  if(old&&Date.now()-old.at<300000)return old.job;
  const matches=item=>(!window.SourceManager||SourceManager.sameWork(t,item))&&titles(item).some(name=>names.includes(normalizeTitle(name)))&&
    (!t.year||!item.year||Math.abs(Number(t.year)-Number(item.year))<=1)&&
    (!t.format||!(item.format||publication(item.year,item.kind).format)||t.format===(item.format||publication(item.year,item.kind).format));
  const job=(async()=>{
    if(typeof Catalog==='undefined'||navigator.onLine===false)return [];
    const artworks=[];
    const [shikimori,kitsu]=await Promise.allSettled([Catalog.resolve(t),OpenCatalogs.kitsu(t.title)]);
    if(shikimori.status==='fulfilled'&&shikimori.value&&matches(shikimori.value)){
      const meta=shikimori.value;
      artworks.push(coverLocation(meta.coverSmall||meta.cover,Catalog.host));
    }
    if(kitsu.status==='fulfilled'){
      const rows=kitsu.value.filter(item=>item.cover&&matches(item));
      if(rows.length===1)artworks.push(coverLocation(rows[0].cover,'https://kitsu.app'));
    }
    return artworks.filter(Boolean);
  })();
  alternateCovers.set(key,{at:Date.now(),job});
  if(alternateCovers.size>90)alternateCovers.delete(alternateCovers.keys().next().value);
  return job;
}
function paintCover(slot,t,source){
  const ref=source?.ref||'https://shikimori.io';
  const fallback=t.hintCover||hintCover(t);
  const candidates=[...new Set([slot.id==='detailCover'?null:t.coverSmall,t.cover,t.cleanCover,fallback,...(t.alternateCovers||[])]
    .map(url=>coverLocation(url,ref)).filter(Boolean))];
  const key=JSON.stringify([t.title,...candidates]);
  if(slot.dataset.coverKey===key&&(!slot.retryArtworkAt||Date.now()<slot.retryArtworkAt))return;
  slot.retryArtworkAt=0;
  slot.dataset.coverKey=key;
  const previous=slot.querySelector('img[data-artwork]');
  if(previous?.naturalWidth>=32&&candidates.includes(previous.dataset.artwork))return;
  if(slot.tagName!=='BUTTON')slot.setAttribute('aria-hidden','true');
  slot.replaceChildren(coverPlaceholder());
  const img=new Image();img.alt='';img.decoding='async';
  const tried=new Set();
  let asked=false;
  async function load(){
    if(slot.dataset.coverKey!==key||!slot.isConnected)return;
    const url=candidates.shift();
    if(!url){
      if(asked){slot.retryArtworkAt=Date.now()+300000;return;}
      asked=true;candidates.push(...(await alternateArtwork(t)).filter(candidate=>!tried.has(candidate)));
      if(candidates.length)load();else slot.retryArtworkAt=Date.now()+300000;
      return;
    }
    tried.add(url);
    const proxy=url.startsWith('/page?'),cached=proxy?url+'&cover=1':url;
    let retried=false;
    img.onload=()=>{
      if(slot.dataset.coverKey!==key||!slot.isConnected)return;
      if(img.naturalWidth<32||img.naturalHeight<32){void load();return;}
      img.dataset.artwork=url;slot.replaceChildren(img);
    };
    img.onerror=()=>{
      if(slot.dataset.coverKey!==key||!slot.isConnected)return;
      const upstream=proxy?new URLSearchParams(url.slice(6)).get('u'):null;
      const reason=upstream&&window.App?.imageError?.(upstream);
      if(!retried&&proxy&&(!reason||transient(reason))&&navigator.onLine!==false){
        retried=true;setTimeout(()=>{if(slot.dataset.coverKey===key&&slot.isConnected)img.src=cached+'&retry=1';},450);
      }else load();
    };
    img.src=cached;
  }
  slot.loadArtwork=load;artworkObserver.observe(slot);
}

let generation=0,session=0,screen='home',selected=null,next=0,busy=false,blocked=false,mark=null;
try{mark=JSON.parse(localStorage.getItem('bookmark'));}catch(e){}
let library=[];
try{library=JSON.parse(localStorage.getItem('readingHistory')||'[]');if(!Array.isArray(library))library=[];}catch(e){}
let viewed=[];
try{const list=JSON.parse(localStorage.getItem('viewedTitles')||'[]');if(Array.isArray(list))viewed=list;}catch{}
function trackView(title,names){
  const key=normalizeTitle(knownTitle(title)?.title||title);
  let row=viewed.find(v=>v.key===key);
  if(!row){row={key,title,names};viewed.push(row);}
  row.time=Date.now();localStorage.setItem('viewedTitles',JSON.stringify(viewed));
}
function remember(snap){
  const key=snap.seriesKey||normalizeTitle(knownTitle(snap.title)?.title||snap.title);
  let entry=library.find(x=>x.key===key);
  if(!entry){entry={key,chapters:[],snap};library.push(entry);}
  const chapterKey=snap.statsChapter||(snap.v||'')+'|'+(snap.n||snap.c);
  if(entry.snap.v==null&&entry.snap.c===snap.c&&entry.snap.s===snap.s)entry.chapters=entry.chapters.map(k=>k==='|'+(snap.n||snap.c)?chapterKey:k);
  if(!entry.chapters.includes(chapterKey))entry.chapters.push(chapterKey);
  entry.snap=snap;entry.time=Date.now();
  try{
    const previous=localStorage.getItem('bookmark');
    localStorage.setItem('bookmark',JSON.stringify(snap));
    try{localStorage.setItem('readingHistory',JSON.stringify(library));}
    catch(error){
      if(previous===null)localStorage.removeItem('bookmark');
      else localStorage.setItem('bookmark',previous);
      throw error;
    }
    document.getElementById('progressStorageWarning')?.remove();
    return true;
  }catch{
    if(!document.getElementById('progressStorageWarning')){
      const notice=document.createElement('button');
      notice.id='progressStorageWarning';
      notice.style.cssText='position:fixed;inset:auto 12px 12vh;z-index:9999;padding:12px;border-radius:12px;background:#202026;color:#f5f5f5';
      notice.textContent='Не хватает места для истории. Сохраните копию или освободите место и нажмите для повтора.';
      notice.onclick=()=>{if(mark&&remember(mark))window.LibraryPlus?.scheduleBackup();};
      document.body.append(notice);
    }
    // The native backup uses a separate AtomicFile outside WebView quota.
    window.LibraryPlus?.scheduleBackup();
    return false;
  }
}
if(!library.length&&mark)remember(mark);
const same=(a,b)=>a?.toLocaleLowerCase('ru').trim()===b?.toLocaleLowerCase('ru').trim();
let detailScrollPosition=0,readerTipTimer=0;
function dismissReaderTip(){
  clearTimeout(readerTipTimer);
  $('readerTapHint')?.remove();
}
function showReaderTip(){
  if(localStorage.getItem('readerTapHintV1'))return;
  const tip=text('p','Коснитесь экрана, чтобы скрыть или показать панель управления','readerTapHint');
  tip.id='readerTapHint';tip.setAttribute('role','status');
  $('reader').append(tip);
  localStorage.setItem('readerTapHintV1','1');
  readerTipTimer=setTimeout(dismissReaderTip,5200);
}
function setReadingMode(hide){
  $('reader').classList.toggle('immersive',hide);window.App?.readingMode?.(hide);
}
let lastTap=null,down=null;
const strip=$('strip');
strip.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.target.closest('button,a')){lastTap=down=null;return;}
  down={x:e.clientX,y:e.clientY,t:performance.now()};
});
strip.addEventListener('pointercancel',()=>{down=lastTap=null;});
strip.addEventListener('pointerup',e=>{
  const t=performance.now(),x=e.clientX,y=e.clientY;
  if((window.visualViewport?.scale||1)>1.01||!down||!e.isPrimary||t-down.t>350||Math.hypot(x-down.x,y-down.y)>18){lastTap=down=null;return;}
  down=null;dismissReaderTip();
  if(!window.ReaderPlus?.tap(x))setReadingMode(!$('reader').classList.contains('immersive'));lastTap=null;
});
function closeMenu(focus=false){
  $('menuPanel').hidden=true;$('menuToggle').setAttribute('aria-expanded','false');
  if(focus)$('menuToggle').focus();
}
$('menuToggle').onclick=()=>{
  if(!$('menuPanel').hidden){closeMenu(true);return;}
  $('menuPanel').hidden=false;$('menuToggle').setAttribute('aria-expanded','true');$('historyToggle').focus();
};
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#menuWrap'))closeMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('menuPanel').hidden)closeMenu(true);});
if(window.App?.hasChiefReader?.()===false)$('chiefReader').hidden=true;
if(window.App?.hasChiefReaderPhoto?.()===false)$('chiefReaderPhoto').hidden=true;
$('chiefReader').onclick=e=>{
  if(!window.App?.openChiefReader)return;
  e.preventDefault();App.openChiefReader();
};
$('support').onclick=()=>openInfo('О МангаПолке',body=>{
  body.append(text('p','Читалка на базе MangaLenta v1.0.3 от gamelifeinfo. Исходный проект опубликован под лицензией MIT.'));
  body.append(action('Исходный проект на GitHub',()=>App.openSite('https://github.com/gamelifeinfo/MangaLenta/tree/v1.0.3')));
});
let detailsParent='home';
let recommendationScroll=null;
function returnToRecommendations(){
  const y=recommendationScroll;
  goHome();show('recommend');scrollTo(0,y||0);
}
$('backToRecommendations').onclick=returnToRecommendations;
function show(id){
  window.Experience?.beforeScreen(id,screen);
  navigationVersion++;
  if(screen==='recommend'&&id!=='recommend'&&recommendationScroll===null){
    clearCategories();$('recQuery').value='';searchRecommendations();
  }
  if(screen==='appearance'&&id!=='appearance')window.Appearance?.apply();
  if(typeof releaseAnchor==='function')releaseAnchor();
  if(id!=='reader'){
    cancelWarm();
    if(screen==='reader'){dismissReaderTip();clearPageObservers();$('strip').replaceChildren();}
  }
  closeMenu();
  lastTap=down=null;
  if(id!=='reader'&&$('reader').classList.contains('immersive'))setReadingMode(false);
  if(id==='home')$('saveOverview').refresh?.();
  screen=id;for(const s of ['home','details','reader','history','saved','guide','recommend','top','appearance','stats','interests','sourceSettings','downloads','year','updates','profile'])$(s).hidden=s!==id;
  scrollTo(0,0);
  window.screenChanged?.(id);
  window.ReaderPlus?.changed(id);
  window.LibraryPlus?.screenChanged(id);
  window.Experience?.afterScreen(id);
}
function back(){
  if($('optionDialog')?.open){$('optionDialog').close();return;}
  if($('infoDialog').open){$('infoDialog').close();return;}
  if(!$('walkthrough').hidden){advanceTour();return;}
  if(!$('menuPanel').hidden){closeMenu(true);return;}
  if(screen==='reader'){
    save();session++;$('strip').replaceChildren();show('details');
    if(selected?.updatedRows){selected.rows=selected.updatedRows;delete selected.updatedRows;renderChapters(selected.s,selected.t,selected.rows);}
    else if(window.Experience)renderChapterRows();else updateChapterList();
    const stamp=navigationVersion;
    requestAnimationFrame(()=>{if(screen==='details'&&navigationVersion===stamp)scrollTo(0,detailScrollPosition);});
  }
  else if(screen==='details'){session++;if(window.restoreRelatedParent?.())return;show(detailsParent);if(detailsParent==='history')resume();}
  else if(window.Experience?.back(screen))return;
  else if(screen==='history'||screen==='saved'||screen==='guide'||screen==='recommend'||screen==='top'||screen==='appearance'||screen==='stats'||screen==='interests'||screen==='sourceSettings'||screen==='downloads'||screen==='year'){show('home');}
  else if(screen==='home'&&recommendationScroll!==null)returnToRecommendations();
  else App.closeApp();
}
for(const b of document.querySelectorAll('.back'))b.onclick=back;
function readingSource(snap){
    const legacy={'SelfManga':'https://1.selfmanga.live','MintManga':'https://2.mintmanga.one'};
    if(snap.s===window.LibraryPlus?.offline.name)return LibraryPlus.offline;
    return window.LinkImport?.source(snap.s)||sources.find(x=>x.name===snap.s)||(snap.s===poisk.name?poisk:null)||(legacy[snap.s]&&group(snap.s,legacy[snap.s]));
}
async function resumeAt(snap,parent){
    const s=readingSource(snap);if(!s)return;
    const t={id:snap.id,title:snap.title,names:snap.names,workKey:snap.seriesKey,editionLanguage:snap.lang,editionKey:snap.editionKey,webReader:snap.web===true};
    const token=++session;
    detailsParent=parent;
    const opener=document.activeElement;
    if(opener?.tagName==='BUTTON')opener.setAttribute('aria-busy','true');
    const navigation=navigationVersion;
    const active=()=>session===token&&screen===parent&&navigationVersion===navigation;
    try{
    const started=performance.now(),report={source:s.name,title:t.title,started};
    const current=chapter(snap.c,snap.n,snap.v,snap.label);
    if(s===window.LibraryPlus?.offline){
      current.local=true;current.volumeOnly=snap.volumeOnly===true;
      current.signature=LibraryPlus.localList().find(f=>f.id===snap.id)?.signature;
    }
    const disabled=window.SourceManager&&sources.includes(s)&&!SourceManager.enabled().includes(s);
    let openingError=null;
    const direct=!disabled&&snap.c&&!snap.web&&!s.siteReader&&s!==OpenCatalogs.mangaDex?s.pages(current).then(p=>p.length?p:null).catch(error=>{openingError=error;return null;}):null;
    const listAt=performance.now();
    const list=disabled?Promise.resolve(null):s.chapters(t).then(rows=>{report.list=Math.round(performance.now()-listAt);if(report.total!=null&&JSON.parse(localStorage.getItem('lastOpenTime')||'null')?.started===report.started)localStorage.setItem('lastOpenTime',JSON.stringify(report));return rows;}).catch(()=>null);
    const pages=direct?await direct:null;
    if(!active())return;
    report.pages=Math.round(performance.now()-started);
    const findIndex=rows=>{
      const exact=rows.findIndex(c=>c.id===snap.c);
      return exact>=0?exact:rows.findIndex(c=>snap.n!=null&&String(c.n)===String(snap.n)&&String(c.v||'')===String(snap.v||''));
    };
    if(pages){
      selected={s,t,rows:[current],seriesKey:snap.seriesKey};renderChapters(s,t,[current]);const owner=selected;owner.pendingTotal=snap.total;
      const mounted=start(0,snap,{pages,report});const readerSession=session;
      const [rows]=await Promise.all([list,mounted]);
      if(selected!==owner||!rows?.length)return;
      if(session!==readerSession&&screen!=='details')return;
      const i=findIndex(rows);
      if(i<0){if(screen==='details')details(s,t,rows);return;}
      if(current.variants)rows[i]=current;
      owner.rows=rows;delete owner.pendingTotal;renderChapters(s,t,rows);
      if(screen==='reader'){
        for(const el of $('strip').querySelectorAll('[data-i]'))el.dataset.i=i;
        next=i+1;setCurrent(i);$('more').hidden=next>=rows.length;
        requestAnimationFrame(checkNext);
      }
      return;
    }
    const rows=await list;if(!active())return;
    const i=rows?findIndex(rows):-1;
    if(i<0){
      const recovered=await window.SourceManager?.recoverChapter(s,t,snap,active).catch(()=>false);
      if(recovered||!active())return;
      if(snap.n&&(!snap.web||openingError||s.name==='ReadManga')){
        const owner=selected={s,t,rows:[current],seriesKey:snap.seriesKey};
        show('reader');setCurrent(0);$('reading').textContent=cleanReadingTitle(t);
        clearPageObservers();$('strip').replaceChildren();blocked=true;
        chapterUnavailable(owner,current,s,t,current,openingError||Error('Сохранённая глава недоступна'),snap,session);return;
      }
      details(s,t,rows||[]);$('source').textContent=s.name+' · сохранённая глава недоступна';
      return;
    }
    selected={s,t,rows,seriesKey:snap.seriesKey};renderChapters(s,t,rows);
    start(i,snap,{report});

    }finally{opener?.removeAttribute('aria-busy');}
}
function resume(){
  historyThumbObserver.disconnect();const box=$('resume');box.replaceChildren();
  try{const r=JSON.parse(localStorage.getItem('lastOpenTime'));if(r){
    const sec=n=>(n/1000).toLocaleString('ru',{maximumFractionDigits:2})+' с';
    $('resumeStats').hidden=false;$('resumeStats').querySelector('p').textContent=r.source+' · '+r.title+' · До картинки '+sec(r.total)+' · Адреса страниц '+sec(r.pages)+' · Картинка '+sec(r.image)+(r.list==null?'':' · Оглавление '+sec(r.list));
  }}catch{}
  const books=new Map(viewed.map(t=>[t.key,{t,time:t.time}]));
  for(const entry of library){
    const key=entry.snap.seriesKey&&books.has(entry.snap.seriesKey)?entry.snap.seriesKey:entry.key;
    const row=books.get(key);
    books.set(key,{t:row?.t||entry.snap,snap:entry.snap,time:Math.max(row?.time||0,entry.time||0)});
  }
  if(!books.size)box.append(text('p','Здесь появятся открытые тобой произведения.','note'));
  for(const {t,snap} of [...books.values()].sort((a,b)=>b.time-a.time)){
    const button=action('',()=>{
      goHome();chosen=t;$('query').value=t.title;syncClear();$('search').requestSubmit();
    },'savedRow');
    const label=text('span',catalogueTitle(t).title);const facts=metaLine({...t,...profileFor(t)});if(facts)label.append(text('small',facts,'publication'));label.append(text('small',snap?snap.s+' · '+snap.label:'Открыта карточка','savedCount'));
    button.append(titleThumbnail(savedTitles[savedIndex(t)]||t,historyThumbObserver),label);box.append(button);
  }
}
$('historyToggle').onclick=()=>{resume();show('history');};
for(const [shortcut,section] of [['homeDiscover','recToggle'],['homeTop','topToggle'],['homeSaved','savedToggle']]){
  $(shortcut).onclick=()=>$(section).click();
}
function goHome(fromRecommendations=false){
  window.SourceManager?.cancelSearch();
  recommendationScroll=fromRecommendations===true?scrollY:null;
  $('backToRecommendations').hidden=recommendationScroll===null;
  if(screen==='reader')save();
  revealTitlePanel();$('titlePanel').classList.remove('revealed');
  $('results').classList.remove('waitingResults');generation++;session++;selected=null;returnFromSite=null;hideHints();chosen=null;currentHints=[];
  clearOverview();$('query').value='';syncClear();$('query').blur();$('strip').replaceChildren();$('results').replaceChildren();
  $('support').hidden=false;$('homeShortcuts').hidden=false;$('welcome').hidden=false;$('resultsHeading').hidden=true;show('home');
}
for(const brand of document.querySelectorAll('button.brand'))brand.onclick=()=>window.Experience?Experience.openHome():goHome();
let hintsVersion=0,hintsTimer,hintsController,chosen=null,currentHints=[];
function hideHints(){hintsController?.abort();++hintsVersion;clearTimeout(hintsTimer);$('suggestions').hidden=true;}
function snapCover(t){return t.savedCover||hintCover(t)||undefined;}
function hintCover(t){
  const names=titles(t).map(normalizeTitle);
  for(const name of names){
    const cached=localStorage.getItem('thumb:'+name);if(cached)return cached;
  }
  return t.hintCover||savedTitles[savedIndex(t)]?.cover||viewed.find(v=>names.includes(v.key))?.cover;
}
function updateHintCover(slot,t){
  const url=hintCover(t);
  if(!url||slot.dataset.cover===url)return;
  slot.dataset.cover=url;
  const image=new Image();image.alt='';
  image.onload=()=>{if(slot.dataset.cover===url)slot.replaceChildren(image);};
  image.src=url;
}
function addHintLabel(button,t,label,subtitle){
  const slot=text('span',label.slice(0,1),'savedThumb');
  slot.setAttribute('aria-hidden','true');
  const name=text('span',label);
  if(metaLine(t))name.append(text('small',metaLine(t),'publication'));
  if(subtitle)name.append(text('small',subtitle,'note'));
  button.replaceChildren(slot,name);button.classList.add('titleHint');updateHintCover(slot,t);
}
function hintImageUrl(raw,ref){
  if(!raw)return '';
  if(typeof raw==='string'&&(raw.startsWith('/page?')||raw.startsWith('/offline?')))return raw;
  try{const url=new URL(raw,ref);return url.protocol==='https:'?'/page?u='+enc(url.href)+'&ref='+enc(ref):'';}catch{return '';}
}
function mergeHints(entries){
  const merged=[];
  for(const raw of entries){
    const item=catalogueTitle(raw);
    if(!item.title||excludedTitle(item.title))continue;
    const names=titles(item), keys=names.map(normalizeTitle);
    const matches=merged.filter(t=>titles(t).some(n=>keys.includes(normalizeTitle(n))));
    if(!matches.length){merged.push({...item,names});continue;}
    const first=matches[0];
    first.year||=item.year;first.format||=item.format;first.names=strings([matches.map(titles),names]);first.hintCover||=item.hintCover||matches.find(x=>x.hintCover)?.hintCover;
    for(const duplicate of matches.slice(1))merged.splice(merged.indexOf(duplicate),1);
  }
  return merged;
}
function displayHints(items,q,version){
  if(version!==hintsVersion)return;
  const box=$('suggestions');
  const term=normalizeTitle(q);
  const folded=DiscoveryIndex.fold(q);
  const choices=mergeHints(items).filter(t=>SearchPlus.visible(t)&&(t.discoveryHint||titles(t).some(n=>DiscoveryIndex.score(folded,DiscoveryIndex.fold(n))>0)));
  currentHints=choices;
  for(const t of choices){
    const keys=new Set(titles(t).map(normalizeTitle));
    const existing=[...box.children].find(b=>titles(b.hint).some(n=>keys.has(normalizeTitle(n))));
    if(existing){existing.hint=t;updateHintCover(existing.firstElementChild,t);const caption=existing.lastElementChild;if(metaLine(t)&&!caption.querySelector('.publication'))caption.append(text('small',metaLine(t),'publication'));continue;}
    if(box.childElementCount>=8)continue;
    const names=titles(t),label=names.find(n=>normalizeTitle(n).startsWith(term))||t.title;
    const b=action(label,()=>{recommendationScroll=null;$('backToRecommendations').hidden=true;chosen=b.hint;$('query').value=label;syncClear();$('search').requestSubmit();});b.hint=t;
    const others=names.filter(n=>normalizeTitle(n)!==normalizeTitle(label));
    const alt=others.find(n=>/[а-яё]/i.test(n))||others[0];
    addHintLabel(b,t,label,alt);box.append(b);
  }
  box.hidden=!box.childElementCount;
}
$('query').addEventListener('input',()=>{
  hideHints();syncClear();$('suggestions').replaceChildren();chosen=null;currentHints=[];const q=$('query').value.trim();
  if(!q)return;
  const controller=new AbortController();hintsController=controller;
  const version=hintsVersion,items=[...(window.GitHubCatalog?.results(q)||[]).map(t=>({...t,discoveryHint:true})),...knownSeries];
  displayHints(items,q,version);
  hintsTimer=setTimeout(async()=>{
    const candidates=(window.SourceManager?.enabled()||[lib,sources[2],desu,shi]).filter(s=>s!==OpenCatalogs.official).slice(0,4);
    await Promise.all(candidates.map(async source=>{
      try{
        const rows=await lookup(source,q,controller.signal);
        if(version!==hintsVersion)return;
        items.push(...rows.map(t=>({...t,hintCover:hintImageUrl(t.cleanCover||t.cover,source.ref)})));
        displayHints(items,q,version);
      }catch{}
    }));
    if(version!==hintsVersion)return;
    if(currentHints.some(t=>titles(t).some(n=>normalizeTitle(n)===normalizeTitle(q))))return;
    const fallback=action('Искать «'+q+'» по введённому названию',()=>{
      recommendationScroll=null;$('backToRecommendations').hidden=true;chosen={title:q,names:[]};$('search').requestSubmit();
    },'literalSearch');
    $('suggestions').append(fallback);$('suggestions').hidden=false;
  },350);
});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#search,#suggestions'))hideHints();});
$('query').addEventListener('focus',()=>{if($('suggestions').hidden&&$('query').value.trim())$('query').dispatchEvent(new Event('input'));});
$('query').addEventListener('keydown',e=>{if(e.key==='Escape')hideHints();});
$('search').onsubmit=ev=>window.SourceManager.search(ev);
function message(e){
  const m=String(e?.message||e||'Не удалось загрузить данные');
  if(e.access||e.sourceUnavailable)return m;
  if(navigator.onLine===false)return 'Нет интернета. Проверьте подключение и повторите.';
  if(/HTTP 404|HTTP 410/.test(m))return 'Страница больше недоступна у этого источника.';
  if(/HTTP 50[0234]/.test(m))return 'Источник временно не отвечает. Повторите позже.';
  if(/HTTP 429/.test(m))return 'Источник ограничил частоту запросов. Повторите позже.';
  if(/HTTP 403/.test(m))return 'Источник ограничил доступ. Проверьте другие источники.';
  if(/страниц[ыа].*не найден|нет доступных страниц/i.test(m))return 'Не удалось получить страницы. Сайт не указал причину';
  return m.match(/HTTP \d+/)?.[0]||(/не вернул изображение/.test(m)?'Сайт не вернул изображение':/JSON|Unexpected|parse/i.test(m)?'ответ сайта изменился':/UnknownHost|Timeout|IOException|SSL/i.test(m)?'ошибка сети':m);
}
async function openTitle(s,t,rows,versions=[],parent='home'){
  detailsParent=parent;
  const token=++session;selected=null;show('details');renderDetailTitle(s,t);
  $('bookmarkLabel').hidden=true;$('chapterControls').hidden=true;$('detailRead').hidden=true;$('chapterEmpty').hidden=true;
  $('detailEdition').hidden=true;$('chapterFilter').value='';
  $('chapters').replaceChildren(text('p','Получаем главы…'));
  try{rows=rows||await s.chapters(t);if(token===session)details(s,t,rows);}
  catch(e){if(token===session)$('chapters').replaceChildren(text('p',message(e),'error'),action('Повторить',()=>openTitle(s,t,null,versions,parent)));}
  if(token===session&&versions.length>1){
    const select=$('editionSelect');
    select.replaceChildren();
    versions.forEach((v,i)=>select.add(new Option('Версия '+(i+1)+' · '+(v.status||v.t.title),String(i),false,v.t.id===t.id)));
    select.onchange=()=>{const v=versions[select.selectedIndex];openTitle(s,v.t,v.rows,versions,parent);};
    $('detailEdition').hidden=false;
  }
}
function details(s,t,rows){
  selected={s,t,rows,seriesKey:t.workKey};show('details');renderChapters(s,t,rows);
}
function renderDetailTitle(s,t){
  $('name').textContent=t.title;
  window.Experience?.title(t);
  $('source').textContent=[s.name,t.format,t.year].filter(Boolean).join(' · ');
  paintCover($('detailCover'),t,s);
  const saveButton=$('detailSave');
  bindSave(saveButton,{...t,savedCover:hintImageUrl(t.cover||t.cleanCover,s.ref)});
  window.currentSeriesChanged?.(t,s);
  window.SourceManager?.detail(s,t);
  window.LinkImport?.detail(t);
}
function renderChapters(s,t,rows,preserveFilter=false){
  renderDetailTitle(s,t);
  $('detailEdition').hidden=true;
  $('chapterControls').hidden=!rows.length;
  $('detailRead').hidden=!rows.length;
  const variants=rows.reduce((total,row)=>total+(row.variants?.length||1),0);
  $('chapterCount').textContent=String(rows.length);
  $('chapterVariants').textContent=variants>rows.length?'Вариантов: '+variants:'';
  $('chapterVariants').hidden=variants<=rows.length;
  const gaps=$('chapterGaps'),missing=window.UnifiedChapters?.missing(rows,t)||[];
  const knownTotal=t.unified?window.UnifiedChapters?.expected(t):0;
  gaps.replaceChildren();gaps.hidden=!missing.length&&!knownTotal;
  if(knownTotal){
    const unique=new Set(rows.filter(row=>Number.isInteger(Number(row.n))&&Number(row.n)>0&&Number(row.n)<=knownTotal).map(row=>Number(row.n)));
    const inline=new Set(rows.filter(row=>unique.has(Number(row.n))&&row.variants?.some(v=>!v.row.url&&!v.s.siteReader))
      .map(row=>Number(row.n)));
    gaps.append(text('p','Основные главы: найдено '+unique.size+' из '+knownTotal+' · В читалке: '+inline.size,'note'));
  }
  if(missing.length){gaps.append(text('p','Пропущенные номера: '+missing.slice(0,20).join(', ')+(missing.length>20?' · ещё '+(missing.length-20):''),'note'),action('Проверить другие источники',()=>SourceManager.showSourcePicker(s,t),'suiteButton'));}
  if(!preserveFilter)$('chapterFilter').value='';
  renderChapterRows();
}
function renderChapterRows(){
  const entries=(selected?.rows||[]).map((chapter,index)=>({...chapter,index}));
  const unified=!!selected?.t.unified;
  const rows=unified?entries:ordered(entries);
  const first=rows[0];
  const list=$('chapters');
  $('readFirst').onclick=first?()=>start(first.index):null;
  if($('chapterOrder').value==='newest'){if(unified)rows.reverse();else ordered(rows,true);}
  if(window.Experience){Experience.renderChapters(rows);return;}
  const items=document.createDocumentFragment();
  for(const c of rows){
    const isExternal=c.variants?.length&&c.variants.every(v=>v.row.url||v.s.siteReader);
    const label=(c.v?'Том '+c.v+' · ':'')+c.label+(isExternal?' · на сайте':'')+(c.variants?.length>1?' · '+c.variants.length+' вар.':'');
    const b=action(label,()=>start(c.index),'chapterRow');
    b.dataset.chapterIndex=c.index;
    items.append(b);
  }
  list.replaceChildren(items);
  window.decorateChapterRows?.();
  filterChapters();
  updateChapterList();
}
function filterChapters(){
  const input=$('chapterFilter').value.trim().toLocaleLowerCase('ru').replace(/,/g,'.');
  const buttons=$('chapters').querySelectorAll('[data-chapter-index]');
  let matches=0;
  for(const b of buttons){
    const chapter=selected.rows[Number(b.dataset.chapterIndex)];
    const candidate=/^\d+(?:\.\d*)?$/.test(input)?String(chapter.n??''):b.textContent;
    b.hidden=!candidate.toLocaleLowerCase('ru').replace(/,/g,'.').includes(input);
    if(b.parentElement.classList.contains('chapterEntry'))b.parentElement.hidden=b.hidden;
    if(!b.hidden)matches++;
  }
  $('chapterEmpty').textContent=buttons.length?'По запросу глав не нашлось.':'Главы не найдены';
  $('chapterEmpty').hidden=matches>0;
}
$('chapterOrder').value=localStorage.getItem('chapterOrder')==='newest'?'newest':'oldest';
$('chapterOrder').onchange=()=>{
  localStorage.setItem('chapterOrder',$('chapterOrder').value);
  renderChapterRows();
};
$('chapterFilter').oninput=()=>window.Experience?renderChapterRows():filterChapters();
function updateChapterList(){
  const sameTitle=snap=>snap?.s===selected?.s.name&&snap?.id===selected?.t.id;
  const position=sameTitle(mark)?mark:library.find(entry=>sameTitle(entry.snap))?.snap;
  const match=position||((selected?.t.unified)?latestReading(selected.t):null);
  const exact=selected&&match?selected.rows.findIndex(c=>c.id===match.c||c.variants?.some(v=>v.s.name===match.s&&v.row.id===match.c)):-1;
  const alternate=exact<0?window.SourceManager?.resumeSpot(selected):null;
  const i=alternate?.index??exact;
  $('bookmarkLabel').hidden=i<0;
  if(i>=0)$('bookmarkLabel').textContent='Сейчас читаешь · '+selected.rows[i].label;
  const resumeButton=$('readContinue');
  resumeButton.hidden=i<0;
  $('readFirst').hidden=i>=0;
  $('restartMenu').hidden=i<0;
  $('restartMenu').onclick=()=>openInfo('Действия чтения',box=>{
    box.append(action('Начать сначала',()=>{$('infoDialog').close();$('readFirst').click();},'suiteButton'));
  });
  resumeButton.onclick=i>=0?()=>{if(selected.rows[i].variants&&match){const old=selected.rows[i].variants.find(v=>v.s.name===match.s&&v.row.id===match.c);if(old)UnifiedChapters.pick(selected,selected.rows[i],old);}start(i,alternate?.snap||match);}:null;
  for(const b of $('chapters').querySelectorAll('[data-chapter-index]'))b.classList.toggle('active',Number(b.dataset.chapterIndex)===i);
}
function setCurrent(i){
  const route=window.UnifiedChapters?.route(selected,selected.rows[i])||{s:selected.s,row:selected.rows[i]};
  window.SourceManager?.chapterCredit(route.row,route.s,route.label);
  currentIndex=i;
  const caption=chapterCaption(selected.rows[i]);
  $('currentChapter').textContent=caption.heading;
  $('readerChapter').textContent=caption.heading;
  $('previousChapter').disabled=i===0;$('nextChapter').disabled=i===selected.rows.length-1;
}
function readerTop(){return Math.max(0,$('reader').querySelector('nav').getBoundingClientRect().bottom)+2;}
var releaseAnchor;
function restoreAnchor(box,fraction,token){
  releaseAnchor?.();
  const align=()=>{
    if(token!==session||screen!=='reader'||!box.isConnected)return stop();
    if(window.ReaderPlus?.horizontal()){box.scrollIntoView({block:'nearest',inline:'center'});return;}
    const delta=box.getBoundingClientRect().top+box.offsetHeight*fraction-readerTop();
    if(Math.abs(delta)>1)window.scrollBy(0,delta);
  };
  const observer=new ResizeObserver(align);
  const inputs=['pointerdown','wheel','keydown','touchstart'];
  function stop(){observer.disconnect();for(const type of inputs)removeEventListener(type,stop,true);releaseAnchor=null;}
  releaseAnchor=stop;
  for(const type of inputs)addEventListener(type,stop,{capture:true,passive:true});
  observer.observe($('strip'));observer.observe(box);align();
}
function followScroll(){
  if(screen!=='reader')return;
  const y=readerTop();
  const n=window.ReaderPlus?.point()||document.elementFromPoint(innerWidth/2,y)?.closest('[data-i]');
  if(n)setCurrent(Number(n.dataset.i));
}
function stepChapter(delta){
  save();followScroll();const i=currentIndex+delta;
  if(i>=0&&i<selected.rows.length)start(i);
}
$('previousChapter').onclick=()=>stepChapter(-1);$('nextChapter').onclick=()=>stepChapter(1);

function start(i,snap=null,opening=null){
  const merged=selected.rows[i];
  if(!merged)return;
  const route=window.UnifiedChapters?.route(selected,merged)||{s:selected.s,t:selected.t,row:merged};
  const external=route.s.siteReader||route.row.url||(route.t.webReader&&!selected.tryInternal);
  if(snap?.lang&&!selected.readingLanguage)selected.readingLanguage=snap.lang;
  if(external&&(!merged.variants||selected.explicitRoute===merged.id||route.s.siteReader&&merged.variants.every(v=>v.s.siteReader))){
    const {s,t,row:c}=route,{rows}=selected;mark={s:s.name,id:t.id,title:selected.t.title,names:selected.t.names,c:c.id,n:merged.n,v:merged.v,label:c.label,page:0,fraction:0,seriesKey:snap?.seriesKey||selected.seriesKey||t.workKey||overviewKey,total:rows.length,web:true,lang:c.language||route.language||t.editionLanguage,editionKey:route.key||t.editionKey,statsChapter:merged.variants&&merged.n?(merged.v||'')+'|'+merged.n:window.SourceManager?.identity(t,c,s),switchRatio:snap?.switchRatio};
    remember(mark);
    const url=c.url||workingUrl(c.id);
    publisherChapter={owner:selected,merged,route,snap};
    if(window.App?.openChapterSite)App.openChapterSite(url);else App.openSite(url);
    return;
  }
  if(screen==='details')detailScrollPosition=scrollY;
  else if(screen!=='reader')detailScrollPosition=0;
  cancelWarm();clearPageObservers();session++;next=i;busy=false;blocked=false;show('reader');$('strip').replaceChildren();
  showReaderTip();
  setCurrent(i);
  $('reading').textContent=cleanReadingTitle(selected.t);$('more').hidden=false;return appendChapter(snap,opening);
}
let returnFromSite=null,publisherChapter=null;
function publisherChapterFailed(){
  const target=publisherChapter;
  publisherChapter=null;
  if(!target||target.owner!==selected)return;
  const {owner,merged,route,snap}=target;
  if(screen==='details')detailScrollPosition=scrollY;
  cancelWarm();clearPageObservers();session++;show('reader');$('strip').replaceChildren();blocked=true;
  setCurrent(owner.rows.indexOf(merged));$('reading').textContent=cleanReadingTitle(owner.t);
  chapterUnavailable(owner,merged,route.s,route.t,route.row,Error('Страница источника недоступна.'),snap,session);
}
function siteClosed(){
  publisherChapter=null;
  const retry=returnFromSite;
  returnFromSite=null;
  if(retry)retry();
}
function accessButton(s,t,c,gate,retry){
  const page=c&&s===re?'https://recomics.org/manga/'+enc(t.id)+'/'+enc(c.id)+'?page=1':
    c&&s!==lib&&/^https:\/\//.test(c.id)?c.id:t?publicTitle(s,t):null;
  const age=gate==='age';
  let url=page||(s===re?'https://recomics.org/':s.ref);
  if(!age&&s===shi)url=s.ref+'/login/?next='+enc(new URL(url).pathname);
  if(!age&&s===desu)url=s.ref+'/login/';
  if(!age&&s.name==='ReadManga')url='https://3.grouple.co/internal/auth/login?siteId=1';
  return action(age?'Подтвердить 18+':'Залогиниться',()=>{
    returnFromSite=retry;
    if(!age&&App.openLogin)App.openLogin(workingUrl(url));else App.openSite(workingUrl(url));
  },'siteLogin');
}
function chapterSiteButton(s,t,c,retry){
  const url=c.url||s.chapterUrl?.(c)||(s===lib?publicTitle(s,t):s===re?'https://recomics.org/manga/'+enc(t.id)+'/'+enc(c.id)+'?page=1':c.id);
  if(!url||!/^https:\/\//.test(url))return text('p','Внешняя страница для этой главы недоступна.','note');
  const token=session;
  return action('Открыть '+(s===lib?'произведение':'главу')+' на сайте · '+s.name,()=>{
    returnFromSite=usesGroupReader(s.name)?null:()=>{if(session===token&&screen==='reader')retry();};
    App.openSite(workingUrl(url));
  });
}
async function probeChapter(source,c){
  const pages=await source.pages(c);
  if(!pages.length)throw Error('Страницы не найдены');
  const ref=c.readerRef||workingUrl(source===lib?lib.ref:(/^https:/.test(c.id)?c.id:source.ref));
  for(let i=0;i<Math.min(2,pages.length);i++){
    try{await request(pages[i],ref,'image-check');return {page:i+1};}
    catch(e){if(e.access||i+1===Math.min(2,pages.length))throw e;}
  }
}
function transient(e){
  return !e.access&&(e.mirrorsDown||/timeout|timed out|waiting|connect|socket|unknownhost|network|ioexception|reset|broken pipe|unexpected end|ошибка сети|подключ|время ожидания|HTTP (?:408|429|5\d\d)/i.test(String(e.message||e)));
}

async function chapterPages(source,c,token,retry=true){
  for(let attempt=0;token===session;attempt++){
    try{return await source.pages(c);}catch(e){
      if(!retry||!transient(e)||attempt>=2)throw e;
      await pause(900*2**attempt);
    }
  }
  return [];
}
var warm=null;
const readerPages=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
    readerPages.unobserve(entry.target);
    if(entry.target.isConnected)entry.target.loadReaderPage?.();
    delete entry.target.loadReaderPage;
  }
},{rootMargin:'30% 30%'});
const distantPages=new IntersectionObserver(entries=>{
  for(const entry of entries){
    if(entry.isIntersecting)continue;
    const box=entry.target;
    distantPages.unobserve(box);
    if(box.isConnected&&box.evictPage){box.evictPage();readerPages.observe(box);}
  }
},{rootMargin:'350% 350%'});
function clearPageObservers(){readerPages.disconnect();distantPages.disconnect();}
function readerPrefetch(){
  const network=navigator.connection;
  if(network?.saveData||/^(?:slow-)?2g$/.test(network?.effectiveType||''))return 0;
  return network?.effectiveType==='3g'||navigator.deviceMemory<=2?2:3;
}

function cancelWarm(){
  for(const image of warm?.images||[])image.removeAttribute('src');
  warm=null;
}
function readerImageUrl(c,page,source){
  if(c.local&&page.startsWith('/offline?'))return page;
  const ref=c.readerRef||workingUrl(source===lib?lib.ref:(/^https:/.test(c.id)?c.id:source.ref));
  return '/page?u='+enc(page)+'&ref='+enc(ref);
}
async function verifyChapterPage(variant,pages,snap,token){
  const original=variant.s.name===snap?.s&&variant.row.id===snap?.c;
  const ratio=!original&&snap?.pageCount?(Number(snap.page||0)+Number(snap.fraction||0))/snap.pageCount:null;
  const target=Number.isFinite(snap?.switchRatio)?snap.switchRatio:ratio;
  const index=Math.max(0,Math.min(pages.length-1,Number.isFinite(target)?Math.floor(target*pages.length):Number(snap?.page||0)));
  const url=readerImageUrl(variant.row,pages[index],variant.s);
  function decode(attempt){
    return new Promise((resolve,reject)=>{
      const img=new Image();
      const timer=setTimeout(()=>finish(Error('Время ожидания изображения истекло')),4200);
      function finish(error){
        clearTimeout(timer);img.onload=null;img.onerror=null;
        if(error){img.removeAttribute('src');reject(error);}else resolve(img);
      }
      img.onload=()=>finish(img.naturalWidth&&img.naturalHeight?null:Error('Ошибка изображения'));
      img.onerror=()=>finish(Error(window.App?.imageError?.(pages[index])||'Ошибка загрузки изображения'));
      img.src=url+'&try='+attempt;
    });
  }
  let attempt=0,img;
  try{img=await decode(0);}catch(error){
    if(token!==session||navigator.onLine===false||/HTTP (?:401|402|403|404|410|451)/.test(error.message))throw error;
    attempt=1;img=await decode(attempt);
  }
  return {verifiedIndex:index,verifiedAttempt:attempt,verifiedImage:img,switchRatio:target};
}
function warmNext(){
  if(warm||screen!=='reader'||busy||blocked||!selected?.rows[next])return;
  const token=session,c=selected.rows[next];
  const route=window.UnifiedChapters?.route(selected,c)||{s:selected.s,row:c};
  if(route.row.url||route.s.siteReader||!navigator.onLine||!readerPrefetch())return;
  const job={token,c,images:[]};warm=job;
  job.pages=route.s.pages(route.row).then(pages=>{
    if(warm===job&&token===session){for(const page of pages.slice(0,readerPrefetch())){const img=new Image();img.src=readerImageUrl(route.row,page,route.s)+'&try=0';job.images.push(img);}}
    return pages;
  }).catch(()=>null);
}
function chapterUnavailable(owner,c,source,title,row,error,snap,token){
  const active=()=>session===token&&screen==='reader'&&selected===owner;
  const more=$('more');more.hidden=true;
  const panel=text('section','','chapterFailure');panel.dataset.chapterFallback='1';
  const notice=text('p',message(error),'note');notice.setAttribute('role','status');
  const controls=text('div','','graphTools');
  const retry=action('Повторить',()=>{
    owner.failedSearch?.delete(c.id);
    owner.rejectedRoutes?.delete(c.id);
    start(owner.rows.indexOf(c),snap);
  },'suitePrimary');
  const find=action('Найти альтернативу',()=>lookup(true),'suiteButton');
  controls.append(retry,find,action('Сменить источник',()=>SourceManager.switchPicker(c),'suiteButton'),
    action('К списку глав',()=>back(),'suiteButton'));
  const details=text('details','','readerTechnical');details.append(text('summary','Сведения об ошибке'),
    reportButton(source,title,row,null,'Список страниц',error));
  if(error?.siteReader)details.append(chapterSiteButton(source,title,row,()=>{}));
  if(['age','ageLogin','login'].includes(error?.access))details.append(accessButton(source,title,row,error.access,()=>retry.click()));
  panel.append(text('h2','Глава '+(c.n||'недоступна')),notice,controls,details);$('strip').append(panel);
  const routes=text('div','','graphTools');panel.append(routes);
  owner.failedSearch??=new Set();
  function showExternal(items){
    routes.replaceChildren();
    const verified=OpenCatalogs.publisherAlternatives(cleanReadingTitle(title),c.n);
    for(const variant of unique([...items,...verified].filter(v=>v.row.url&&(v.s.openApi||v.s===window.LinkImport?.source('InkStory'))),v=>v.row.url)){
      routes.append(action('Открыть на сайте · '+variant.label,()=>App.openSite(variant.row.url),'suiteButton'));
    }
    const linked=window.LinkImport?.recordsFor(title).filter(record=>record.source==='InkStory')||[];
    if(!items.some(v=>v.s.name==='InkStory')&&linked.length){
      routes.append(action('Привязанная ссылка · InkStory',()=>App.openSite(linked.at(-1).url),'suiteButton'));
    }
  }
  showExternal(c.variants||[]);
  async function lookup(force){
    if(!active()||find.disabled)return;
    if(navigator.onLine===false){notice.textContent='Нет интернета. Подключитесь и повторите.';return;}
    if(!force&&owner.failedSearch.has(c.id))return;
    owner.failedSearch.add(c.id);
    find.disabled=true;notice.textContent='Ищем эту главу в подключённых источниках…';
    const current=UnifiedChapters.route(owner,c);
    const result=await SourceManager.findChapterAlternatives(source,title,
      {s:source.name,id:title.id,c:row.id,n:c.n,v:c.v,from:owner.rows},active).catch(()=>null);
    if(!active())return;
    find.disabled=false;
    const routeKey=v=>v.s.name+'|'+v.row.id;
    const excluded=new Set((c.variants||[current]).map(routeKey));
    const matches=result?.candidate.variants||[];
    const fresh=matches.filter(v=>!excluded.has(routeKey(v)));
    if(fresh.length){
      c.variants=[...(c.variants||[current]),...fresh];
      owner.rejectedRoutes??=new Map();
      const rejected=owner.rejectedRoutes.get(c.id)||new Set();
      for(const known of c.variants.filter(v=>excluded.has(routeKey(v))))rejected.add(known);
      owner.rejectedRoutes.set(c.id,rejected);
      const automatic=fresh.filter(v=>!v.row.url&&!v.s.siteReader&&!v.t.webReader&&UnifiedChapters.sameLanguage(owner,c,v));
      if(automatic.length){
        const progress=snap?.pageCount?Math.min(.999,(Number(snap.page||0)+Number(snap.fraction||0))/snap.pageCount):snap?.switchRatio;
        start(owner.rows.indexOf(c),snap?{...snap,switchRatio:progress}:null);return;
      }
    }
    showExternal(c.variants||[]);
    if(c.variants?.some(v=>!UnifiedChapters.sameLanguage(owner,c,v))){
      routes.append(action('Другие языки',()=>UnifiedChapters.choose(c),'suiteButton'));
    }
    notice.textContent=error?.access?message(error):'Доступный перевод для встроенной читалки не найден.';
  }
  if(owner.rows[currentIndex]===c&&c.n)void lookup(false);
}
async function appendChapter(snap=null,opening=null){
  if(screen!=='reader'||busy||blocked||next>=selected.rows.length)return;
  const owner=selected,token=session,c=owner.rows[next];
  let {s,t,row}=window.UnifiedChapters?.route(owner,c)||{s:owner.s,t:owner.t,row:c};busy=true;
  $('strip').querySelector('[data-chapter-fallback]')?.remove();
  
  const more=$('more');more.classList.remove('error');more.textContent='Загружаем '+c.label.toLowerCase()+'…';
  delete more.dataset.networkRetry;
  try{
    const job=warm?.token===token&&warm.c===c?warm:null;
    const ready=job?await job.pages:null;
    if(token!==session)return;
    const result=window.UnifiedChapters?await UnifiedChapters.resolve(owner,c,token,{pages:ready,...opening,snap}):
      {pages:opening?.pages||ready||await chapterPages(s,row,token),variant:{s,t,row}};
    if(token!==session)return;
    const {pages,variant}=result;({s,t,row}=variant);
    const openedIndex=next;
    if(!pages.length)throw Error('Нет доступных страниц');
    if(next===currentIndex)window.SourceManager?.chapterCredit(row,s,variant.label);
    const divider=text('div',c.label,'divider');divider.dataset.i=next;$('strip').append(divider);
    const failedPages=new Set();
    const retryAll=action('Повторить загрузку страниц',()=>{
      for(const retry of [...failedPages])retry();
    },'retryPages');
    retryAll.hidden=true;divider.after(retryAll);
    const ratio=result.switchRatio??snap?.switchRatio;
    const mapped=Number.isFinite(ratio)?ratio*pages.length:null;
    const first=snap?Math.max(0,Math.min(mapped===null?snap.page||0:Math.floor(mapped),pages.length-1)):0;
    const imageAt=performance.now();
    if(opening?.report)opening.report.pages=Math.round(imageAt-opening.report.started);
    let restorePending=!!snap;
    for(let i=0;i<pages.length;i++){
      const box=text('div','','page');box.dataset.i=next;box.dataset.page=i;box.dataset.total=pages.length;
      const verified=i===result.verifiedIndex?result.verifiedImage:null;
      let img=verified||null;
      const url=readerImageUrl(row,pages[i],s);
      let attempt=i===result.verifiedIndex?result.verifiedAttempt||0:0;
      function load(){
        if(token!==session||!box.isConnected)return;
        img||=new Image();img.decoding='async';img.alt=c.label+', страница '+(i+1);
        box.replaceChildren(img);img.onload=()=>{
          if(token!==session||!box.isConnected)return;
          box.style.removeProperty('min-height');
          if(pages.length>32)distantPages.observe(box);
          box.classList.add('loaded');window.ReaderPlus?.prepare(box,img);
          if(restorePending&&i===first&&token===session){
            restorePending=false;
            restoreAnchor(box,mapped===null?snap.fraction||0:mapped-first,token);
            if(opening?.report){
              const r=opening.report,now=performance.now();
              r.image=Math.round(now-imageAt);r.total=Math.round(now-r.started);
              localStorage.setItem('lastOpenTime',JSON.stringify(r));
            }
          }
          queueSave();
        };
        img.onerror=async()=>{
          if(token!==session)return;
          box.classList.remove('loaded');
          const reason=App.imageError?.(pages[i])||'ошибка сети';
          const openingPage=i===first&&openedIndex===currentIndex&&
            !$('strip').querySelector('.page.loaded[data-i="'+openedIndex+'"]');
          if(openingPage&&!(navigator.onLine===false)&&(!transient(reason)||attempt>=2)&&
             UnifiedChapters.rejectRoute(owner,c,variant)){
            const original=snap&&{...snap,switchRatio:(first+(mapped===null?Number(snap.fraction||0):mapped-first))/pages.length};
            start(openedIndex,original);return;
          }
          if(attempt<=3&&transient(reason)){
            await pause(800*2**(attempt-1));
            if(token===session&&box.isConnected)load();
            return;
          }
          if(openingPage){
            clearPageObservers();$('strip').replaceChildren();blocked=true;
            chapterUnavailable(owner,c,s,t,row,reason,snap,token);
            return;
          }
          failedPages.add(retryPage);retryAll.hidden=false;
          retryAll.textContent='Повторить загрузку страниц · '+failedPages.size;
          const retry=action('Страница '+(i+1)+' · Повторить',retryPage,'pageRetry');
          if(!divider.querySelector('.otherEdition'))divider.append(otherEdition(c));
          if(usesGroupReader(s.name)&&!divider.querySelector('.siteFallback')){
            const site=chapterSiteButton(s,t,row,retryPage);site.classList.add('siteFallback');divider.append(text('p','Страница '+(i+1)+' · '+message(reason),'note'),site);
          }
          if(transient(reason))retry.dataset.networkRetry='1';
          const issue=text('details','','readerTechnical');
          issue.append(text('summary','Сведения об ошибке'),reportButton(s,t,row,i+1,'Загрузка изображения',reason));
          box.replaceChildren(retry,issue);
        };
        if(verified&&attempt===(result.verifiedAttempt||0)&&img.complete&&img.naturalWidth){
          attempt++;img.onload();
        }else img.src=url+'&try='+attempt++;

      }
      function retryPage(){
        failedPages.delete(retryPage);retryAll.hidden=!failedPages.size;
        retryAll.textContent='Повторить загрузку страниц · '+failedPages.size;
        attempt=0;load();
      }
      $('strip').append(box);
      box.evictPage=()=>{
        if(!img||!box.classList.contains('loaded'))return;
        if(!window.ReaderPlus?.horizontal())box.style.minHeight=box.offsetHeight+'px';
        img.onload=img.onerror=null;img.removeAttribute('src');img.remove();img=null;
        attempt=0;box.classList.remove('loaded');box.loadReaderPage=load;
      };
      if(i>=first&&i-first<=readerPrefetch())load();
      else{box.loadReaderPage=load;readerPages.observe(box);}

    }
    if(job&&warm===job)warm=null;
    next++;more.hidden=next>=selected.rows.length;more.textContent='Следующая глава';
  }catch(e){if(token===session){
    blocked=true;
    chapterUnavailable(owner,c,s,t,row,e,snap,token);
  }}
  finally{if(token===session){busy=false;requestAnimationFrame(checkNext);}}
}
$('more').onclick=()=>{blocked=false;appendChapter();};
addEventListener('online',()=>{
  if(screen==='reader')for(const retry of $('reader').querySelectorAll('[data-network-retry]'))retry.click();
});
function checkNext(){
  if(screen!=='reader'||busy||blocked||$('more').hidden)return;
  if(window.ReaderPlus&&!ReaderPlus.autoCheck())return;
  const distance=$('more').getBoundingClientRect().top-innerHeight;
  if(distance<=650)appendChapter();
  else if(distance<=Math.max(1200,innerHeight*2))warmNext();
}
new IntersectionObserver(checkNext,{rootMargin:'650px'}).observe($('more'));
let readerFrame=0;
addEventListener('scroll',()=>{if(screen!=='reader'||readerFrame)return;readerFrame=requestAnimationFrame(()=>{readerFrame=0;followScroll();checkNext();});},{passive:true});
let timer;
function queueSave(){clearTimeout(timer);timer=setTimeout(save,140);}
let savedReaderSession=-1,lastSavedPosition='';
function save(){
  if(screen!=='reader'||!selected)return;
  const y=readerTop();
  let node=window.ReaderPlus?.point()||document.elementFromPoint(innerWidth/2,y)?.closest('.page');
  if(!node){
    const bottom=$('chapterBar').getBoundingClientRect().top||innerHeight;
    node=Array.from($('strip').querySelectorAll('.page.loaded')).find(page=>{
      const r=page.getBoundingClientRect();return r.bottom>y&&r.top<bottom;
    });
  }
  if(!node||!node.classList.contains('loaded'))return;
  const c=selected.rows[Number(node.dataset.i)];if(!c)return;
  const route=window.UnifiedChapters?.route(selected,c)||{s:selected.s,t:selected.t,row:c};
  const rect=node.getBoundingClientRect();
  const position={s:route.s.name,id:route.t.id,title:selected.t.title,c:route.row.id,n:c.n,label:c.label,page:Number(node.dataset.page),fraction:window.ReaderPlus?.horizontal()?0:Math.max(0,Math.min(0.99,(y-rect.top)/rect.height))};
  window.observeReading?.(selected,c,node);
  window.Experience?.progress(node,position.fraction);
  position.volumeOnly=!!c.volumeOnly;position.v=c.v;position.names=selected.t.names;position.pageCount=Number(node.dataset.total)||0;position.lang=route.row.language||route.language||selected.t.editionLanguage;position.editionKey=route.key||selected.t.editionKey;
  position.statsChapter=c.volumeOnly?'volume|'+(c.v||c.signature||route.row.id):c.variants&&c.n?(c.v||'')+'|'+c.n:window.SourceManager?.identity(selected.t,c,selected.s);
  position.cover=selected.t.coverSmall||selected.t.cover||snapCover(selected.t);
  position.year=selected.t.year;position.catalogId=selected.t.catalogId;
  position.seriesKey=selected.seriesKey||selected.t.workKey||overviewKey;position.total=selected.pendingTotal??selected.rows.length;
  const serialized=JSON.stringify(position);
  if(session!==savedReaderSession||serialized!==lastSavedPosition){
    mark=position;if(!remember(mark))return;
    savedReaderSession=session;lastSavedPosition=serialized;
    window.LibraryPlus?.scheduleBackup();
  }
  setCurrent(Number(node.dataset.i));
}
addEventListener('scroll',queueSave,{passive:true});document.addEventListener('visibilitychange',()=>{if(document.hidden)save();});

const starterTitles=[
  {
    "title": "Поднятие уровня в одиночку",
    "names": [
      "Solo Leveling"
    ],
    "description": "Даже простое подземелье для охотника Сон Джину может стать последним. После провального рейда перед ним появляется окно с заданием на завтра. Теперь он единственный, кто способен становиться сильнее после каждого боя.",
    "guideId": "https://manga-shi.org/manga/solo-leveling/",
    "catalogScore": 9.9
  },
  {
    "title": "Всеведущий читатель",
    "names": [
      "Omniscient Reader"
    ],
    "description": "Ким Докча дочитывает последний выпуск любимого веб-романа в метро. Через минуту свет в вагоне гаснет и начинается первая сцена из книги. Докча знает сюжет до самого финала, но теперь в истории появился лишний персонаж — он сам.",
    "guideId": "https://manga-shi.org/manga/orv/",
    "catalogScore": 9.7
  },
  {
    "title": "Величайший застройщик",
    "names": [
      "The Greatest Estate Developer",
      "Система всемогущего дизайнера"
    ],
    "description": "Студент-инженер просыпается в теле дворянина, чья семья тонет в долгах. У него нет армии и почти нет денег, зато он знает, как провести водопровод. Спасение поместья начинается с первой стройки и очень непростых переговоров.",
    "guideId": "https://manga-shi.org/manga/the-greatest-estate-developer/",
    "catalogScore": 9.7
  },
  {
    "title": "Наномашины",
    "names": [
      "Nano Machine",
      "Наномашина"
    ],
    "description": "Чхон Ёун растёт в клане, где наследники борются за власть. Во время нападения незнакомец вводит ему в кровь наномашину. Теперь разобраться в боевых искусствах ему помогает голос из далёкого будущего.",
    "guideId": "36410--nanomasin",
    "catalogScore": 9.19
  },
  {
    "title": "Башня Бога",
    "names": [
      "Tower of God"
    ],
    "description": "Когда Рахиль уходит в Башню, Баам решается последовать за ней. На каждом этаже его ждёт новое испытание со своими правилами. Иногда труднее всего понять, кому из остальных участников можно доверить свою спину.",
    "guideId": "https://manga-shi.org/manga/tower-of-god/",
    "catalogScore": 8.9
  },
  {
    "title": "Семья шпиона",
    "names": [
      "Spy x Family"
    ],
    "description": "Для новой миссии шпиону срочно нужны жена и ребёнок. Его выбор падает на наёмную убийцу и девочку, которая читает мысли. О секретах всей семьи знает только маленькая Аня, а впереди у неё вступительное собеседование в школу.",
    "guideId": "https://manga-shi.org/manga/spy-x-family/",
    "catalogScore": 9.4
  },
  {
    "title": "Элисед",
    "names": [
      "Eleceed"
    ],
    "description": "Джиу скрывает свою сверхъестественную скорость, пока однажды не подбирает раненого кота. Внутри пушистого толстяка прячется грозный боец Кайден. Так у Джиу появляется первый наставник, которому ещё и нужен лоток.",
    "guideId": "https://manga-shi.org/manga/elised/",
    "catalogScore": 9.6,
    "year": 2018,
    "format": "манхва"
  },
  {
    "title": "Я стал графским ублюдком",
    "names": [
      "Lout of Count’s Family"
    ],
    "description": "Читатель просыпается в теле Кейла Хенитьюза, скандального наследника графа. По сюжету романа его скоро изобьёт главный герой. Желание избежать одной драки неожиданно делает Кейла центром чужих приключений.",
    "guideId": "https://manga-shi.org/manga/lout-of-counts-family/",
    "catalogScore": 9.5
  },
  {
    "title": "Охотник-самоубийца SSS-класса",
    "names": [
      "SSS-Class Revival Hunter",
      "Охотник SSS-уровня"
    ],
    "description": "Ким Гонджа завидует лучшим охотникам Башни, пока сам не получает редкий навык. Чтобы тот сработал, герой должен погибнуть. Вскоре Гонджа находит этой странной способности совершенно неожиданное применение.",
    "guideId": "https://manga-shi.org/manga/sss-class-revival-hunter/",
    "catalogScore": 9.6
  },
  {
    "title": "Стальной алхимик",
    "names": [
      "Fullmetal Alchemist"
    ],
    "description": "Попытка вернуть мать обходится братьям Элрикам слишком дорого. Эдвард теряет руку и ногу, а Альфонс остаётся душой в пустых доспехах. В поисках способа вернуть свои тела они выходят на след философского камня.",
    "guideId": "105--fullmetal_alchemist",
    "catalogScore": 9.8,
    "year": 2001,
    "format": "манга"
  },
  {
    "title": "Младший сын мастера меча",
    "names": [
      "The Swordmaster's Son"
    ],
    "description": "Джин рождается в знаменитой семье мечников и оказывается худшим из наследников. Когда ему выпадает шанс заново прожить детство, он уже знает цену семейной славы. На этот раз Джин намерен сам выбрать, каким мечником станет.",
    "guideId": "https://manga-shi.org/manga/the-youngest-son-of-a-swordsman/",
    "catalogScore": 8.9
  },
  {
    "title": "Наёмник-подросток",
    "names": [
      "Teenage Mercenary",
      "Прирождённый наёмник"
    ],
    "description": "Выживший в авиакатастрофе мальчик вырос вдали от дома и стал наёмником. Спустя годы он возвращается к родным и надевает школьную форму. Теперь его самое важное задание — защитить семью и научиться жить рядом с ней.",
    "guideId": "https://manga-shi.org/manga/teenage-mercenary/",
    "catalogScore": 9.5
  },
  {
    "title": "Безграничный маг",
    "names": [
      "The Infinite Mage",
      "Бесконечный маг"
    ],
    "description": "Широн вырос в семье дровосека и обожает книги. Случайная встреча с магией открывает ему путь в школу волшебников. Но для мальчика без знатного имени даже право учиться придётся отстаивать.",
    "guideId": "https://manga-shi.org/manga/the-infinite-mage/",
    "catalogScore": 9
  },
  {
    "title": "Хоримия",
    "names": [
      "Horimiya"
    ],
    "description": "Одноклассники привыкли видеть Хори всеобщей любимицей, а Миямуру — молчаливым парнем с последней парты. Однажды он приводит к ней домой её младшего брата. За пределами школы этим двоим гораздо легче быть собой.",
    "guideId": "701--horimiya",
    "catalogScore": 9.5,
    "year": 2011,
    "format": "манга"
  },
  {
    "title": "Сволочь",
    "names": [
      "Bastard",
      "Ублюдок"
    ],
    "description": "Джин живёт с отцом, которого окружающие считают образцовым человеком. Только сын знает, что скрывается за закрытыми дверями их дома. Когда отец выбирает новую жертву, Джину впервые приходится открыто ему противостоять.",
    "guideId": "2035--bastard-hwang-youngchan-",
    "catalogScore": 9.1
  },
  {
    "title": "Дворянство",
    "names": [
      "Noblesse",
      "Благородство"
    ],
    "description": "Рай пробуждается после многовекового сна и оказывается в современной Корее. Старый знакомый устраивает его в школу. Пока Рай осваивает жизнь среди людей, за ним уже охотятся гости из прошлого.",
    "guideId": "203--noblesse_",
    "catalogScore": 8.95
  },
  {
    "title": "Выбери меня!",
    "names": [
      "Pick Me Up!",
      "Подними меня!"
    ],
    "description": "Знаток мобильной стратегии оказывается внутри игры в теле героя с одной звездой. Его судьбой распоряжается неопытный игрок. Чтобы отряд выдержал следующее задание, бывшему стратегу придётся лично взяться за подготовку новичков.",
    "guideId": "https://manga-shi.org/manga/pick-me-up/",
    "catalogScore": 9.6
  },
  {
    "title": "Клинок, рассекающий демонов",
    "names": [
      "Demon Slayer: Kimetsu no Yaiba"
    ],
    "description": "Вернувшись домой, Тандзиро находит в живых только сестру Нэдзуко, которая превратилась в демона. Он отправляется с ней в путь и учится владеть мечом. За каждым боем для него стоит один вопрос — можно ли вернуть сестре человеческую жизнь?",
    "guideId": "https://manga-shi.org/manga/kimetsu-no-yaiba/",
    "catalogScore": 9.4
  },
  {
    "title": "Звёздный мастер меча",
    "names": [
      "The Stellar Swordmaster",
      "Звёздный мечник"
    ],
    "description": "Влад вырос в трущобах и привык смотреть на рыцарей издали. После удара молнии он начинает слышать таинственный голос. Путь к собственному мечу начинается для него с потери единственного дома.",
    "guideId": "https://manga-shi.org/manga/the-stellar-swordmaster/",
    "catalogScore": 9.5
  },
  {
    "title": "Нуб максимального уровня",
    "names": [
      "I’m the Max-Level Newbie",
      "Поднятие уровня в одиночку: Новичок"
    ],
    "description": "Джинхёк годами проходил игру о неприступной башне. Когда та появляется посреди города, вчерашние игровые секреты становятся вопросом выживания. Теперь у него всего одна попытка.",
    "guideId": "https://manga-shi.org/manga/im-the-max-level-newbie/",
    "catalogScore": 9.1
  }
];
const guideAliasIndex=new Map();
starterTitles.forEach((title,index)=>{
  for(const alias of titles(title)){const key=normalizeTitle(alias);if(!guideAliasIndex.has(key))guideAliasIndex.set(key,index);}
});
function guideLookup(keys){
  let index=Infinity;
  for(const key of keys){const hit=guideAliasIndex.get(key);if(hit!==undefined&&hit<index)index=hit;}
  return Number.isFinite(index)?index:-1;
}
function renderGuide(){
  const box=$('guideList');
  if(box.childElementCount)return;
  for(const t of starterTitles){
    makeStoryCard(box,t);
  }
}
function makeStoryCard(box,raw,image){
    const t=catalogueTitle(raw);
    const open=()=>{
      goHome(screen==='recommend'&&box===$('recList'));
      chosen={...t,names:strings([t.names,titles(knownTitle(t.title)||t)])};
      $('query').value=t.title;syncClear();$('search').requestSubmit();
    };
    const card=text('article','','guideCard');
    const cover=action('',open,'guideCover');
    if(image)cover.append(image);
    cover.setAttribute('aria-label','Найти главы · '+t.title);
    const info=text('div','','guideInfo');
    const heading=text('h2','');
    heading.append(action(t.title,open,'guideName'));
    const teaser=text('span',t.description,'guideTeaser');
    const rating=text('small','','guideRating');
    const meta=text('small','','publication');
    const paint=()=>{const profile=profileFor(t);Object.assign(t,publication(profile.year||t.year,profile.format||t.format));
      const score=(profile.verified?profile.score:null)??(t.guideId?profile.score:null)??t.catalogScore??profile.score;
      if(!image)paintCover(cover,{...t,hintCover:profile.cover||t.hintCover},shi);
      meta.textContent=metaLine(t);meta.hidden=!meta.textContent;
      rating.textContent=validVote(score)?scoreText(score):profile.at?'Оценок пока нет':'Проверяем оценку…';
      card.dataset.score=score??'';card.dataset.year=t.year||'';};
    card.refreshProfile=paint;card.story=t;paint();
    info.append(heading,meta,teaser,rating);
    card.append(cover,info);
    const full=text('p',t.description,'guideFull');
    full.id=box.id+'Description'+box.childElementCount;full.hidden=true;
    const toggle=action('Развернуть описание',()=>{
      full.hidden=!full.hidden;teaser.hidden=!full.hidden;
      toggle.textContent=full.hidden?'Развернуть описание':'Свернуть описание';
      toggle.setAttribute('aria-expanded',String(!full.hidden));
    },'guideSummary');
    toggle.setAttribute('aria-controls',full.id);toggle.setAttribute('aria-expanded','false');
    info.insertBefore(toggle,rating);card.append(full);
    if(!t.description){teaser.hidden=toggle.hidden=true;}
    box.append(card);storyObserver.observe(card);
    return description=>{teaser.textContent=full.textContent=description;toggle.hidden=!description;teaser.hidden=!description||!full.hidden;};
}
$('guideToggle').onclick=()=>{show('guide');renderGuide();};
const recHost='https://shikimori.io';
const recDetails=new Map();
let recVersion=0,recTimer;
const recActive=v=>v===recVersion&&(screen==='recommend'||recommendationScroll!==null)&&!$('titleMode').hidden;
const comicKind=r=>['manga','manhwa','manhua','one_shot','doujin'].includes(r.kind);
const recTitle=r=>r.russian||r.name;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function recApi(path){
  const url=recHost+'/api/mangas'+path;
  try{return await json(url,recHost);}
  catch(e){if(!/HTTP 429/.test(e.message))throw e;await pause(1500);return json(url,recHost);}
}
async function recDetail(id){
  if(!recDetails.has(id)){
    const task=recApi('/'+id).catch(e=>{recDetails.delete(id);throw e;});
    recDetails.set(id,task);
  }
  return recDetails.get(id);
}
function recNotice(value){$('recStatus').textContent=value;}
function searchRecommendations(immediate=false){
  resetCategoryFeed();setRecMode('start');
  clearTimeout(recTimer);const v=++recVersion,q=$('recQuery').value.trim();
  $('recHints').replaceChildren();$('recList').replaceChildren();recNotice('');
  if(q.length<2)return;
  recTimer=setTimeout(async()=>{
    if(!recActive(v))return;recNotice('Ищем произведение…');
    try{
      const hits=(await recApi('?search='+enc(q)+'&limit=20')).filter(comicKind).slice(0,8);
      if(!recActive(v))return;
      recNotice(hits.length?'Выбери произведение':'Совпадений не найдено');
      if(!hits.length)$('recHints').append(action('Искать «'+q+'» в источниках',()=>{
        goHome(true);chosen={title:q,names:[]};$('query').value=q;syncClear();$('search').requestSubmit();
      }));
      for(const h of hits){
        const b=action(recTitle(h),()=>recommendFor(h));
        addHintLabel(b,{title:recTitle(h),names:[h.name],...publication(h.aired_on,h.kind),hintCover:hintImageUrl(h.image?.preview||h.image?.original,recHost)},recTitle(h),h.name!==recTitle(h)?h.name:null);
        $('recHints').append(b);
      }
    }catch{if(recActive(v)){recNotice('Не удалось загрузить каталог.');$('recHints').append(action('Повторить',()=>searchRecommendations(true)));}}
  },immediate?0:350);
}
let similarFeed=null;
function setRecMode(mode){
  similarFeed=null;$('similarMore').hidden=true;
  $('titleMode').hidden=mode==='category';
  $('recIntro').hidden=$('recOr').hidden=mode!=='start';
  $('categoryMode').hidden=mode==='similar';
  $('recClear').hidden=!$('recQuery').value;
}
function recommendFor(seed){
  clearTimeout(recTimer);const version=++recVersion;
  $('recQuery').value=recTitle(seed);$('recQuery').blur();
  resetCategoryFeed();setRecMode('similar');$('recHints').replaceChildren();$('recList').replaceChildren();recNotice('');
  similarFeed={seed,version,ids:new Set([seed.id]),names:new Set([normalizeTitle(recTitle(seed))]),pending:[],shown:0,
    similarDone:false,groups:null,page:1,loading:false};
  nextSimilarBatch();
}
async function nextSimilarBatch(){
  const feed=similarFeed;
  if(!feed||feed.loading||!recActive(feed.version))return;
  const active=()=>similarFeed===feed&&recActive(feed.version);
  feed.loading=true;$('similarMore').hidden=true;recNotice('');
  function collect(rows){
    for(const r of rows){
      const key=normalizeTitle(recTitle(r));
      if(!key||!comicKind(r)||feed.ids.has(r.id)||feed.names.has(key))continue;
      feed.ids.add(r.id);feed.names.add(key);feed.pending.push(r);
      if(feed.shown+feed.pending.length>=50)break;
    }
  }
  try{
    if(!feed.similarDone){
      try{collect(await recApi('/'+feed.seed.id+'/similar'));}
      catch(e){if(!/404/.test(String(e)))throw e;}
      feed.similarDone=true;
    }
    const limit=Math.min(10,50-feed.shown);
    while(active()&&feed.pending.length<limit){
      if(!feed.groups){
        const detail=await recDetail(feed.seed.id);
        const ids=(detail.genres||[]).filter(g=>g.kind==='genre').map(g=>g.id);
        feed.groups=[...new Set([ids.slice(0,2).join(','),...ids.map(String)].filter(Boolean))];
      }
      if(!active()||!feed.groups.length)break;
      const rows=await recApi('?genre='+enc(feed.groups[0])+'&order=popularity&limit=50&page='+feed.page);
      collect(rows);
      if(rows.length<50||feed.page>=4){feed.groups.shift();feed.page=1;}else feed.page++;
    }
    if(!active())return;
    const batch=feed.pending.splice(0,limit);
    feed.shown+=batch.length;
    renderSimilarBatch(batch,feed.version);
    $('similarMore').textContent='Ещё 10';
    $('similarMore').hidden=feed.shown>=50||(!feed.pending.length&&feed.groups?.length===0);
    if(!feed.shown)recNotice('Похожих произведений пока нет.');
  }catch{
    if(!active())return;
    if(feed.pending.length){const partial=feed.pending.splice(0,10);feed.shown+=partial.length;renderSimilarBatch(partial,feed.version);}
    recNotice('Не удалось загрузить подборку.');$('similarMore').textContent='Повторить';$('similarMore').hidden=false;
  }finally{feed.loading=false;}
}
async function renderSimilarBatch(batch,v){
    const queue=[];
    for(const r of batch){
      const names=[recTitle(r),r.name].map(normalizeTitle);
      const index=guideLookup(names);
      const t={...(index>=0?starterTitles[index]:{}),title:recTitle(r),names:[r.name],...publication(r.aired_on,r.kind),hintCover:hintImageUrl(r.image?.original,recHost),description:index>=0?starterTitles[index].description:'Загружаем описание…'};
      const update=makeStoryCard($('recList'),t);
      if(index<0)queue.push({id:r.id,update});
    }
    for(const {id,update} of queue){
      if(!recActive(v))break;
      try{
        const d=await recDetail(id);
        const description=new DOMParser().parseFromString(d.description_html||'','text/html').body.textContent.trim()||d.description;
        update(description||'У этого произведения пока нет описания.');
      }catch{update('Не удалось загрузить описание.');}
      await pause(540);
    }
}
$('similarMore').onclick=nextSimilarBatch;
new IntersectionObserver(entries=>{
  if(entries.some(e=>e.isIntersecting)&&!$('similarMore').hidden&&$('similarMore').textContent==='Ещё 10')nextSimilarBatch();
}).observe($('similarMore'));
$('recClear').onclick=()=>{clearCategories();$('recQuery').value='';searchRecommendations();$('recQuery').focus();};
let categoryFeed=null;
const categoryChoices=new Set();
const categoryOrders=new Set();
for(const button of $('categorySort').children)button.onclick=()=>{
  const key=button.dataset.sort;
  if(categoryOrders.has(key))categoryOrders.delete(key);else categoryOrders.add(key);
  button.setAttribute('aria-pressed',String(categoryOrders.has(key)));
};
function sortCategoryCards(){
  if(!categoryFeed||screen!=='recommend')return;
  const box=$('recList'),cards=[...box.children],orders=categoryFeed.orders;
  const diff=(a,b,key)=>Number(b.dataset[key]||0)-Number(a.dataset[key]||0);
  const sorted=[...cards].sort((a,b)=>(orders.has('year')?diff(a,b,'year'):0)||(orders.has('rating')?diff(a,b,'score'):0));
  if(sorted.some((c,i)=>c!==cards[i]))box.append(...sorted);
}
function shuffleRows(rows){
  for(let i=rows.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[rows[i],rows[j]]=[rows[j],rows[i]];}
}
function resetCategoryFeed(){
  categoryFeed=null;$('categoryMore').hidden=true;
}
function clearCategories(){
  categoryChoices.clear();categoryOrders.clear();for(const b of $('categorySort').children)b.setAttribute('aria-pressed','false');for(const b of $('categoryTags').children)b.setAttribute('aria-pressed','false');
  $('categorySearch').disabled=true;resetCategoryFeed();
}
$('recToggle').onclick=()=>{show('recommend');clearCategories();$('recQuery').value='';searchRecommendations();};
$('recQuery').oninput=()=>searchRecommendations();
$('recForm').onsubmit=e=>{e.preventDefault();searchRecommendations(true);};

function otherEdition(c){
  const panel=text('div','','otherEdition');
  panel.append(action('Найти главу в другом источнике',()=>window.SourceManager?.switchPicker(c)));
  return panel;
}
const tourSteps=[['menuToggle','Это меню'],['search','Это поиск'],['welcome','Как пользоваться МангаПолкой'],['chiefReader','Профиль главного читателя в Telegram']];
let tourIndex=-1;
function positionTour(){
  if(tourIndex<0)return;
  const rect=$(tourSteps[tourIndex][0]).getBoundingClientRect(),spot=$('tourSpot'),caption=$('tourCaption');
  const top=Math.max(4,rect.top-4),bottom=Math.min(innerHeight-4,rect.bottom+4);
  Object.assign(spot.style,{left:(rect.left-4)+'px',top:top+'px',width:(rect.width+8)+'px',height:(bottom-top)+'px'});
  const captionY=bottom+68<=innerHeight?bottom+8:Math.max(4,top-64);
  caption.style.top=captionY+'px';caption.style.right=Math.max(12,innerWidth-rect.right)+'px';
}
function advanceTour(){
  if(++tourIndex>=tourSteps.length){
    tourIndex=-1;$('walkthrough').hidden=true;$('home').inert=false;scrollTo(0,0);$('menuToggle').focus({preventScroll:true});return;
  }
  const [target,label]=tourSteps[tourIndex];
  $(target).scrollIntoView({block:'nearest',behavior:'instant'});
  $('tourLabel').textContent=label;$('tourCount').textContent=(tourIndex+1)+' / '+tourSteps.length;
  $('walkthrough').classList.toggle('firstStep',tourIndex===0);positionTour();
}
if(!document.getElementById('bottomNav')&&!localStorage.getItem('menuTourV1')&&!['readingHistory','savedTitles','theme','sourcePins','bookmark'].some(key=>localStorage.getItem(key)!==null)){
  localStorage.setItem('menuTourV1','1');
  $('walkthrough').hidden=false;$('home').inert=true;advanceTour();$('walkthrough').focus({preventScroll:true});
  $('walkthrough').onclick=advanceTour;
  addEventListener('resize',positionTour);addEventListener('scroll',positionTour,{passive:true});
}



function reportButton(source,title,chapter,page,stage,error){
  const button=action('Скопировать отчёт',async()=>{
    const code=String(error?.message||error||'').match(/HTTP\s+(\d{3})/i);
    const reason=code?'HTTP '+code[1]:accessLabels[error?.access]||(error?.siteReader?'Формат читалки сайта':transient(error)?'Ошибка сети':'Не удалось получить страницы');
    const report=['МангаПолка 2.1.4',source.name,title.title,(chapter.v?'Том '+chapter.v+' · ':'')+chapter.label,page?'Страница '+page:null,stage+' · '+reason].filter(Boolean).join('\n').replace(/https?:\/\/\S+/gi,'[ссылка]');
    try{await navigator.clipboard.writeText(report);button.textContent='Скопировано';return;}catch{}
    const field=document.createElement('textarea');field.readOnly=true;field.value=report;field.setAttribute('aria-label','Отчёт об ошибке');
    button.after(field);field.focus();field.select();
    if(document.execCommand('copy')){field.remove();button.textContent='Скопировано';}
    else{button.disabled=true;button.textContent='Выдели и скопируй отчёт';}
  },'reportButton');
  return button;
}

const categoryTags=[["Романтика", "tag-897bb76d"], ["Фэнтези", "tag-f626cde3"], ["Драма", "tag-794fbe56"], ["Приключения", "tag-65c3e2be"], ["Сёнэн", "tag-b2cc99f6"], ["Повседневность", "tag-c71e5cc0"], ["Дзёсэй", "tag-8b857526"], ["Комедия", "tag-d52b5e63"], ["Магия", "tag-121431c0"], ["ГГ имба", "tag-41b4b132"], ["Боевик", "tag-386280c1"], ["Детектив", "tag-394f730e"], ["Реинкарнация", "tag-246a4b88"], ["Боевые искусства", "tag-8e2ba444"], ["Выживание", "tag-a68cdc29"], ["Игровые элементы", "tag-14319722"]];
for(const [label,id] of categoryTags){
  const button=action(label,()=>{
    if(categoryChoices.has(id))categoryChoices.delete(id);else categoryChoices.add(id);
    button.setAttribute('aria-pressed',String(categoryChoices.has(id)));
    $('categorySearch').disabled=!categoryChoices.size;
    if(!categoryChoices.size&&$('titleMode').hidden){resetCategoryFeed();$('recList').replaceChildren();recNotice('');setRecMode('start');}
  });
  button.setAttribute('aria-pressed','false');$('categoryTags').append(button);
}
$('categorySearch').onclick=()=>{
  clearTimeout(recTimer);++recVersion;$('recQuery').value='';setRecMode('category');$('recQuery').blur();$('recHints').replaceChildren();
  $('recList').replaceChildren();$('categoryMore').hidden=true;
  categoryFeed={orders:new Set(categoryOrders),sort:categoryOrders.has('year')?'year':categoryOrders.has('rating')?'rating':'popular',tags:[...categoryChoices],page:1,seen:new Set(),pending:[],ended:false,busy:false};
  nextCategoryBatch();
};
async function fetchCategoryPage(feed){
  const params=new URLSearchParams({sort:feed.sort||'popular',page:String(feed.page)});
  for(const id of feed.tags)params.append('tag',id);
  const page=await html(shi.ref+'/catalog/?'+params,shi.ref);
  const grid=page.doc.querySelector('#manga-grid');
  if(!grid){checkAccess(page.body,page.url);throw Error('Каталог изменился');}
  const rows=[];
  for(const a of grid.querySelectorAll('a[href^="/manga/"]')){
    const title=a.querySelector('h3')?.textContent.trim();
    if(!title||excludedTitle(title))continue;
    const id=abs(a.getAttribute('href'),page.url);
    const img=a.querySelector('img');
    
    const badge=a.querySelector('.backdrop-blur-sm');
    const catalogScore=tenPointRating(badge?.querySelector('span:last-child')?.textContent,10);
    rows.push(catalogueTitle({id,title,catalogScore,...publication(null,a.querySelector('span.truncate')?.textContent),cover:abs(img?.getAttribute('src'),page.url)}));
  }
  const nextMarker=[...grid.querySelectorAll('[hx-vals]'),...page.doc.querySelectorAll('[hx-trigger*="prefetch"][hx-vals]')].some(el=>{
    try{return Number(JSON.parse(el.getAttribute('hx-vals')).page)===feed.page+1;}catch{return false;}
  });
  const totalText=grid.previousElementSibling?.textContent||'';
  const total=Number(totalText.match(/Найдено:\s*([\d\s ]+)/i)?.[1]?.replace(/\s/g,''));
  return {rows,nextMarker,total};
}
async function nextCategoryBatch(){
  const feed=categoryFeed;
  if(!feed||feed.busy||screen!=='recommend')return;
  const active=()=>categoryFeed===feed&&(screen==='recommend'||recommendationScroll!==null);
  feed.busy=true;$('categoryMore').hidden=true;recNotice('Подбираем по категориям…');
  try{
    while(feed.pending.length<10&&!feed.ended){
      let page;
      if(feed.pageOrder){
        const number=feed.pageOrder[0];
        page=number===1?feed.firstPage:await fetchCategoryPage({...feed,page:number});
        feed.pageOrder.shift();
      }else{
        page=await fetchCategoryPage(feed);
        if(!feed.orders.size&&feed.page===1&&page.nextMarker&&page.total>page.rows.length&&page.rows.length){
          feed.firstPage=page;
          feed.pageOrder=Array.from({length:Math.ceil(page.total/page.rows.length)},(_,i)=>i+1);
          shuffleRows(feed.pageOrder);continue;
        }
      }
      if(!active())return;
      const {rows,nextMarker}=page;
      if(!feed.orders.size)shuffleRows(rows);
      for(const row of rows)if(!feed.seen.has(row.id)){feed.seen.add(row.id);feed.pending.push(row);}
      feed.page++;feed.ended=feed.pageOrder?!feed.pageOrder.length:!nextMarker;
    }
    for(const r of feed.pending.splice(0,10)){
      const image=new Image();image.alt='';image.loading='lazy';
      if(r.cover)image.src=hintImageUrl(r.cover,shi.ref);
      image.onerror=()=>image.replaceWith(text('span',r.title.slice(0,1),'missingCover'));
      const update=makeStoryCard($('recList'),{...r,hintCover:hintImageUrl(r.cover,shi.ref),description:'Загружаем описание…'},image);
      const card=$('recList').lastElementChild;card.hydrate=()=>hydrateCatalogCard(r,card,update);
    }
    sortCategoryCards();const count=$('recList').childElementCount;
    recNotice(count?'По категориям · '+count:'По выбранным категориям ничего не найдено.');
    $('categoryMore').textContent='Ещё 10';$('categoryMore').hidden=feed.ended&&!feed.pending.length;

  }catch{
    if(active()){recNotice('Не удалось загрузить подборку.');$('categoryMore').textContent='Повторить';$('categoryMore').hidden=false;}
  }finally{feed.busy=false;}
}
$('categoryMore').onclick=nextCategoryBatch;
new IntersectionObserver(entries=>{
  if(entries.some(e=>e.isIntersecting)&&!$('categoryMore').hidden&&$('categoryMore').textContent==='Ещё 10')nextCategoryBatch();
}).observe($('categoryMore'));
const profileCacheKey='readingProfilesScaleV1';
let profiles=[];
try{const rows=JSON.parse(localStorage.getItem(profileCacheKey)||'[]');if(Array.isArray(rows))profiles=rows;}catch{}
const validVote=v=>Number.isFinite(v)&&v>0&&v<=10;
function preferRating(best,next){
  if(best && (next.scale===10)!==(best.scale===10))return next.scale===10?next:best;
  if(!best||next.rank>best.rank||next.rank===best.rank&&(next.count>best.count||next.count===best.count&&next.source.localeCompare(best.source)<0))return next;
  return best;
}
function profileFor(t){
  const names=titles(t).map(normalizeTitle);
  return profiles.find(row=>row.names.some(n=>names.includes(n)))||{};
}
function saveProfile(t,data){
  const old=profileFor(t),names=strings([...titles(t).map(normalizeTitle),...(old.names||[])]);
  const row={...old,...data,names,at:Date.now()};
  profiles=[row,...profiles.filter(p=>p!==old)].slice(0,400);
  try{localStorage.setItem(profileCacheKey,JSON.stringify(profiles));}catch{}
  return row;
}
function firstScore(tasks){
  if(!tasks.length)return Promise.resolve(null);
  return new Promise(resolve=>{
    let left=tasks.length;
    for(const task of tasks)task.then(resolve,()=>{if(--left===0)resolve(null);});
  });
}
const profileJobs=new Map();
async function collectProfile(t){
  const cached=profileFor(t);
  if(validVote(t.catalogScore)&&!t.guideId&&!cached.verified)return {...cached,score:t.catalogScore};
  if(cached.at&&(!t.guideId||cached.coverChecked)&&Date.now()-cached.at<(validVote(cached.score)?86400000:600000))return cached;
  const key=normalizeTitle(t.title);
  if(profileJobs.has(key))return profileJobs.get(key);
  const task=(async()=>{
    const keys=new Set(titles(t).map(normalizeTitle));
    const facts=publication(t.year,t.format);
    // Catalogue suggestions already include ratings; no chapter or image probes on list screens.
    // Use the known reading edition directly for curated entries.
    let best=null;
    if(t.guideId){
      facts.coverChecked=true;
      try{
        if(t.guideId.startsWith(shi.ref+'/')){
          const page=await html(t.guideId,shi.ref);
          Object.assign(facts,shiPublication(page));const vote=shiVote(page);best={score:vote.rating,scale:vote.ratingScale};
          facts.cover=hintImageUrl(page.doc.querySelector('img[alt^="Обложка манги"]')?.getAttribute('src')||documentMeta(page).cover,page.url);
        }else{
          const data=(await json(libAPI+'/'+enc(t.guideId)+'?fields%5B%5D=rating',lib.ref,'1')).data;
          Object.assign(facts,publication(data.releaseDate||data.release_date,data.type));best={scale:Number(data.rating?.bestRating??data.rating?.max??10),score:tenPointRating(data.rating?.average,data.rating?.bestRating??data.rating?.max??10,data.rating?.votes)};
          facts.cover=hintImageUrl(metadata(data,lib.ref).cover,lib.ref);
        }
      }catch{}
    }
    if(!validVote(best?.score)){
      try{
        best=await firstScore([lib,desu].filter(s=>!window.SourceManager||SourceManager.enabled().includes(s)).map(async source=>{
          const hits=await lookup(source,t.title);
          const hit=hits.find(h=>validVote(h.rating)&&titles(h).some(n=>keys.has(normalizeTitle(n))));
          if(!hit)throw Error('Оценка отсутствует');
          Object.assign(facts,publication(hit.year,hit.format));return {score:hit.rating,scale:hit.ratingScale??10};
        }));
      }catch{}
    }
    const newer=profileFor(t);if(newer.verified&&newer.at!==cached.at)return newer;
    return saveProfile(t,{...facts,verified:false,scale:best?.scale??10,score:best?.score??t.catalogScore??null});
  })().finally(()=>profileJobs.delete(key));
  profileJobs.set(key,task);return task;
}
const storyQueue=new Set();
let storyWorkers=0;
async function drainStories(){
  if(storyWorkers>=2)return;
  storyWorkers++;
  try{
    while(storyQueue.size){
      const card=storyQueue.values().next().value;storyQueue.delete(card);
      if(!card.isConnected||card.closest('main')?.hidden)continue;
      if(card.hydrate){const load=card.hydrate;card.hydrate=null;await load();}
      await collectProfile(card.story);
      if(card.isConnected){card.refreshProfile();sortCategoryCards();}
    }
  }finally{storyWorkers--;}
}
const storyObserver=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(isIntersecting){storyQueue.add(target);target.refreshProfile();}else storyQueue.delete(target);
  }
  drainStories();drainStories();
},{rootMargin:'120px'});

let topFeed=null;
async function moreTop(){
  const feed=topFeed;
  if(!feed||feed.busy||feed.shown>=100)return;
  feed.busy=true;$('topMore').hidden=true;
  try{
    while(feed.pending.length<10&&!feed.ended){
      const {rows,nextMarker}=await fetchCategoryPage({tags:[],sort:'popular',page:feed.page});
      for(const row of rows){
        const names=titles(row).map(normalizeTitle);
        if(names.some(n=>feed.seen.has(n)))continue;
        names.forEach(n=>feed.seen.add(n));feed.pending.push(row);
      }
      feed.page++;feed.ended=!nextMarker||!rows.length;
    }
    for(const row of feed.pending.splice(0,Math.min(10,100-feed.shown))){
      const img=new Image();img.alt='';img.loading='lazy';if(row.cover)img.src=hintImageUrl(row.cover,shi.ref);
      const box=$('topList'),update=makeStoryCard(box,row,img),card=box.lastElementChild;
      card.hydrate=()=>hydrateCatalogCard(row,card,update);
      feed.shown++;
    }
    $('topStatus').textContent=feed.shown?'':'Пока нет произведений.';
    $('topMore').textContent='Ещё 10';$('topMore').hidden=feed.shown>=100||feed.ended&&!feed.pending.length;
  }catch{$('topStatus').textContent='Каталог не ответил.';$('topMore').textContent='Повторить';$('topMore').hidden=false;}
  finally{feed.busy=false;}
}
async function hydrateCatalogCard(row,card,update){
  try{
    const page=await html(row.id,shi.ref);
    Object.assign(card.story,shiPublication(page));card.story.catalogScore??=shiScore(page);card.refreshProfile();
    sortCategoryCards();update(page.doc.querySelector('[x-ref="descDesktop"],[x-ref="descMobile"]')?.textContent.trim()||'Описание пока отсутствует.');
  }catch{update('Не удалось загрузить описание.');}
}
async function loadTop(){
  show('top');
  if(topFeed)return;
  topFeed={shown:0,page:1,seen:new Set(),pending:[],ended:false,busy:false};
  $('topStatus').textContent='Загружаем подборку…';await moreTop();
}
$('topToggle').onclick=loadTop;$('topMore').onclick=moreTop;
new IntersectionObserver(entries=>{if(screen==='top'&&!$('topMore').hidden&&$('topMore').textContent==='Ещё 10'&&entries.some(e=>e.isIntersecting))moreTop();}).observe($('topMore'));

function openInfo(title,fill){
  const dialog=$('infoDialog'),body=$('dialogBody');
  $('dialogTitle').textContent=title;body.replaceChildren();fill(body);
  dialog.showModal();body.scrollTop=0;
}
$('dialogClose').onclick=()=>$('infoDialog').close();
$('infoDialog').onclick=e=>{
  const box=e.currentTarget.getBoundingClientRect();
  if(e.target===e.currentTarget&&(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom))e.currentTarget.close();
};
for(const button of document.querySelectorAll('.faqButton')){
  button.onclick=()=>{
    const home=button.closest('main').id==='home';
    openInfo(home?'О МангаПолке':'Откуда берутся подборки и оценки?',body=>{
      const paragraphs=home?[
        'В МангаПолке можно искать мангу на разных сайтах и продолжать чтение с нужной главы. Для самой МангаПолки аккаунт не нужен. Закладки, история и место чтения сохраняются на твоём устройстве.',
        'Похожие тайтлы, подборка для новичков и Топ 100 помогают выбрать, что почитать. Они опираются на данные сторонних каталогов. Оценки отражают мнение читателей этих сайтов.',
        'приложение является локальным поисковым инструментом и браузером, не хранит файлы и не размещает контент. Все материалы загружаются напрямую с открытых сторонних ресурсов по запросу пользователя.'
      ]:[
        'МангаПолка собирает сведения из разных каталогов. Подборка для новичков знакомит с популярными историями, «Что почитать» помогает найти похожие тайтлы, а Топ 100 помогает ориентироваться среди популярных произведений стороннего каталога.',
        'Оценка — средний балл читателей выбранного сайта. МангаПолка приводит его к шкале от 1 до 10. У одного произведения оценки на разных сайтах могут отличаться. Используй их как ориентир при выборе.'
      ];
      for(const paragraph of paragraphs)body.append(text('p',paragraph));
    });
  };
}

