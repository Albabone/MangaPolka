'use strict';

const LibraryPlus=(()=>{
  const configKey='mangaLibraryOptionsV1';
  const base={categories:[],sort:'recent',query:'',mode:'all',wifi:true,autoDelete:false,notify:false,watchHours:12,watchWifi:false,notifyOnly:false,watchedTitles:[]};
  let config={...base};
  let jobs={},watched={},updateFeed=[];
  try{
    config={...base,...JSON.parse(localStorage.getItem(configKey)||'{}')};
    jobs=JSON.parse(localStorage.getItem('mangaOfflineQueueV1')||'{}');
    watched=JSON.parse(localStorage.getItem('mangaUpdatesV1')||'{}');
    updateFeed=JSON.parse(localStorage.getItem('mangaUpdatesFeedV2')||'[]');
  }catch{}
  if(!Array.isArray(updateFeed))updateFeed=[];
  if(!Array.isArray(config.watchedTitles))config.watchedTitles=[];
  for(const item of Object.values(jobs))if(item.state==='running')item.state='paused';
  const standard=['Читаю','Буду читать','Прочитано','Отложено','Дроп','Избранное'];
  const labels={'Буду читать':'В планах','Дроп':'Брошено'};
  const archive={id:'duke-bound-by-law',title:'Bound by Law?',url:'https://law.duke.edu/centers/cspd/comics/digital/boundbylaw_jpgs.zip',
    credit:'Duke Center for the Study of the Public Domain · CC BY-NC-SA'};
  let backupTimer=0,checking=false,lastCheck=0,watchOffset=0,libraryTransfer='';
  const update=()=>{localStorage.setItem(configKey,JSON.stringify(config));scheduleBackup();syncWatches();};
  const saveJobs=()=>localStorage.setItem('mangaOfflineQueueV1',JSON.stringify(jobs));
  function visible(rows,shelf){
    const query=normalizeTitle(config.query);
    const counts=config.sort==='progress'||config.mode==='available'?ReadingStats.entriesByTitle():null;
    const history=counts||config.mode==='stale'?new Map(library.map(entry=>[entry.key,entry])):null;
    function progress(t){
      const key=t.workKey||normalizeTitle(t.title),total=Number(t.count||history?.get(key)?.snap?.total||0);
      return {total,read:counts?.get(key)?.count||0};
    }
    function visibleMode(t){
      if(config.mode==='all')return true;
      if(config.mode==='stale'){
        const last=history.get(t.workKey||normalizeTitle(t.title))?.time;
        return !!last&&Date.now()-last>=30*86400000;
      }
      if(config.mode==='available'){const {total,read}=progress(t);return total>read;}
      return (config.mode==='started')===!!latestReading(t);
    }
    const eligible=rows.filter(t=>(t.shelf||standard[0])===shelf&&visibleMode(t)
      &&(!query||titles(t).some(name=>normalizeTitle(name).includes(query))));
    if(config.sort==='progress'){
      const ratio=t=>{const {total,read}=progress(t);return total?Math.min(1,read/total):-1;};
      eligible.sort((a,b)=>ratio(b)-ratio(a));
    }
    if(config.sort==='title')eligible.sort((a,b)=>a.title.localeCompare(b.title,'ru'));
    if(config.sort==='year')eligible.sort((a,b)=>Number(profileFor(b).year||b.year||0)-Number(profileFor(a).year||a.year||0)||a.title.localeCompare(b.title,'ru'));
    if(config.sort==='rating')eligible.sort((a,b)=>Number(profileFor(b).score||0)-Number(profileFor(a).score||0));
    if(config.sort==='recent')eligible.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    if(eligible.some(t=>t.pinned))eligible.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
    return eligible;
  }
  function uiField(name,el){
    const row=text('label','','readerOption');el.setAttribute('aria-label',name);row.append(text('span',name),el);return row;
  }
  function select(name,field,options,changed){
    const el=document.createElement('select');
    for(const [id,title] of options)el.add(new Option(title,id));
    el.value=config[field];el.onchange=()=>{config[field]=el.value;update();changed?.();};
    return uiField(name,el);
  }
  function toggle(name,field,after){
    const el=document.createElement('input');el.type='checkbox';el.checked=!!config[field];
    el.onchange=()=>{config[field]=el.checked;update();after?.(el.checked);};return uiField(name,el);
  }
  function categories(){return [...standard,...config.categories.filter(name=>!standard.includes(name))];}
  function openLibraryOptions(){
    openInfo('Настройки библиотеки',box=>{
      const query=document.createElement('input');query.type='search';query.value=config.query;
      query.oninput=()=>{config.query=query.value;update();renderSaved();};
      box.append(select('Сортировка','sort',[['recent','Недавно добавленные'],['title','По названию'],['year','Год выпуска'],['rating','Оценка каталога'],['progress','По прогрессу чтения']],renderSaved),
        select('Чтение','mode',[['all','Все'],['started','Чтение начато'],['unread','Чтение не начато'],['available','Есть непрочитанные главы'],['stale','Давно не читал · 30 дней']],renderSaved),uiField('Поиск в библиотеке',query));
      const category=document.createElement('input');category.maxLength=35;category.placeholder='Например, Хочу перечитать';
      const note=text('p','','note');
      box.append(uiField('Новая категория',category),action('Создать категорию',()=>{
        const name=category.value.trim(),normalized=normalizeTitle(name);
        if(!normalized||categories().some(s=>normalizeTitle(s)===normalized||normalizeTitle(labels[s])===normalized)){
          note.textContent='Укажите новое неповторяющееся название.';return;
        }
        config.categories.push(name);category.value='';update();selectedShelf=name;renderSaved();note.textContent='Категория создана.';
      },'suiteButton'),note);
      box.append(toggle('Уведомления о новых главах','notify',enabled=>{
        if(enabled){App.notifyPermission?.();void newChapters(true);}
      }),action('Проверить новые главы',()=>newChapters(true,note),'suiteButton'),
      action('Резервная копия и перенос',()=>{box.closest('dialog').close();backupDialog();},'suiteButton'));
    });
  }
  $('libraryOptions').onclick=openLibraryOptions;
  function localList(){
    try{return JSON.parse(window.App?.offlineList?.()||'[]').filter(item=>item&&Array.isArray(item.pages));}catch{return [];}
  }
  const offline={name:'Загрузки',ref:'https://reader.invalid/',
    async chapters(t){
      const entry=localList().find(row=>row.id===t.id);
      if(!entry)throw Error('Архив не найден на устройстве');
      const info=window.LinkImport?.volumeInfo(entry)||{};
      return [{...chapter(t.id,'1',info.volume||'',info.volume?'Том '+info.volume:entry.title),
        local:true,volumeOnly:!!entry.fileFormat,signature:entry.signature}];
    },
    async pages(c){
      const entry=localList().find(row=>row.id===c.id);
      if(!entry)throw Error('Архив не найден на устройстве');
      return entry.pages.map(image=>'/offline?id='+enc(entry.id)+'&image='+enc(image));
    }
  };
  function localOpen(item,work=null){
    const previous=library.find(entry=>entry.snap?.s===offline.name&&entry.snap.id===item.id)?.snap;
    const parent=screen==='details'?detailsParent:screen==='saved'?'saved':'downloads';
    const info=window.LinkImport?.volumeInfo(item)||{};
    const matching=work||savedTitles.find(t=>window.SourceManager?.sameWork(t,{title:info.title||item.title}));
    const title=matching?.title||info.title||item.title;
    const t={id:item.id,title,names:matching?.names,localVolume:true,
      cover:item.pages?.length?'/offline?id='+enc(item.id)+'&image='+enc(item.pages[0]):null,
      workKey:previous?.seriesKey||(matching?ReadingStatsKey(matching):'offline:'+normalizeTitle(title))};
    if(previous){if(screen!==parent)show(parent);void resumeAt(previous,parent);}
    else void openTitle(offline,t,null,[],parent);
  }
  function tryDownload(){
    if(!window.App?.offlineDownload)return;
    const existing=localList().some(item=>item.id===archive.id);
    if(existing)return;
    jobs[archive.id]={id:archive.id,state:'running',title:archive.title};
    saveJobs();App.offlineDownload(archive.id,archive.url,archive.title,!!config.wifi);renderDownloads();
  }
  function redrawDownloads(){if(screen==='downloads')renderDownloads();}
  window.offlineEvent=(id,state,note,total)=>{
    if(!jobs[id])jobs[id]={id,title:state==='running'||state==='ready'?note:'Локальный архив'};
    Object.assign(jobs[id],{state,note,total});saveJobs();redrawDownloads();
  };
  function renderDownloads(){
    const body=$('downloadBody');body.replaceChildren();
    body.append(action('Импортировать файл',()=>window.App?.offlinePick?.(),'suitePrimary'),
      toggle('Скачивать только через Wi-Fi','wifi',enabled=>{if(enabled&&!App.wifiConnected?.())for(const item of Object.values(jobs))if(item.state==='running'&&item.id===archive.id)App.offlinePause?.(item.id);}),
      toggle('Удалять скачанное после прочтения','autoDelete'));
    const files=localList();
    if(!files.some(item=>item.id===archive.id)&&!jobs[archive.id])body.append(action('Скачать Bound by Law?',tryDownload,'suiteButton'),text('p',archive.credit,'note'));
    for(const item of Object.values(jobs)){
      if(item.state==='ready'||files.some(file=>file.id===item.id))continue;
      const card=text('section','','suiteCard');
      card.append(text('strong',item.title),text('small',item.state==='running'?'В очереди или обрабатывается':item.note||'Остановлено','note'));
      if(item.state==='running')card.append(action('Остановить',()=>App.offlinePause?.(item.id),'suiteButton'));
      else if(item.id===archive.id)card.append(action('Возобновить загрузку',tryDownload,'suiteButton'));
      body.append(card);
    }
    for(const item of files){
      const card=text('section','','suiteCard'),buttons=text('div','','graphTools');
      card.append(text('strong',item.title),text('small',item.pages.length+' стр. · на устройстве','note'));
      if(item.id===archive.id)card.append(text('small',archive.credit,'note'));
      buttons.append(action('Читать',()=>localOpen(item),'suitePrimary'),action('Удалить копию',()=>openInfo('Удалить архив с устройства?',box=>{
        box.append(text('p',item.title),action('Удалить',()=>{
          App.offlineRemove?.(item.id);delete jobs[item.id];saveJobs();$('infoDialog').close();renderDownloads();
        },'suiteButton'));
      }),'suiteButton'));
      if(item.fileFormat&&window.LinkImport){
        const info=LinkImport.volumeInfo(item);
        const title={title:info.title,cover:'/offline?id='+enc(item.id)+'&image='+enc(item.pages[0])};
        if(savedIndex(title)<0)buttons.append(action('На полку',()=>{LinkImport.addToShelf(title);renderDownloads();},'suiteButton'));
      }
      card.append(buttons);body.append(card);
    }
    if(!files.length)body.append(text('p','Скачанных или импортированных глав пока нет.','note'));
  }
  function finished(t,c){
    if(config.autoDelete&&c.local){
      // Keep the current chapter readable until the reader is closed.
      pendingDelete.add(c.id);
    }
  }
  const pendingDelete=new Set();
  function screenChanged(id){
    if(id==='reader')return;
    if(pendingDelete.size){
      for(const token of pendingDelete){window.App?.offlineRemove?.(token);delete jobs[token];}
      pendingDelete.clear();saveJobs();
    }
    if(id==='home'||id==='saved'){syncWatches();scheduleBackup();if(config.notify&&Date.now()-lastCheck>45*60000)void newChapters(false);}
  }
  $('downloadsToggle').onclick=()=>{show('downloads');renderDownloads();};
  addEventListener('online',()=>{
    if(jobs[archive.id]?.note==='Ожидает Wi-Fi'&&(!config.wifi||App.wifiConnected?.()))tryDownload();
  });
  const persistentKeys=['theme','mangaReadingGoalsV1','mangaDiscoveryPresets','mangaAppearanceV1','mangaReaderSettingsV1','mangaLibraryOptionsV1','mangaSourcesV1','mangaSearchFiltersV1',
    'mangaEditionChapterLinksV1','mangaTasteV1','chapterOrder','mangaUpdatesV1','mangaExperienceV2','mangaUpdatesFeedV2','mangaLinksV1','mangaVolumeStatsV1'];
  // CRC32 detects damaged exports; old clients ignore this additional field.
  const crcTable=Uint32Array.from({length:256},(_,i)=>{
    for(let bit=0;bit<8;bit++)i=(i>>>1)^((i&1)?0xedb88320:0);
    return i>>>0;
  });
  function checksum(pack){
    let crc=0xffffffff;
    for(const byte of new TextEncoder().encode(JSON.stringify(pack)))crc=(crc>>>8)^crcTable[(crc^byte)&255];
    return ((crc^0xffffffff)>>>0).toString(16).padStart(8,'0');
  }
  function seal(pack){return JSON.stringify({...pack,crc32:checksum(pack)});}
  function snapshot(){
    const settings={};
    for(const key of persistentKeys){const v=localStorage.getItem(key);if(v!==null)settings[key]=v;}
    return {format:'MangaShelf-library',version:1,at:Date.now(),saved:savedTitles,history:library,viewed,mark,
      stats:ReadingStats.snapshot(),settings};
  }
  let lastBackup='',backupFailed=false;
  function flushBackup(){
    clearTimeout(backupTimer);backupTimer=0;
    const pack=snapshot();
    const hasStats=['records','time','ratings','statuses'].some(key=>Object.keys(pack.stats[key]).length);
    if(!pack.saved.length&&!pack.history.length&&!pack.viewed.length&&!pack.mark&&!hasStats&&
      !Object.keys(pack.settings).length)return true;
    const payload=seal({...pack,at:0});
    if(payload===lastBackup)return true;
    const result=window.App?.backupLibrary?.(payload);
    backupFailed=result===false;
    if(!backupFailed)lastBackup=payload;
    return !backupFailed;
  }
  function scheduleBackup(){
    clearTimeout(backupTimer);backupTimer=setTimeout(flushBackup,1200);
  }
  const dict=value=>value&&typeof value==='object'&&!Array.isArray(value);
  const textField=(value,max=500)=>typeof value==='string'&&value.length<=max;
  function ticketTitle(row){return dict(row)&&textField(row.title)&&row.title.trim();}
  function validSnap(row){return ticketTitle(row)&&textField(row.s,100)&&textField(row.id,2000)&&textField(row.c,2000);}
  function safeSetting(key,raw){
    if(!textField(raw,250000))return false;
    if(key==='theme')return ['light','dark'].includes(raw);
    if(key==='chapterOrder')return ['oldest','newest'].includes(raw);
    let value;
    try{value=JSON.parse(raw);}catch{return false;}
    if(key==='mangaDiscoveryPresets'||key==='mangaUpdatesFeedV2'||key==='mangaLinksV1')return Array.isArray(value);
    if(!dict(value))return false;
    const strings=value=>Array.isArray(value)&&value.every(item=>textField(item,500));
    if(key==='mangaSourcesV1')return strings(value.disabled)&&strings(value.priority)&&textField(value.language,32);
    if(key==='mangaTasteV1')return ['liked','excluded','dismissed','read'].every(key=>Array.isArray(value[key]));
    if(key==='mangaSearchFiltersV1')return ['included','excluded'].every(key=>Array.isArray(value[key]));
    if(key===configKey)return strings(value.categories);
    return true;
  }
  function writeImport(entries,stats){
    const previous=new Map();
    try{
      for(const [key,value] of entries){
        previous.set(key,localStorage.getItem(key));localStorage.setItem(key,value);
        if(localStorage.getItem(key)!==value)throw Error('Storage write failed');
      }
      // Commit the atomic stats file last. Keep the local undo log until then.
      if(stats&&!ReadingStats.merge(stats)){
        throw Error('stats');
      }
    }catch(error){
      for(const [key,value] of [...previous].reverse()){
        try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}
      }
      throw error;
    }
  }
  function recover(raw){
    let pack;
    try{pack=JSON.parse(raw);}catch{return 'Не удалось прочитать файл JSON.';}
    if(pack&&Object.prototype.hasOwnProperty.call(pack,'crc32')){
      const expected=pack.crc32;
      delete pack.crc32;
      if(expected!==checksum(pack))return 'Контрольная сумма копии не совпадает. Выберите другую копию.';
    }
    if(pack?.format!=='MangaShelf-library'||pack.version!==1||!Array.isArray(pack.saved)||!Array.isArray(pack.history)||!Array.isArray(pack.viewed))return 'Этот файл не является копией библиотеки МангаПолки.';
    if(pack.saved.length>20000||pack.history.length>20000||pack.viewed.length>20000)return 'Слишком большой список произведений.';
    const stats=pack.stats&&JSON.stringify(pack.stats);
    if(stats&&!ReadingStats.validate(stats))return 'В копии повреждена статистика.';
    const nextConfig={...config,categories:[...config.categories]};
    const nextSaved=[...savedTitles],nextHistory=[...library],nextViewed=[...viewed];
    const savedNames=new Set(nextSaved.flatMap(row=>titles(row).map(normalizeTitle)));
    for(const row of pack.saved.filter(ticketTitle)){
      const keys=titles(row).map(normalizeTitle);
      if(!keys.some(key=>savedNames.has(key))){nextSaved.push(row);keys.forEach(key=>savedNames.add(key));}
      if(textField(row.shelf,35)&&row.shelf&&!standard.includes(row.shelf)&&!nextConfig.categories.includes(row.shelf))nextConfig.categories.push(row.shelf);
    }
    const positionByKey=new Map(nextHistory.map((local,index)=>[local.key,index]));
    for(const row of pack.history.filter(row=>row&&textField(row.key)&&validSnap(row.snap)&&Array.isArray(row.chapters))){
      const i=positionByKey.get(row.key);
      const clean={key:row.key,snap:row.snap,time:Number(row.time)||0,chapters:row.chapters.filter(c=>textField(c,2000))};
      if(i===undefined){positionByKey.set(row.key,nextHistory.length);nextHistory.push(clean);}
      else{
        const previous=nextHistory[i],keep=previous.time>=clean.time?previous:clean;
        nextHistory[i]={...keep,chapters:[...new Set([...previous.chapters,...clean.chapters])]};
      }
    }
    const viewedKeys=new Set(nextViewed.map(row=>row.key));
    for(const row of pack.viewed.filter(ticketTitle))if(textField(row.key)&&!viewedKeys.has(row.key)){
      viewedKeys.add(row.key);nextViewed.push(row);
    }
    const nextMark=mark|| (validSnap(pack.mark)?pack.mark:null);
    const entries=[];
    for(const key of persistentKeys){
      const imported=pack.settings?.[key];
      if(!safeSetting(key,imported))continue;
      if(key!==configKey){
        const local=localStorage.getItem(key);
        if(local===null)entries.push([key,imported]);
        else if(key==='mangaReaderSettingsV1'){
          const prefs=JSON.parse(local), incoming=JSON.parse(imported);
          const routes=new Map(Object.entries(prefs.bookmarks||{}));
          for(const [route,pages] of Object.entries(incoming.bookmarks||{})){
            if(!Array.isArray(pages))continue;
            const here=routes.get(route);
            const joined=[...(Array.isArray(here)?here:[]),...pages.filter(n=>Number.isSafeInteger(n)&&n>0)];
            if(joined.length)routes.set(route,[...new Set(joined)].sort((a,b)=>a-b));
          }
          entries.push([key,JSON.stringify({...prefs,bookmarks:Object.fromEntries(routes)})]);
        }
        continue;
      }
      const old=JSON.parse(imported);
      const initialized=localStorage.getItem(configKey)!==null;
      if(!initialized&&Array.isArray(old.watchedTitles))nextConfig.watchedTitles=old.watchedTitles.filter(name=>textField(name,500));
      if(!initialized)for(const field of ['sort','mode','wifi','autoDelete','notify','notifyOnly','watchHours','watchWifi']){
        if(typeof old[field]===typeof base[field])nextConfig[field]=old[field];
      }
      nextConfig.categories=[...new Set([...nextConfig.categories,...old.categories.filter(n=>textField(n,35))])];
    }
    entries.push([configKey,JSON.stringify(nextConfig)],['savedTitles',JSON.stringify(nextSaved)],
      ['readingHistory',JSON.stringify(nextHistory)],['viewedTitles',JSON.stringify(nextViewed)]);
    if(!mark&&nextMark)entries.push(['bookmark',JSON.stringify(nextMark)]);
    try{writeImport(entries,stats);}catch(error){
      if(error.message==='stats')return 'Не удалось сохранить статистику. Освободите место и повторите импорт копии.';
      return 'Недостаточно места для импорта. Текущая библиотека сохранена.';}
    savedTitles=nextSaved;library=nextHistory;viewed=nextViewed;mark=nextMark;config=nextConfig;

    window.ReaderPlus?.reloadBookmarks();
    flushBackup();window.personalChanged?.();
    if(screen==='saved')renderSaved();
    return 'Данные объединены. Импортированные настройки применятся после перезапуска.';
  }
  function backupDialog(){
    openInfo('Резервная копия',box=>{
      const note=text('p','Локальная копия создаётся автоматически. Для переустановки сохраните файл JSON вне приложения.','note');
      note.id='libraryBackupNote';
      if(backupFailed)note.textContent='Не удалось обновить автоматическую копию. Доступен экспорт JSON.';
      box.append(note,action('Экспорт библиотеки',()=>{
        const data=seal(snapshot());
        if(window.App?.exportLibrary)App.exportLibrary(data);
        else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));a.download='MangaShelf-library.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);}
      },'suitePrimary'),action('Импорт библиотеки',()=>{
        if(window.App?.importLibrary)App.importLibrary();
        else{const input=document.createElement('input');input.type='file';input.accept='application/json,.json';input.onchange=async()=>{if(input.files[0])note.textContent=recover(await input.files[0].text());};input.click();}
      },'suiteButton'),action('Объединить с локальной копией',()=>{
        const raw=window.App?.readLibraryBackup?.();
        note.textContent=raw?recover(raw):'Локальной копии ещё нет.';
      },'suiteButton'));
      if(window.App?.readPreviousLibraryBackup)box.append(action('Объединить с предыдущей копией',()=>{
        const raw=App.readPreviousLibraryBackup();
        note.textContent=raw?recover(raw):'Предыдущей копии пока нет.';
      },'suiteButton'));
    });
  }
  window.libraryImportPart=part=>{libraryTransfer+=part;};
  window.libraryImportFinish=error=>{
    const result=error||recover(libraryTransfer);libraryTransfer='';
    if($('libraryBackupNote'))$('libraryBackupNote').textContent=result;
  };
  window.libraryExportFinish=error=>{if($('libraryBackupNote'))$('libraryBackupNote').textContent=error||'Копия сохранена.';};
  let nativeWatches=new Map(),watchSignature='';
  function syncWatches(){
    if(!window.App?.chapterWatches||!window.SourceManager)return;
    const known=new Map();
    if(config.notify&&SourceManager.language()==='ru'&&SourceManager.enabled().some(s=>s.name==='MangaDex')){
      const followed=new Set(config.watchedTitles);
      const catalog=window.GitHubCatalog?.current()?.doc;
      const verified=new Map();
      for(const row of catalog?.manga||[])if(row.mangaDexId)verified.set(normalizeTitle(row.title),row);
      for(const item of savedTitles){
        if(known.size>=500)break;
        const key=normalizeTitle(item.title);
        if(['Дроп','Прочитано'].includes(item.shelf)||config.notifyOnly&&!followed.has(key))continue;
        const meta=verified.get(key);
        const id=item.mangaDexId||(meta&&SourceManager.sameWork(item,meta)?meta.mangaDexId:null);
        if(id&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))known.set(id,{id,title:item.title});
      }
    }
    const raw=JSON.stringify([...known.values()]),signature=JSON.stringify([raw,config.watchHours,config.watchWifi]);
    nativeWatches=known;
    if(signature===watchSignature)return;
    App.chapterWatches(raw,Number(config.watchHours)||12,!!config.watchWifi);
    watchSignature=signature;
  }
  async function openWatched(id,chapterId){
    syncWatches();
    const item=nativeWatches.get(id);
    if(!item)return;
    const source=OpenCatalogs.mangaDex,t={...item,mangaDexId:id,editionLanguage:'ru'};
    const token=session;
    try{
      const editions=await source.editions(t,'ru');
      if(session!==token)return;
      const rows=editions.find(e=>e.language==='ru'&&e.rows.some(r=>r.id===chapterId))?.rows;
      if(!rows)throw Error('Глава больше не указана в русском оглавлении.');
      await openTitle(source,t,rows);
      if(selected?.t===t)start(rows.findIndex(r=>r.id===chapterId));
    }catch{if(session===token)openInfo('Новая глава',box=>box.append(text('p','Главу пока не удалось открыть.'),action('Повторить',()=>{box.closest('dialog').close();void openWatched(id,chapterId);},'suiteButton')));}
  }
  function notificationOptions(){
    openInfo('Уведомления о выпусках',box=>{
      box.append(toggle('Уведомлять о новых главах','notify',enabled=>{if(enabled)window.App?.notifyPermission?.();}),
        toggle('Только выбранные тайтлы','notifyOnly'),
        select('Интервал фоновой проверки','watchHours',[[2,'2 часа'],[6,'6 часов'],[12,'12 часов'],[24,'Сутки']]),
        toggle('Фоновая проверка только по безлимитному Wi-Fi','watchWifi'),
        text('p','В фоне проверяются русские главы MangaDex для опознанных произведений. Android может отложить проверку. Остальные источники проверяются в приложении.','note'));
      const filter=document.createElement('input');filter.type='search';filter.placeholder='Название с полки';
      filter.setAttribute('aria-label','Найти тайтл для уведомлений');
      const list=text('div');
      function draw(){
        const query=normalizeTitle(filter.value);
        list.replaceChildren();
        const matches=savedTitles.filter(item=>titles(item).some(name=>normalizeTitle(name).includes(query)));
        for(const item of matches.slice(0,60)){
          const key=normalizeTitle(item.title),label=text('label','','readerOption');
          const input=document.createElement('input');input.type='checkbox';input.checked=config.watchedTitles.includes(key);
          input.onchange=()=>{
            config.watchedTitles=config.watchedTitles.filter(name=>name!==key);
            if(input.checked)config.watchedTitles.push(key);
            update();
          };
          label.append(text('span',item.title),input);list.append(label);
        }
        if(!matches.length)list.append(text('p','На полке нет подходящих произведений.','note'));
        else if(matches.length>60)list.append(text('p','Уточните название, чтобы найти остальные.','note'));
      }
      filter.oninput=draw;box.append(filter,list);draw();

    });
  }
  function updates(){
    const groups=new Map();
    for(const row of updateFeed){
      if(!row?.key||!row.date||!row.title)continue;
      const key=row.key+'|'+new Date(row.date).toLocaleDateString('ru-RU');
      if(!groups.has(key))groups.set(key,{title:row.title,cover:row.cover,chapters:[]});
      groups.get(key).chapters.push(row);
    }
    return [...groups.values()];
  }
  async function newChapters(force,note){
    if(checking||!navigator.onLine||document.hidden){if(note)note.textContent='Проверка сейчас недоступна.';return;}
    const titles=savedTitles.filter(t=>!(t.shelf==='Дроп'||t.shelf==='Прочитано'));
    if(!titles.length){if(note)note.textContent='Добавьте произведения на полку.';return;}
    checking=true;lastCheck=Date.now();if(note)note.textContent='Проверяем новые главы…';
    const messages=[],notify=[];
    const count=Math.min(force?12:4,titles.length);
    try{
      for(let i=0;i<count;i++){
        if(document.hidden)break;
        const item=titles[(watchOffset+i)%titles.length],key=normalizeTitle(item.title);
        const rows=await SourceManager.recent(item).catch(()=>[]);
        const numbered=rows.filter(c=>Number.isFinite(Number(c.n))&&Number(c.n)>0);
        if(!numbered.length)continue;
        const top=Math.max(...numbered.map(c=>Number(c.n))),prior=watched[key];
        if(Number.isFinite(prior)&&top>prior){
          let added=0,otherSource=false;
          for(const row of numbered.filter(c=>Number(c.n)>prior)){
            const id=key+'|'+(row.v||'')+'|'+row.n;
            if(updateFeed.some(entry=>entry.uid===id||(entry.uid===key+'|'+row.n&&String(entry.v||'')===String(row.v||''))))continue;
            const via=row.variants?.[0];if(!via)continue;
            const date=Date.parse(via.row.updated||'')||Date.now();
            updateFeed.push({uid:id,key,s:via.s.name,id:via.t.id,c:via.row.url||via.row.id,n:row.n,v:row.v,
              date,title:item.title,names:item.names,cover:item.cover,seriesKey:key,label:row.label,web:!!via.row.url||!!via.s.siteReader});
            if(!row.variants.some(v=>v.s.name==='MangaDex'))otherSource=true;
            added++;
          }
          if(added){
            const name=item.title+' · '+added+' нов.';
            messages.push(name);
            if((!config.notifyOnly||config.watchedTitles.includes(key))&&(otherSource||![...nativeWatches.values()].some(w=>normalizeTitle(w.title)===key)))notify.push(name);
          }
        }
        watched[key]=Math.max(prior||0,top);
      }
      watchOffset=(watchOffset+count)%titles.length;
      updateFeed=updateFeed.sort((a,b)=>b.date-a.date).slice(0,80);
      localStorage.setItem('mangaUpdatesFeedV2',JSON.stringify(updateFeed));
      localStorage.setItem('mangaUpdatesV1',JSON.stringify(watched));scheduleBackup();
      if(notify.length&&config.notify)window.App?.notifyChapters?.(notify.join(' · ').slice(0,200));
      if(note)note.textContent=messages.length?messages.join(' · '):'Среди проверенных произведений новых глав пока нет.';
      window.Experience?.refreshUpdates();
    }finally{checking=false;}
  }
  function yearData(year){
    const records=Object.values(ReadingStats.snapshot().records).filter(r=>r.date?.startsWith(String(year)+'-'));
    const {days}=ReadingStats.dateStats(),active=[...days.keys()].filter(d=>d.startsWith(String(year)+'-')).sort();
    const counts=new Map(),months=new Map(),genres=new Map();
    for(const entry of records){
      counts.set(entry.title,(counts.get(entry.title)||0)+1);
      const month=entry.date.slice(0,7);months.set(month,(months.get(month)||0)+1);
      const id=Catalog.aliases.get(normalizeTitle(entry.title)),doc=Catalog.series.get(id);
      for(const genre of doc?.genres||[])genres.set(genre.name,(genres.get(genre.name)||0)+1);
    }
    const peak=[...months].sort((a,b)=>b[1]-a[1])[0];
    const duration=active.reduce((a,date)=>a+days.get(date).seconds,0);
    const streak=ReadingStats.seriesDays(active,new Date(year,11,31,12));
    return {
      total:records.length,time:Math.floor(duration/3600)+' ч '+Math.floor(duration/60)%60+' мин',
      streak:streak.longest,month:peak?new Date(peak[0]+'-15T12:00:00').toLocaleDateString('ru-RU',{month:'long'}):'—',
      genres:[...genres].sort((a,b)=>b[1]-a[1]).slice(0,3).map(row=>row[0]),
      titles:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,3).map(row=>row[0])
    };
  }
  function shareYear(year,data){
    const canvas=document.createElement('canvas');canvas.width=960;canvas.height=1200;
    const c=canvas.getContext('2d');
    const bg=c.createLinearGradient(0,0,960,1200);bg.addColorStop(0,'#111a18');bg.addColorStop(1,'#153f31');
    c.fillStyle=bg;c.fillRect(0,0,960,1200);
    c.fillStyle='#b9e8bc';c.font='bold 34px sans-serif';c.fillText('МАНГАПОЛКА    /    '+year,70,100);
    c.fillStyle='#f6faf3';c.font='bold 66px sans-serif';c.fillText('Мой год в манге',70,203,820);
    const metrics=[['Главы',String(data.total)],['Время чтения',data.time],['Самый активный месяц',data.month],['Серия чтения',data.streak+' дн.']];
    for(const [i,[name,value]] of metrics.entries()){
      const x=70+(i%2)*420,y=255+Math.floor(i/2)*177;
      c.fillStyle='#214637';c.fillRect(x,y,400,156);
      c.fillStyle='#c2dfce';c.font='27px sans-serif';c.fillText(name,x+21,y+44,362);
      c.fillStyle='#fff';c.font='bold 48px sans-serif';c.fillText(value,x+21,y+111,359);
    }
    c.fillStyle='#a6d9aa';c.font='bold 31px sans-serif';c.fillText('ЛЮБИМЫЕ ЖАНРЫ',70,687);
    c.fillStyle='#fff';c.font='30px sans-serif';c.fillText(data.genres.join(' · ')||'Жанры ещё не определены',70,741,810);
    c.fillStyle='#a6d9aa';c.font='bold 31px sans-serif';c.fillText('ТОП ПРОИЗВЕДЕНИЙ',70,840);
    c.fillStyle='#fff';c.font='31px sans-serif';
    for(const [i,name] of data.titles.entries())c.fillText((i+1)+'. '+name,70,892+i*55,810);
    const png=canvas.toDataURL('image/png');
    if(window.App?.shareYear)App.shareYear(png);
    else{const a=document.createElement('a');a.href=png;a.download='MangaShelf-'+year+'.png';a.click();}
  }
  function renderYear(){
    const body=$('yearBody'),year=new Date().getFullYear(),data=yearData(year);
    body.replaceChildren(text('p',String(year),'note'));
    const metrics=text('div','','statMetrics');
    for(const [name,value] of [['Главы',data.total],['Время',data.time],['Самый активный месяц',data.month],['Лучшая серия',data.streak+' дн.']]){
      const cell=text('div','','suiteCard');cell.append(text('strong',value),text('span',name));metrics.append(cell);
    }
    body.append(metrics);
    if(data.titles.length)body.append(text('h2','Любимые тайтлы'),text('p',data.titles.join(' · ')));
    if(data.genres.length)body.append(text('h2','Любимые жанры'),text('p',data.genres.join(' · ')));
    if(!data.total)body.append(text('p','Главы появятся в итогах после завершения чтения.','note'));
    body.append(action('Поделиться карточкой',()=>shareYear(year,yearData(year)),'suitePrimary'));
  }
  $('yearToggle').onclick=()=>{show('year');renderYear();};
  if(config.notify)setTimeout(()=>{if(screen==='home')void newChapters(false);},8000);
  setInterval(()=>{if(config.notify&&(screen==='home'||screen==='saved')&&Date.now()-lastCheck>45*60000)void newChapters(false);},15*60000);
  scheduleBackup();
  return {syncWatches,openWatched,categories,categoryLabel:label=>labels[label]||label,visible,offline,localList,localOpen,finished,screenChanged,scheduleBackup,flushBackup,recover,yearData,updates,backupDialog,notificationOptions,newChapters};
})();
window.LibraryPlus=LibraryPlus;
