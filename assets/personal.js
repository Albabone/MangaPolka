'use strict';

const Personal=(()=>{
  const key='mangaTasteV1';
  const empty=()=>({liked:[],excluded:[],dismissed:[],read:[],resetAt:0});
  let options=empty();
  try{const saved=JSON.parse(localStorage.getItem(key)||'null');if(saved)options={...options,...saved};}catch{}
  const changedAt=new Map();
  const authorIndex=new Map();
  const chaptersByTitle=()=>ReadingStats.entriesByTitle();
  const genreTag=value=>Number(value);
  let homeRevision=0, homeTimer=0, homeStamp='', homeRunning=false, homeQueued=false;
  let homeData=null, detailsKey='', detailRevision=0;
  let lastDetail=null, detailStack=[];
  const metadataSource={name:'Shikimori',ref:Catalog.host};
  const cardsById=new Map();
  const seenAuthors=new Map();
  const yearAgo=()=>new Date().getFullYear()-1;
  const tokens=value=>new Set(normalizeTitle(value||'').split(' ').filter(x=>x.length>=5));
  const top=(map,n)=>[...map].filter(([,weight])=>weight>0).sort((a,b)=>b[1]-a[1]).slice(0,n);
  const releaseFormat=t=>publication(t.year,t.kind).format|| (t.kind==='one_shot'?'ваншот':'');
  function persist(){
    localStorage.setItem(key,JSON.stringify(options));invalidate();window.LibraryPlus?.scheduleBackup();
  }
  function invalidate(){
    homeRevision++;homeStamp='';
    clearTimeout(homeTimer);
    if(screen==='home'&&!$('welcome').hidden)homeTimer=setTimeout(()=>showHome(false),450);
  }
  function byKey(t){
    if(t.catalogId)return Catalog.series.get(t.catalogId);
    for(const name of titles(t).map(normalizeTitle)){
      const id=Catalog.aliases.get(name);
      if(id)return Catalog.series.get(id);
    }
    return null;
  }
  function signals(){
    const result=new Map(),progress=chaptersByTitle(),resolve=ReadingStats.seriesResolver();
    function add(t,weight,k=resolve(t)){
      if(!k||!weight)return;
      const previous=result.get(k);
      result.set(k,{t:{...previous?.t,...t},weight:(previous?.weight||0)+weight});
    }
    for(const entry of library){
      if(entry.time<options.resetAt||!entry.snap?.title)continue;
      const recorded=progress.get(entry.key);
      add({title:entry.snap.title},1+Math.min(5,Math.log2(1+(recorded?.count||0))));
    }
    for(const row of progress.values()){
      if(options.resetAt&&row.at<=options.resetAt)continue;
      add({title:row.title},Math.min(6,Math.log2(1+row.count)));
    }
    for(const [key,t] of Object.entries(ReadingStats.statuses(resolve))){
      if(options.resetAt&&Math.max(t.updatedAt||0,changedAt.get(t.title)||0,t.addedAt||0)<options.resetAt)continue;
      add(t,t.shelf==='Дроп'?-12:t.shelf==='Прочитано'?6:t.shelf==='Читаю'?4:2,key);
    }
    for(const row of Object.values(ReadingStats.ratings())){
      if(row.at<options.resetAt)continue;
      add({title:row.title},(row.value-5)*1.6);
    }
    for(const id of options.read){
      const t=Catalog.series.get(id);
      if(t)add({...t,catalogId:id},4);
    }
    return [...result.values()].sort((a,b)=>Math.abs(b.weight)-Math.abs(a.weight));
  }
  function model(freshSignals=signals()){
    const genres=new Map(options.liked.map(id=>[id,5])),authors=new Map(),descriptors=new Map();
    const seeds=[],formats=new Map();
    const bump=(map,id,delta)=>map.set(id,(map.get(id)||0)+delta);
    for(const {t,weight} of freshSignals){
      const meta=byKey(t);
      if(!meta?.genres.length)continue;
      if(weight>0)seeds.push(meta);
      if(meta.kind)bump(formats,meta.kind,weight);
      for(const genre of meta.genres)bump(genres,genre.id,weight/Math.sqrt(meta.genres.length));
      for(const writer of authorIndex.get(meta.id)||Catalog.cachedAuthors(meta.id)){seenAuthors.set(writer.id,writer.name);bump(authors,writer.id,weight);}
      if(weight>0)for(const word of tokens(meta.summary))bump(descriptors,word,weight);
    }
    for(const genre of options.excluded)genres.delete(genre);
    return {genres,authors,formats,words:new Set(top(descriptors,45).map(([word])=>word)),seeds:unique(seeds,t=>t.id)};
  }
  function genreName(id){return Catalog.knownGenres.get(id)?.name||'';}
  window.tasteSummary=()=>{
    const signal=model();
    return {genres:top(signal.genres,5).map(([id])=>genreName(id)).filter(Boolean),
      authors:top(signal.authors,5).map(([id])=>seenAuthors.get(id)).filter(Boolean)};
  };
  async function enrich(t,includeAuthors=false){
    try{
      const meta=await Catalog.resolve(t);
      if(!meta)return null;
      if(includeAuthors&&!authorIndex.has(meta.id)){
        try{authorIndex.set(meta.id,await Catalog.authors(meta.id));}catch{}
      }
      return meta;
    }catch{return null;}
  }
  const readingNames=new Set();
  function rebuildReadingNames(){
    readingNames.clear();
    for(const t of [...Object.values(ReadingStats.statuses()).filter(t=>t.shelf==='Дроп'||t.shelf==='Прочитано'),...library.flatMap(entry=>entry.snap?.title?[entry.snap]:[])])
      for(const name of titles(t))readingNames.add(normalizeTitle(name));
  }
  function hidden(t){
    return (window.SearchPlus&&!SearchPlus.suitable(t))||options.dismissed.includes(t.id)||options.read.includes(t.id)||t.genres.some(g=>options.excluded.includes(g.id))
      ||titles(t).some(name=>readingNames.has(normalizeTitle(name)));
  }
  function overlap(a,b){
    if(!a.size||!b.size)return 0;
    let n=0;
    for(const item of a)if(b.has(item))n++;
    return n/Math.sqrt(a.size*b.size);
  }
  function rank(t,interest,seedLinks,popular){
    const labels=[],positives=top(interest.genres,10);
    const total=positives.reduce((sum,[,weight])=>sum+weight,0);
    const tagged=t.genres.length?t.genres:t.queryGenre?[{id:t.queryGenre,name:genreName(t.queryGenre)}]:[];
    const related=tagged.filter(g=>(interest.genres.get(g.id)||0)>0);
    const affinity=tagged.reduce((sum,g)=>sum+Math.max(0,interest.genres.get(g.id)||0),0);
    const avoid=t.genres.reduce((sum,g)=>sum+Math.max(0,-(interest.genres.get(g.id)||0)),0);
    const genreFit=total&&tagged.length?Math.min(1,affinity/(total*.57)):0;
    const writers=(authorIndex.get(t.id)||Catalog.cachedAuthors(t.id)).filter(p=>(interest.authors.get(p.id)||0)>0);
    const storyFit=overlap(tokens(t.summary),interest.words);
    const seed=seedLinks.get(t.id);
    const formatFit=(interest.formats?.get(t.kind)||0)>0 ? 0.12 : 0;
    const measured=!!(total||interest.authors.size||interest.words.size||interest.seeds.length);
    const fit=Math.max(0,Math.min(1,Math.max(genreFit*.83,(seed?.strength||0)*.62)+Math.min(.18,writers.length*.18)+storyFit*.19-
      (total?Math.min(.24,avoid/total*.3):0)));
    if(related.length)labels.push('Жанры и темы: '+related.slice(0,3).map(g=>g.name).join(', '));
    if(writers.length)labels.push('Автор: '+writers.map(p=>p.name).join(', '));
    if(seed)labels.push('Похоже на «'+seed.title+'» по подборке Shikimori');
    if(storyFit>=.12)labels.push('Общие темы в описаниях');
    if(!labels.length)labels.push(popular.has(t.id)?'Популярно на Shikimori':t.score?'Высокая оценка читателей':'За пределами привычных подборок');
    const quality=(t.score||0)/10*(t.votes?Math.min(1,Math.log10(t.votes+1)/3):.72);
    return {t,fit,percent:measured&&(tagged.length||writers.length||seed)?Math.round(fit*100):null,
      score:fit*3+formatFit+quality*.85+(popular.has(t.id)?.15:0),labels,seed,genreFit};
  }
  function makeCard(t,info={},mode='title'){
    const card=text('article','','catalogCard');
    const open=action('' ,()=>openTitleCard(t),'catalogOpen');
    open.setAttribute('aria-label',t.title);
    const cover=text('span','','catalogCover');
    paintCover(cover,t,metadataSource);
    open.append(cover,text('strong',t.title));
    const details=[info.relation,Catalog.statusNames[t.status],t.score?scoreText(t.score):null].filter(Boolean);
    card.append(open);
    if(details.length)card.append(text('small',details.join(' · '),'catalogMeta'));
    if(info.current){card.classList.add('currentWork');card.setAttribute('aria-current','true');}
    if(info.percent!=null)card.append(text('small',info.percent+'% совпадения','matchPercent'));
    if(info.labels?.length&&mode!=='profile'){
      const reason=text('details','','catalogReasons');reason.append(text('summary','Почему рекомендовано'));
      for(const label of info.labels)reason.append(text('p',label));card.append(reason);
    }
    if(mode==='profile'){
      const addons=text('div','','catalogTools');
      const menu=action('Подробнее',()=>openInfo('Рекомендация',body=>{
        body.append(text('p',t.title));
        for(const label of info.labels||[])body.append(text('p',label,'note'));
        if(info.sources?.length)body.append(text('p',info.sources.join(' · '),'note'));
        for(const [field,label] of [['dismissed','Не интересно'],['read','Уже прочитано']]){
          body.append(action(label,()=>{
            options[field]=unique([...options[field],t.id],id=>id);
            if(field==='read')ReadingStats.setStatus(t,'Прочитано');
            persist();
            for(const view of cardsById.get(t.id)||[]){
              const parent=view.parentElement?.closest('.personalPanel');
              view.remove();
              if(parent&&!parent.querySelector('.catalogCard')&&!parent.querySelector('.continueRow'))parent.remove();
            }
            cardsById.delete(t.id);$('infoDialog').close();
          },'suiteButton'));
        }
      }),'suiteButton');
      addons.append(menu);card.append(addons);
      if(!cardsById.has(t.id))cardsById.set(t.id,new Set());
      cardsById.get(t.id).add(card);
    }
    return card;
  }
  function carousel(rows,mode='title'){
    const track=text('div','','catalogTrack');
    for(const {t,...info} of rows)track.append(makeCard(t,info,mode));
    return track;
  }
  function allList(label,rows,mode){
    openInfo(label,box=>{
      const list=text('div','','catalogGrid');
      for(const {t,...info} of rows)list.append(makeCard(t,info,mode));box.append(list);
    });
  }
  function panel(label,rows,mode,limit=8){
    if(!rows.length)return null;
    const section=text('section','','personalPanel'),header=text('div','','suiteHeading');
    const arrow=action('Показать все',()=>allList(label,rows,mode),'sectionArrow');
    window.Experience?.iconControl(arrow,'arrow','Все · '+label);
    header.append(text('h2',label),arrow);
    section.append(header,carousel(rows.slice(0,limit),mode));return section;
  }
  function continuePanel(){
    const rows=[...library].sort((a,b)=>b.time-a.time).filter(e=>e.snap&&readingSource(e.snap)
      &&!savedTitles.some(t=>['Дроп','Прочитано'].includes(t.shelf)&&ReadingStats.resolveSeriesKey(t)===e.key)).slice(0,8);
    if(!rows.length)return null;
    const section=text('section','','personalPanel');
    section.append(text('h2','Продолжить чтение'));
    const track=text('div','','continueTrack');
    for(const {snap} of rows){
      const card=text('article','','continueRow');
      const cover=text('span','','continueCover');
      const title=cleanReadingTitle(snap);
      paintCover(cover,{...snap,title,hintCover:hintCover(snap)},metadataSource);
      const info=text('div','','continueCopy');info.append(text('strong',title));
      const page=snap.pageCount?'Страница '+(Math.max(0,Number(snap.page)||0)+1)+' из '+snap.pageCount:'';
      info.append(text('small',[snap.v?'Том '+snap.v:'',snap.n?'Глава '+snap.n:'',page].filter(Boolean).join(' · '),'note'));
      if(snap.pageCount){
        const meter=document.createElement('progress');meter.max=snap.pageCount;
        meter.value=Math.min(meter.max,Math.max(0,(Number(snap.page)||0)+(Number(snap.fraction)||0)));
        meter.setAttribute('aria-label','Прогресс чтения · '+title);info.append(meter);
      }
      const resume=action('Продолжить',()=>resumeAt(snap,'home'),'suitePrimary');
      resume.setAttribute('aria-label','Продолжить · '+title);info.append(resume);
      card.append(cover,info);track.append(card);
    }
    section.append(track);return section;
  }
  let sourceQueue=Promise.resolve(),sourceJobs=0;
  function verify(t){
    if(sourceJobs>=12)return Promise.resolve([]);
    sourceJobs++;
    const job=sourceQueue.then(()=>Catalog.availability(t));
    sourceQueue=job.catch(()=>[]);
    return job.finally(()=>sourceJobs--);
  }
  async function collectHome(revision){
    const input=signals();
    const pool=new Map(), seeds=new Map(), popular=new Set(), recentIds=new Set(), gemIds=new Set();
    const readEvidence=new Set([...chaptersByTitle().keys(),...library.filter(e=>(e.snap?.page||0)>0).map(e=>e.key),...Object.entries(ReadingStats.statuses()).filter(([,row])=>row.shelf==='Прочитано').map(([key])=>key)]);
    function put(rows,ids,queryGenre){for(const row of rows){const old=pool.get(row.id);pool.set(row.id,{...old,...row,queryGenre:queryGenre||old?.queryGenre});ids?.add(row.id);}}
    const take=(promise,onSuccess)=>promise.then(onSuccess).catch(()=>{});
    await take(Catalog.list({order:'popularity'}),rows=>put(rows,popular));
    const first=()=>homeRevision===revision;
    if(!first())return null;
    let interest=model(input);
    let preferred=top(interest.genres,3).map(([id])=>id);
    if(!input.length&&!options.liked.length&&!homeData&&!options.excluded.length){
      const initial=[...pool.values()].filter(t=>(!window.SearchPlus||SearchPlus.suitable(t))&&!options.dismissed.includes(t.id)&&!options.read.includes(t.id)).slice(0,10).map(t=>rank(t,interest,new Map(),popular));
      if(initial.length)renderHome([['Рекомендуем лично вам',initial]],true);
    }
    const seedInputs=input.filter(row=>row.weight>0).sort((a,b)=>Number(readEvidence.has(ReadingStats.resolveSeriesKey(b.t)))-Number(readEvidence.has(ReadingStats.resolveSeriesKey(a.t)))).slice(0,4);
    for(const row of seedInputs){if(!first())return null;await enrich(row.t,true);}
    for(const row of input.filter(row=>row.weight<0).slice(0,2)){if(!first())return null;await enrich(row.t);}
    interest=model(input);preferred=top(interest.genres,3).map(([id])=>id);
    if(!first())return null;
    const filters=preferred.length?{genre:String(preferred[0])}:{};
    await Promise.all([
      take(Catalog.list({order:'ranked',score:'7.5',page:'2',...filters}),rows=>put(rows,gemIds,preferred[0])),
      preferred.length?take(Catalog.list({order:'aired_on',...filters}),rows=>put(rows,recentIds,preferred[0])):Promise.resolve(),
      preferred.length?take(Catalog.list({order:'popularity',genre:preferred.slice(0,3).map(id=>'-'+id).join(',')}),rows=>put(rows)):Promise.resolve(),
      ...interest.seeds.slice(0,2).map((seed,i)=>take(Catalog.nearby(seed.id,'similar'),rows=>{
        put(rows);
        rows.slice(0,12).forEach((t,index)=>{
          const strength=Math.max(.35,1-index*.04-i*.07);
          if(strength>(seeds.get(t.id)?.strength||0))seeds.set(t.id,{title:seed.title,strength,hasRead:readEvidence.has(ReadingStats.resolveSeriesKey(seed))});
        });
      }))
    ]);
    if(!first())return null;
    const hot=[...pool.values()].sort((a,b)=>Number(seeds.has(b.id))-Number(seeds.has(a.id))||(b.score||0)-(a.score||0));
    const inspect=unique([
      ...hot.filter(t=>gemIds.has(t.id)).slice(0,4),...hot.filter(t=>recentIds.has(t.id)).slice(0,3),
      ...hot.filter(t=>seeds.has(t.id)).slice(0,4),...hot.filter(t=>popular.has(t.id)).slice(5,9)
    ],t=>t.id).slice(0,options.excluded.length?15:11);
    for(const candidate of inspect){
      if(!first())return null;
      const full=await enrich({...candidate,catalogId:candidate.id},interest.authors.size>0);
      if(full)pool.set(full.id,{...candidate,...full});
    }
    rebuildReadingNames();
    const ranked=[...pool.values()].filter(t=>!hidden(t)).map(t=>rank(t,interest,seeds,popular)).sort((a,b)=>b.score-a.score||a.t.id-b.t.id);
    const unavailableGenres=new Set(options.excluded);
    const genreLimited=row=>unavailableGenres.size===0||row.t.genres.length>0;
    const used=new Set(),usedNames=new Set();
    function allocate(items,count){
      const out=[];
      for(const row of items){
        const name=normalizeTitle(row.t.title);
        if(!genreLimited(row)||used.has(row.t.id)||usedNames.has(name))continue;
        out.push(row);used.add(row.t.id);usedNames.add(name);
        if(out.length>=count)break;
      }
      return out;
    }
    const recent=[...chaptersByTitle().values()].filter(r=>r.at>options.resetAt).sort((a,b)=>b.at-a.at)[0];
    const latest=recent?allocate(ranked.filter(r=>r.seed?.hasRead&&normalizeTitle(r.seed.title)===normalizeTitle(recent.title)),4):[];
    const based=allocate(ranked.filter(r=>r.seed?.hasRead),6);
    const fresh=allocate(ranked.filter(r=>recentIds.has(r.t.id)&&r.t.year>=yearAgo()&&(r.t.genres.some(g=>preferred.includes(g.id))||preferred.includes(r.t.queryGenre))).sort((a,b)=>String(b.t.aired).localeCompare(String(a.t.aired))),6);
    const gems=allocate(ranked.filter(r=>gemIds.has(r.t.id)&&!popular.has(r.t.id)&&r.t.votes>=10&&r.t.votes<=3500&&r.t.score>=7.5).sort((a,b)=>b.t.score-a.t.score),6);
    const discovery=allocate(ranked.filter(r=>r.t.genres.length&&r.genreFit<.25&&r.t.score>=6.8),6);
    const completed=allocate(ranked.filter(r=>r.t.status==='released'&&r.genreFit>0),5);
    const personal=allocate(ranked,10);
    if(!personal.length){const rescue=discovery.length?discovery:fresh.length?fresh:gems;personal.push(...rescue.splice(0,4));}
    const short=allocate(ranked.filter(r=>r.t.status==='released'&&r.t.chapters>0&&r.t.chapters<=25),4);
    const long=allocate(ranked.filter(r=>r.t.chapters>=150),4);
    const groups=[['Короткие произведения',short],['Длинные серии',long],['Рекомендуем лично вам',personal],['На основе прочитанного',based],['Похожие на последнее прочитанное',latest],['Новинки в любимых жанрах',fresh],['Завершённые для вас',completed],['Скрытые жемчужины',gems],['Открыть для себя новое',discovery]];
    return groups;
  }
  function renderHome(groups,loading=false){
    if(screen!=='home'||$('welcome').hidden||$('home').dataset.view==='catalog')return;
    const box=$('personalHome');box.hidden=false;box.replaceChildren();cardsById.clear();
    const nodes=new Map();
    const resume=continuePanel();
    if(resume)nodes.set('Продолжить чтение',resume);
    for(const [name,rows] of groups){
      const section=panel(name,rows,'profile');
      if(section)nodes.set(name,section);
    }
    for(const [name,rows] of editorialRows){
      const section=panel(name,rows,'title',8);
      if(section)nodes.set(name,section);
    }
    box.append(...(window.Experience?.homeBlocks(nodes)||nodes.values()));
    if(loading&&!nodes.size){
      const skeleton=text('div','','browseSkeleton');
      skeleton.setAttribute('aria-label','Подборки загружаются');
      for(let i=0;i<4;i++)skeleton.append(text('i'));
      box.append(skeleton);
    }else if(!nodes.size)box.append(action('Обновить рекомендации',()=>showHome(true),'suiteButton'));
    if(!editorialLoaded)void loadEditorial();
  }
  const editorialRows=new Map();
  let editorialLoaded=false,editorialRunning=false;
  try{
    const archive=JSON.parse(localStorage.getItem('mangaHomeRowsV2')||'null');
    for(const [name,items] of archive?.rows||[])editorialRows.set(name,items);
    editorialLoaded=!!archive&&Date.now()-archive.at<3600000;
  }catch{}
  async function loadEditorial(){
    if(editorialRunning||navigator.onLine===false)return;
    editorialRunning=true;
    const weekly=Date.now()-7*86400000;
    const tasks=[
      ['Популярное сейчас',Catalog.list({order:'popularity'})],
      ['Новинки недели',Catalog.list({order:'aired_on',season:String(new Date().getFullYear())}).then(rows=>rows.filter(t=>+new Date(t.aired)>=weekly))],
      ['Недавно обновлённые',OpenCatalogs.recent()],
      ['Завершённые произведения',Catalog.list({order:'popularity',status:'released'})]
    ];
    await Promise.all(tasks.map(async ([name,job])=>{
      try{
        const items=await job;
        editorialRows.set(name,items.slice(0,12).map(t=>({t,score:t.score||0})));
      }catch{}
    }));
    editorialRunning=false;editorialLoaded=true;
    if(editorialLoaded){
      try{localStorage.setItem('mangaHomeRowsV2',JSON.stringify({at:Date.now(),rows:[...editorialRows]}));}catch{}
    }
    if(screen==='home'&&!$('welcome').hidden&&$('home').dataset.view==='home')renderHome(homeData||[]);
  }

  const feedCacheKey='mangaPersonalCardsV1';
  function feedFingerprint(){
    return JSON.stringify([options,window.SourceManager?.enabled().map(s=>s.name),signals().map(({t,weight})=>[ReadingStats.resolveSeriesKey(t),Math.round(weight*100)])]);
  }
  function saveFeed(fingerprint,groups){
    try{localStorage.setItem(feedCacheKey,JSON.stringify({fingerprint,at:Date.now(),groups}));}catch{}
  }
  async function showHome(force){
    if(screen!=='home'||$('welcome').hidden||$('home').dataset.view==='catalog')return;
    const stamp=String(homeRevision);
    if(!force&&homeStamp===stamp&&homeData){renderHome(homeData);return;}
    const fingerprint=feedFingerprint();
    if(!force&&!homeData){
      try{
        const cached=JSON.parse(localStorage.getItem(feedCacheKey)||'null');
        if(cached?.fingerprint===fingerprint&&Array.isArray(cached.groups)){
          homeData=cached.groups;renderHome(homeData);
          if(navigator.onLine===false||cached.at>Date.now()-2*3600000){homeStamp=stamp;return;}
        }
      }catch{}
    }
    if(navigator.onLine===false){renderHome(homeData||[]);return;}
    if(homeRunning){homeQueued=true;return;}
    homeRunning=true;const revision=homeRevision;
    renderHome(homeData||[],true);
    try{
      const groups=await collectHome(revision);
      if(!groups||revision!==homeRevision)return;
      homeData=groups;homeStamp=stamp;saveFeed(fingerprint,groups);renderHome(groups);
      const topRows=groups.flatMap(([,rows])=>rows.slice(0,2));
      await Promise.all(topRows.map(async row=>{
        row.sources=await verify(row.t);
        for(const view of cardsById.get(row.t.id)||[]){
          const node=view.querySelector('.catalogTools small');
          if(node&&row.sources.length)node.textContent=row.sources.join(' · ');
        }
      }));
      for(const [,rows] of groups)rows.sort((a,b)=>Number(!!b.sources?.length)-Number(!!a.sources?.length)||b.score-a.score);
      if(revision===homeRevision){
        saveFeed(fingerprint,groups);
        if(screen==='home'&&!$('welcome').hidden&&scrollY<160)renderHome(groups);
      }
    }finally{
      homeRunning=false;
      if(homeQueued||revision!==homeRevision){homeQueued=false;if(screen==='home'&&!$('welcome').hidden)showHome(false);}
    }
  }
  function openInterests(){
    show('interests');
    const body=$('interestsBody');
    body.replaceChildren(text('p','Выбор жанров необязателен. Профиль хранится на этом устройстве.','note'));
    const filter=document.createElement('input');
    filter.type='search';filter.placeholder='Найти жанр';filter.setAttribute('aria-label','Найти жанр');filter.className='genreQuery';
    const list=text('div','','genresList'),status=text('p','Загружаем жанры…','note');
    body.append(filter,list,status);
    const reset=action('Сбросить персональные рекомендации',()=>openInfo('Сбросить рекомендации?',box=>{
      box.append(text('p','Будут сброшены любимые и исключённые жанры, скрытые рекомендации и накопленный профиль интересов.'));
      box.append(action('Сбросить',()=>{
        options={...empty(),resetAt:Date.now()};changedAt.clear();homeData=null;persist();$('infoDialog').close();openInterests();
      },'suitePrimary'));
    }),'suiteButton');
    body.append(reset);
    Catalog.genres().then(genres=>{
      if(!list.isConnected)return;
      status.textContent='';
      function draw(){
        const query=normalizeTitle(filter.value);list.replaceChildren();
        const sorted=[...genres].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
        for(const genre of sorted){
          if(query&&!normalizeTitle(genre.name).includes(query))continue;
          const row=text('div','','genreRow'),select=document.createElement('select');
          select.setAttribute('aria-label',genre.name);
          for(const [value,label] of [['','Любой'],['liked','Любимый'],['excluded','Исключить']])select.add(new Option(label,value));
          select.value=options.liked.includes(genre.id)?'liked':options.excluded.includes(genre.id)?'excluded':'';
          select.onchange=()=>{
            options.liked=options.liked.filter(id=>id!==genre.id);options.excluded=options.excluded.filter(id=>id!==genre.id);
            if(select.value)options[select.value].push(genreTag(genre.id));
            persist();
          };
          row.append(text('span',genre.name),select);list.append(row);
        }
      }
      filter.oninput=draw;draw();
    }).catch(()=>{status.replaceChildren(text('span','Не удалось загрузить жанры. '),action('Повторить',openInterests,'suiteButton'));});
  }
  $('interestsToggle').onclick=openInterests;
  $('homePersonal').onclick=()=>{$('personalHome').hidden=false;showHome(false);$('personalHome').scrollIntoView({block:'start',behavior:'smooth'});};
  function openTitleCard(t){
    if($('infoDialog').open)$('infoDialog').close();
    if(screen==='details'&&selected){
      if(lastDetail?.id===t.id)return;
      const picker=$('editionSelect');
      detailStack.push({selection:selected,parent:detailsParent,scroll:scrollY,edition:$('detailEdition').hidden?null:{options:[...picker.options].map(option=>option.cloneNode(true)),value:picker.value,change:picker.onchange}});
    }else detailStack=[];
    detailsParent='home';
    const target={...t,catalogId:t.id,format:releaseFormat(t)};
    selected={s:metadataSource,t:target,rows:[]};session++;
    show('details');renderChapters(metadataSource,target,[]);
    $('chapterEmpty').hidden=true;
    $('chapters').replaceChildren(action('Найти главы в источниках',()=>{
      detailStack=[];
      goHome();chosen=target;$('query').value=target.title;syncClear();$('search').requestSubmit();
    },'suitePrimary'));
  }
  window.restoreRelatedParent=()=>{
    const previous=detailStack.pop();
    if(!previous)return false;
    const {selection,parent,scroll,edition}=previous;
    detailsParent=parent;selected=selection;
    show('details');renderChapters(selection.s,selection.t,selection.rows);
    if(selection.s===metadataSource){
      $('chapterEmpty').hidden=true;
      $('chapters').replaceChildren(action('Найти главы в источниках',()=>{
        detailStack=[];
        goHome();chosen=selection.t;$('query').value=selection.t.title;syncClear();$('search').requestSubmit();
      },'suitePrimary'));
    }
    if(edition){
      const picker=$('editionSelect');picker.replaceChildren(...edition.options);picker.value=edition.value;picker.onchange=edition.change;$('detailEdition').hidden=false;
    }
    scrollTo(0,scroll);return true;
  };
  function ratingControl(title){
    const row=text('label','','personalRating'),select=document.createElement('select');
    select.setAttribute('aria-label','Ваша оценка');
    select.add(new Option('Без оценки','0'));
    for(let n=1;n<=10;n++)select.add(new Option(n+' / 10',String(n)));
    select.value=String(ReadingStats.rating(title));
    select.onchange=()=>ReadingStats.rate(title,Number(select.value));
    row.append(text('span','Моя оценка'),select);return row;
  }
  function numbered(rows,current){
    const list=text('ol','','workOrder');
    for(const t of rows){
      const item=text('li','');
      if(t.id===current){item.className='currentWork';item.setAttribute('aria-current','true');}
      const link=action(t.title,()=>openTitleCard(t),'orderLink');
      if(t.id===current)link.disabled=true;
      item.append(link);list.append(item);
    }
    return list;
  }
  function orderPanel(title,related,version){
    const summary=Catalog.chronology(title.id);
    if(!summary&&!related.some(r=>r.type==='prequel'||r.type==='sequel'))return null;
    const area=text('details','','detailPanel'),menu=text('div','','graphTools'),content=text('div','','orderContent');
    area.append(text('summary','Порядок чтения'),menu,content);
    let shown=0;
    async function select(mode){
      const revision=++shown;
      for(const button of menu.children)button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
      content.replaceChildren(text('p','Загружаем порядок…','note'));
      const current=()=>version===detailRevision&&revision===shown&&area.isConnected;
      try{
        if(mode==='chrono'){
          if(!summary){content.replaceChildren(text('p','Подтверждённая хронология событий для этого произведения не найдена.','note'));return;}
          const rows=await Promise.all(summary.ids.map(id=>Catalog.get(id)));
          if(!current())return;
          if(rows.some(row=>!row))throw Error('Источник вернул неполные данные.');
          const link=action(summary.label,()=>App.openSite(summary.url),'suiteButton');
          content.replaceChildren(numbered(rows,title.id),link);
        }else{
          const sequence=await Catalog.readingOrder(title,related);
          if(!current())return;
          if(sequence.rows.length<2){content.replaceChildren(text('p','У этой ветки нет однозначной последовательности.','note'));return;}
          content.replaceChildren(numbered(sequence.rows,title.id),text('p',sequence.partial?
            'Подтверждённый фрагмент цепочки. Ветвления и непроверенные произведения пропущены.':'Основная цепочка по предысториям и продолжениям Shikimori.','note'));
        }
      }catch{if(current())content.replaceChildren(text('p','Порядок загрузить не удалось.','note'),action('Повторить',()=>select(mode),'suiteButton'));}
    }
    for(const [mode,label] of [['recommended','Рекомендуемый'],['chrono','Хронология событий']]){
      const button=action(label,()=>select(mode),'suiteButton');button.dataset.mode=mode;menu.append(button);
    }
    area.ontoggle=()=>{if(area.open&&!shown)select('recommended');};
    return area;
  }
  function detailsPanel(label,slot){
    const details=text('details','','detailPanel');
    details.append(text('summary',label),slot);return details;
  }
  let detailObserver=null;
  async function renderExtras(t,s,force=false){
    const holder=$('seriesExtras');
    const key=(s?.name||'')+'|'+t.id+'|'+t.title;
    if(!force&&key===detailsKey)return;
    detailObserver?.disconnect();detailObserver=null;
    detailsKey=key;const version=++detailRevision;
    const current=()=>version===detailRevision;
    lastDetail=null;holder.replaceChildren(ratingControl(t));
    const extra=text('div','','seriesPanels');
    const relatedSlot=text('div','','relatedSlot'),similarSlot=text('div','','similarSlot');
    extra.append(relatedSlot,similarSlot);holder.append(extra);
    const retry=()=>action('Повторить',()=>renderExtras(t,s,true),'suiteButton');
    for(const slot of [relatedSlot,similarSlot])slot.append(text('p','Загружаем сведения…','note'));
    if(!window.SearchPlus.visible(t)){
      for(const slot of [relatedSlot,similarSlot])slot.replaceChildren(text('p','Эта подборка скрыта настройками видимости.','note'));
      return;
    }
    if(s===mango&&t.sourceGenres?.some(g=>/^(?:18\+|эротика|хентай|hentai|erotica)$/i.test(g))){
      relatedSlot.replaceChildren(text('p','Источник не указал связи и порядок чтения.','note'));
      const load=async()=>{
        const excluded=options.excluded.map(id=>Catalog.knownGenres.get(id)?.name);
        let accepted=[];
        const eligible=item=>item.id!==t.id&&!SourceManager.sameWork(t,item)&&
          !options.dismissed.includes(item.id)&&!options.read.includes(item.id)&&
          excluded.every(name=>name&&!item.sourceGenres.includes(name));
        let failed=false;
        try{
          const matches=await mango.genreMatches(t);
          accepted=unique(matches.filter(eligible),item=>normalizeTitle(item.title)).slice(0,8);
        }catch{failed=true;}
        const candidates=accepted.length?[]:t.similarCandidates||[];
        for(let i=0;i<candidates.length&&current();i+=2){
          const batch=await Promise.allSettled(candidates.slice(i,i+2).map(async hint=>{
            const hits=await lookup(mango,hint.title);
            return hits.find(item=>item.id===hint.id);
          }));
          for(const result of batch){
            if(result.status==='rejected'){failed=true;continue;}
            const item=result.value;
            if(item&&eligible(item)&&item.sourceGenres.some(g=>/^(?:18\+|эротика|хентай|hentai|erotica)$/i.test(g))&&
               !accepted.some(other=>SourceManager.sameWork(other,item)))accepted.push(item);
          }
          if(accepted.length>=6)break;
        }
        if(!current())return;
        if(!accepted.length){
          similarSlot.replaceChildren(text('p',failed?'Источник не ответил на проверку рекомендаций.':'Источник пока не предложил похожих произведений с подтверждённой возрастной категорией.','note'),retry());
          return;
        }
        const track=text('div','','catalogTrack');
        for(const item of accepted){
          const card=action('',()=>SourceManager.openWork({t:item,entries:[{s:mango,t:item}],coverSource:mango}),'catalogOpen');
          const cover=text('span','','catalogCover');
          const tile=text('article','','catalogCard');
          card.append(cover,text('strong',item.title));tile.append(card);track.append(tile);paintCover(cover,item,mango);
        }
        similarSlot.replaceChildren(track);
      };
      const observer=new IntersectionObserver(entries=>{
        if(!entries.some(entry=>entry.isIntersecting))return;
        observer.disconnect();void load();
      });
      detailObserver?.disconnect();detailObserver=observer;observer.observe(similarSlot);
      return;
    }
    function offlineSuggestions(slot,kind){
      const catalog=window.GitHubCatalog;
      const matches=catalog?.metadata(t.title).filter(row=>SourceManager.sameWork(t,row))||[];
      if(matches.length!==1)return false;
      const source=matches[0],linked=new Set((source.related||[]).map(row=>row.work));
      const items=new Map(catalog.current().doc.manga.map(row=>[row.id,row]));
      const actions=[];
      for(const row of source[kind]||[]){
        const item=items.get(row.work);
        if(!item||item.id===source.id||!SearchPlus.visible(item))continue;
        if(kind==='similar'&&(linked.has(item.id)||SearchPlus.suitable(source)&&!SearchPlus.suitable(item)))continue;
        const name=kind==='similar'?item.title:({sequel:'Продолжение',prequel:'Предыстория'}[row.kind]||'Связанное произведение')+' · '+item.title;
        actions.push(action(name,()=>SourceManager.openWork({t:item,entries:catalog.entries(item),coverSource:metadataSource}),'suiteButton'));
      }
      if(actions.length)slot.replaceChildren(...actions);
      return actions.length>0;
    }
    let doc,failed=false;
    try{doc=await Catalog.resolve(t);}catch{failed=true;}
    if(!current())return;
    if(!doc){
      for(const [slot,kind] of [[relatedSlot,'related'],[similarSlot,'similar']]){
        if(!offlineSuggestions(slot,kind))slot.replaceChildren(text('p',failed?'Каталог метаданных недоступен.':kind==='related'?'Для этого издания пока нет подтверждённых связей.':'Пока нет проверенных рекомендаций для этого произведения.','note'),retry());
      }
      return;
    }
    lastDetail=doc;
    window.Experience?.detailsMeta(doc);
    if(window.Experience)void Catalog.authors(doc.id).then(authors=>{if(current())Experience.detailsMeta(doc,authors);}).catch(()=>{});
    if(!$('editionSynopsisBody').textContent)window.SourceManager?.synopsis(doc.summary);
    const [related,similar]=await Promise.allSettled([Catalog.nearby(doc.id,'related'),Catalog.nearby(doc.id,'similar')]);
    if(!current())return;
    relatedSlot.replaceChildren();
    if(related.status==='fulfilled'){
      const rows=unique(related.value.filter(r=>r.t.id!==doc.id),r=>r.t.id);
      if(rows.length){
        const links=detailsPanel('Связанные произведения',carousel(rows.map(r=>({t:r.t,relation:r.label}))));
        links.open=$('details').dataset.detailTab==='related';
        relatedSlot.append(links);
      }
      const order=orderPanel(doc,rows,version);
      if(order)relatedSlot.append(order);
      if(!relatedSlot.childElementCount)relatedSlot.append(text('p','Связанные произведения не найдены.','note'));
    }
    if(similar.status==='fulfilled'){
      const seedLinks=new Map(similar.value.map((t,i)=>[t.id,{title:doc.title,strength:Math.max(.35,1-i*.035)}]));
      const profile={formats:new Map([[doc.kind,1]]),genres:new Map(doc.genres.map(g=>[g.id,1])),authors:new Map(),words:tokens(doc.summary),seeds:[doc]};
      let candidates=similar.value;
      if(!candidates.length&&doc.genres.length){
        try{candidates=await Catalog.list({genre:String(doc.genres[0].id),kind:doc.kind,order:'ranked',limit:'12'});}catch{}
      }
      if(!current())return;
      {
        const hydrated=await Promise.all(candidates.slice(0,8).map(row=>row.genres?.length?row:enrich({...row,catalogId:row.id})));
        if(!current())return;
        candidates=hydrated.filter(row=>row?.genres?.length);
      }
      similarSlot.replaceChildren();
      const relatedIds=new Set(related.status==='fulfilled'?related.value.map(r=>r.t.id):[]);
      const docs=unique(candidates.filter(row=>SearchPlus.visible(row)&&(!SearchPlus.suitable(doc)||SearchPlus.suitable(row))&&!relatedIds.has(row.id)&&row.id!==doc.id&&!Catalog.keyOf(row).some(k=>Catalog.keyOf(doc).includes(k))
        &&!options.dismissed.includes(row.id)&&!options.read.includes(row.id)
        &&(!options.excluded.length||row.genres.length&&!row.genres.some(g=>options.excluded.includes(g.id)))),row=>row.id);
      const rows=docs.map(row=>({...rank(row,profile,seedLinks,new Set()),percent:null})).sort((a,b)=>b.score-a.score);
      const items=panel('Вам может понравиться',rows,'title',8);
      if(items){
        similarSlot.append(items);
        const observer=new IntersectionObserver(entries=>{
          if(!entries.some(entry=>entry.isIntersecting))return;
          observer.disconnect();
          void (async()=>{
            const own=await enrich({...doc,catalogId:doc.id},true);
            if(!own||!current())return;
            for(const writer of authorIndex.get(doc.id)||Catalog.cachedAuthors(doc.id))profile.authors.set(writer.id,1);
            const hydrated=await Promise.all(docs.slice(0,3).map(row=>enrich({...row,catalogId:row.id},profile.authors.size>0)));
            if(!current())return;
            const updated=docs.map(row=>hydrated.find(full=>full?.id===row.id)||row)
              .map(row=>({...rank(row,profile,seedLinks,new Set()),percent:null})).sort((a,b)=>b.score-a.score);
            if(!items.contains(document.activeElement))items.replaceWith(panel('Вам может понравиться',updated,'title',8));
          })();
        },{rootMargin:'60px'});
        detailObserver=observer;observer.observe(items);
      }
    }
    if(!similarSlot.childElementCount&&similar.status==='fulfilled')similarSlot.append(text('p','Подходящие рекомендации пока не найдены.','note'),retry());
    if(related.status==='rejected'||similar.status==='rejected'){
      if(related.status==='rejected')relatedSlot.append(text('p','Не удалось загрузить связи.','note'),retry());
      if(similar.status==='rejected')similarSlot.replaceChildren(text('p','Не удалось загрузить рекомендации.','note'),retry());
    }
  }
  window.currentSeriesChanged=(t,s)=>{
    if(screen==='details')renderExtras(t,s);
  };
  window.personalChanged=()=>{
    if(screen==='details'&&selected)changedAt.set(selected.t.title,Date.now());
    invalidate();
  };
  window.screenChanged=id=>{
    ReadingStats.changed(id);
    if(id==='details'&&selected)renderExtras(selected.t,selected.s);
    if(id==='home'){
      if(!$('welcome').hidden){detailStack=[];detailsKey='';homeTimer=setTimeout(()=>showHome(false),180);}
      else $('personalHome').hidden=true;
    }
    if(id!=='appearance')Appearance.apply();
  };
  if(!$('welcome').hidden)homeTimer=setTimeout(()=>showHome(false),500);
  return {rank,model,signals,showHome};
})();
