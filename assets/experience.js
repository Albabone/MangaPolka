'use strict';

const Experience=(()=>{
  const key='mangaExperienceV2';
  const defaults={columns:'3',type:'',homeOrder:[],hidden:[],history:[]};
  let settings={...defaults};
  try{settings={...defaults,...JSON.parse(localStorage.getItem(key)||'null')};}catch{}
  for(const field of ['homeOrder','hidden','history'])if(!Array.isArray(settings[field]))settings[field]=[];
  const saveConfig=()=>{localStorage.setItem(key,JSON.stringify(settings));LibraryPlus.scheduleBackup();};
  const home=$('home'),nav=$('bottomNav');
  const glyphs={
    link:'M10 13.5a4 4 0 0 0 5.7 0l3.5-3.5A4 4 0 0 0 13.5 4l-2 2m2.5 4.5a4 4 0 0 0-5.7 0L4.8 14a4 4 0 0 0 5.7 5.7l2-2',
    home:'M3 11 12 3l9 8v9h-6v-6H9v6H3z',catalog:'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z M15.5 8.5 14 14l-5.5 1.5L10 10z',
    saved:'M4 4h3v16H4z M10 4h3v16h-3z M16 6l3-1 4 14-3 1z',
    updates:'M18 8a6 6 0 0 0-12 0c0 6-2 7-2 9h16c0-2-2-3-2-9 M9 21h6',
    profile:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M4 21a8 7 0 0 1 16 0',
    search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M16 16l5 5',
    filters:'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M15 10v4 M10 16v4',
    settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
    sort:'M8 5h12 M8 12h9 M8 19h6 M4 5v14 M2 17l2 2 2-2',
    heart:'M12 20 4 12a5 5 0 0 1 7-7l1 1 1-1a5 5 0 0 1 7 7z',
    arrow:'m9 6 6 6-6 6',download:'M12 3v12 M8 11l4 4 4-4 M4 17v4h16v-4',
    sources:'M4 6h16 M4 12h16 M4 18h16 M2 6h.01 M2 12h.01 M2 18h.01',
    backup:'M3 8h18v13H3z M7 3h10v5 M9 13h6',help:'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z M9 9a3 3 0 1 1 3 3v2 M12 17h.01',
    chart:'M4 20h16 M7 16v-4 M12 16V4 M17 16V8',book:'M12 6v14 M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2z'
  };
  const sections=[['home','Главная'],['catalog','Каталог'],['saved','Моя полка'],['updates','Обновления'],['profile','Профиль']];
  const homeLabels=['Продолжить чтение','Популярное сейчас','Рекомендуем лично вам','Новинки недели','Недавно обновлённые','Завершённые произведения','Скрытые жемчужины','Новинки в любимых жанрах','На основе прочитанного','Открыть для себя новое','Завершённые для вас','Похожие на последнее прочитанное','Короткие произведения','Длинные серии'];
  const offsets=new Map();
  const secondary=new Set(['history','guide','recommend','top','appearance','stats','interests','sourceSettings','downloads','year']);
  let view='home',profileParent='',readerBack=false,detailKey='',detailTab='chapters',shelfBatch=null,chapterBatch=null;
  let catalogPage=0,catalogBusy=false,catalogVersion=0,catalogRequest='',catalogSeen=new Set(),catalogCards=new Map();
  let selectShelf=false,shelfSelection=new Set();
  function icon(path){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const line=document.createElementNS(svg.namespaceURI,'path');line.setAttribute('d',path);svg.append(line);return svg;
  }
  function route(id){
    if($('infoDialog').open)$('infoDialog').close();
    if(screen==='reader')save();
    if(id==='home'){if(screen==='home'&&view==='home'&&!$('welcome').hidden){scrollTo(0,0);return;}setView('home');goHome();return;}
    if(id==='catalog'){setView('catalog');show('home');updateBrowse();return;}
    profileParent='';
    if(id==='saved'){show('saved');return;}
    show(id);
  }
  let tooltipTimer,tooltip;
  function showTip(button,label){
    tooltip?.remove();
    tooltip=text('span',label,'navTip');tooltip.setAttribute('aria-hidden','true');
    const rect=button.getBoundingClientRect();
    tooltip.style.left=Math.max(66,Math.min(innerWidth-66,rect.left+rect.width/2))+'px';
    document.body.append(tooltip);
    clearTimeout(tooltipTimer);tooltipTimer=setTimeout(()=>tooltip?.remove(),1200);
  }
  for(const [id,label] of sections){
    let press=0,long=false;
    const button=action('',()=>{
      if(long){long=false;return;}
      if(currentRoute(screen)!==id&&Appearance.haptic())window.App?.tapFeedback?.();
      route(id);
    },'bottomDestination');
    button.dataset.destination=id;button.setAttribute('aria-label',label);
    button.append(icon(glyphs[id]));
    button.onpointerdown=()=>{long=false;press=setTimeout(()=>{long=true;showTip(button,label);},520);};
    button.onpointerup=button.onpointerleave=button.onpointercancel=()=>clearTimeout(press);
    button.oncontextmenu=e=>{e.preventDefault();clearTimeout(press);long=true;showTip(button,label);};
    nav.append(button);
  }
  function iconControl(button,id,label){
    button.classList.add('iconControl');button.setAttribute('aria-label',label);button.title=label;
    button.replaceChildren(icon(glyphs[id]));
    return button;
  }
  function installToolbar(){
    iconControl($('readerOptions'),'settings','Настройки чтения');
    iconControl($('readerSource'),'sources','Сменить источник');
    const backButton=$('reader').querySelector('.readerBack');
    backButton.append(icon('M14 5l-7 7 7 7'));
    const search=iconControl(action('',()=>{route('catalog');$('query').focus();}),'search','Открыть поиск');
    search.id='headerSearch';home.querySelector('header').append(search);
    iconControl($('homeSearchGo'),'search','Найти');
    iconControl($('searchFilters'),'filters','Фильтры');
    iconControl($('homeLayout'),'settings','Настроить главную');
    home.querySelector('header').append($('homeLayout'));
    iconControl($('libraryOptions'),'sort','Настроить библиотеку');
    const orderLabel=document.querySelector('label[for=chapterOrder] span');
    if(orderLabel){orderLabel.replaceChildren(icon(glyphs.sort));$('chapterOrder').setAttribute('aria-label','Порядок глав');}
    home.querySelector('header .faqButton').hidden=true;
  }
  installToolbar();
  const optionsDialog=document.createElement('dialog');
  optionsDialog.id='optionDialog';
  document.body.append(optionsDialog);
  function openOptions(select){
    const title=select.getAttribute('aria-label')||select.labels?.[0]?.querySelector('span')?.textContent||'Выберите вариант';
    optionsDialog.setAttribute('aria-label',title);
    optionsDialog.replaceChildren();
    for(const choice of select.options){
      if(choice.hidden)continue;
      const button=action(choice.text,()=>{
        optionsDialog.close();
        if(select.value!==choice.value){
          select.value=choice.value;
          select.dispatchEvent(new Event('input',{bubbles:true}));
          select.dispatchEvent(new Event('change',{bubbles:true}));
        }
      },'option');
      button.disabled=choice.disabled||choice.parentElement.disabled;
      button.setAttribute('aria-pressed',String(choice.selected));
      optionsDialog.append(button);
    }
    optionsDialog.showModal();
    optionsDialog.querySelector('[aria-pressed=true]')?.focus();
  }
  function selectTarget(e){
    return e.target instanceof HTMLSelectElement&&!e.target.disabled&&!e.target.multiple&&e.target.size<=1;
  }
  document.addEventListener('mousedown',e=>{
    if(selectTarget(e)&&e.button===0){e.preventDefault();e.target.focus();openOptions(e.target);}
  },true);
  document.addEventListener('click',e=>{
    if(selectTarget(e)){e.preventDefault();if(!optionsDialog.open)openOptions(e.target);}
  },true);
  document.addEventListener('keydown',e=>{
    if(selectTarget(e)&&['Enter',' ','ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();openOptions(e.target);}
  },true);
  optionsDialog.addEventListener('click',e=>{if(e.target===optionsDialog)optionsDialog.close();});
  function currentRoute(id){return id==='home'?view:id;}
  function restoreOffset(id){requestAnimationFrame(()=>{if(currentRoute(screen)===id)scrollTo(0,offsets.get(id)||0);});}
  function beforeScreen(id,previous){
    if(id!==previous)offsets.set(currentRoute(previous),scrollY);
    readerBack=id==='details'&&previous==='reader';
    if(previous==='home'&&id!=='home'){
      SourceManager.cancelSearch();catalogVersion++;catalogBusy=false;
      if($('count').classList.contains('searching')){
        $('count').classList.remove('searching');$('count').textContent='Показаны найденные результаты';
        $('results').append(action('Повторить поиск',()=>$('search').requestSubmit(),'suiteButton'));
        revealTitlePanel();
      }
    }
    if(previous==='saved'&&id!=='saved')shelfBatch?.disconnect();
    if(previous==='details'&&id!=='details')chapterBatch?.disconnect();
  }
  function afterScreen(id){
    const active=currentRoute(id);
    nav.hidden=!sections.some(([key])=>key===active);
    const previous=document.body.dataset.destination;
    document.body.dataset.destination=active;
    if(previous&&previous!==active&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
      $(id)?.animate?.([{opacity:.93},{opacity:1}],{duration:120});
    for(const button of nav.children){
      if(button.dataset.destination===active)button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    if(id==='home'){setView(view);if(view==='catalog')restoreOffset(active);}
    if(readerBack)restoreOffset('details');
    if(id==='saved'){renderSaved();restoreOffset('saved');}
    if(id==='profile')renderProfile();
    if(id==='updates')renderUpdates();
  }
  function backToParent(id){
    if(profileParent&&secondary.has(id)){profileParent='';show('profile');return true;}
    if(id==='saved'||id==='profile'||id==='updates'||id==='home'&&view==='catalog'){
      route('home');return true;
    }
    return false;
  }
  function setView(next){
    if(view!==next)offsets.set(view,scrollY);
    view=next;
    home.dataset.view=next;
    $('homeIntro').hidden=next!=='home';$('catalogIntro').hidden=next!=='catalog';
    $('catalogControls').hidden=next!=='catalog';
    $('catalogBrowse').hidden=next!=='catalog'||!$('resultsHeading').hidden;
    if(next==='catalog'){showHistory();if(!$('catalogBrowse').hidden&&!catalogPage&&!catalogBusy)void updateBrowse();}
    if(screen==='home'){
      document.body.dataset.destination=next;
      for(const button of nav.children){
        if(button.dataset.destination===next)button.setAttribute('aria-current','page');
        else button.removeAttribute('aria-current');
      }
    }
  }
  function beginSearch(query){
    setView('catalog');
    catalogVersion++;catalogBusy=false;catalogPage=0;catalogRequest='';catalogCards.clear();
    $('catalogBrowse').hidden=true;$('searchHistory').hidden=true;
    settings.history=[query,...settings.history.filter(word=>normalizeTitle(word)!==normalizeTitle(query))].slice(0,12);
    saveConfig();
  }
  function showHistory(){
    const box=$('searchHistory');box.replaceChildren();
    box.hidden=view!=='catalog'||!$('resultsHeading').hidden||!settings.history.length;
    if(!box.hidden){
      for(const query of settings.history.slice(0,5))box.append(action(query,()=>searchTitle({title:query}),'filterChip'));
      box.append(action('Очистить историю',()=>{settings.history=[];saveConfig();showHistory();},'quietAction'));
    }
  }
  function searchTitle(t){
    if($('infoDialog').open)$('infoDialog').close();
    if(screen!=='home')show('home');
    chosen=t.id?{...t,catalogId:t.id}:null;
    $('query').value=t.title;syncClear();$('search').requestSubmit();
  }
  function catalogFormat(t,work=null){
    if(!settings.type)return true;
    const known=work?.filterMeta||t;
    const formats={manga:'манга',manhwa:'манхва',manhua:'маньхуа',one_shot:'ваншот'};
    return known.kind===settings.type||normalizeTitle(known.format)===formats[settings.type]||
      !!work?.entries?.some(({t})=>t.kind===settings.type||normalizeTitle(t.format)===formats[settings.type]);
  }
  function drawTypes(){
    $('catalogTypes').replaceChildren();
    for(const [id,label] of [['','Все'],['manga','Манга'],['manhwa','Манхва'],['manhua','Маньхуа']]){
      const button=action(label,()=>{
        settings.type=id;saveConfig();drawTypes();
        if($('query').value.trim())$('search').requestSubmit();else void updateBrowse(true);
      },'filterChip');
      button.setAttribute('aria-pressed',String(settings.type===id));$('catalogTypes').append(button);
    }
  }
  drawTypes();
  const display=$('catalogDisplay');
  display.value=['2','3','4','list'].includes(settings.columns)?settings.columns:'3';
  function layout(){home.dataset.catalogLayout=display.value;}
  layout();display.onchange=()=>{settings.columns=display.value;saveConfig();layout();};
  function renderCatalogCard(t){
    const card=action('',()=>searchTitle(t),'browseCard');
    const cover=text('span','','browseCover');
    paintCover(cover,t,{ref:Catalog.host});
    card.append(cover,text('strong',t.title));
    const format={manga:'Манга',manhwa:'Манхва',manhua:'Маньхуа',one_shot:'Ваншот'};
    const meta=[format[t.kind],t.score?'★ '+t.score.toFixed(1):''].filter(Boolean).join(' · ');
    if(meta)card.append(text('small',meta,'note'));
    return card;
  }
  function independentCatalog(){
    openInfo('Независимый каталог',box=>{
      const list=text('div'),note=text('p','','note');
      let manifest,index=0;
      const next=action('Следующая страница',()=>load(index+1),'suiteButton');
      const prev=action('Предыдущая страница',()=>load(index-1),'suiteButton');
      const retry=action('Повторить',()=>load(index),'suiteButton');
      async function load(n){
        prev.disabled=next.disabled=retry.disabled=true;
        note.textContent='Загружаем метаданные…';
        try{
          manifest||=await GitHubCatalog.browseSegments(GitHubCatalog.repo());
          if(!manifest.pages){note.textContent='В каталоге пока нет произведений.';return;}
          const rows=await manifest.read(n);
          if(!box.isConnected)return;
          list.replaceChildren();
          for(const row of rows){
            if(!SearchPlus.adultEnabled()&&(row.ageCatalog||['erotica','pornographic','rx','18+'].includes(row.contentRating)))continue;
            list.append(action(row.title,()=>searchTitle({title:row.title,names:row.names}),'suiteButton'));
          }
          index=n;retry.hidden=true;
          note.textContent='Страница '+(index+1)+' из '+manifest.pages+' · произведений в каталоге: '+manifest.count;
        }catch(e){note.textContent='Не удалось открыть страницу каталога.';retry.hidden=false;}
        finally{prev.disabled=index===0;next.disabled=!manifest||index+1>=manifest.pages;retry.disabled=false;}
      }
      box.append(note,list,prev,next,retry);retry.hidden=true;void load(0);
    });
  }
  async function updateBrowse(reset=false,more=false){
    if(view!=='catalog'||screen!=='home'||!$('resultsHeading').hidden)return;
    const box=$('catalogBrowse');
    box.hidden=false;
    const selection=SearchPlus.browse(settings.type);
    const signature=JSON.stringify(selection);
    if(!reset&&(catalogBusy||catalogPage&&signature===catalogRequest&&!more))return;
    const keepResults=reset&&signature===catalogRequest&&box.querySelector('.browseGrid button');
    if(reset||signature!==catalogRequest){
      catalogPage=0;catalogSeen=new Set();catalogCards.clear();catalogRequest=signature;
      if(!keepResults){
        box.replaceChildren(text('h2','Обзор каталога'),text('div','','browseGrid'));
        if(window.GitHubCatalog?.repo())box.append(action('Независимый каталог',independentCatalog,'quietAction'));
      }
    }
    const grid=box.querySelector('.browseGrid');
    if(!grid)return;
    box.querySelector('.browseMore')?.remove();
    const version=++catalogVersion;catalogBusy=true;
    const skeleton=text('div','','browseSkeleton');skeleton.setAttribute('role','status');skeleton.setAttribute('aria-label','Загружаем каталог');box.append(skeleton);
    if(!catalogPage&&!keepResults)for(let i=0;i<6;i++)skeleton.append(text('i'));
    try{
      const data=await Catalog.list({...selection.params,page:String(catalogPage+1),limit:'24'});
      if(version!==catalogVersion)return;
      const candidates=data.filter(t=>catalogFormat(t)&&!catalogSeen.has(t.id));
      for(const row of candidates)catalogSeen.add(row.id);
      const groups=candidates.map(t=>({t}));
      let next=0;
      async function prepare(){
        while(next<groups.length&&version===catalogVersion){
          const group=groups[next++];
          if(selection.tags&&!group.t.genres?.length){
            try{group.filterMeta=await Catalog.get(group.t.id);}catch{}
          }
          if(selection.editions&&version===catalogVersion){
            group.editions=await SourceManager.findTitleEditions(group.t).catch(()=>[]);
          }
        }
      }
      if(selection.tags||selection.editions)await Promise.all(Array.from({length:3},prepare));
      if(version!==catalogVersion)return;
      if(keepResults)grid.replaceChildren();
      for(const work of groups.filter(w=>SearchPlus.accept(w.t,w))){
        catalogCards.set(work.t.id,{work,node:renderCatalogCard(work.t)});
      }
      let previous=null;
      for(const work of SearchPlus.sorted([...catalogCards.values()].map(item=>item.work))){
        const node=catalogCards.get(work.t.id).node;
        const next=previous?previous.nextElementSibling:grid.firstElementChild;
        if(next!==node)grid.insertBefore(node,next);
        previous=node;
      }
      catalogPage++;
      if(!grid.childElementCount)grid.append(text('p','В этой части каталога совпадений нет.','note'));
      else if(grid.querySelector('button'))grid.querySelector(':scope > .note')?.remove();
      if(data.length===24)box.append(action('Показать ещё',()=>updateBrowse(false,true),'suiteButton browseMore'));
    }catch{
      if(version===catalogVersion)box.append(action(navigator.onLine?'Повторить загрузку':'Нет сети · Повторить',()=>updateBrowse(true),'suiteButton browseMore'));
    }finally{
      if(version===catalogVersion)catalogBusy=false;
      skeleton.remove();
    }
  }
  $('homeLayout').onclick=()=>openInfo('Разделы главной',box=>{
    function draw(){
      box.replaceChildren();
      const names=orderedHome();
      names.forEach((name,index)=>{
        const row=text('div','','arrangeRow'),label=text('label','','readerOption'),check=document.createElement('input');
        check.type='checkbox';check.checked=!settings.hidden.includes(name);
        check.onchange=()=>{
          settings.hidden=settings.hidden.filter(id=>id!==name);
          if(!check.checked)settings.hidden.push(name);
          saveConfig();Personal.showHome(false);
        };
        label.append(text('span',name),check);
        const up=action('↑',()=>shift(-1),'quietAction'),down=action('↓',()=>shift(1),'quietAction');
        up.setAttribute('aria-label','Выше · '+name);down.setAttribute('aria-label','Ниже · '+name);
        up.disabled=index===0;down.disabled=index===names.length-1;
        function shift(by){
          [names[index],names[index+by]]=[names[index+by],names[index]];
          settings.homeOrder=names;saveConfig();draw();Personal.showHome(false);
        }
        row.append(label,up,down);box.append(row);
      });
    }
    draw();
  });
  function orderedHome(){return unique([...settings.homeOrder.filter(key=>homeLabels.includes(key)),...homeLabels],key=>key);}
  function homeBlocks(nodes){return orderedHome().filter(name=>nodes.has(name)&&!settings.hidden.includes(name)).map(name=>nodes.get(name));}
  function chapterLabel(c){
    const {heading,subtitle}=chapterCaption(c);
    const external=c.variants?.length&&c.variants.every(v=>v.row.url||v.s.siteReader);
    return [heading,subtitle].filter(Boolean).join(' · ')+(c.local?' · скачано':'')+(external?' · на сайте':'')+(c.variants?.length>1?' · '+c.variants.length+' вар.':'');
  }
  function windowRows(box,items,kind,draw,onAppend){
    const rowHeight=kind==='shelf'?90:59;
    let frame=0,previous='';
    box.classList.add('windowRows');
    const before=text('div','','windowGap'),after=text('div','','windowGap');
    before.setAttribute('aria-hidden','true');after.setAttribute('aria-hidden','true');
    function paint(){
      frame=0;
      const rect=box.getBoundingClientRect();
      const columns=kind==='shelf'&&innerWidth>=650?2:1;
      const start=Math.max(0,Math.floor(-rect.top/rowHeight)-9);
      const rowCount=Math.ceil(items.length/columns);
      const first=Math.min(start,Math.max(0,rowCount-1));
      const last=Math.min(rowCount,first+Math.ceil(innerHeight/rowHeight)+19);
      const signature=[columns,first,last].join('|');
      if(signature===previous)return;
      previous=signature;
      before.style.height=(first*rowHeight)+'px';
      after.style.height=((rowCount-last)*rowHeight)+'px';
      const fragment=document.createDocumentFragment();
      for(let index=first*columns;index<Math.min(last*columns,items.length);index++){
        const row=draw(items[index]);row.classList.add('windowItem');
        row.style.height=rowHeight+'px';
        row.setAttribute('aria-posinset',String(index+1));row.setAttribute('aria-setsize',String(items.length));
        fragment.append(row);
      }
      box.replaceChildren(before,fragment,after);onAppend?.();
    }
    function sync(){if(!frame)frame=requestAnimationFrame(paint);}
    addEventListener('scroll',sync,{passive:true});addEventListener('resize',sync,{passive:true});
    paint();
    return {disconnect(){
      removeEventListener('scroll',sync);removeEventListener('resize',sync);cancelAnimationFrame(frame);
    }};
  }
  function renderChapters(rows){
    chapterBatch?.disconnect();
    const input=$('chapterFilter').value.trim().toLocaleLowerCase('ru').replace(/,/g,'.');
    const numbered=/^\d+(?:\.\d*)?$/.test(input);
    const visible=input?rows.filter(c=>(numbered?String(c.n??''):chapterLabel(c).toLocaleLowerCase('ru')).replace(/,/g,'.').includes(input)):rows;
    $('chapterEmpty').textContent=rows.length?'По запросу глав не нашлось.':'Главы не найдены';
    $('chapterEmpty').hidden=!!visible.length;
    chapterBatch=windowRows($('chapters'),visible,'chapters',c=>{
      const caption=chapterCaption(c);
      const b=action('',()=>start(c.index),'chapterRow');
      b.append(text('span',caption.heading));
      const details=chapterLabel(c).slice(caption.heading.length).replace(/^ · /,'');
      if(details)b.append(text('small',details,'note'));
      b.dataset.chapterIndex=c.index;return b;
    },()=>{window.decorateChapterRows?.();updateChapterList();});
  }
  for(const [id,label] of [['chapters','Главы'],['related','Связанные'],['similar','Похожие']]){
    const button=action(label,()=>setDetailTab(id),'filterChip');
    button.setAttribute('role','tab');button.dataset.detailTab=id;$('detailTabs').append(button);
  }
  function setDetailTab(id){
    detailTab=id;$('details').dataset.detailTab=id;$('chapterSection').hidden=id!=='chapters';
    for(const button of $('detailTabs').children)button.setAttribute('aria-selected',String(button.dataset.detailTab===id));
    $('seriesExtras').hidden=false;
    if(id==='related')$('seriesExtras').querySelector('.relatedSlot > details')?.setAttribute('open','');
    if(id==='chapters'&&selected)renderChapterRows();
    else chapterBatch?.disconnect();
  }
  function title(t){
    if(detailKey!==t.title){
      detailKey=t.title;setDetailTab('chapters');$('detailFacts').hidden=true;
    }
    const aliases=titles(t).filter(name=>normalizeTitle(name)!==normalizeTitle(t.title)).slice(0,3);
    $('detailNames').textContent=aliases.join(' · ');$('detailNames').hidden=!aliases.length;
  }
  function detailsMeta(t,authors=[]){
    const facts=[t.score?'★ '+t.score.toFixed(1):'',Catalog.statusNames[t.status],...authors.slice(0,2).map(row=>row.name),...(t.genres||[]).slice(0,4).map(row=>row.name)].filter(Boolean);
    $('detailFacts').textContent=facts.join(' · ');$('detailFacts').hidden=!facts.length;
  }
  function clearShelfSelection(){
    selectShelf=false;shelfSelection.clear();shelfBar();
  }
  function shelfBar(){
    $('shelfSelect').textContent=selectShelf?'Готово':'Выбрать';
    const bar=$('shelfBulk');bar.hidden=!selectShelf;bar.replaceChildren();
    if(!selectShelf)return;
    bar.append(text('strong','Выбрано '+shelfSelection.size));
    const move=action('Переместить',()=>moveShelf([...shelfSelection]),'suitePrimary');
    move.disabled=!shelfSelection.size;bar.append(move);
  }
  function moveShelf(items){
    openInfo('Переместить на полку',box=>{
      const pin=items.some(item=>!item.pinned);
      box.append(action(pin?'Закрепить на полке':'Открепить',()=>{
        for(const item of items)item.pinned=pin;
        localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
        LibraryPlus.scheduleBackup();box.closest('dialog').close();clearShelfSelection();renderSaved();
      },'suiteButton'));
      for(const name of LibraryPlus.categories())box.append(action(LibraryPlus.categoryLabel(name),()=>{
        for(const item of items){item.shelf=name;item.updatedAt=Date.now();}
        localStorage.setItem('savedTitles',JSON.stringify(savedTitles));
        LibraryPlus.scheduleBackup();window.personalChanged?.();
        $('infoDialog').close();clearShelfSelection();renderSaved();
      },'suiteButton'));
    });
  }
  $('shelfSelect').onclick=()=>{if(selectShelf)clearShelfSelection();else selectShelf=true;renderSaved();};
  let historyIndex=null;
  function shelfPositions(){
    const index=new Map();
    for(const entry of library){
      const snap=entry.snap;if(!snap?.title)continue;
      for(const name of [entry.key,snap.seriesKey,...titles(snap).map(normalizeTitle)]){
        if(name&&(!index.has(name)||entry.time>index.get(name).time))index.set(name,entry);
      }
    }
    return index;
  }
  function renderShelf(items){
    shelfBar();shelfBatch?.disconnect();savedThumbObserver.disconnect();
    historyIndex=shelfPositions();
    const records=ReadingStats.entriesByTitle();
    const box=$('savedList');
    if(!items.length){box.replaceChildren(text('p','В этой группе пока нет произведений.','note'));return;}
    shelfBatch=windowRows(box,items,'shelf',item=>{
      const entry=titles(item).map(name=>historyIndex.get(normalizeTitle(name))).filter(Boolean).sort((a,b)=>b.time-a.time)[0];
      const snap=entry?.snap;
      const read=records.get(entry?.key||normalizeTitle(item.title))?.count||0;
      const total=Number(snap?.total||item.count||0);
      const line=text('article','','savedLine shelfCard');
      const meta=text('span','','shelfCardMeta');meta.append(text('strong',item.title));
      if(read||total)meta.append(text('small',total?Math.max(0,total-read)+' непрочитанных':read+' прочитано','note'));
      if(total){
        const progress=document.createElement('progress');progress.max=total;progress.value=Math.min(total,read);
        progress.setAttribute('aria-label','Прогресс чтения');meta.append(progress);
      }
      let longOpened=false;
      const main=action('',()=>{if(longOpened){longOpened=false;return;}if(selectShelf)toggleItem();else if(!window.LinkImport?.openSaved(item))searchTitle(item);},'savedRow');
      main.append(titleThumbnail(item,savedThumbObserver),meta);
      function toggleItem(){
        if(shelfSelection.has(item))shelfSelection.delete(item);else shelfSelection.add(item);
        main.setAttribute('aria-pressed',String(shelfSelection.has(item)));shelfBar();
      }
      let held=0,startX=0,startY=0;
      main.onpointerdown=e=>{
        if(e.button!==0)return;
        longOpened=false;
        startX=e.clientX;startY=e.clientY;
        held=setTimeout(()=>{held=0;longOpened=true;moveShelf([item]);},570);
      };
      const stop=()=>{clearTimeout(held);held=0;};
      main.onpointermove=e=>{if(Math.hypot(e.clientX-startX,e.clientY-startY)>12)stop();};
      main.onpointercancel=main.onpointerup=main.onpointerleave=stop;
      main.oncontextmenu=e=>{e.preventDefault();stop();if(!$('infoDialog').open){longOpened=true;moveShelf([item]);}};
      if(selectShelf)main.setAttribute('aria-pressed',String(shelfSelection.has(item)));
      line.append(main);
      if(!selectShelf){
        if(snap&&readingSource(snap)){
          const play=action('▶',()=>resumeAt(snap,'saved'),'savedPlay');play.setAttribute('aria-label','Продолжить · '+item.title);line.append(play);
        }
        const menu=action('⋯',()=>moveShelf([item]),'quietAction shelfContext');menu.setAttribute('aria-label','Действия · '+item.title);line.append(menu);
      }
      return line;
    });
  }
  const shortcuts=[['statsToggle','Статистика','Прогресс и достижения'],['theme','Оформление','Темы, текст и обложки'],
    ['downloadsToggle','Загрузки','Архивы для чтения без сети'],['sourceSettingsToggle','Источники','Язык и приоритет'],['interestsToggle','Рекомендации','Жанры и предпочтения'],
    ['yearToggle','Итоги года','Карточка чтения'],['historyToggle','История','Последние произведения'],['backup','Резервная копия','Перенос библиотеки'],['recToggle','Что почитать','Похожие и категории'],['topToggle','Топ 100','Популярные произведения'],['guideToggle','Для новичков','Первое знакомство'],['faq','Частые вопросы',''],['diagnostics','Диагностика','Каталог, кеш и проверки на устройстве'],['support','О приложении','Проект и лицензия']];
  function diagnostics(){
    openInfo('Диагностика',box=>{
      const catalog=window.GitHubCatalog?.current();
      const info=window.App?.diagnosticInfo?.();
      const native=info?JSON.parse(info):{};
      const lines=['МангаПолка '+(native.version||'· браузер'),'Каталог '+(catalog?.version||'ещё не сохранён')];
      if(catalog?.publishedAt)lines.push('Дата каталога · '+new Date(catalog.publishedAt).toLocaleDateString('ru'));
      if(Number.isFinite(native.httpBytes))lines.push('Сетевой кеш · '+(native.httpBytes/1048576).toFixed(1)+' МБ');
      lines.push(...SourceManager.diagnosticLines());
      for(const row of catalog?.doc.blocked||[])lines.push('CI · '+row.source+' · '+(String(row.reason).match(/HTTP [0-9]{3}/)?.[0]||'проверка не прошла'));
      for(const line of lines)box.append(text('p',line,'note'));
      const note=text('p','','note');
      box.append(action('Скопировать отчёт',async()=>{
        try{await navigator.clipboard.writeText(lines.join('\n'));note.textContent='Отчёт скопирован.';}
        catch{note.textContent='Копирование недоступно.';}
      },'suiteButton'),note);
    });
  }
  let profileStatsKey='';
  function renderProfile(){
    const snap=ReadingStats.snapshot(),metrics=$('profileMetrics'),box=$('profileActions');
    const days=ReadingStats.dateStats().days,seconds=[...days.values()].reduce((sum,day)=>sum+day.seconds,0);
    const streak=ReadingStats.seriesDays([...days.keys()].sort(),new Date());
    const completed=ReadingStats.pendingStats().completed;
    metrics.replaceChildren();
    for(const [label,value] of [['Прочитано глав',Object.keys(snap.records).length],['Время чтения',Math.floor(seconds/3600)+' ч '+Math.floor(seconds/60)%60+' мин'],['Завершено',completed],['Серия',streak.current+' дн.']]){
      const metric=text('div','','profileMetric');metric.append(text('strong',String(value)),text('small',label));metrics.append(metric);
    }
    const genres=window.tasteSummary?.().genres||[];
    if(genres.length)metrics.append(text('p',genres.join(' · '),'profileGenres'));
    if(!box.childElementCount)for(const [id,label,description] of [...shortcuts,...(window.showGitHubPanel?[['github','Обновить приложение','Версии и каталог GitHub']]:[])]){
      const control=action('',()=>{profileParent='profile';if(id==='diagnostics')diagnostics();else if(id==='github')window.showGitHubPanel?.();else if(id==='backup')LibraryPlus.backupDialog();else if(id==='faq')home.querySelector('.faqButton').click();else $(id).click();},'profileAction');
      const copy=text('span');copy.append(text('strong',label));
      if(description)copy.append(text('small',description));
      const icons={statsToggle:'chart',theme:'settings',downloadsToggle:'download',sourceSettingsToggle:'sources',interestsToggle:'heart',
        yearToggle:'chart',historyToggle:'book',backup:'backup',github:'download',faq:'help'};
      control.append(icon(glyphs[icons[id]||'book']),copy,icon(glyphs.arrow));box.append(control);
    }
    let insights=$('profileInsights');
    if(!insights){insights=text('div');insights.id='profileInsights';metrics.after(insights);}
    const signature=JSON.stringify([Object.keys(snap.records).length,...days]);
    if(profileStatsKey!==signature){
      profileStatsKey=signature;insights.replaceChildren();ReadingStats.profileOverview(insights);
    }
    $('profileChief').prepend($('chiefReader'));
  }
  function renderUpdates(){
    const box=$('updateList');box.replaceChildren();
    const groups=LibraryPlus.updates();
    if(!groups.length){box.append(text('p','Проверка запомнит текущие главы. Следующие найденные выпуски появятся здесь.','note'));return;}
    for(const group of groups){
      const section=text('section','','updateGroup');
      const header=text('div','','updateHeader');
      const title=titleThumbnail(group,savedThumbObserver);
      header.append(title,text('h2',group.title));
      section.append(header);
      for(const row of group.chapters){
        const line=text('div','','updateChapter');
        const date=new Date(row.date).toLocaleDateString('ru-RU',{day:'numeric',month:'short'});
        const label=text('span');label.append(text('strong',row.label),text('small',date+(row.s?' · '+row.s:''),'note'));
        line.append(label,action(row.web?'На сайте':'Читать',()=>row.web?App.openSite(row.c):resumeAt(row,'updates'),'suiteButton'));
        section.append(line);
      }
      box.append(section);
    }
  }
  $('checkUpdates').onclick=async()=>{
    $('checkUpdates').disabled=true;
    try{await LibraryPlus.newChapters(true,$('updatesStatus'));renderUpdates();}
    finally{$('checkUpdates').disabled=false;}
  };
  $('updateOptions').onclick=LibraryPlus.notificationOptions;
  function progress(node,fraction){
    const total=Number(node.dataset.total),page=Number(node.dataset.page);
    const label=total?(page+1)+' / '+total+' · '+Math.min(100,Math.round((page+(fraction||0))/total*100))+'%':'';
    if($('readerProgress').textContent!==label)$('readerProgress').textContent=label;
    $('readerProgress').title=total?Math.round((page+(fraction||0))/total*100)+'%':'';
  }
  window.nativeInsets=(top,right,bottom,left)=>{
    for(const [name,value] of Object.entries({top,right,bottom,left}))document.documentElement.style.setProperty('--native-'+name,Math.round(value)+'px');
  };
  window.visualViewport?.addEventListener('resize',()=>{
    const keyboard=innerHeight-window.visualViewport.height>130&&document.activeElement?.matches('input,textarea');
    document.body.classList.toggle('keyboard-open',!!keyboard);
  },{passive:true});
  setDetailTab('chapters');afterScreen('home');
  return {iconControl,icon:(name)=>icon(glyphs[name]||glyphs.book),openHome:()=>route('home'),beforeScreen,afterScreen,back:backToParent,beginSearch,catalogFormat,updateBrowse,homeBlocks,title,detailsMeta,renderChapters,renderShelf,clearShelfSelection,renderUpdates,refreshUpdates:()=>{if(screen==='updates')renderUpdates();},progress};
})();
window.Experience=Experience;
