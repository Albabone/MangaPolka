const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const assets = path.resolve(__dirname, '../assets');
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
const origin = 'http://127.0.0.1:8769';

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  try {
    const page = await browser.newPage({...devices['Galaxy S9+'], defaultBrowserType: undefined});
    page.setDefaultTimeout(9000);
    const errors = [];
    const images = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route(origin + '/**', async request => {
      const url = new URL(request.request().url());
      if (url.pathname === '/offline') {
        images.push(url.searchParams.get('image'));
        return request.fulfill({ contentType: 'image/png', body: pixel });
      }
      const filename = path.basename(url.pathname);
      if (!fs.existsSync(path.join(assets, filename))) return request.fulfill({status: 404});
      const types = {'.html':'text/html', '.css':'text/css', '.js':'application/javascript'};
      return request.fulfill({ contentType: types[path.extname(filename)] + '; charset=utf-8', body: fs.readFileSync(path.join(assets, filename)) });
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator,'onLine',{get:()=>false});
      localStorage.setItem('menuTourV1','1');
      window.App = {
        theme(){}, appearance(){}, readingMode(){}, readerOptions(b,w){window.readerNative=[b,w];},
        backupLibrary(data){window.previousBackup=window.localBackup;window.localBackup=data;return true;},
        readPreviousLibraryBackup(){return window.previousBackup;}, exportLibrary(data){window.outgoing=data;},
        importLibrary(){window.libraryImportPart(window.outgoing);window.libraryImportFinish('');},
        shareYear(png){window.sharedYear=png.slice(0,22);},
        offlineList(){return JSON.stringify([{id:'local-1',title:'Тестовый локальный архив',pages:['0.png','1.png']}]);},
        fetch(id,url){setTimeout(()=>window.reply(id,'',url,'Нет соединения'),120);}
      };
    });
    await page.goto(origin+'/index.html');
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('button',{name:/Загрузки/}).click();
    await page.getByRole('button',{name:'Читать',exact:true}).click();
    await page.locator('#chapterControls').waitFor();
    await page.locator('#readFirst').click();
    await page.locator('#strip .page.loaded').first().waitFor();
    assert(images.includes('0.png'));
    await page.locator('#readerOptions').click();
    await page.getByRole('button',{name:'Закладка на странице 1'}).click();
    await page.locator('#readerOptions').click();
    await page.getByRole('button',{name:'К закладке · 1'}).waitFor();
    await page.getByLabel('Фон страниц',{exact:true}).selectOption('graphite');
    await page.getByLabel('Режим',{exact:true}).selectOption('horizontal');
    await page.getByLabel('Направление страниц',{exact:true}).selectOption('rtl');
    await page.getByLabel('Не выключать экран при чтении').check();
    await page.getByRole('button',{name:'Отметить главу прочитанной',exact:true}).click();
    assert.equal(await page.evaluate(()=>Object.values(ReadingStats.snapshot().records).at(-1).method),'manual');
    await page.locator('#dialogClose').click();
    assert.equal(await page.locator('#reader').getAttribute('data-layout'),'horizontal');
    assert.equal(await page.locator('#reader').getAttribute('data-direction'),'rtl');
    assert.deepEqual(await page.evaluate(()=>window.readerNative),[-1,true]);
    await page.evaluate(()=>save());
    await page.reload();
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('button',{name:/Загрузки/}).click();
    await page.getByRole('button',{name:'Читать',exact:true}).click();
    await page.locator('#strip .page.loaded').first().waitFor();
    assert.equal(await page.locator('#reader').getAttribute('data-layout'),'horizontal');
    await page.locator('#reader .chapterList').click();
    await page.locator('#details .back').click();
    await page.locator('#downloads .back').click();
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('button',{name:/Оформление/}).click();
    const previousMode=await page.locator('html').getAttribute('data-appearance');
    const mode=page.getByLabel('Тема',{exact:true});
    for(const name of ['light','dark','winter','custom','system','amoled']){
      await mode.selectOption(name);
      assert.equal(await page.locator('html').getAttribute('data-appearance'),name);
    }
    await mode.selectOption('system');
    await page.emulateMedia({colorScheme:'dark'});
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    await page.emulateMedia({colorScheme:'light'});
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
    await page.locator('#appearance .back').click();
    assert.equal(await page.locator('html').getAttribute('data-appearance'),previousMode);
    assert.equal(await page.locator('#strip img').count(),0);
    await page.getByRole('button',{name:'Моя полка',exact:true}).click();
    await page.locator('#libraryOptions').click();
    await page.getByLabel('Новая категория').fill('Читаю зимой');
    await page.getByRole('button',{name:'Создать категорию'}).click();
    await page.getByRole('button',{name:'Резервная копия и перенос'}).click();
    await page.getByRole('button',{name:'Экспорт библиотеки'}).click();
    const backup = await page.evaluate(()=>JSON.parse(window.outgoing));
    assert.equal(backup.format,'MangaShelf-library');
    assert(backup.history.some(entry=>entry.snap.s==='Загрузки'));
    assert(JSON.parse(backup.settings.mangaLibraryOptionsV1).categories.includes('Читаю зимой'));
    await page.getByRole('button',{name:'Импорт библиотеки'}).click();
    await page.getByText('Данные объединены.',{exact:false}).waitFor();
    const failedImport=await page.evaluate(()=>{
      const sample=JSON.parse(window.outgoing);
      sample.saved=[{title:'Проверка отката',shelf:'Проверка'}];
      const corrupted=LibraryPlus.recover(JSON.stringify(sample));
      delete sample.crc32; // Legacy exports still exercise the transactional import.

      const before=localStorage.getItem('savedTitles'),set=Storage.prototype.setItem;
      let failed=false;
      Storage.prototype.setItem=function(key,value){
        if(!failed&&key==='readingHistory'){failed=true;throw new Error('test quota');}
        return set.call(this,key,value);
      };
      try{
        const message=LibraryPlus.recover(JSON.stringify(sample));
        return {message,corrupted,unchanged:before===localStorage.getItem('savedTitles'),memory:savedTitles.some(t=>t.title==='Проверка отката')};
      }finally{Storage.prototype.setItem=set;}
    });
    assert.match(failedImport.corrupted,/Контрольная сумма/);
    assert.match(failedImport.message,/Недостаточно места/);
    assert(failedImport.unchanged&&!failedImport.memory);
    await page.getByRole('button',{name:'Объединить с предыдущей копией'}).click();
    assert.match(await page.locator('#libraryBackupNote').innerText(),/Данные объединены|Предыдущей копии пока нет/);
    await page.locator('#dialogClose').click();
    await page.locator('#saved .back').click();
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('button',{name:/Итоги года/}).click();
    await page.getByRole('button',{name:'Поделиться карточкой'}).click();
    assert.equal(await page.evaluate(()=>window.sharedYear),'data:image/png;base64,');
    const fairyTail = await page.evaluate(async () => {
      const rm=sources.find(source=>source.name==='ReadManga');
      const [russian]=await rm.search('Хвост Феи');
      const [english]=await rm.search('Fairy Tail');
      const main=Array.from({length:545},(_,i)=>{
        const n=i+1,v=Math.ceil(n/9);
        const label=n===298?v+' Экстра':v+' - '+n;
        return '<a href="/fairytail__A1b916d/vol'+v+'/'+n+'">'+label+'</a>';
      });
      const html='<table>'+main.map(a=>'<tr><td>'+a+'</td></tr>').join('')+'</table>'+
        '<a href="/another-work/vol1/850">1 - 850</a>';
      App.fetch=(id,address,ref,restriction)=>reply(id,restriction==='readmanga-public'?html:'',address,'');
      const [edition]=await rm.editions(russian);
      const rows=UnifiedChapters.merge([{...edition,s:rm,t:russian}]);
      const result={
        aliasMatch:russian.id===english.id,
        final:rows.at(-1)?.n,
        count:rows.length,
        missing:UnifiedChapters.missing(rows,russian).length,
        sequelExpected:UnifiedChapters.expected({title:'Fairy Tail: 100 Years Quest'})
      };
      App.fetch=(id,address)=>reply(id,'NOT FOUND IN THE ADDRESS',address,'');
      const [fallback]=await rm.editions(russian);
      return {...result, fallbackHost:new URL(fallback.url).hostname, fallbackRows:fallback.rows.map(row=>[row.n,new URL(row.url).hostname])};
    });
    assert.deepEqual(fairyTail,{aliasMatch:true,final:'545',count:545,missing:0,sequelExpected:0,fallbackHost:'readmanga.me',fallbackRows:[]});
    await page.evaluate(()=>{
      show('home');
      const t={id:'shared-serial',title:'Проверка нескольких источников'};
      const primary={name:'Мгновенный источник',search:async()=>[],chapters:async()=>[chapter('one','1','1')]};
      const nextSource={name:'Медленный источник',search:async()=>[],chapters:()=>new Promise(resolve=>{
        window.releaseMiddle=()=>resolve([chapter('two','2','1')]);
      })};
      const finalSource={name:'Последний источник',search:async()=>[],chapters:()=>new Promise(resolve=>{
        window.releaseLast=()=>resolve([chapter('three','3','1')]);
      })};
      const enabled=[primary,nextSource,finalSource];
      sources.push(...enabled);
      void SourceManager.openWork({t,entries:enabled.map(s=>({s,t})),coverSource:primary});
    });
    await page.waitForFunction(()=>document.querySelector('#chapterCount').textContent==='1');
    await page.locator('#chapterFilter').fill('2');
    await page.evaluate(()=>window.releaseMiddle());
    await page.waitForFunction(()=>document.querySelector('#chapterCount').textContent==='2');
    assert.equal(await page.locator('#chapterFilter').inputValue(),'2');
    assert.equal(await page.locator('#chapters .chapterRow:visible').count(),1);
    await page.evaluate(()=>window.releaseLast());
    await page.waitForFunction(()=>document.querySelector('#chapterCount').textContent==='3');
    const cacheTrimmed=await page.evaluate(()=>{
      localStorage.setItem('test-user-data','keep');
      localStorage.setItem('thumb:test-large','x'.repeat(340000));
      cacheThumbnail('thumb:test-new','x'.repeat(25000));
      return [localStorage.getItem('test-user-data'),localStorage.getItem('thumb:test-large'),localStorage.getItem('thumb:test-new').length];
    });
    assert.deepEqual(cacheTrimmed,['keep',null,25000]);
    const lists=await page.evaluate(async ()=>{
      const t={id:929294,title:'Каталог для проверки кеша'};
      for(const source of [lib,re,shi,OpenCatalogs.mangaDex,OpenCatalogs.official])source.search=async()=>source===lib?[{...t,count:1}]:[];
      const first=await Catalog.availability(t);
      SourceManager.showSettings();
      return first;
    });
    assert.deepEqual(lists,['MangaLib']);
    const toggle=page.locator('.sourceToggle').filter({hasText:'MangaLib'}).locator('input');
    await toggle.uncheck();
    const availableAfterDisable=await page.evaluate(()=>Catalog.availability({id:929294,title:'Каталог для проверки кеша'}));
    assert.deepEqual(availableAfterDisable,[]);
    assert.deepEqual(errors,[]);
    const recovery=await page.evaluate(()=>{
      const sample=JSON.parse(window.outgoing);
      delete sample.crc32;
      const key='mangaReaderSettingsV1';
      localStorage.setItem(key,JSON.stringify({zoom:120,bookmarks:{a:[1]}}));
      sample.settings[key]=JSON.stringify({zoom:80,bookmarks:{a:[1,3],b:[2]}});
      sample.stats.time['2025-01-01']={test:300};
      const before=localStorage.getItem('savedTitles');
      sample.saved.push({title:'Контроль отката',shelf:'Читаю'});
      App.writeReadingStats=()=>false;
      const failed=LibraryPlus.recover(JSON.stringify(sample));
      delete App.writeReadingStats;
      const atomic=before===localStorage.getItem('savedTitles')&&!ReadingStats.snapshot().time['2025-01-01'];
      LibraryPlus.recover(JSON.stringify(sample));
      LibraryPlus.recover(JSON.stringify(sample));
      const set=Storage.prototype.setItem;
      const old=localStorage.getItem('bookmark');
      Storage.prototype.setItem=function(k,v){
        if(k==='readingHistory')throw new DOMException('quota','QuotaExceededError');
        return set.call(this,k,v);
      };
      try{remember({...sample.history[0].snap,title:'Проверка квоты',seriesKey:'quota'});}
      finally{Storage.prototype.setItem=set;}
      return {failed,atomic,settings:JSON.parse(localStorage[key]),intact:old===localStorage.getItem('bookmark')};
    });
    assert.match(recovery.failed,/статистик/i);
    assert(recovery.atomic&&recovery.intact);
    assert.deepEqual(recovery.settings,{zoom:120,bookmarks:{a:[1,3],b:[2]}});
    console.log('Offline and archive resume, manual stats, RTL, settings preview, atomic import rollback, annual card, Fairy Tail, incremental chapters and cache limits.');
  } finally { await browser.close(); }
})().catch(err=>{ console.error(err); process.exitCode = 1; });
