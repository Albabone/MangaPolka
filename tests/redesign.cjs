const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const live = path.resolve(__dirname, '../assets');
const baseline = process.env.BASELINE_ASSETS;
const origin = 'http://127.0.0.1:8778';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==','base64');
const browseTitles = ['Берсерк','Вагабонд','Хвост Феи','Стальной алхимик','Королевство','Сага о Винланде'];
const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
async function openPage(browser,root,large=false) {
  const page = await browser.newPage({...devices['Galaxy S9+'],defaultBrowserType:undefined});
  page.setDefaultTimeout(7500);
  const errors = [],offlineRequests=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route(origin+'/**',async request=>{
    const url=new URL(request.request().url()),name=path.basename(url.pathname);
    if(url.pathname==='/page')return request.fulfill({status:404});
    if(url.pathname==='/offline'){offlineRequests.push(url.searchParams.get('image'));return request.fulfill({contentType:'image/png',body:pixel});}
    const kind={'.js':'application/javascript','.css':'text/css','.html':'text/html'}[path.extname(name)];
    try{return request.fulfill({contentType:kind+'; charset=utf-8',body:await fs.readFile(path.join(root,name))});}
    catch{return request.fulfill({status:404});}
  });
  await page.addInitScript(({large,browseTitles})=>{
    if(large&&!localStorage.getItem('savedTitles'))localStorage.setItem('savedTitles',JSON.stringify(
      Array.from({length:5000},(_,i)=>({title:'Полка теста '+String(i).padStart(4,'0'),shelf:'Читаю',updatedAt:5000-i}))));
    localStorage.setItem('menuTourV1','1');
    window.cancelled=[];
    window.App={offlineList:()=>JSON.stringify([{id:'local-long-test',title:'Проверка длинной главы',pages:Array.from({length:300},(_,i)=>i+'.png')}]),theme(){},appearance(){},systemAccent:()=> '#ac76dd',readerOptions(){},readingMode(){},backupLibrary(){return true;},openChiefReader(){window.telegram=true;},
      cancelFetch:id=>cancelled.push(id),
      fetch(id,url){
        const address=new URL(url);
        if(address.hostname==='shikimori.io'&&address.pathname==='/api/mangas'){
          const rows=browseTitles.map((name,i)=>({id:i+1,name,russian:name,kind:'manga',score:8.6,status:'released',chapters:120,
            aired_on:'2026-03-01',image:{},genres:[]}));
          setTimeout(()=>reply(id,JSON.stringify(rows),url,''),20);
        }else setTimeout(()=>reply(id,'[]',url,''),15);
      }};
  },{large,browseTitles});
  const started=Date.now();
  await page.goto(origin+'/index.html',{waitUntil:'domcontentloaded'});
  return {page,errors,offlineRequests,startMs:Date.now()-started};
}
async function bench(browser,root) {
  const data=[];
  for(let i=0;i<5;i++){
    const {page,startMs}=await openPage(browser,root,true);
    const result=await page.evaluate(()=>{
      if(window.Experience){
        const original=LibraryPlus.visible;
        // The baseline and 2.0 use the same local dataset and no source network calls.
        if(typeof original!=='function')throw Error('Missing shelf filter');
      }
      let at=performance.now();
      document.getElementById('savedToggle').click();
      const shelfMs=performance.now()-at,shelfRows=document.querySelectorAll('#savedList .savedLine').length;
      const t={id:'chapter-benchmark',title:'Проверка оглавления'};
      const s={name:'Контрольный источник',ref:'https://example.com'};
      selected={s,t,rows:Array.from({length:1200},(_,i)=>chapter('chapter-'+i,i+1,'1'))};
      show('details');at=performance.now();renderChapters(s,t,selected.rows);
      return {shelfMs,shelfRows,chapterMs:performance.now()-at,chapterRows:document.querySelectorAll('#chapters .chapterRow').length};
    });
    data.push({startMs,...result});
    if(root===live){
      await page.evaluate(()=>show('saved'));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
      await page.waitForFunction(()=>[...document.querySelectorAll('#savedList .savedLine')].some(row=>row.textContent.includes('4999')));
      assert((await page.locator('#savedList .savedLine').count())<100);
    }
    await page.close();
  }
  return Object.fromEntries(Object.keys(data[0]).map(key=>[key,Number(median(data.map(row=>row[key])).toFixed(1))]));
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    if(baseline)console.log(JSON.stringify({baseline:await bench(browser,baseline),redesign:await bench(browser,live)}));
    const {page,errors,offlineRequests}=await openPage(browser,live);
    const menu=page.locator('#bottomNav');
    assert.deepEqual(await menu.locator('button').allTextContents(),['','','','','']);
    assert.deepEqual(await menu.locator('button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label'))),
      ['Главная','Каталог','Моя полка','Обновления','Профиль']);
    const matches=await page.evaluate(()=>[
      SourceManager.sameWork({title:'Fairy Tail'},{title:'Хвост Феи'}),
      SourceManager.sameWork({title:'Fairy Tail'},{title:'FAIRY TAIL+'}),
      SourceManager.sameWork({title:'Fairy Tail'},{title:'Fairy Tail: 100 Years Quest'}),
      SourceManager.sameWork({title:'One Punch Man'},{title:'One Punch Man Webcomic',names:['One Punch Man']})
    ]);
    assert.deepEqual(matches,[true,false,false,false]);
    await page.getByRole('button',{name:'Каталог',exact:true}).click();
    await page.locator('.browseCard').first().waitFor();
    await page.getByLabel('Вид каталога').selectOption('4');
    assert.equal(await page.locator('#home').getAttribute('data-catalog-layout'),'4');
    await page.locator('#searchFilters').click();
    const chip=page.locator('.discoveryChips button').filter({hasText:'Экшен'}).first();
    await chip.click();
    assert.equal(await chip.getAttribute('data-state'),'1');
    assert(await page.evaluate(()=>SearchPlus.accept({title:'Контроль',sourceGenres:['Action']})));
    await chip.click();
    assert.equal(await chip.getAttribute('data-state'),'2');
    assert.equal(await page.evaluate(()=>SearchPlus.accept({title:'Контроль',sourceGenres:['Боевик']})),false);
    await chip.click();
    assert.equal(await chip.getAttribute('data-state'),'0');
    assert.equal(await page.evaluate(()=>SearchPlus.visible({contentRating:'pornographic'})),false);
    await page.getByLabel('Показывать взрослые тайтлы в поиске').selectOption('true');
    assert(await page.evaluate(()=>SearchPlus.visible({contentRating:'pornographic'})));
    await page.getByLabel('Язык глав').selectOption('ru');
    assert.equal(await page.locator('#infoDialog').getAttribute('class'),'filterSheet');
    await page.getByRole('button',{name:'Сбросить',exact:true}).click();
    const aborted = await page.evaluate(async ()=>{
      const controller=new AbortController();
      const pending=fetchOne('https://example.com/','','',controller.signal);
      controller.abort();
      try{await pending;return false;}catch(error){return error.name==='AbortError'&&cancelled.length===1;}
    });
    assert(aborted);
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('link',{name:'Главный читатель',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.telegram),true);
    await page.getByRole('button',{name:/Оформление/}).click();
    await page.getByLabel('Тема',{exact:true}).selectOption('material');
    await page.getByLabel('Плотность',{exact:true}).selectOption('compact');
    await page.getByRole('button',{name:'Сохранить оформление'}).click();
    await page.locator('#appearance .back').click();
    assert.equal(await page.locator('html').getAttribute('data-density'),'compact');
    const chapterUpdate=await page.evaluate(async()=>{
      savedTitles=[{title:'Проверка обновлений',shelf:'Читаю'}];
      const s={name:'Проверяемый источник'},t={id:'updates-id'};
      function latest(n){
        const row=chapter('release-'+n,n,'1');
        return {...row,variants:[{s,t,row}]};
      }
      SourceManager.recent=async()=>[latest(1)];
      await LibraryPlus.newChapters(true);
      SourceManager.recent=async()=>[latest(1),latest(2),latest(2)];
      await LibraryPlus.newChapters(true);
      return LibraryPlus.updates().map(group=>group.chapters.map(r=>r.n));
    });
    assert.deepEqual(chapterUpdate,[['2']]);
    await page.getByRole('button',{name:'Обновления',exact:true}).click();
    await page.getByText('Глава 2',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Моя полка',exact:true}).click();
    await page.locator('#shelfSelect').click();
    await page.locator('#savedList .savedRow').first().click();
    await page.getByRole('button',{name:'Переместить',exact:true}).click();
    await page.locator('#dialogBody').getByRole('button',{name:'Избранное',exact:true}).click();
    assert.equal(await page.evaluate(()=>savedTitles[0].shelf),'Избранное');
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('button',{name:/Загрузки/}).click();
    await page.getByRole('button',{name:'Читать',exact:true}).click();
    await page.locator('#chapterOrder').tap();
    await page.locator('#optionDialog').getByRole('button',{name:'Новые главы'}).tap();
    assert.equal(await page.locator('#chapterOrder').inputValue(),'newest');
    await page.locator('[data-detail-tab=similar]').click();
    await page.getByText('Пока нет проверенных рекомендаций для этого произведения.').waitFor();
    await page.locator('.similarSlot').getByRole('button',{name:'Повторить'}).click();
    await page.locator('[data-detail-tab=chapters]').click();
    await page.locator('#readFirst').click();
    await page.locator('#strip .page.loaded').first().waitFor();
    const tip=page.getByText('Коснитесь экрана, чтобы скрыть или показать панель управления',{exact:true});
    await tip.waitFor();
    await page.locator('#strip .page.loaded').first().click();
    assert(await page.locator('#reader.immersive').isVisible());
    assert.equal(await tip.count(),0);
    await page.locator('#strip .page.loaded').first().click();
    assert.equal(await page.locator('#reader.immersive').count(),0);
    assert.equal(await page.locator('#strip .page').count(),300);
    assert(offlineRequests.length<45,'opening a lengthy chapter does not request all pages');
    console.log('Initial image requests for a 300-page chapter: '+offlineRequests.length);
    await page.locator('#reader .chapterList').click();
    assert.equal(await page.locator('#strip img').count(),0);
    const priorScroll=await page.evaluate(()=>{
      const sample=selected.rows[0];
      selected.rows=Array.from({length:80},(_,i)=>({...sample,n:String(i+1)}));
      renderChapters(selected.s,selected.t,selected.rows);
      scrollTo(0,450);
      const old=scrollY;
      start(0);
      return old;
    });
    assert(priorScroll>0);
    await page.locator('#strip .page.loaded').first().waitFor();
    assert.equal(await tip.count(),0);
    await page.evaluate(()=>back());
    await page.waitForFunction(value=>Math.abs(scrollY-value)<=2,priorScroll);
    await page.locator('#details .back').click();
    await page.locator('#downloads .back').click();
    assert.deepEqual(errors,[]);
    if(process.env.SCREENSHOT){
      await page.getByRole('button',{name:'Каталог',exact:true}).click();
      await page.locator('.browseCard').first().waitFor();
      await page.screenshot({path:process.env.SCREENSHOT,scale:'css'});
    }
    await page.close();
    console.log('Navigation, catalogue, filter sheet, request cancellation, updates, shelf editing, Telegram, theme preferences passed.');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
