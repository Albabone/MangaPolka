'use strict';

const LinkImport=(()=>{
  const storage='mangaLinksV1', volumeStorage='mangaVolumeStatsV1';
  const load=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))||fallback;}catch{return fallback;}};
  const hosts={
    'mangalib.me':'lib','mangalib.org':'lib','mangalib.lib.social':'lib',
    'remanga.org':'re','recomics.org':'re','readmanga.live':'rm','readmanga.me':'rm',
    'mangadex.org':'dex','inkstory.net':'ink','kindlemanga.ru':'kindle',
    'acomics.ru':'acomics','mangolite.org':'mango'
  };
  const host=u=>u.hostname.replace(/^www\./,'');
  const getURL=value=>{
    try{
      const u=new URL(String(value).trim());
      if(u.protocol!=='https:'||u.port||u.username||u.password||!u.hostname.includes('.')||
        /^\[|^[0-9.]+$|\.(?:local|localhost|internal|test|invalid)$/i.test(u.hostname)||u.href.length>2048)return null;
      return u;
    }catch{return null;}
  };
  const idPart=/^[\w.~-]+$/;
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const numeric=/^\d+(?:[.,]\d+)?$/;
  const references=()=>{const value=load(storage,[]);return Array.isArray(value)?value:[];};
  const knownFromSlug=value=>knownTitle(value.replace(/[-_]/g,' '));
  const adapter=(name,ref)=>({name,ref,siteReader:true});
  const webSources={ink:adapter('InkStory','https://inkstory.net/'),kindle:adapter('KindleManga','https://www.kindlemanga.ru/'),
    web:adapter('Ссылка','https://reader.invalid/')};

  function detect(value){
    const u=getURL(value);
    if(!u)return null;
    const site=hosts[host(u)]||'web', parts=u.pathname.split('/').filter(Boolean);
    let id, exact=null, volume='',number='';
    switch(site){
      case 'dex':
        if(!uuid.test(parts[1]||''))break;
        if(parts[0]==='title')id=parts[1];
        if(parts[0]==='chapter')exact=parts[1];
        break;
      case 'lib':
        if((parts[0]==='manga'||parts[0]==='ru')&&idPart.test(parts[1]||'')){
          id=parts[1];volume=u.searchParams.get('volume')||'';number=u.searchParams.get('number')||'';
          const tail=parts.slice(2).join('/').match(/(?:^|\/)v(\d+(?:\.\d+)?)\/c(\d+(?:\.\d+)?)(?:\/|$)/i);
          if(tail){volume=tail[1];number=tail[2];}
        }
        break;
      case 're':
        if(['manga','titles'].includes(parts[0])&&idPart.test(parts[1]||'')){id=parts[1];if(/^\d+$/.test(parts[2]||''))exact=parts[2];}
        break;
      case 'rm':
        if(idPart.test(parts[0]||'')&&!['search','login','catalog'].includes(parts[0])){
          id=u.origin+'/'+parts[0];
          if(/^vol\d/.test(parts[1]||'')&&numeric.test(parts[2]||'')){volume=parts[1].slice(3);number=parts[2];}
        }
        break;
      case 'ink':
        if(parts[0]==='content'&&idPart.test(parts[1]||'')){id=parts[1];if(uuid.test(parts[2]||''))exact=parts[2];}
        break;
      case 'kindle':
        if(parts.length===1&&idPart.test(parts[0]))id=parts[0];
        break;
      case 'acomics':
        if(/^~[\w-]+$/.test(parts[0]||'')){id=u.origin+'/'+parts[0];number=parts[1]||'';}
        break;
      case 'mango':
        if(parts[0]==='manhwa'&&idPart.test(parts[1]||'')){id=u.origin+'/manhwa/'+parts[1];number=parts[3]||'';}
        break;
    }
    return {u,site:id||exact?site:'web',id,exact,volume:numeric.test(volume)?volume:'',number:numeric.test(number)?number:''};
  }
  async function metadataFor(page){
    const title=page.doc.querySelector('main h1, article h1, .article-inner h1, h1')?.textContent.replace(/\u200b/g,'').trim()
      ||page.doc.querySelector('meta[property="og:title"]')?.content;
    if(!title)return null;
    const names=page.doc.querySelector('blockquote')?.textContent.split(' / ')||[];
    const shiki=page.doc.querySelector('a[href^="https://shikimori.io/mangas/"],a[href^="https://shikimori.one/mangas/"]')?.href.match(/\/mangas\/(\d+)/)?.[1];
    const desc=page.doc.querySelector('meta[name=description],meta[property="og:description"]')?.content||
      (host(new URL(page.url))==='kindlemanga.ru'?page.doc.querySelector('.volume-buttons + .noPointer')?.textContent:'');
    return {...documentMeta(page),title,names:strings([title,names]),description:desc?.replace(/\s+/g,' ').trim().slice(0,2000),
      catalogId:shiki?Number(shiki):null};
  }
  function kindleVolumes(page){
    const out=[];
    for(const node of page.doc.querySelectorAll('.volume-buttons [data-km-url]')){
      const url=getURL(node.dataset.kmUrl),n=node.textContent.match(/том\s+(\d+(?:[.,]\d+)?)/i)?.[1];
      const format=url?.pathname.match(/\.(epub|pdf|cbz|cbr|zip|mobi|azw3)$/i)?.[1]?.toLowerCase();
      if(n&&format&&url.hostname==='share.kindlemanga.ru')out.push({n,format,url:url.href});
    }
    return unique(out,item=>item.n+'|'+item.format).slice(0,200);
  }
  function inkChapters(page,slug){
    const out=[];
    const expected='/content/'+slug+'/';
    for(const node of page.doc.querySelectorAll('a[href]')){
      let url;
      try{url=new URL(node.getAttribute('href'),page.url);}catch{continue;}
      if(host(url)!=='inkstory.net'||!getURL(url.href)||!url.pathname.startsWith(expected)||!uuid.test(url.pathname.slice(expected.length)))continue;
      const label=node.textContent.replace(/\s+/g,' ').trim();
      const n=label.match(/глав[ау]\s*(\d+(?:[.,]\d+)?)/i)?.[1];
      if(n){
        const v=label.match(/том\s*(\d+(?:[.,]\d+)?)/i)?.[1]||'';
        out.push({...chapter(url.href,n,v,label),url:url.href,language:'ru'});
      }
    }
    return cleanChapters(out);
  }
  async function inkPage(slug){
    return html('https://inkstory.net/content/'+enc(slug),webSources.ink.ref);
  }
  webSources.ink.chapters=async t=>{
    const slug=detect(t.id)?.id;
    if(!slug)return [];
    return inkChapters(await inkPage(slug),slug);
  };
  const taskLimit=(task,ms=12000)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Источник не ответил вовремя.')),ms);
    Promise.resolve(task).then(result=>{clearTimeout(timer);resolve(result);},error=>{clearTimeout(timer);reject(error);});
  });
  async function enrich(t){
    if(!t?.title)return t;
    const meta=await taskLimit(Catalog.resolve(t),4500).catch(()=>null);
    if(!meta||!SourceManager.sameWork(t,meta))return t;
    const authors=t.authors?.length?t.authors:await taskLimit(Catalog.authors(meta.id),2500).catch(()=>[]);
    return {...t,description:t.description||meta.summary,cover:t.cover||meta.coverSmall||meta.cover,
      names:strings([titles(t),titles(meta)]),catalogId:meta.id,genres:t.genres||meta.genres,authors};
  }
  function mangaLibTitle(row,id){
    requireComic(row);
    return {id,title:row.rus_name||row.name,names:strings([row.rus_name,row.name,row.eng_name,row.other_names]),
      ...metadata(row,lib.ref),...publication(row.releaseDate||row.release_date,row.type),
      authors:[row.authors||[]].flat(),genres:row.genres};
  }
  async function resolve(input){
    const spec=typeof input==='string'?detect(input):input;
    if(!spec)throw Error('Вставьте полную ссылку HTTPS.');
    const {site,u,id,exact}=spec;
    const url=u.href;
    let s,t,editions=[],volumes=[],notice='';
    if(site==='web')return {s:webSources.web,t:null,url,spec,editions,volumes,notice:'Открыть эту ссылку можно во встроенном браузере.'};
    if(site==='ink'||site==='kindle'){
      s=webSources[site];
      if(site==='ink'){
        const page=await taskLimit(inkPage(id),5500).catch(()=>null);
        const permitted=page&&host(new URL(page.url))==='inkstory.net';
        t=permitted?(await metadataFor(page)||knownFromSlug(id)):knownFromSlug(id);
        const rows=permitted?inkChapters(page,id):[];
        if(rows.length&&t)editions=[{s,t:{...t,id:url},rows,key:'ink',label:s.name,language:'ru'}];
        notice=rows.length?'Главы открываются в браузере приложения.':
          'InkStory открывается во встроенном браузере. Не удалось подтвердить список глав и страницы.';
      }else{
        const page=await taskLimit(html(url,s.ref));
        if(host(new URL(page.url))!=='kindlemanga.ru')throw Error('Каталог перенаправил ссылку на другой сайт.');
        t=await metadataFor(page);
        volumes=kindleVolumes(page);
        notice=volumes.length?volumes.length+' томов · '+[...new Set(volumes.map(v=>v.format.toUpperCase()))].join(', '):'Список томов не найден.';
      }
      t=t?await enrich({...t,id:url}):null;
      return {s,t,editions,volumes,url,spec,notice};
    }
    if(site==='dex'){
      s=OpenCatalogs.mangaDex;
      const mangaId=id||await OpenCatalogs.chapterTitleId(exact);
      t={...await OpenCatalogs.getTitle(mangaId)};
    }else if(site==='lib'){
      s=lib;
      const root=libAPI+'/'+enc(id);
      const result=await json(root+'?fields%5B%5D=summary&fields%5B%5D=authors&fields%5B%5D=genres',s.ref,'1')
        .catch(error=>/HTTP (?:400|422)/.test(error.message)?json(root,s.ref,'1'):Promise.reject(error));
      t=mangaLibTitle(result.data,id);
    }else if(site==='re'){
      s=re;t={id};const raw=await reMangaWork(t,s.ref);
      t={...t,title:raw.main_name||raw.rus_name||raw.en_name,names:strings([raw.rus_name,raw.en_name,raw.secondary_name,raw.another_name]),
        authors:[raw.authors||[]].flat(),genres:raw.genres};
    }else{
      s=site==='rm'?sources.find(source=>source.name==='ReadManga'):site==='acomics'?acomics:mango;
      const page=await taskLimit(html(id,s.ref));
      t={...await metadataFor(page),id};
    }
    if(!t?.title)throw Error('Источник не вернул название произведения.');
    const [available,full]=await Promise.all([
      taskLimit(SourceManager.loadEdition(s,t),18000).catch(error=>[{s,t,rows:[],error}]),
      enrich(t)
    ]);
    t={...full,id:t.id};
    editions=available.map(e=>({...e,rows:s.siteReader?e.rows.map(row=>({...row,url:row.url||row.id})):e.rows,t:{...t,...e.t,title:t.title,description:t.description,authors:t.authors,genres:t.genres}}));
    if(!editions.some(e=>e.rows.length))notice=message(editions.find(e=>e.error)?.error||Error('Список доступных глав не найден.'));
    return {s,t,editions,volumes,url,spec,notice};
  }

  function recordsFor(t){
    if(!t?.title)return [];
    return references().filter(record=>record?.t?.title&&(t.linkKey===record.key||SourceManager.sameWork(t,record.t)));
  }
  function store(result,target,replace){
    const t=target||result.t;
    if(!t?.title)return;
    const rows=references();
    const existing=recordsFor(t)[0],key=existing?.key||t.workKey||ReadingStatsKey(t);
    const safe={title:t.title,names:titles(t),year:t.year,format:t.format,catalogId:t.catalogId,malId:t.malId,
      authors:t.authors,cover:t.cover,description:t.description,linkKey:key};
    const next=rows.filter(record=>record.url!==replace&&record.url!==result.url);
    next.push({url:result.url,key,t:safe,source:result.s.name,actual:result.t?.id,verified:!!result.t&&SourceManager.sameWork(t,result.t)});
    localStorage.setItem(storage,JSON.stringify(next.slice(-300)));
    LibraryPlus.scheduleBackup();
  }
  function addToShelf(t){
    const i=savedIndex(t);
    if(i<0){
      savedTitles.unshift({title:t.title,names:titles(t),shelf:'Читаю',cover:coverLocation(t.cover,'https://shikimori.io/'),
        updatedAt:Date.now(),year:t.year,format:t.format,catalogId:t.catalogId});
      localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
    }else if(!savedTitles[i].cover&&t.cover){
      savedTitles[i].cover=coverLocation(t.cover,'https://shikimori.io/');
      localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
    }
    LibraryPlus.scheduleBackup();
  }
  function exactIndex(rows,spec){
    const norm=value=>String(value??'').replace(',','.');
    if(spec.exact)return rows.findIndex(row=>(row.variants||[{row}]).some(v=>String(v.row.id)===spec.exact||v.row.url===spec.u.href||v.row.url?.endsWith('/'+spec.exact)));
    if(spec.number){
      const picks=rows.map((row,i)=>({row,i})).filter(({row})=>norm(row.n)===norm(spec.number)&&(!spec.volume||norm(row.v)===norm(spec.volume)));
      return picks.length===1?picks[0].i:-1;
    }
    return -1;
  }
  async function open(result,parent='home',jump=false){
    if(!result.t){App.openSite(result.url);return;}
    const {s,spec,editions}=result;
    const t={...result.t,workKey:ReadingStatsKey(result.t),linkRecord:result,linkKey:recordsFor(result.t)[0]?.key,unified:!!editions.length};
    const rows=UnifiedChapters.merge(editions);
    await openTitle(s,t,rows,[],parent);
    if(selected?.t!==t)return;
    const index=exactIndex(rows,spec);
    if(jump&&index>=0){if(s.siteReader)selected.explicitRoute=rows[index].id;start(index);}
  }
  function volumeActions(result,box){
    if(!result.volumes.length)return;
    const list=text('details','','detailPanel');
    list.append(text('summary','Тома · '+result.volumes.length));
    if(result.volumes.some(vol=>['mobi','azw3'].includes(vol.format)))
      list.append(text('p','MOBI и AZW3 открываются через браузер. Читалка МангаПолки поддерживает PDF, EPUB с изображениями, CBZ, CBR и ZIP.','note'));
    for(const vol of result.volumes){
      const downloadable=['epub','pdf','cbz','cbr','zip'].includes(vol.format)&&window.App?.importKindleVolume;
      const title=result.t?.title||'Локальный комикс';
      list.append(action('Том '+vol.n+' · '+vol.format.toUpperCase(),()=>{
        if(downloadable)App.importKindleVolume(vol.url,title+' · Том '+vol.n);
        else App.openSite(vol.url);
      },'suiteButton'));
    }
    box.append(list);
  }
  function showForm({raw='',target=null,replace=null,parent=screen==='saved'?'saved':'home'}={}){
    const at=navigationVersion;
    openInfo(replace?'Заменить ссылку':'Добавить по ссылке',box=>{
      const form=document.createElement('form'),input=document.createElement('input'),submit=action('Проверить',()=>{});
      input.type='url';input.required=true;input.placeholder='https://…';input.value=raw;input.maxLength=2048;
      input.setAttribute('aria-label','Ссылка на произведение или главу');submit.type='submit';submit.onclick=null;
      form.append(input,submit);
      const note=text('p','','note'),preview=text('div','','linkPreview');
      note.setAttribute('role','status');
      box.append(form,note,preview);
      form.onsubmit=async event=>{
        event.preventDefault();
        const spec=detect(input.value);
        if(!spec){note.textContent='Вставьте полную ссылку HTTPS.';return;}
        submit.disabled=true;preview.replaceChildren();note.textContent='Проверяем источник…';
        let result;
        try{result=await taskLimit(resolve(spec),25000);}
        catch(error){result={s:webSources[spec.site]||webSources.web,t:null,url:spec.u.href,spec,editions:[],volumes:[],notice:message(error)};}
        if(!form.isConnected||!$('infoDialog').open||at!==navigationVersion)return;
        submit.disabled=false;note.textContent=result.notice;
        if(result.t){
          preview.append(text('strong',result.t.title));
          if(result.editions.some(e=>e.rows.length))preview.append(text('p',UnifiedChapters.merge(result.editions).length+' глав и выпусков','note'));
        }
        if(target&&result.t&&!SourceManager.sameWork(target,result.t)){
          note.textContent='Ссылка ведёт на другое произведение.';
          preview.append(action('Открыть в браузере',()=>App.openSite(result.url),'suiteButton'));
          return;
        }
        const work=target||result.t;
        if(work){
          preview.append(action(target?'Сохранить привязку':'Добавить на полку',()=>{
            store(result,work,replace);addToShelf(work);$('infoDialog').close();
            if(selected?.t===target){detail(target);return;}
            if(result.t)void open(result,parent);
          },'suitePrimary'));
          if(result.t&&!target)preview.append(action(spec.number||spec.exact?'Открыть произведение или главу':'Открыть произведение',()=>{
            store(result);$('infoDialog').close();void open(result,parent,true);
          },'suiteButton'));
        }
        preview.append(action('Открыть ссылку в браузере',()=>App.openSite(result.url),'suiteButton'));
        volumeActions(result,preview);
      };
      if(raw)form.requestSubmit();
    });
  }
  function manage(t){
    openInfo('Ссылки · '+t.title,box=>{
      box.append(action('Добавить ссылку',()=>{$('infoDialog').close();showForm({target:t});},'suitePrimary'));
      for(const row of recordsFor(t)){
        const line=text('div','','sourceEdition');
        line.append(text('span',row.source+' · '+getURL(row.url)?.hostname,'note'),
          action('Открыть',()=>App.openSite(row.url),'suiteButton'),
          action('Заменить',()=>{$('infoDialog').close();showForm({target:t,replace:row.url,raw:row.url});},'suiteButton'));
        box.append(line);
      }
    });
  }
  function detail(t){
    if(!t?.title)return;
    const box=$('titleLinks');
    box.replaceChildren();
    const button=action('Привязанные ссылки',()=>manage(t),'iconControl');
    window.Experience?.iconControl(button,'link','Привязанные ссылки');
    box.append(button);
    const result=t.linkRecord;
    if(result){
      if(result.notice)box.append(text('p',result.notice,'note'));
      if(result.s.siteReader||!result.editions.some(e=>e.rows.length))
        box.append(action('Открыть на сайте · '+result.s.name,()=>App.openSite(result.url),'suiteButton'));
      volumeActions(result,box);
    }
    const files=LibraryPlus.localList().filter(file=>!t.localVolume&&file.id!==t.id&&SourceManager.sameWork(t,{title:volumeInfo(file).title}));
    for(const file of unique(files,f=>f.signature||f.id)){
      const info=volumeInfo(file);
      box.append(action(info.volume?'Читать том '+info.volume:'Читать импортированный файл',()=>LibraryPlus.localOpen(file,t),'suiteButton'));
    }
    const names=(entries)=>strings(Array.isArray(entries)?entries.map(v=>typeof v==='string'?v:v?.name||v?.russian):[]);
    const credits=[...names(t.authors),...names(t.genres)];
    if(credits.length)box.append(text('p',credits.join(' · '),'note'));
  }
  async function linkedEditions(t){
    const rows=recordsFor(t).filter(row=>row.verified&&detect(row.url)?.site&&!['web','kindle'].includes(detect(row.url).site));
    const selected=rows.slice(-3);
    const replies=await Promise.all(selected.map(row=>taskLimit(resolve(row.url),10500).catch(()=>null)));
    return replies.filter(item=>item?.t&&SourceManager.sameWork(item.t,t)).flatMap(item=>item.editions)
      .filter(e=>e.s===webSources.ink||SourceManager.enabled().includes(e.s));
  }
  function openSaved(t){
    const rows=recordsFor(t);
    const file=LibraryPlus.localList().find(f=>SourceManager.sameWork(t,{title:volumeInfo(f).title}));
    if(!rows.length&&!file)return false;
    const prior=latestReading(t);
    if(prior?.s===LibraryPlus.offline.name&&file&&LibraryPlus.localList().some(item=>item.id===prior.id)){
      void resumeAt(prior,'saved');return true;
    }
    if(!rows.length||!navigator.onLine){if(file)LibraryPlus.localOpen(file,t);else showForm({target:t});return true;}
    const from=navigationVersion;
    void taskLimit(resolve(rows.at(-1).url),16000).then(result=>{
      if(from!==navigationVersion)return;
      if(result.t&&SourceManager.sameWork(t,result.t))return open(result,'saved');
      showForm({raw:rows.at(-1).url,target:t});
    }).catch(()=>{if(from===navigationVersion){if(file)LibraryPlus.localOpen(file,t);else showForm({raw:rows.at(-1).url,target:t});}});
    return true;
  }
  function volumeInfo(item){
    const clean=item.title.replace(/\.(?:epub|pdf|zip|cbz|cbr)$/i,'').trim();
    const marked=clean.match(/(?:[\s_–—-]+)(?:том|vol(?:ume)?\.?|v)[\s_.-]*0*(\d{1,4})(?=$|\D)/i);
    const trailing=clean.match(/[-_]0+(\d{1,3})$/);
    const match=marked||(trailing&&knownFromSlug(clean.slice(0,trailing.index))?trailing:null);
    const bare=(match?clean.slice(0,match.index):clean).replace(/[\s·–—_-]+$/,'').replace(/[_-]+/g,' ').trim();
    return {title:knownTitle(bare)?.title||bare||item.title,volume:match?.[1]||''};
  }
  function observeVolume(t,c,node,moved){
    if(!moved||!node.classList.contains('loaded'))return;
    const map=load(volumeStorage,{});
    const key=(t.workKey||normalizeTitle(t.title))+'|'+(c.v||c.signature||c.id);
    const saved=map[key];
    const row=Array.isArray(saved?.pages)?saved:{pages:[],done:false};
    const current=Number(node.dataset.page),total=Number(node.dataset.total);
    if(!Number.isInteger(current)||current<0||current>=total)return;
    if(row.pages.includes(current))return;
    row.pages.push(current);row.done=row.pages.length>=Math.ceil(total*.9);
    map[key]=row;
    const entries=Object.entries(map);
    localStorage.setItem(volumeStorage,JSON.stringify(Object.fromEntries(entries.slice(-400))));
    LibraryPlus.scheduleBackup();
  }
  function volumeStats(){
    const rows=Object.values(load(volumeStorage,{}));
    return {pages:rows.reduce((n,row)=>n+(row?.pages?.length||0),0),done:rows.filter(row=>row?.done).length};
  }
  const add=action('',()=>showForm(),'iconControl');
  window.Experience?.iconControl(add,'link','Добавить по ссылке');
  $('catalogControls').prepend(add);
  window.receiveSharedLink=value=>{const url=String(value).match(/https:\/\/[^\s<>]+/i)?.[0];if(url)showForm({raw:url.replace(/[),.;]+$/,'')});};
  return {detect,kindleVolumes,resolve,open,showForm,openSaved,detail,recordsFor,linkedEditions,addToShelf,volumeInfo,observeVolume,volumeStats,source:name=>Object.values(webSources).find(s=>s.name===name)};
})();
window.LinkImport=LinkImport;
