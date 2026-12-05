'use strict';

const SearchPlus=(()=>{
  const key='mangaSearchFiltersV1';
  const base={included:[],excluded:[],year:'',rating:'',status:'',chapters:'',russian:false,language:''};
  let config={...base},last=[],catalogList=[];
  try{config={...base,...JSON.parse(localStorage.getItem(key)||'{}')};}catch{}
  const genresActive=()=>config.included.length>0||config.excluded.length>0;
  const hasFilters=()=>genresActive()||!!(config.year||config.rating||config.status||config.chapters||config.russian||config.language);
  const knownDoc=t=>Catalog.series.get(t.catalogId||t.malId)||titles(t).map(s=>Catalog.series.get(Catalog.aliases.get(normalizeTitle(s)))).find(Boolean);
  function accept(t,work=null){
    if(!hasFilters())return true;
    const meta=work?.filterMeta||knownDoc(t)||t;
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
  async function enrich(groups){
    if(!hasFilters())return;
    const batch=groups.slice(0,12);
    await Promise.all(batch.map(async work=>{
      const known=knownDoc(work.t);
      if(!known){try{work.filterMeta=await Catalog.resolve(work.t);}catch{}}
      if(config.russian||config.language||(config.chapters&&!(known||work.filterMeta)?.chapters)){
        try{work.editions=await SourceManager.editions(work);}catch{}
      }
    }));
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
      function saveConfig(){localStorage.setItem(key,JSON.stringify(config));window.LibraryPlus?.scheduleBackup();}
      menu.append(action('Применить',()=>{
        saveConfig();$('infoDialog').close();
        if($('query').value.trim())$('search').requestSubmit();
        else if(window.Experience)Experience.updateBrowse(true);else void discovery(false);
      },'suitePrimary'),action('Сбросить',()=>{
        config={...base};saveConfig();$('infoDialog').close();
        if($('query').value.trim())$('search').requestSubmit();
        else window.Experience?.updateBrowse(true);
      },'suiteButton'));
      box.append(menu,text('p','Жанры','fieldLabel'),list);
      list.append(text('p','Загружаем жанры…','note'));
      Catalog.genres().then(genres=>{
        if(!list.isConnected)return;
        list.replaceChildren();
        const filter=document.createElement('input');filter.type='search';filter.placeholder='Найти жанр';box.insertBefore(filter,list);
        function draw(){
          list.replaceChildren();
          for(const genre of genres.filter(g=>normalizeTitle(g.name).includes(normalizeTitle(filter.value))).sort((a,b)=>a.name.localeCompare(b.name,'ru'))){
            const row=text('label','','genreRow'),select=document.createElement('select');
            for(const [id,label] of [['','Любой'],['included','Включить'],['excluded','Исключить']])select.add(new Option(label,id));
            select.value=config.included.includes(genre.id)?'included':config.excluded.includes(genre.id)?'excluded':'';
            select.onchange=()=>{
              config.included=config.included.filter(id=>id!==genre.id);
              config.excluded=config.excluded.filter(id=>id!==genre.id);
              if(select.value)config[select.value].push(genre.id);
            };
            row.append(text('span',genre.name),select);list.append(row);
          }
        }
        filter.oninput=draw;draw();
      }).catch(()=>list.replaceChildren(text('p','Список жанров сейчас недоступен.','note')));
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
        if(config.russian||config.language||(config.chapters&&!t.chapters)){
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
    const params={order:'popularity'};
    if(type)params.kind=type;
    const genres=[...config.included,...config.excluded.map(n=>'-'+n)];
    if(genres.length)params.genre=genres.join(',');
    if(config.year)params.season=config.year;
    if(config.status)params.status=config.status;
    if(config.rating)params.score=config.rating;
    return {params,editions:!!(config.russian||config.language||config.chapters),config:{...config}};
  }
  $('infoDialog').addEventListener('close',()=>$('infoDialog').classList.remove('filterSheet'));
  return {accept,enrich,hasFilters,correction,browse,results:groups=>{last=groups;}};
})();
window.SearchPlus=SearchPlus;
