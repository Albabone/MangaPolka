'use strict';

const SearchPlus=(()=>{
  const key='mangaSearchFiltersV1';
  const base={want:[],omit:[],match:'all',order:'relevance',reverse:false,source:'',age:'',days:'',library:'',readable:false,verified:false,adult:false,included:[],excluded:[],year:'',rating:'',status:'',chapters:'',russian:false,language:''};
  let config={...base},last=[],catalogList=[];
  try{config={...base,...JSON.parse(localStorage.getItem(key)||'{}')};}catch{}
  const genresActive=()=>config.included.length>0||config.excluded.length>0;
  const hasFilters=()=>genresActive()||config.want.length||config.omit.length||config.days||config.source||config.readable||!!(config.year||config.rating||config.status||config.chapters||config.russian||config.language);
  const knownDoc=t=>Catalog.series.get(t.catalogId||t.malId)||titles(t).map(s=>Catalog.series.get(Catalog.aliases.get(normalizeTitle(s)))).find(Boolean);
  const dictionary=()=>window.GitHubCatalog?.current()?.doc.tags||bundledTags;
  let lastDictionary,index;
  function tagIds(rows){
    const tags=dictionary();
    if(tags!==lastDictionary){
      index=new Map();
      for(const tag of tags)for(const value of [tag.id,tag.name,...tag.aliases])index.set(DiscoveryIndex.fold(value),tag.id);
      lastDictionary=tags;
    }
    const ids=new Set();
    for(const row of rows){
      const values=[...(row.genres||[]),...(row.sourceGenres||[]),...(row.tags||[]),row.format,row.kind,row.demographic];
      for(const value of values){
        const id=index.get(DiscoveryIndex.fold(typeof value==='string'?value:value?.name));
        if(id)ids.add(id);
      }
    }
    return ids;
  }
  function catalogRows(t){
    const hits=window.GitHubCatalog?.metadata(t.title)||[];
    return hits.length===1&&SourceManager.sameWork(t,hits[0])?hits:[];
  }
  function ageOf(rows){
    if(rows.some(r=>r.ageCatalog||['erotica','pornographic','rx','18+'].includes(r.contentRating)))return 'adult';
    return rows.some(r=>['safe','suggestive'].includes(r.contentRating))?'general':'unknown';
  }
  function latest(work,t){
    return Math.max(0,...[t.lastChapterAt,...(work?.editions||[]).map(e=>e.updated)].map(d=>Date.parse(d)||0));
  }
  function relevance(work,q){
    if(!q)return 0;
    const tokens=q.split(' ');
    const rows=[work.t,...(work.entries||[]).map(e=>e.t)];
    const fields=rows.flatMap(row=>[...(row.authors||[]),...(row.tags||[]),...(row.sourceGenres||[]),...(row.genres||[])]);
    const names=titles(work.t).map(DiscoveryIndex.fold);
    if(work.exact)return 100;
    const direct=Math.max(0,...names.map(n=>DiscoveryIndex.score(q,n)));
    if(direct)return direct;
    if(names.some(n=>tokens.length>1&&tokens.every(w=>n.split(' ').some(part=>part===w||(w.length>=4&&part.startsWith(w)&&part.length-w.length<=2)))))return 60;
    if(fields.some(f=>DiscoveryIndex.score(q,DiscoveryIndex.fold(typeof f==='string'?f:f?.name))))return 45;
    return names.some(n=>tokens.length>1&&tokens.some(w=>n.split(' ').includes(w)))?-1:0;
  }
  function sorted(groups,query=''){
    const q=DiscoveryIndex.fold(query);
    function metric(work){
      const t=work.filterMeta||work.t;
      switch(config.order){
        case 'title':return t.title;
        case 'rating':return Number(t.score||t.rating)||null;
        case 'votes':return Number(t.votes)||null;
        case 'popular':return Number(t.popularityCount)||null;
        case 'year':return Number(t.year)||null;
        case 'new':return Date.parse(t.aired||t.aired_on||t.releasedAt)||null;
        case 'updated':return latest(work,t)||null;
        case 'chapters':return Number(t.chapters||t.count)||null;
        default:return relevance(work,q);
      }
    }
    return groups.filter(w=>!q||w.t.discoveryHint||relevance(w,q)>=0).map(w=>({w,v:metric(w),ru:w.t.languages?.includes('ru')||w.editions?.some(e=>e.language==='ru'&&e.rows.length)})).sort((a,b)=>{
      if(a.v==null||b.v==null)return Number(a.v==null)-Number(b.v==null);
      const cmp=typeof a.v==='string'?a.v.localeCompare(b.v,'ru'):b.v-a.v;
      return (config.reverse?-cmp:cmp)||Number(!!b.ru)-Number(!!a.ru);
    }).map(x=>x.w);
  }
  function badge(){
    const n=config.want.length+config.omit.length+config.included.length+config.excluded.length+
      ['age','source','library','days','year','rating','status','chapters','language','readable','verified'].filter(k=>config[k]).length;
    $('searchFilters').dataset.filters=n||'';
  }
  function accept(t,work=null){
    const raw=[t,...(work?.entries||[]).map(e=>e.t),...catalogRows(t)];
    const age=ageOf(raw);
    if((!config.adult&&age==='adult')||(config.age&&config.age!==age))return false;
    if(config.source&&!work?.entries?.some(e=>e.s.name===config.source)&&!work?.editions?.some(e=>e.s.name===config.source))return false;
    if(config.verified&&!SourceManager.hasReadProof(t)&&!window.GitHubCatalog?.entries(t).length)return false;
    if(config.readable&&!work?.editions?.some(e=>e.rows.length))return false;
    if(config.library){
      const saved=savedTitles.find(row=>titles(row).some(n=>titles(t).map(normalizeTitle).includes(normalizeTitle(n))));
      if(config.library==='outside'?!!saved:config.library==='shelf'?!saved:saved?.shelf!==config.library)return false;
    }
    if(!hasFilters())return true;
    const meta=work?.filterMeta||knownDoc(t)||t;
    const ids=tagIds([...raw,meta]);
    if(config.omit.some(id=>ids.has(id)))return false;
    if(config.want.length&&!(config.match==='any'?config.want.some(id=>ids.has(id)):config.want.every(id=>ids.has(id))))return false;
    if(config.days&&latest(work,t)<Date.now()-config.days*86400000)return false;
    const genres=(meta.genres||[]).map(g=>g.id);
    if(config.included.some(id=>!genres.includes(id))||config.excluded.some(id=>genres.includes(id))||(config.excluded.length&&!genres.length))return false;
    if(config.year&&Number(meta.year||t.year)!==Number(config.year))return false;
    if(config.rating&&Number(meta.score||t.rating||0)<Number(config.rating))return false;
    if(config.status&&meta.status!==config.status)return false;
    const count=Math.max(Number(meta.chapters)||0,Number(t.count)||0,...(work?.editions||[]).map(e=>e.rows.length));
    if(config.chapters&&count<Number(config.chapters))return false;
    const language=config.language||(config.russian?'ru':'');
    if(language&&!work?.editions?.some(e=>e.rows.length&&
      (e.language===language||e.rows.some(row=>row.language===language))))return false;
    return true;
  }
  async function enrich(groups,signal){
    if(!hasFilters())return;
    const batch=groups.slice(0,24);
    async function check(work){
      const known=work.filterMeta||knownDoc(work.t);
      if(!known){try{work.filterMeta=await Catalog.resolve(work.t);}catch{}}
      if(config.days||config.readable||config.source||config.russian||config.language||(config.chapters&&!(known||work.filterMeta)?.chapters)){
        if(!work.editions&&!signal?.aborted)try{work.editions=await SourceManager.editions(work);}catch{}
      }
    }
    let next=0;
    await Promise.all(Array.from({length:Math.min(3,batch.length)},async()=>{while(next<batch.length&&!signal?.aborted)await check(batch[next++]);}));
  }
  function options(){
    openInfo('Фильтры поиска',box=>{
      $('infoDialog').classList.add('filterSheet');
      function input(label,field,min,max){
        const el=document.createElement('input');el.type='number';el.min=min;el.max=max;el.value=config[field];el.setAttribute('aria-label',label);
        const row=text('label','','readerOption');row.append(text('span',label),el);
        el.onchange=()=>{config[field]=el.value?String(Math.min(max,Math.max(min,Number(el.value)))):'';};
        return row;
      }
      const state=document.createElement('select');state.setAttribute('aria-label','Статус');
      for(const [id,label] of [['','Любой статус'],['released','Завершено'],['ongoing','Выходит'],['paused','Пауза'],['anons','Анонс']])state.add(new Option(label,id));
      state.value=config.status;state.onchange=()=>{config.status=state.value;};
      const status=text('label','','readerOption');status.append(text('span','Публикация'),state);
      const language=document.createElement('select'),flag=text('label','','readerOption');
      language.setAttribute('aria-label','Язык глав');
      for(const [code,label] of [['','Любой'],['ru','Русский'],['en','Английский'],['ja','Японский'],['ko','Корейский'],['zh','Китайский']])language.add(new Option(label,code));
      language.value=config.language||(config.russian?'ru':'');
      language.onchange=()=>{config.language=language.value;config.russian=false;};
      flag.append(text('span','Язык глав'),language);
      const list=text('div','','genresList');
      box.append(input('Год выпуска','year',1900,2100),input('Рейтинг от','rating',1,10),input('Глав не меньше','chapters',1,20000),status,flag);
      const menu=text('div','','graphTools');
      function saveConfig(){badge();localStorage.setItem(key,JSON.stringify(config));window.LibraryPlus?.scheduleBackup();}
      menu.append(action('Применить',()=>{
        saveConfig();$('infoDialog').close();
        if($('query').value.trim())$('search').requestSubmit();
        else if(window.Experience)Experience.updateBrowse(true);else void discovery(false);
      },'suitePrimary'),action('Сбросить',()=>{
        config={...base};saveConfig();$('infoDialog').close();
        if($('query').value.trim())$('search').requestSubmit();
        else window.Experience?.updateBrowse(true);
      },'suiteButton'));
      function choice(label,key,values){
        const row=text('label','','readerOption'),select=document.createElement('select');
        select.setAttribute('aria-label',label);
        for(const [id,title] of values)select.add(new Option(title,id));
        const flag=typeof base[key]==='boolean';
        select.value=String(config[key]);
        select.onchange=()=>{config[key]=flag?select.value==='true':select.value;};
        row.append(text('span',label),select);box.append(row);
      }
      const yesNo=[['false','Нет'],['true','Да']];
      choice('Совпадение тегов','match',[['all','Все выбранные'],['any','Хотя бы один']]);
      choice('Сортировка','order',[['relevance','По релевантности'],['popular','По популярности'],['rating','По рейтингу'],['votes','По числу оценок'],['new','По новизне'],['updated','По обновлению'],['chapters','По числу глав'],['title','По алфавиту'],['year','По году']]);
      choice('Обратный порядок','reverse',yesNo);
      choice('Источник','source',[['','Любой'],...SourceManager.enabled().map(s=>[s.name,s.name])]);
      choice('Есть оглавление','readable',yesNo);
      choice('Проверено открытие страницы','verified',yesNo);
      box.append(text('p','Если источник не указал год, рейтинг или число глав, произведение не попадает в выдачу с соответствующим фильтром. Для подтверждения чтения нужна проверка страницы на устройстве или в независимом каталоге.','note'));
      choice('Обновлено','days',[['','Когда угодно'],['7','За неделю'],['30','За месяц']]);
      choice('Моя полка','library',[['','Все'],['shelf','На полке'],['outside','Вне полки'],['Прочитано','Прочитано'],['Читаю','Читаю']]);
      choice('Показывать взрослые тайтлы в поиске','adult',yesNo);
      choice('Возрастная маркировка','age',[['','Любая разрешённая'],['general','Для общей аудитории'],['adult','Для взрослых'],['unknown','Не указана']]);
      const presetKey='mangaDiscoveryPresets';
      const presets=JSON.parse(localStorage.getItem(presetKey)||'[]');
      const name=document.createElement('input');name.placeholder='Название набора';
      const picker=document.createElement('select');picker.setAttribute('aria-label','Сохранённые наборы');
      picker.add(new Option('Выбрать набор',''));
      for(const item of presets)picker.add(new Option(item.name,item.name));
      picker.onchange=()=>{const item=presets.find(i=>i.name===picker.value);if(item){config={...base,...item.config};$('infoDialog').close();options();}};
      box.append(name,action('Сохранить набор',()=>{
        const label=name.value.trim().slice(0,60);if(!label)return;
        const item={name:label,config:JSON.parse(JSON.stringify(config))};
        const pos=presets.findIndex(p=>p.name===label);
        if(pos>=0)presets[pos]=item;else {presets.push(item);picker.add(new Option(label,label));}
        localStorage.setItem(presetKey,JSON.stringify(presets));picker.value=label;
      },'suiteButton'),picker);
      const filter=document.createElement('input');filter.type='search';filter.placeholder='Найти жанр или тему';
      box.append(menu,filter,list);
      function draw(){
        list.replaceChildren();
        const categories={genre:'Жанры',theme:'Тематика',audience:'Аудитория',format:'Формат',warning:'Предупреждения'};
        for(const [category,label] of Object.entries(categories)){
          const tags=dictionary().filter(t=>t.category===category&&[t.name,...t.aliases].some(n=>DiscoveryIndex.fold(n).includes(DiscoveryIndex.fold(filter.value))));
          if(!tags.length)continue;
          const holder=text('div','','discoveryChips');list.append(text('strong',label),holder);
          for(const tag of tags){
            const state=config.want.includes(tag.id)?1:config.omit.includes(tag.id)?2:0;
            const button=action(['','+ ','− '][state]+tag.name,()=>{
              config.want=config.want.filter(id=>id!==tag.id);config.omit=config.omit.filter(id=>id!==tag.id);
              if(state===0)config.want=[...config.want,tag.id];if(state===1)config.omit=[...config.omit,tag.id];draw();
            },'suiteButton');button.dataset.state=state;
            button.setAttribute('aria-label',tag.name+' · '+['Без фильтра','Включено','Исключено'][state]);holder.append(button);
          }
        }
      }
      filter.oninput=draw;draw();
    });
  }
  function openTitleFromCatalog(t){
    if($('infoDialog').open)$('infoDialog').close();
    goHome();chosen={...t,catalogId:t.id};$('query').value=t.title;syncClear();$('search').requestSubmit();
  }
  async function discovery(random){
    const indicator=text('p','Загружаем реальные записи каталога…','note');
    openInfo(random?'Случайное произведение':'Тайтлы по фильтрам',box=>box.append(indicator));
    const valid=()=>indicator.isConnected&&$('infoDialog').open;
    try{
      const genre=[...config.included.map(String),...config.excluded.map(n=>'-'+n)].join(',');
      const params={order:'popularity',limit:'24'};
      if(genre)params.genre=genre;
      if(config.year)params.season=config.year;
      if(config.rating)params.score=config.rating;
      if(config.status)params.status=config.status;
      const pool=await Catalog.list(params);
      if(!valid())return;
      const accepted=[];
      for(const item of pool.slice(0,hasFilters()?16:24)){
        if(!valid())return;
        const t=hasFilters()?await Catalog.get(item.id).catch(()=>item):item;
        const work={};
        if(config.days||config.readable||config.source||config.russian||config.language||(config.chapters&&!t.chapters)){
          work.editions=await SourceManager.findTitleEditions(t).catch(()=>[]);
        }
        if(accept(t,work))accepted.push(t);
        if(accepted.length>=12)break;
      }
      if(!valid())return;
      catalogList=accepted;
      if(random&&accepted.length){const value=accepted[Math.floor(Math.random()*accepted.length)];openTitleFromCatalog(value);return;}
      indicator.replaceWith(...(accepted.length?accepted.map(t=>action(t.title,()=>openTitleFromCatalog(t))):[text('p','В проверенной части каталога совпадений нет. Измените фильтры.','note')]));
    }catch{if(valid())indicator.textContent='Каталог сейчас недоступен.';}
  }
  function random(){
    if(last.length){const work=last[Math.floor(Math.random()*last.length)];SourceManager.openWork(work);return;}
    if(catalogList.length&&!config.russian){const fits=catalogList.filter(t=>accept(t));if(fits.length){openTitleFromCatalog(fits[Math.floor(Math.random()*fits.length)]);return;}}
    void discovery(true);
  }
  function distance(a,b){
    const prior=Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++){
      let diagonal=prior[0];prior[0]=i;
      for(let j=1;j<=b.length;j++){
        const above=prior[j];
        prior[j]=Math.min(above+1,prior[j-1]+1,diagonal+Number(a[i-1]!==b[j-1]));
        diagonal=above;
      }
    }
    return prior[b.length];
  }
  function correction(query){
    const search=normalizeTitle(query);
    if(search.length<4||search.length>90)return null;
    const bound=search.length>=11?2:1;
    const pool=unique([...knownSeries,...starterTitles,...savedTitles,...viewed,...Catalog.series.values()],row=>row.title);
    const matches=pool.flatMap(t=>titles(t).filter(name=>Math.abs(normalizeTitle(name).length-search.length)<=bound)
      .map(name=>({name,diff:distance(search,normalizeTitle(name))}))).filter(item=>item.diff>0&&item.diff<=bound).sort((a,b)=>a.diff-b.diff);
    if(!matches.length||matches.some(item=>item!==matches[0]&&item.diff===matches[0].diff&&normalizeTitle(item.name)!==normalizeTitle(matches[0].name)))return null;
    return action('Искать «'+matches[0].name+'»',()=>{
      chosen=null;$('query').value=matches[0].name;syncClear();$('search').requestSubmit();
    },'suiteButton');
  }
  $('searchFilters').onclick=options;$('searchRandom').onclick=random;
  function browse(type){
    const params={order:({rating:'ranked',new:'aired_on',popular:'popularity',title:'name',year:'aired_on'})[config.order]||'popularity'};
    if(type)params.kind=type;
    const genres=[...config.included,...config.excluded.map(n=>'-'+n)];
    if(genres.length)params.genre=genres.join(',');
    if(config.year)params.season=config.year;
    if(config.status)params.status=config.status;
    if(config.rating)params.score=config.rating;
    return {params,tags:!!(config.want.length||config.omit.length||genresActive()),editions:!!(config.days||config.source||config.readable||config.russian||config.language||config.chapters),config:{...config}};
  }
  $('infoDialog').addEventListener('close',()=>$('infoDialog').classList.remove('filterSheet'));
  badge();
  const suitable=t=>ageOf([t,...catalogRows(t)])!=='adult';
  return {suitable,adultEnabled:()=>config.adult,visible:t=>config.adult||suitable(t),sorted,accept,enrich,hasFilters,correction,browse,results:groups=>{last=groups;}};
})();
window.SearchPlus=SearchPlus;
