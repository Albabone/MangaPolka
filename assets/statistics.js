'use strict';

const ReadingStats=(()=>{
  const storageKey='mangaReadingStatsV1', idleLimit=45000;
  const empty=()=>({version:1,records:{},time:{},ratings:{},statuses:{},legacyImported:false});
  let data=empty();
  try{
    const old=JSON.parse(window.App?.readReadingStats?.()||localStorage.getItem(storageKey)||'null');
    if(old?.version===1)data=old;
  }catch{}
  data.statuses??={};
  let device=localStorage.getItem('mangaStatsDevice');
  if(!device){
    device=globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
    localStorage.setItem('mangaStatsDevice',device);
  }
  let dirty=false,lastFlush=0;
  function persist(){
    if(!dirty)return true;
    try{
      const payload=JSON.stringify(data);
      if(window.App?.writeReadingStats){
        if(!App.writeReadingStats(payload))throw Error('Storage write failed');
      }else localStorage.setItem(storageKey,payload);
      dirty=false;lastFlush=Date.now();window.LibraryPlus?.scheduleBackup();return true;
    }
    catch{if(screen==='stats')$('statsMessage').textContent='Хранилище заполнено. Экспортируйте статистику.';return false;}
  }
  const stamp=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  const today=()=>stamp(new Date());
  const shift=(date,n)=>{const copy=new Date(date);copy.setDate(copy.getDate()+n);return copy;};
  const dayDate=value=>new Date(value+'T12:00:00');
  const titleKey=title=>normalizeTitle(knownTitle(title)?.title||title);
  const numberKey=value=>String(value??'').trim().replace(',','.');
  function chapterKey(c){
    return numberKey(c.v)+'|'+(numberKey(c.n)||c.id);
  }
  function entryKey(t,c,source){
    const row=resolveSeriesKey(t);
    if(c.variants&&c.n)return row+'\u001f'+chapterKey(c);
    const adapter=typeof sources!=='undefined'?sources.find(s=>s.name===source):null;
    const part=adapter&&window.SourceManager?.identity(t,c,adapter)||chapterKey(c);
    return row+'\u001f'+(numberKey(c.n)?part:source+':'+part);
  }
  // Scope the index to one pass. A later import or chapter can change aliases.
  function seriesResolver(){
    const aliases=new Map();
    for(const entry of library){
      const names=entry.snap?titles(entry.snap).map(titleKey):[];
      for(const name of [entry.key,...names])if(!aliases.has(name))aliases.set(name,{key:entry.key,index:aliases.size});
    }
    return t=>{
      if(t.workKey)return t.workKey;
      const keys=titles(t).map(titleKey);
      let best;
      for(const name of keys){
        const hit=aliases.get(name);
        if(hit&&(!best||hit.index<best.index))best=hit;
      }
      return best?.key||titleKey(t.title);
    };
  }
  function resolveSeriesKey(t){
    if(t.workKey)return t.workKey;
    const keys=titles(t).map(titleKey);
    for(const entry of library){
      const aliases=entry.snap?titles(entry.snap).map(titleKey):[];
      if(keys.includes(entry.key)||aliases.some(alias=>keys.includes(alias)))return entry.key;
    }
    return titleKey(t.title);
  }
  for(const entry of data.legacyImported?[]:library){
    if(!entry.key||!entry.snap?.title||!Array.isArray(entry.chapters))continue;
    for(const chapter of entry.chapters){
      if(typeof chapter!=='string')continue;
      const sep=chapter.indexOf('|');
      if(sep<0)continue;
      const v=chapter.slice(0,sep),n=chapter.slice(sep+1);
      if(v==='volume')continue;
      const legacyKey=/^\d+(?:[.,]\d+)?$/.test(n)?numberKey(v)+'|'+numberKey(n):(entry.snap.s+':'+numberKey(v)+'|'+n);
      const id=entry.key+'\u001f'+legacyKey;
      data.records[id]={title:entry.snap.title,key:entry.key,date:null,method:'legacy',repeats:{}};
    }
  }
  if(!data.legacyImported){data.legacyImported=true;dirty=true;persist();}
  function markDone(t,c,source,method,canRepeat=false){
    const id=entryKey(t,c,source),row=data.records[id];
    if(row?.method==='legacy'){
      row.date=today();row.method=method;row.at=Date.now();
    }else if(!row){
      data.records[id]={title:t.title,key:resolveSeriesKey(t),date:today(),method,at:Date.now(),repeats:{}};
    }else if(method==='auto'&&canRepeat){
      row.repeats[device]=(row.repeats[device]||0)+1;
      row.method='auto';
    }else return false;
    dirty=true;persist();window.personalChanged?.();return true;
  }
  function isRead(t,c,source){
    const row=data.records[entryKey(t,c,source)];
    return !!row&&row.method!=='legacy';
  }
  function manual(t,c,source){
    if(data.records[entryKey(t,c,source)]?.method==='manual'){
      delete data.records[entryKey(t,c,source)];
      dirty=true;persist();window.personalChanged?.();
    }else markDone(t,c,source,'manual');
  }
  function decorate(){
    if(!selected)return;
    for(const button of $('chapters').querySelectorAll('[data-chapter-index]')){
      if(button.parentElement.classList.contains('chapterEntry'))continue;
      const index=Number(button.dataset.chapterIndex),row=selected.rows[index];
      if(!row||row.volumeOnly)continue;
      const {t,s}=selected;
      const wrap=text('div','','chapterEntry');
      if(button.classList.contains('windowItem')){wrap.style.height=button.style.height;button.style.height='';}
      const toggle=action('',()=>{
        manual(t,row,s.name);refresh();
      },'manualChapter');
      function refresh(){
        const record=data.records[entryKey(t,row,s.name)];
        toggle.setAttribute('aria-pressed',String(!!record&&record.method!=='legacy'));
        toggle.setAttribute('aria-label',(record?.method==='manual'?'Снять отметку: ':record?.method==='auto'?'Прочитано: ':'Отметить прочитанной: ')+row.label);
        toggle.title=toggle.getAttribute('aria-label');
        toggle.textContent=record&&record.method!=='legacy'?'✓':'+';
        toggle.disabled=record?.method==='auto';
      }
      refresh();button.before(wrap);wrap.append(button);
      if(row.variants?.length>1){
        const translations=action('⇄',()=>UnifiedChapters.choose(row),'chapterTranslations');
        translations.setAttribute('aria-label','Переводы · '+row.label);
        translations.title=translations.getAttribute('aria-label');
        wrap.classList.add('chapterWithTranslations');wrap.append(translations);
      }
      wrap.append(toggle);
    }
  }
  let timeSample=0,lastInput=0,lastMovement=0,lastSession=-1,external=false;
  let progress=new Map();
  function activeTime(now=Date.now()){
    if(!timeSample){timeSample=now;return;}
    const end=Math.min(now,lastInput+idleLimit),delta=Math.min(5,Math.floor((end-timeSample)/1000));
    if(delta>0){
      const date=today();
      const bucket=data.time[date]||(data.time[date]={});
      bucket[device]=(bucket[device]||0)+delta;dirty=true;
    }
    timeSample=now;
  }
  function canTrack(){
    return !external&&screen==='reader'&&!document.hidden&&!!$('strip').querySelector('.page.loaded');
  }
  function changed(id){
    if(timeSample){activeTime();timeSample=0;persist();}
    if(id==='reader'){lastInput=Date.now();lastMovement=0;lastSession=session;progress=new Map();}
  }
  window.statsExternal=opened=>{
    if(opened&&timeSample){activeTime();timeSample=0;persist();}
    external=opened;
    if(!opened){lastInput=Date.now();lastMovement=0;}
  };
  for(const event of ['pointerdown','pointermove','touchmove','wheel','keydown']){
    $('reader').addEventListener(event,e=>{if(e.isTrusted&&!document.hidden){lastInput=Date.now();if(['touchmove','wheel','keydown'].includes(event))lastMovement=lastInput;}},{passive:true,capture:true});
  }
  setInterval(()=>{
    if(canTrack()){
      activeTime();if(Date.now()-lastFlush>=30000)persist();
    }else if(timeSample){timeSample=0;persist();}
  },5000);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&timeSample){activeTime();timeSample=0;persist();}
    if(!document.hidden){lastInput=Date.now();timeSample=0;}
  });
  function observe(owner,c,node){
    if(external||document.hidden||!node.classList.contains('loaded'))return;
    if(c.volumeOnly){
      window.LinkImport?.observeVolume(owner.t,c,node,!!lastMovement&&Date.now()-lastInput<idleLimit);
      return;
    }
    if(lastSession!==session){lastSession=session;progress=new Map();}
    const total=Number(node.dataset.total);
    if(!total)return;
    const rect=node.getBoundingClientRect();
    if(!rect.height)return;
    const bottom=$('chapterBar').hidden||$('reader').classList.contains('immersive')
      ?innerHeight:$('chapterBar').getBoundingClientRect().top||innerHeight;
    const horizontal=window.ReaderPlus?.horizontal();
    const latest=horizontal?node:Array.from($('strip').querySelectorAll('.page.loaded[data-i="'+node.dataset.i+'"]')).reverse()
      .find(page=>page.getBoundingClientRect().top<bottom&&page.getBoundingClientRect().bottom>0)||node;
    const box=latest.getBoundingClientRect();
    if(!box.height)return;
    const part=horizontal?1:Math.max(0,Math.min(1,(bottom-box.top)/box.height));
    const movement=window.ReaderPlus?.position()??scrollY;
    const value=(Number(latest.dataset.page)+part)/total;
    const key=entryKey(owner.t,c,owner.s.name);
    const old=progress.get(key);
    if(!old){progress.set(key,{value,y:movement,done:false});return;}
    if(old.done||old.value>=.9||!lastMovement||value<.9||Math.abs(movement-old.y)<Math.min(40,box.height*.15)||Date.now()-lastInput>idleLimit)return;
    old.done=true;
    markDone(owner.t,c,owner.s.name,'auto',old.value<=.35);
    window.LibraryPlus?.finished(owner.t,c);
  }
  function rate(t,value){
    const key=resolveSeriesKey(t);
    if(value)data.ratings[key]={value,title:t.title,at:Date.now()};
    else delete data.ratings[key];
    dirty=true;persist();window.personalChanged?.();
  }
  function rating(t){return data.ratings[resolveSeriesKey(t)]?.value||0;}
  function entriesByTitle(){
    const grouped=new Map();
    for(const row of Object.values(data.records)){
      if(!grouped.has(row.key))grouped.set(row.key,{key:row.key,title:row.title,count:0,verified:0,last:'',at:0});
      const item=grouped.get(row.key);item.count++;item.verified+=Number(row.method!=='legacy');
      item.last=row.date>item.last?row.date:item.last;item.at=Math.max(item.at,row.at||(row.date?+dayDate(row.date):0));
    }
    return grouped;
  }
  function dateStats(){
    const days=new Map();
    const bucket=date=>{if(!days.has(date))days.set(date,{chapters:0,seconds:0});return days.get(date);};
    let repeats=0,legacy=0;
    for(const row of Object.values(data.records)){
      if(row.date)bucket(row.date).chapters++;else legacy++;
      repeats+=Object.values(row.repeats).reduce((a,b)=>a+b,0);
    }
    for(const [date,values] of Object.entries(data.time))bucket(date).seconds=Object.values(values).reduce((a,b)=>a+b,0);
    return {days,repeats,legacy};
  }
  function seriesDays(dates,date){
    const set=new Set(dates);
    let cursor=set.has(stamp(date))?date:shift(date,-1),current=0,longest=0,count=0,previous='';
    while(set.has(stamp(cursor))){current++;cursor=shift(cursor,-1);}
    for(const day of dates){
      count=previous&&stamp(shift(dayDate(previous),1))===day?count+1:1;
      longest=Math.max(count,longest);previous=day;
    }
    return {current,longest};
  }
  function pendingStats(){
    const known=entriesByTitle();
    const statuses=allStatuses();
    const keysFor=label=>Object.entries(statuses).filter(([,row])=>row.shelf===label).map(([key])=>key);
    const completed=new Set(keysFor('Прочитано'));
    const dropped=new Set(keysFor('Дроп'));
    const reading=new Set([...library.map(e=>e.key),...known.keys(),...keysFor('Читаю')]);
    for(const [key,item] of known){
      const id=Catalog.aliases.get(key)||Catalog.aliases.get(titleKey(item.title));
      const meta=Catalog.series.get(id);
      if(meta?.status==='released'&&meta.chapters&&item.verified>=meta.chapters&&!dropped.has(key))completed.add(key);
    }
    return {completed:completed.size,reading:[...reading].filter(k=>!completed.has(k)&&!dropped.has(k)).length};
  }
  function duration(seconds){
    const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
    return hours?hours+' ч '+minutes%60+' мин':minutes?minutes+' мин':seconds+' с';
  }
  function metrics(box,rows){
    const grid=text('div','','statMetrics');
    for(const [label,value] of rows){
      const cell=text('div','','suiteCard');
      cell.append(text('strong',value),text('span',label));grid.append(cell);
    }
    box.append(grid);
  }
  function calendar(box,days,date){
    const wrap=text('div','','activityScroll activityCalendar');
    const grids=[27,26].map(weeks=>{
      const grid=text('div','','activityGrid');grid.style.setProperty('--weeks',String(weeks));wrap.append(grid);return grid;
    });
    const monday=shift(date,-(date.getDay()+6)%7);
    for(let i=0;i<371;i++){
      const d=shift(monday,i-364);
      const value=days.get(stamp(d)),n=value?.chapters||0;
      const label=d.toLocaleDateString('ru-RU')+' · '+n+' гл.'+(value?.seconds?' · '+duration(value.seconds):'');
      const cell=text('span','','activityCell');
      cell.title=label;cell.dataset.level=d>date?'future':n?String(Math.min(4,Math.ceil(n/3))):value?.seconds?'1':'0';
      grids[i<189?0:1].append(cell);
    }
    wrap.setAttribute('aria-label','Календарь активности за год');
    box.append(text('h2','Календарь активности'),wrap);
  }
  function graph(box,days,date){
    const tools=text('div','','graphTools'),plot=text('div','','activityBars');
    function draw(mode){
      const buckets=[];
      for(let i=11;i>=0;i--){
        const start=mode==='month'?new Date(date.getFullYear(),date.getMonth()-i,1,12):
          shift(date,mode==='week'?-(date.getDay()+6)%7-i*7:-i);
        const end=mode==='month'?new Date(start.getFullYear(),start.getMonth()+1,1,12):shift(start,mode==='week'?7:1);
        let count=0;
        for(const [name,value] of days)if(name>=stamp(start)&&name<stamp(end))count+=value.chapters;
        buckets.push({count,label:start.toLocaleDateString('ru-RU',mode==='month'?{month:'short'}:{day:'numeric',month:'numeric'})});
      }
      const top=Math.max(1,...buckets.map(x=>x.count));
      plot.replaceChildren();
      for(const row of buckets){
        const column=text('div','','activityBar');
        const fill=text('i','');fill.style.height=(100*row.count/top)+'%';
        column.title=row.label+' · '+row.count+' гл.';column.setAttribute('aria-label',column.title);
        column.append(fill,text('small',row.label));plot.append(column);
      }
      plot.setAttribute('aria-label','Главы за 12 периодов: '+buckets.map(row=>row.label+' — '+row.count).join(', '));
      for(const button of tools.children)button.setAttribute('aria-pressed',String(button.dataset.period===mode));
    }
    for(const [mode,label] of [['day','Дни'],['week','Недели'],['month','Месяцы']]){
      const button=action(label,()=>draw(mode),'suiteButton');button.dataset.period=mode;tools.append(button);
    }
    box.append(text('h2','Динамика чтения'),tools,plot);draw('day');
  }
  function achievements(total){
    const badges=text('div','','badgeList');
    for(const [count,label] of [[10,'Первые шаги'],[100,'Любитель манги'],[500,'Опытный читатель'],[1000,'Мангафанат'],[5000,'Легендарный читатель'],[10000,'Главный читатель']]){
      const badge=text('div','','suiteCard');
      badge.dataset.earned=String(total>=count);
      const progress=document.createElement('progress');progress.max=count;progress.value=Math.min(total,count);
      progress.setAttribute('aria-label',label+' · '+Math.min(total,count)+' из '+count);
      badge.append(text('strong',(total>=count?'✓ ':'')+label),progress,
        text('span',Math.min(total,count).toLocaleString('ru-RU')+' / '+count.toLocaleString('ru-RU')+' глав'));badges.append(badge);
    }
    return badges;
  }
  function render(){
    const box=$('statsBody'),total=Object.keys(data.records).length;
    const date=new Date(),dateKey=stamp(date),{days,repeats,legacy}=dateStats();
    const monday=stamp(shift(date,-(date.getDay()+6)%7));
    const dates=[...days.keys()].sort(),streak=seriesDays(dates,date);
    const volumes=window.LinkImport?.volumeStats();
    const past=(from,to=dateKey)=>[...days].filter(([key])=>key>=from&&key<=to).reduce((sum,[,row])=>sum+row.chapters,0);
    const time=[...days.values()].reduce((sum,row)=>sum+row.seconds,0);
    const span=dates.length?Math.max(1,Math.round((dayDate(dateKey)-dayDate(dates[0]))/86400000)+1):1;
    const counters=pendingStats();
    box.replaceChildren();
    metrics(box,[['Уникальные главы',total],['Повторные чтения',repeats],['Время чтения',duration(time)],
      ['Завершено',counters.completed],['В процессе',counters.reading],['Глав в день',((total-legacy)/span).toLocaleString('ru-RU',{maximumFractionDigits:1})],
      ['Сегодня',past(dateKey)],['Эта неделя',past(monday)],['Этот месяц',past(dateKey.slice(0,7)+'-01')],['Этот год',past(dateKey.slice(0,4)+'-01-01')],
      ['Текущая серия · дней',streak.current],['Рекорд · дней',streak.longest]]);
    if(volumes?.pages)box.append(text('p','Импортированные тома: '+volumes.done+' · Страниц прочитано: '+volumes.pages,'note'));
    if(legacy)box.append(text('p',legacy+' гл. из прежней истории. Для них нет точных дат и подтверждения 90%; они входят только в общий счётчик.','note'));
    const taste=window.tasteSummary?.();
    if(taste?.genres.length||taste?.authors.length){
      box.append(text('h2','Любимые жанры и авторы'));
      if(taste.genres.length)box.append(text('p',taste.genres.join(' · ')));
      if(taste.authors.length)box.append(text('p',taste.authors.join(' · ')));
    }
    const goals=document.createElement('details');
    goals.append(text('summary','Мои цели чтения'));
    let targets={};
    try{targets=JSON.parse(localStorage.getItem('mangaReadingGoalsV1'))||{};}catch{}
    for(const [key,label,done] of [['day','День',past(dateKey)],['week','Неделя',past(monday)],['month','Месяц',past(dateKey.slice(0,7)+'-01')]]){
      const row=text('label','','readerOption'),input=document.createElement('input'),note=text('small','','note');
      input.type='number';input.inputMode='numeric';input.min=0;input.max=10000;
      input.value=targets[key]||'';input.placeholder='Без цели';input.setAttribute('aria-label','Цель · '+label);
      const draw=()=>{note.textContent=targets[key]?done+' / '+targets[key]+' гл.':'';};
      input.onchange=()=>{
        if(!input.checkValidity()){input.reportValidity();return;}
        targets[key]=Number(input.value);localStorage.setItem('mangaReadingGoalsV1',JSON.stringify(targets));
        window.LibraryPlus?.scheduleBackup();draw();
      };
      draw();row.append(text('span',label),input,note);goals.append(row);
    }
    box.append(goals);calendar(box,days,date);graph(box,days,date);
    box.append(text('h2','Достижения'),achievements(total));
    const transfer=text('div','','graphTools');
    transfer.append(action('Экспорт JSON',exportFile,'suiteButton'),action('Импорт JSON',importFile,'suiteButton'));
    const status=text('p','','note');status.id='statsMessage';status.setAttribute('role','status');
    box.append(text('h2','Перенос статистики'),transfer,status);
  }
  function profileOverview(box){
    const total=Object.keys(data.records).length;
    const activity=document.createElement('details');
    activity.className='profileActivity';activity.open=true;
    activity.append(text('summary','Активность и достижения'));
    activity.ontoggle=()=>{
      if(!activity.open||activity.childElementCount>1)return;
      calendar(activity,dateStats().days,new Date());
      activity.append(text('h2','Достижения'),achievements(total));
    };
    box.append(activity);
    return pendingStats();
  }
  function allStatuses(resolve=seriesResolver()){
    const statuses={...data.statuses};
    for(const title of savedTitles){
      statuses[resolve(title)]={title:title.title,shelf:title.shelf||'Читаю',at:title.updatedAt||0};
    }
    return statuses;
  }
  function setStatus(t,shelf){
    const key=resolveSeriesKey(t);
    const index=savedIndex(t);
    if(index>=0){
      savedTitles[index].shelf=shelf;savedTitles[index].updatedAt=Date.now();
      localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
    }else data.statuses[key]={title:t.title,shelf,at:Date.now()};
    dirty=true;persist();window.personalChanged?.();
  }
  function exportFile(){
    persist();
    const content=JSON.stringify({...data,statuses:allStatuses()});
    if(window.App?.exportReadingStats){App.exportReadingStats(content);return;}
    const url=URL.createObjectURL(new Blob([content],{type:'application/json'}));
    const link=document.createElement('a');link.download='MangaShelf-statistics.json';link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function importFile(){
    if(window.App?.importReadingStats){App.importReadingStats();return;}
    const input=document.createElement('input');input.type='file';input.accept='application/json,.json';
    input.onchange=async()=>{if(input.files[0])merge(await input.files[0].text());};input.click();
  }
  function countValue(value,max){return Number.isSafeInteger(value)&&value>=0&&value<=max;}
  function validDate(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value<='9999-12-31'&&Number.isFinite(+dayDate(value))&&stamp(dayDate(value))===value;}
  function validMap(value){return value&&typeof value==='object'&&!Array.isArray(value);}
  function safeKey(value){return value.length<=1000&&!['__proto__','constructor','prototype'].includes(value);}
  function inspect(raw){
    if(raw.length>12_000_000)throw Error('Файл статистики слишком большой.');
    let parsed;
    try{parsed=JSON.parse(raw);}catch{throw Error('Не удалось прочитать JSON.');}
    if(parsed?.version!==1||!['records','time','ratings'].every(k=>validMap(parsed[k])))throw Error('Это не файл статистики МангаПолки.');
    const clean=empty();
    for(const [key,row] of Object.entries(parsed.records)){
      if(!safeKey(key)||!row||typeof row.title!=='string'||row.title.length>500||typeof row.key!=='string'
        ||!row.key||row.key.length>500||!validMap(row.repeats)||!['auto','manual','legacy'].includes(row.method)
        ||(row.method==='legacy'?row.date!==null:!validDate(row.date)))throw Error('В файле есть некорректная запись о главе.');
      const repeats={};
      for(const [device,count] of Object.entries(row.repeats))if(safeKey(device)&&countValue(count,100000))repeats[device]=count;
      clean.records[key]={title:row.title,key:row.key,date:row.date,method:row.method,at:countValue(row.at,9e15)?row.at:0,repeats};
    }
    for(const [date,times] of Object.entries(parsed.time)){
      if(!validDate(date)||!validMap(times))throw Error('В файле есть некорректное время чтения.');
      clean.time[date]={};
      for(const [device,seconds] of Object.entries(times))if(safeKey(device)&&countValue(seconds,86400))clean.time[date][device]=seconds;
    }
    for(const [key,rate] of Object.entries(parsed.ratings)){
      if(safeKey(key)&&rate&&countValue(rate.value,10)&&typeof rate.title==='string'&&rate.title.length<=500&&countValue(rate.at,9e15))
        clean.ratings[key]={value:rate.value,title:rate.title,at:rate.at};
    }
    if(validMap(parsed.statuses))for(const [key,row] of Object.entries(parsed.statuses)){
      if(safeKey(key)&&row&&typeof row.shelf==='string'&&row.shelf.length<=35&&typeof row.title==='string'&&row.title.length<=500&&countValue(row.at,9e15))
        clean.statuses[key]={title:row.title,shelf:row.shelf,at:row.at};
    }
    return clean;
  }
  function validate(raw){
    try{inspect(raw);return true;}catch{return false;}
  }
  function merge(raw){
    let cleaned;
    try{cleaned=inspect(raw);}catch(e){if($('statsMessage'))$('statsMessage').textContent=e.message;return false;}
    const previous=data,wasDirty=dirty;
    const candidate=JSON.parse(JSON.stringify(data));
    for(const [key,row] of Object.entries(cleaned.records)){
      const current=candidate.records[key];
      if(!current){candidate.records[key]=row;continue;}
      if(current.date==null||(row.date&&row.date<current.date)){current.date=row.date;current.method=row.method;}
      if(row.method==='auto'&&current.method==='manual')current.method='auto';
      current.at=Math.max(current.at||0,row.at||0);
      for(const [d,n] of Object.entries(row.repeats))current.repeats[d]=Math.max(n,current.repeats[d]||0);
    }
    for(const [day,bucket] of Object.entries(cleaned.time)){
      const current=candidate.time[day]||(candidate.time[day]={});
      for(const [d,n] of Object.entries(bucket))current[d]=Math.max(n,current[d]||0);
    }
    for(const [key,row] of Object.entries(cleaned.ratings))if(row.at>(candidate.ratings[key]?.at||0))candidate.ratings[key]=row;
    for(const [key,row] of Object.entries(cleaned.statuses))if(!candidate.statuses[key]||row.at>candidate.statuses[key].at)candidate.statuses[key]=row;
    data=candidate;
    dirty=true;
    if(!persist()){
      data=previous;dirty=wasDirty;
      if($('statsMessage'))$('statsMessage').textContent='Не удалось сохранить статистику. Освободите место и повторите импорт.';
      return false;
    }
    window.personalChanged?.();
    if(screen==='stats'){render();$('statsMessage').textContent='Статистика объединена с данными на этом устройстве.';}
    return true;
  }
  let importBuffer='';
  window.statsImportPart=part=>{importBuffer+=part;};
  window.statsImportFinish=error=>{
    if(error){if($('statsMessage'))$('statsMessage').textContent=error;}
    else merge(importBuffer);
    importBuffer='';
  };
  window.statsExportFinish=error=>{if($('statsMessage'))$('statsMessage').textContent=error||'Статистика экспортирована.';};
  $('statsToggle').onclick=()=>{show('stats');render();};
  window.ReadingStatsKey=resolveSeriesKey;
  window.decorateChapterRows=decorate;
  window.observeReading=observe;
  return {seriesResolver,changed,render,profileOverview,pendingStats,entriesByTitle,rating,rate,resolveSeriesKey,markDone,isRead,merge,validate,snapshot:()=>({...data,statuses:allStatuses()}),dateStats,seriesDays,stamp,setStatus,statuses:allStatuses,ratings:()=>data.ratings};
})();
