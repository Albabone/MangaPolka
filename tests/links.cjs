const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

const assets=process.env.APK_ASSETS||path.resolve(__dirname,'../assets');
const kindle=fs.readFileSync(process.env.KINDLE_HTML,'utf8');
const comicPage=fs.readFileSync(process.env.COMIC_JPEG);
const origin='http://127.0.0.1:8805';
const ink='https://inkstory.net/content/toukyou-kushu/c060c81c-a2b0-47c0-abd8-6fd21c664e44';

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    page.setDefaultTimeout(7500);
    await page.route(origin+'/**',async route=>{
      const url=new URL(route.request().url()),name=path.basename(url.pathname);
      if(name==='offline')return route.fulfill({contentType:'image/jpeg',body:comicPage});
      const file=path.join(assets,name);
      if(!fs.existsSync(file))return route.fulfill({status:404});
      return route.fulfill({contentType:{'.js':'application/javascript','.css':'text/css','.html':'text/html'}[path.extname(name)],body:fs.readFileSync(file)});
    });
    await page.addInitScript(({html})=>{
      localStorage.setItem('menuTourV1','1');
      window.App={
        theme(){},appearance(){},readerOptions(){},readingMode(){},backupLibrary(){return true;},
        openSite(url){window.site=url;},
        offlineList(){return JSON.stringify([{id:'epub-duke',title:'Bound by Law? · Том 1',fileFormat:'epub',pages:['0.jpg','1.jpg']}]);},
        fetch(id,address){
          const u=new URL(address);
          const isKindle=u.hostname==='www.kindlemanga.ru';
          setTimeout(()=>reply(id,isKindle?html:'[]',address,u.hostname==='inkstory.net'?'HTTP 403':''),5);
        }
      };
    },{html:kindle});
    await page.goto(origin+'/index.html');
    await page.getByRole('button',{name:'Каталог',exact:true}).click();
    await page.getByRole('button',{name:'Добавить по ссылке',exact:true}).click();
    await page.getByRole('textbox',{name:'Ссылка на произведение или главу'}).fill('https://www.kindlemanga.ru/tokyo-ghoul');
    await page.getByRole('button',{name:'Проверить',exact:true}).click();
    await page.getByText('14 томов · MOBI',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Добавить на полку',exact:true}).click();
    await page.locator('#details #name').getByText('Токийский гуль',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>savedTitles.length),1);
    assert.deepEqual(await page.evaluate(()=>LinkImport.volumeInfo({title:'Tokyo-ghoul-01.mobi'.replace('.mobi','')})),{title:'Токийский гуль',volume:'1'});
    await page.evaluate(url=>window.receiveSharedLink(url),ink);
    await page.getByText(/Не удалось подтвердить список глав/).last().waitFor();
    await page.getByRole('button',{name:'Добавить на полку',exact:true}).click();
    assert.equal(await page.evaluate(()=>savedTitles.length),1);
    assert.equal(await page.evaluate(()=>LinkImport.recordsFor({title:'Tokyo Ghoul'}).length),2);
    assert.equal(await page.evaluate(()=>LinkImport.recordsFor({title:'Tokyo Ghoul:re'}).length),0);
    assert.equal(await page.evaluate(()=>LinkImport.detect('https://mangalib.me/ru/manga/naruto/v1/c2').number),'2');
    assert.equal(await page.evaluate(()=>LinkImport.detect('https://readmanga.live/naruto/vol1/2').number),'2');
    assert.equal(await page.evaluate(()=>LinkImport.detect('https://remanga.org/manga/one-piece/42').exact),'42');
    assert.equal(await page.evaluate(()=>LinkImport.detect('https://mangadex.org/chapter/7627eece-7c81-44ad-8110-042c98e0c414').site),'dex');
    assert.equal(await page.evaluate(()=>LinkImport.detect('https://www.kindlemanga.ru.evil.example/tokyo-ghoul').site),'web');
    assert.equal(await page.evaluate(()=>LinkImport.detect('https://127.0.0.1/x')),null);
    await page.evaluate(()=>window.receiveSharedLink('https://example.com/book'));
    await page.getByRole('button',{name:'Открыть ссылку в браузере',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.site),'https://example.com/book');
    await page.locator('#dialogClose').click();
    await page.evaluate(()=>document.getElementById('downloadsToggle').click());
    await page.locator('#downloadBody').getByRole('button',{name:'На полку',exact:true}).click();
    await page.evaluate(()=>LibraryPlus.localOpen(LibraryPlus.localList()[0]));
    await page.getByRole('button',{name:'Начать чтение',exact:true}).click();
    await page.locator('#strip .page.loaded').first().waitFor();
    await page.evaluate(()=>{
      const node=document.querySelector('#strip .page.loaded');
      LinkImport.observeVolume(selected.t,selected.rows[0],node,true);
      LinkImport.observeVolume(selected.t,selected.rows[0],node,true);
    });
    assert.equal(await page.evaluate(()=>LinkImport.volumeStats().pages),1);
    assert.deepEqual(Object.keys(await page.evaluate(()=>ReadingStats.snapshot().records)),[]);
    assert.deepEqual(errors,[]);
    console.log('Link sharing, 14 real KindleManga volumes, InkStory 403 fallback, saved-title dedupe, EPUB page display and separate volume statistics passed.');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
