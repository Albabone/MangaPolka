const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const origin='http://127.0.0.1:8809';
const assets=process.env.APK_ASSETS||path.resolve(__dirname,'../assets');
const catalogDir=process.env.CATALOG_FIXTURE;
async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const page=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    const snapshot={};
    for(const name of ['sources','manga','alternatives','blocked','tags','version'])
      snapshot[name+'.json']=await fs.readFile(path.join(catalogDir,name+'.json'),'utf8');
    await page.route(origin+'/**',async route=>{
      const name=path.basename(new URL(route.request().url()).pathname);
      const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.webp':'image/webp'}[path.extname(name)];
      try{return route.fulfill({contentType:mime,body:await fs.readFile(path.join(assets,name))});}
      catch{return route.fulfill({status:404});}
    });
    await page.addInitScript(catalog=>{
      localStorage.setItem('menuTourV1','1');
      let repo='';
      window.App={
        theme(){},appearance(){},readerOptions(){},readingMode(){},backupLibrary(){return true;},
        releaseRepository(){return repo;},cachedRelease(){return '';},useReleaseRepository(value){repo=value;return !!repo;},
        checkRelease(force){
          if(force)setTimeout(()=>window.githubReleaseEvent('checked',JSON.stringify({repo,available:true,version:'2.1.1',notes:'Исправлен поиск.'})),0);
        },
        installRelease(){window.installerRequested=true;window.githubReleaseEvent('install','Подтвердите обновление в системном установщике.');},
        fetch(id,address){
          const url=new URL(address);
          const raw=url.hostname==='raw.githubusercontent.com'?catalog[url.pathname.split('/').at(-1)]:'[]';
          setTimeout(()=>reply(id,raw||'',address,raw?'':'HTTP 404'),0);
        }
      };
    },snapshot);
    await page.goto(origin+'/index.html');
    await page.getByRole('button',{name:'Профиль',exact:true}).click();
    await page.getByRole('button',{name:/Обновить приложение/}).click();
    const dialog=page.locator('#infoDialog');
    await dialog.getByLabel('Репозиторий приложения').fill('reader/MangaPolka');
    await dialog.getByRole('button',{name:'Проверить версию'}).click();
    await dialog.getByText('Доступна версия 2.1.1').waitFor();
    await dialog.getByText('Исправлен поиск.').waitFor();
    await dialog.getByRole('button',{name:'Скачать и установить'}).click();
    assert(await page.evaluate(()=>window.installerRequested));
    await dialog.getByLabel('Репозиторий каталога').fill('reader/MangaPolka-Catalog');
    await dialog.getByRole('button',{name:'Обновить каталог',exact:true}).click();
    await dialog.getByText(/Активен каталог №/).waitFor({timeout:5000}).catch(async error=>{throw Error(await dialog.innerText(),{cause:error});});
    const matches=await page.evaluate(()=>GitHubCatalog.entries('Tokyo Ghoul:re',true).map(entry=>entry.t.title));
    assert.deepEqual(matches,['Токийский гуль:re']);
    assert.deepEqual(errors,[]);
    console.log('Release check, changelog, install request, remote catalog hashes and English alias passed.');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
