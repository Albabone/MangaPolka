'use strict';

const GitHubCatalog=(()=>{
  const names=['sources','manga','alternatives','blocked'];
  const settings='mangaGitHubCatalogRepo', cacheKey='mangaGitHubCatalogSnapshotV1';
  const repoPattern=/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const id=/^[a-z0-9][a-z0-9-]{0,79}$/;
  const digest=/^[a-f0-9]{64}$/;
  const day=86400000;
  let repo=localStorage.getItem(settings)||window.App?.catalogRepository?.()||'';
  let store=readStore(), running=null, at=0;
  let revision=0;
  function readStore(){try{return JSON.parse(localStorage.getItem(cacheKey)||'{}')||{};}catch{return {};}}
  function validRepo(value){return repoPattern.test(value);}
  function string(value,length){return typeof value==='string'&&value.length>0&&value.length<=length;}
  function validate(doc){
    if(names.some(key=>!Array.isArray(doc[key])||doc[key].length>(key==='sources'||key==='blocked'?32:1500)))
      throw Error('Неверная структура каталога.');
    if(doc.tags&&(!Array.isArray(doc.tags)||doc.tags.length>600||doc.tags.some(t=>!id.test(t?.id)||!string(t.name,80)||!['genre','theme','audience','format','warning'].includes(t.category)||!Array.isArray(t.aliases)||t.aliases.length>24||t.aliases.some(a=>!string(a,80)))))throw Error('Неверный справочник тегов.');
    const sources=new Map(),works=new Set(),routes=new Set(),issues=new Set();
    for(const source of doc.sources){
      if(!id.test(source?.id||'')||sources.has(source.id)||!string(source.name,60))
        throw Error('Неверный источник каталога.');
      sources.set(source.id,source);
    }
    for(const item of doc.manga){
      if(!id.test(item?.id||'')||works.has(item.id)||!string(item.title,250)||
          !/[А-Яа-яЁё]/.test(item.title)||!Array.isArray(item.names)||item.names.length>24||
          !item.names.every(name=>string(name,250)))throw Error('Неверные метаданные произведения.');
      for(const field of ['authors','tags']){
        if(item[field]&&(!Array.isArray(item[field])||item[field].length>100||item[field].some(value=>!string(value,200))))throw Error('Неверные теги или авторы.');
      }
      works.add(item.id);
    }
    for(const item of doc.manga)for(const field of ['related','similar']){
      const rows=item[field]??[];
      if(!Array.isArray(rows)||rows.length>100||rows.some(r=>!works.has(r?.work)||r.work===item.id||!string(r.kind,40)))
        throw Error('Неверные связи произведений.');
    }
    for(const row of doc.alternatives){
      const key=row?.manga+'|'+row?.source+'|'+row?.remoteId;
      if(!works.has(row?.manga)||sources.get(row.source)?.id!=='mangadex'||routes.has(key)||
          !uuid.test(row.remoteId||'')||row.url!=='https://mangadex.org/title/'+row.remoteId||
          row.language!=='ru'||!uuid.test(row.sampleChapter||'')||!Number.isSafeInteger(row.chapterCount)||
          row.chapterCount<1||!Number.isFinite(Date.parse(row.checkedAt)))throw Error('Альтернативная ссылка не прошла проверку.');
      routes.add(key);
    }
    for(const row of doc.blocked){
      if(!sources.has(row?.source)||issues.has(row.source)||!string(row.reason,200)||!Number.isFinite(Date.parse(row.checkedAt)))
        throw Error('Неверный статус источника.');
      issues.add(row.source);
    }
    return doc;
  }
  async function sha(raw){
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  }
  async function fetchSnapshot(fetchText,previous=null){
    const first=await fetchText('version.json',8192), manifest=JSON.parse(first);
    if(manifest.schema!==1||!Number.isSafeInteger(manifest.version)||manifest.version<1||
        !Number.isFinite(Date.parse(manifest.publishedAt))||names.some(name=>!digest.test(manifest.files?.[name+'.json']||'')))
      throw Error('Неверная версия каталога.');
    const pairs=await Promise.all((manifest.files?.["tags.json"]?[...names,"tags"]:names).map(async name=>{
      const file=name+'.json';
      if(previous?.files?.[file]===manifest.files[file]&&Array.isArray(previous.doc?.[name]))return [name,previous.doc[name]];
      const raw=await fetchText(file,350000);
      if(await sha(raw)!==manifest.files[file])throw Error('Контрольная сумма каталога не совпадает.');
      return [name,JSON.parse(raw)];
    }));
    return {version:manifest.version,publishedAt:manifest.publishedAt,files:manifest.files,doc:validate(Object.fromEntries(pairs))};
  }
  function save(next){localStorage.setItem(cacheKey,JSON.stringify(next));store=next;}
  function current(){
    if(store.repo!==repo)return null;
    return (store.rollback?store.previous:store.active)||null;
  }
  function adopt(snapshot,force=false){
    const existing=store.repo===repo?store:{repo};
    if(snapshot.version<(existing.active?.version||0))throw Error('Удалённая версия каталога устарела.');
    if(snapshot.version===existing.active?.version){
      if(JSON.stringify(snapshot.doc)!==JSON.stringify(existing.active.doc))
        throw Error('Данные каталога изменены без новой версии.');
      if(force&&existing.rollback)save({...existing,rollback:false});
      return current()?.version;
    }
    save({repo,active:snapshot,previous:existing.active||null,rollback:false});
    return snapshot.version;
  }
  function refresh(force=false){
    if(!validRepo(repo))return Promise.reject(Error('Укажите публичный репозиторий каталога.'));
    if(running)return running;
    if(!force&&((store.repo===repo&&Date.now()-Number(store.checkedAt)<day)||Date.now()-at<60000))return Promise.resolve(current()?.version);
    const target=repo, stamp=revision;
    at=Date.now();
    const base='https://raw.githubusercontent.com/'+target+'/main/';
    const task=fetchSnapshot(async (name,limit)=>{
      const response=await request(base+name);
      if(response.url!==base+name||new TextEncoder().encode(response.body).length>limit)
        throw Error('Ответ каталога не прошёл проверку.');
      return response.body;
    },store.repo===target?store.active:null).then(snapshot=>{
      if(stamp!==revision)throw Error('Репозиторий каталога был изменён.');
      const version=adopt(snapshot,force);
      save({...store,checkedAt:Date.now()});
      return version;
    }).finally(()=>{if(running===task)running=null;});
    running=task;
    return task;
  }
  function configure(value){
    if(!validRepo(value))return false;
    if(repo!==value){repo=value;revision++;at=0;running=null;}
    localStorage.setItem(settings,value);
    return true;
  }
  let indexedDoc,lookup;
  function matching(query,exact,page){
    const doc=current()?.doc;
    if(!doc)return page?{rows:[],next:null}:[];
    if(indexedDoc!==doc){lookup=DiscoveryIndex.build(doc.manga,doc.tags);indexedDoc=doc;}
    return page?lookup.page(query,page.after,page.limit):lookup(query,exact);
  }
  function entries(t,partial=false){
    const doc=current()?.doc;
    if(!doc||typeof SourceManager==='undefined')return [];
    const query=typeof t==='string'?t:t.title;
    const matches=partial?matching(query,false):doc.manga.filter(work=>SourceManager.sameWork(t,work));
    const map=new Map(matches.map(work=>[work.id,work]));
    const adapters=SourceManager.enabled();
    return doc.alternatives.flatMap(row=>{
      const work=map.get(row.manga),s=adapters.find(source=>source.name==='MangaDex');
      if(!work||!s)return [];
      return [{s,t:{...work,
        id:row.remoteId,mangaDexId:row.remoteId,languages:['ru']}}];
    }).slice(0,30);
  }
  function metadata(query){return matching(query,true).map(m=>({...m,catalogHint:true}));}
  function issue(name){
    const doc=current()?.doc;
    const source=doc?.sources.find(item=>item.name===name);
    return source?doc.blocked.find(row=>row.source===source.id):null;
  }
  async function segmentRequest(target,path,limit,signal){
    const address='https://raw.githubusercontent.com/'+target+'/main/segments/'+path;
    const res=await request(address,'','',signal);
    if(res.url!==address||new TextEncoder().encode(res.body).length>limit)throw Error('Недопустимый ответ каталога.');
    return res.body;
  }
  let directory;
  async function browseSegments(target,signal){
    if(!validRepo(target))throw Error('Выберите репозиторий каталога.');
    const m=directory?.target===target&&Date.now()-directory.at<3600000?directory.manifest:
      JSON.parse(await segmentRequest(target,'manifest.json',1024*1024,signal));
    if(m.schema!==2||!Number.isSafeInteger(m.version)||m.version<1||!Array.isArray(m.pages)||m.pages.length>2500||
       m.pages.some(p=>!digest.test(p?.sha256)||!Number.isSafeInteger(p.count)||p.count<1)||
       m.pages.reduce((n,p)=>n+p.count,0)!==m.count)throw Error('Повреждён манифест каталога.');
    if(directory?.manifest!==m)directory={target,manifest:m,at:Date.now()};
    function hashes(query){
      const ids=new Set();
      for(const word of DiscoveryIndex.fold(query).split(' ')){
        const chars=Array.from(word);
        for(let i=1;i<chars.length;i++)ids.add((chars[i-1].codePointAt(0)*31+chars[i].codePointAt(0))%1024);
      }
      return [...ids];
    }
    function candidates(query){
      const variants=[hashes(query),hashes(DiscoveryIndex.alternateLayout(query))].filter(v=>v.length);
      if(!variants.length)return [];
      return m.pages.map((p,index)=>{
        if(typeof p.grams!=='string')return {index,priority:0};
        const bits=atob(p.grams);
        if(bits.length!==128)return {index,priority:0};
        const scores=variants.map((v,i)=>{
          const matches=v.filter(h=>bits.charCodeAt(h>>3)&(1<<(h%8))).length;
          if(matches===v.length)return 3-i;
          return v.length>=5&&matches>=v.length-3?1-i*.1:-1;
        });
        return {index,priority:Math.max(...scores)};
      }).filter(p=>p.priority>=0).sort((a,b)=>b.priority-a.priority).map(p=>p.index);
    }
    return {count:m.count,pages:m.pages.length,candidates,async read(index){
      const p=m.pages[index];
      if(!p)throw Error('Такой страницы нет.');
      const name=p.sha256+'.json',address='https://raw.githubusercontent.com/'+target+'/main/segments/'+name;
      let cache,raw;
      try{
        cache=await window.caches?.open('mangapolka-catalog-pages-v1');
        const hit=await cache?.match(address);
        if(hit){const copy=await hit.text();if(await sha(copy)===p.sha256)raw=copy;}
      }catch{}
      const fresh=!raw;
      if(fresh)raw=await segmentRequest(target,name,128*1024,signal);
      if(await sha(raw)!==p.sha256)throw Error('Повреждён сегмент каталога.');
      const rows=JSON.parse(raw);
      if(!Array.isArray(rows)||rows.length!==p.count||rows.some(r=>!id.test(r?.id)||!string(r.title,250)||
          !Array.isArray(r.names)||r.names.length>24||r.names.some(n=>!string(n,250))))throw Error('Неверные записи каталога.');
      if(cache&&fresh)try{
        await cache.put(address,new Response(raw));
        const keys=await cache.keys();
        for(const key of keys.slice(0,Math.max(0,keys.length-48)))await cache.delete(key);
      }catch{}
      return rows;
    }};
  }
  function rollback(){
    if(store.repo!==repo||!store.previous)return false;
    save({...store,rollback:true});return true;
  }
  return {browseSegments,fetchSnapshot,adopt,configure,refresh,current,entries,metadata,issue,rollback,validRepo,repo:()=>repo,
    results:query=>matching(query,false),page:(query,after,limit)=>matching(query,false,{after,limit}),canRollback:()=>store.repo===repo&&!!store.previous&&!store.rollback};
})();
window.GitHubCatalog=GitHubCatalog;

