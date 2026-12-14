const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const assets = process.env.APK_ASSETS || path.resolve(__dirname, '../assets');
const origin = 'http://127.0.0.1:8782';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==','base64');
const names = ['Главная','Каталог','Моя полка','Обновления','Профиль'];
const screenFor = {Главная:'home',Каталог:'home','Моя полка':'saved',Обновления:'updates',Профиль:'profile'};
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const coverPath=process.env.REAL_TEST_COVER;
    const page=await browser.newPage({viewport:{width:412,height:891},deviceScaleFactor:3.5,isMobile:true,hasTouch:true});
    // A one-pixel image is intentionally rejected by the cover validator.
    const realCover=coverPath?await fs.readFile(coverPath):Buffer.from(await page.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=240;canvas.height=360;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#202026';ctx.fillRect(0,0,240,360);
      ctx.fillStyle='#82b5ff';ctx.fillRect(20,60,200,40);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }),'base64');
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    await page.route(origin+'/**',async request=>{
      const url=new URL(request.request().url()),name=path.basename(url.pathname);
      if(name==='page'||name==='offline'){
        if(url.searchParams.get('u')?.endsWith('/corrupt-page.jpg'))
          return request.fulfill({contentType:'text/html',body:'<p>Not found</p>'});
        if(name==='page'&&url.searchParams.get('cover')==='1'&&realCover)return request.fulfill({contentType:'image/jpeg',body:realCover});
        return request.fulfill({contentType:'image/png',body:pixel});
      }
      const type={'.css':'text/css','.js':'application/javascript','.html':'text/html','.webp':'image/webp'}[path.extname(name)];
      try{return request.fulfill({contentType:type+'; charset=utf-8',body:await fs.readFile(path.join(assets,name))});}
      catch{return request.fulfill({status:404});}
    });
    const hasPhoto=await fs.access(path.join(assets,'chief-reader.webp')).then(()=>true,()=>false);
    await page.addInitScript(hasPhoto=>{
      if(!localStorage.getItem('readingHistory')){
        const title='Читать Fairy Tail: 100 Years Quest (Хвост Феи: 100-летний квест) — Том 1. Глава 1 — Первая и лучшая гильдии';
        const snap={s:'ReadManga',id:'https://readmanga.me/example',c:'https://readmanga.me/example/vol1/1',title,
          names:['Fairy Tail: 100 Years Quest','Хвост Феи: 100-летний квест'],v:'1',n:'1',page:4,pageCount:20,fraction:.3};
        localStorage.setItem('readingHistory',JSON.stringify([{key:'quest',snap,time:Date.now(),chapters:['1|1']}]));
        localStorage.setItem('savedTitles',JSON.stringify([{title:'Вагабонд',shelf:'Читаю',names:['Vagabond']}]));
      }
      window.App={hasChiefReaderPhoto:()=>hasPhoto,
        theme(){},appearance(){},readerOptions(){},readingMode(){},backupLibrary(){return true;},openChiefReader(){window.openedTelegram=true;},
        fetch(id,url){
          const chars=new URL(url);
          const title=chars.searchParams.get('search');
          let data=[];
          if(chars.hostname==='shikimori.io'&&chars.pathname==='/api/mangas'){
            data=[{id:7,name:'Fairy Tail: 100 Years Quest',russian:'Хвост Феи: 100-летний квест',kind:'manga',
              chapters:100,image:{preview:'https://example.com/cover.jpg'}}].filter(row=>!title||row.name===title||row.russian===title);
          }else if(chars.hostname==='shikimori.io'&&chars.pathname==='/api/mangas/7'){
            data={id:7,name:'Fairy Tail: 100 Years Quest',russian:'Хвост Феи: 100-летний квест',kind:'manga',image:{preview:'https://example.com/cover.jpg'}};
          }
          setTimeout(()=>reply(id,JSON.stringify(data),url,''),8);
        }
      };
    },hasPhoto);
    await page.goto(origin+'/index.html');
    await page.locator('.continueRow').first().waitFor();
    assert.equal(await page.locator('.continueRow strong').first().textContent(),'Хвост Феи: 100-летний квест');
    assert.match(await page.locator('.continueRow small').first().textContent(),/Том 1 · Глава 1 · Страница 5 из 20/);
    assert.equal(await page.locator('.continueRow progress').first().evaluate(progress=>progress.value),4.3);
    await page.locator('.continueCover img').first().waitFor();
    if(process.env.SHOT_DIR){
      await page.evaluate(()=>nativeInsets(36,0,24,0));
      await page.locator('#headerSearch').waitFor();
      const bounds=await page.locator('#headerSearch').boundingBox();
      assert(bounds.x>285,'search close to the right edge');
      await page.screenshot({path:path.join(process.env.SHOT_DIR,'graphite-home.png'),scale:'css'});
    }
    const dimensions=[];
    for(const [width,height] of [[320,680],[360,780],[393,852],[412,891],[480,950],[768,1024]]){
      await page.setViewportSize({width,height});
      for(const size of [100,130,160]){
        await page.evaluate(size=>{
          nativeInsets(36,0,24,0);
          document.documentElement.style.setProperty('--test-font',size/100);
          document.documentElement.style.fontSize=size+'%';
        },size);
        for(const name of names){
          await page.getByRole('button',{name,exact:true}).click();
          if(name==='Профиль')await page.locator('.profileActivity .activityCell').first().waitFor();
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>{
            scrollTo(0,0);requestAnimationFrame(resolve);
          })));
          const rects=await page.evaluate(screen=>{
            const nodes=[...document.querySelectorAll('#bottomNav button')];
            const active=document.getElementById(screen);
            const grid=active.querySelector('.activityCalendar');
            return {page:document.documentElement.scrollWidth,inner:document.documentElement.clientWidth,top:active.getBoundingClientRect().top+parseFloat(getComputedStyle(active).paddingTop),
              grid:grid?grid.scrollWidth-grid.clientWidth:0,rects:nodes.map(n=>{const r=n.getBoundingClientRect();return [r.left,r.right,r.height,n.textContent];})};
          },screenFor[name]);
          assert.equal(rects.page,rects.inner,name+' at '+width+' width / '+size+'%');
          assert(rects.grid<=1,name+' activity grid overflow');
          assert(rects.top>=36,name+' safe top missing');
          assert(rects.rects.every(([left,right,height,label])=>left>=0&&right<=rects.inner+1&&height>=48&&label===''));
          dimensions.push({width,size,name});
        }
      }
    }
    await page.getByRole('button',{name:'Каталог',exact:true}).click();
    await page.evaluate(async()=>{
      const [a,b,c]=sources;
      const title='ОченьДлинноеНазвание'.repeat(10);
      const primary={id:'ft',title:'Fairy Tail',year:2006,format:'манга',cover:'https://example.com/404.jpg'};
      const alternate={id:'ft-ru',title:'Фейри Тейл',cover:'https://example.com/valid.jpg'};
      const sequel={id:'quest',title:'Fairy Tail: 100 Years Quest',year:2018};
      const spin={id:'spin',title:'Сказка о Хвосте феи Хулиган и очкастая',names:['Fairy Tail']};
      const long={id:'long',title};
      if(SourceManager.sameWork({title:'Человек-бензопила'},{title:'Человекбензопила История Химено Аки и Табака',names:['Chainsaw Man']}))
        throw Error('Спин-офф объединён с оригиналом');
      a.search=async()=>[primary,sequel,spin,long];
      b.search=async()=>[alternate];
      c.search=async()=>[{id:'ft-third',title:'Хвост Феи'}];
      for(const source of sources.slice(3))source.search=async()=>[];
      document.getElementById('query').value='Хвост Феи';await SourceManager.search({preventDefault(){}});
    });
    const cards=page.locator('#results .browseResultButton');
    assert.equal(await cards.count(),4);
    assert.deepEqual((await cards.locator('.matchTitle').allTextContents()).slice(0,1),['Хвост Феи']);
    for(const width of [320,412,768]){
      await page.setViewportSize({width,height:820});
      for(const columns of ['2','3','4','list']){
        const geometry=await page.evaluate(columns=>{
          document.documentElement.style.fontSize='160%';
          document.getElementById('home').dataset.catalogLayout=columns;
          const nodes=[...document.querySelectorAll('#results .browseResultButton')];
          const bounds=nodes.map(node=>{
            const b=node.getBoundingClientRect();
            const t=node.querySelector('.matchTitle').getBoundingClientRect();
            const image=node.querySelector('.matchCover').getBoundingClientRect();
            return {left:b.left,right:b.right,height:b.height,titleRight:t.right,ratio:image.width/image.height};
          });
          return {bounds,width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,
            labels:document.querySelectorAll('#results .chapterCount').length,
            scrim:getComputedStyle(document.body,'::before').blockSize};
        },columns);
        assert.equal(geometry.labels,0);
        assert.equal(geometry.scroll,geometry.width);
        assert.equal(geometry.scrim,'36px');
        assert(geometry.bounds.every(x=>x.left>=0&&x.right<=width&&x.titleRight<=x.right+1&&Math.abs(x.ratio-2/3)<0.04));
        assert(Math.max(...geometry.bounds.map(n=>n.height))-Math.min(...geometry.bounds.map(n=>n.height))<1);
      }
    }
    if(process.env.SHOT_DIR){
      await page.setViewportSize({width:412,height:891});
      await page.evaluate(()=>{
        document.documentElement.style.fontSize='100%';
        document.getElementById('home').dataset.catalogLayout='3';scrollTo(0,0);
      });
      if(realCover)await cards.first().locator('.matchCover img').waitFor();
      await page.screenshot({path:path.join(process.env.SHOT_DIR,'MangaShelf-2.0.2-catalog.png'),scale:'css'});
    }
    await page.setViewportSize({width:412,height:891});
    await page.evaluate(()=>{document.documentElement.style.fontSize='100%';nativeInsets(36,0,24,0);});
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.locator('.profileActivity .activityCell').first().waitFor();
    assert.equal(await page.locator('.profileActivity .activityCell').count(),371);
    assert(await page.locator('.profileActivity .activityCell[data-level="0"]').first().evaluate(cell=>
      getComputedStyle(cell).backgroundColor!==getComputedStyle(cell.closest('.profileActivity')).backgroundColor));
    assert.equal(await page.locator('.profileActivity .badgeList progress').count(),6);
    const photo=page.locator('#chiefReader + #chiefReaderPhoto');
    if(hasPhoto){
      await photo.scrollIntoViewIfNeeded();
      await page.waitForFunction(()=>document.getElementById('chiefReaderPhoto').naturalWidth===1152);
      const photoBounds=await photo.boundingBox();
      const buttonBounds=await page.locator('#chiefReader').boundingBox();
      assert(photoBounds&&buttonBounds&&photoBounds.y>=buttonBounds.y+buttonBounds.height);
      assert(photoBounds.width<=300);
    }else assert(await photo.isHidden());
    await page.getByRole('link',{name:'Главный читатель',exact:true}).click();
    assert(await page.evaluate(()=>window.openedTelegram));
    if(process.env.SHOT_DIR){
      await page.evaluate(()=>scrollTo(0,0));await page.waitForFunction(()=>scrollY===0);
      await page.screenshot({path:path.join(process.env.SHOT_DIR,'graphite-profile.png'),scale:'css'});
    }
    await page.getByRole('button',{name:/Оформление/}).click();
    const backgrounds=[];
    for(const mode of ['light','dark','amoled','system','material','custom','winter']){
      await page.getByLabel('Тема',{exact:true}).selectOption(mode);
      backgrounds.push(await page.locator('html').evaluate(node=>node.style.getPropertyValue('--bg')));
    }
    assert.equal(backgrounds[1],'#141418');assert.equal(backgrounds[2],'#000000');
    await page.getByLabel('Тема',{exact:true}).selectOption('dark');
    await page.getByRole('button',{name:'Розовый',exact:true}).click();
    assert.equal(await page.locator('html').evaluate(node=>node.style.getPropertyValue('--bg')),'#141418');
    assert.equal(await page.locator('html').evaluate(node=>node.style.getPropertyValue('--active-bg')),'#fa90a6');
    if(process.env.SHOT_DIR){
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.appearanceOptions .suitePrimary')).backgroundColor==='rgb(250, 144, 166)');
      await page.screenshot({path:path.join(process.env.SHOT_DIR,'graphite-appearance.png'),scale:'css'});
    }
    await page.getByRole('button',{name:'Сохранить оформление'}).click();
    await page.reload();
    assert.equal(await page.locator('html').evaluate(node=>node.style.getPropertyValue('--active-bg')),'#fa90a6');
    assert.equal(await page.evaluate(()=>savedTitles[0].title),'Вагабонд');

    await page.evaluate(()=>{
      const broken={name:'Контрольный недоступный источник',ref:'https://example.com/',pages:async()=>['https://example.com/corrupt-page.jpg']};
      const good={name:'Контрольный русский перевод',ref:'https://example.com/',pages:async()=>['https://example.com/page.jpg']};
      const t={id:'same-book',title:'Проверка главы'};
      const chapter1=chapter('bad-1','1','1'),available=chapter('good-1','1','1');
      SourceManager.findChapterAlternatives=async()=>({candidate:{variants:[{s:good,t,row:available,language:'ru',label:good.name}]}});
      selected={s:broken,t,rows:[chapter1],seriesKey:'test'};
      start(0,{page:0,pageCount:20,fraction:0});
    });
    await page.locator('#strip .page.loaded').first().waitFor();
    await page.waitForFunction(()=>mark?.s==='Контрольный русский перевод');
    assert.equal(await page.evaluate(()=>Object.values(ReadingStats.snapshot().records).filter(r=>r.title==='Проверка главы').length),0);
    await page.locator('#reader .chapterList').click();
    await page.evaluate(()=>{
      const missing={name:'Контрольный сбой',ref:'https://example.com/',pages:async()=>{throw Error('HTTP 404');}};
      const t={id:'missing-book',title:'Недоступная глава'};
      SourceManager.findChapterAlternatives=async()=>null;
      selected={s:missing,t,rows:[chapter('missing','1','1')]};start(0);
    });
    const errorPanel=page.locator('.chapterFailure');
    for(const name of ['Повторить','Найти альтернативу','Сменить источник','К списку глав'])await errorPanel.getByRole('button',{name,exact:true}).waitFor();
    assert(!(await errorPanel.getByRole('button',{name:'Скопировать отчёт'}).isVisible()));
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({layoutChecks:dimensions.length,themes:backgrounds.length,calendar:371,automaticFallback:true,preservedData:true}));
    await page.close();
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
