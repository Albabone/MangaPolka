const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try{
    const origin='http://127.0.0.1:8809';
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin||!/^\/[\w.-]+\.(js|html|css)$/.test(url.pathname))return route.abort();
      return route.fulfill({path:path.join(__dirname,'../assets',url.pathname)});
    });
    await page.addInitScript(()=>{
      localStorage.mangaSearchFiltersV1=JSON.stringify({russian:true});
      localStorage.menuTourV1='1';
      window.App={theme(){},appearance(){},readerOptions(){},fetch(id,url){
        setTimeout(()=>reply(id,'[]',url,''),0);
      }};
    });
    await page.goto(origin+'/index.html');
    const result=await page.evaluate(async()=>{
      const dex=OpenCatalogs.mangaDex;
      const offsets=[];
      App.fetch=(id,url)=>{
        const offset=Number(new URL(url).searchParams.get('offset'));
        offsets.push(offset);
        const data=Array.from({length:Math.min(24,41-offset)},(_,i)=>({
          id:crypto.randomUUID(),attributes:{title:{en:'Series '+(offset+i)},contentRating:'safe'},relationships:[]
        }));
        setTimeout(()=>reply(id,JSON.stringify({data,total:41}),url,''),0);
      };
      const a=await dex.search('Series'),b=await dex.search('Series',null,a.nextOffset);
      const groups=[...a,...b].map(t=>({t,entries:[{t,s:dex}]}));
      Catalog.resolve=async()=>null;
      SourceManager.editions=async()=>[{language:'ru',rows:[{}]}];
      await SearchPlus.enrich(groups);
      return [a.length,b.length,offsets,groups.filter(g=>SearchPlus.accept(g.t,g)).length];
    });
    assert.deepEqual(result,[24,17,[0,24],41]);
    await page.evaluate(async()=>{
      const dex=OpenCatalogs.mangaDex;
      for(const src of SourceManager.enabled())src.search=async()=>[];
      dex.search=async()=>Array.from({length:41},(_,i)=>({id:crypto.randomUUID(),title:'Series '+i}));
      OpenCatalogs.kitsu=async()=>[];
      let attempts=0;
      GitHubCatalog.repo=()=> 'example/catalog';
      GitHubCatalog.browseSegments=async()=>({candidates:()=>[0],read:async()=>{
        if(!attempts++)throw Error('checksum');
        return [];
      }});
      $('query').value='Series';
      await SourceManager.search({preventDefault(){}});
    });
    page.setDefaultTimeout(7500);
    await page.getByText('Поиск неполный',{exact:false}).click();
    await page.getByText('Проверить ещё',{exact:false}).click();
    await page.getByText('Поиск неполный',{exact:false}).waitFor({state:'detached'});
    assert.equal(await page.locator('#results > .multiWork').count(),41);
    assert.deepEqual(errors,[]);
    console.log('Search pagination, Russian filter and failed segment retry passed.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