(()=>{
  if(!window.App?.checkRelease)return;
  let cached;
  function readRelease(){try{return JSON.parse(App.cachedRelease()||'null');}catch{return null;}}
  cached=readRelease();
  let active=null;
  function render(status){
    if(!active?.body.isConnected)return;
    const {info,releaseField,install,note}=active;
    const result=cached?.repo===releaseField.value.trim()?cached:null;
    info.replaceChildren();
    install.hidden=!result?.available;
    if(result){
      info.append(text('p',result.available?'Доступна версия '+result.version:'Установлена актуальная версия.','note'));
      if(result.notes)info.append(text('p',result.notes,'githubNotes'));
    }
    if(status!==undefined)note.textContent=status;
  }
  function field(label,value){
    const el=document.createElement('label');
    el.className='readerOption';
    const input=document.createElement('input');
    input.type='text';input.value=value;input.placeholder='владелец/репозиторий';input.maxLength=140;
    input.autocapitalize='none';input.spellcheck=false;input.setAttribute('aria-label',label);
    el.append(text('span',label),input);
    return {el,input};
  }
  function showPanel(){
    openInfo('GitHub · обновления и каталог',body=>{
      const releases=field('Репозиторий приложения',App.releaseRepository()||'');
      const catalog=field('Репозиторий каталога',GitHubCatalog.repo());
      const info=text('div'),note=text('p','','note'),catalogNote=text('p','','note');
      note.setAttribute('role','status');catalogNote.setAttribute('role','status');
      const install=action('Скачать и установить',()=>App.installRelease(),'suitePrimary');
      const check=action('Проверить версию',()=>{
        if(!App.useReleaseRepository(releases.input.value.trim())){render('Укажите владелец/репозиторий.');return;}
        cached=readRelease();render('Проверяем GitHub Releases…');App.checkRelease(true);
      },'suiteButton');
      const rollback=action('Вернуть предыдущий каталог',()=>{
        if(GitHubCatalog.rollback()){
          catalogNote.textContent='Используется предыдущая копия. «Обновить каталог» вернёт последнюю.';
          rollback.hidden=true;
        }
      },'suiteButton');
      rollback.hidden=!GitHubCatalog.canRollback();
      const refresh=action('Обновить каталог',async()=>{
        if(!GitHubCatalog.configure(catalog.input.value.trim())){catalogNote.textContent='Укажите владелец/репозиторий.';return;}
        catalogNote.textContent='Проверяем каталог…';refresh.disabled=true;
        try{
          const version=await GitHubCatalog.refresh(true);
          catalogNote.textContent='Активен каталог № '+version+'.';
        }catch(e){catalogNote.textContent=e.message;}finally{refresh.disabled=false;rollback.hidden=!GitHubCatalog.canRollback();}
      },'suiteButton');
      active={body,info,releaseField:releases.input,install,note};
      releases.input.oninput=()=>render('');
      body.append(releases.el,check,note,info,install,catalog.el,refresh,rollback,catalogNote);
      if(GitHubCatalog.current())catalogNote.textContent='Активен каталог № '+GitHubCatalog.current().version+'.';
      render();
    });
  }
  window.githubReleaseEvent=(kind,payload)=>{
    if(kind==='checked'){cached=JSON.parse(payload);render('');return;}
    render(payload);
  };
  window.showGitHubPanel=showPanel;
  function poll(){
    if(document.hidden||navigator.onLine===false)return;
    const repo=App.releaseRepository();
    if(repo&&App.useReleaseRepository(repo))App.checkRelease(false);
    if(GitHubCatalog.repo())GitHubCatalog.refresh().catch(()=>{});
  }
  setTimeout(poll,1200);
  setInterval(poll,60*60000);
  document.addEventListener('visibilitychange',poll);
  window.addEventListener('online',poll);
})();
