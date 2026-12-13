const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto').webcrypto;
const {test}=require('node:test');
const implementation=fs.readFileSync(path.join(__dirname,'../assets/github-integration.js'),'utf8');
const files=['sources','manga','alternatives','blocked'];
const sample='1deb55ca-ceae-4bc1-a8c0-263523e025c3';
const remote='59f47645-66a9-443e-8228-788313c3ae3c';
function boot(request){
  const data=new Map();
  const window={};
  vm.runInNewContext(implementation,{DiscoveryIndex:require('../assets/discovery-index.js'),window,crypto,TextEncoder,request,atob,normalizeTitle:value=>value.toLowerCase(),localStorage:{
    getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)
  }});
  window.GitHubCatalog.configure('example/MangaPolka-Catalog');
  return window.GitHubCatalog;
}
function make(version){
  const values={
    sources:[{id:'mangadex',name:'MangaDex'}],
    manga:[{id:'tokyo-ghoul-re',title:'Токийский гуль:re',names:['Tokyo Ghoul:re','東京喰種']}],
    alternatives:[{manga:'tokyo-ghoul-re',source:'mangadex',remoteId:remote,url:'https://mangadex.org/title/'+remote,
      language:'ru',sampleChapter:sample,chapterCount:10,checkedAt:'2026-12-05T00:00:00Z'}],
    blocked:[]
  };
  const raws=Object.fromEntries(files.map(key=>[key+'.json',JSON.stringify(values[key])]));
  function seal(){
    const digests=Object.fromEntries(files.map(key=>{
      const name=key+'.json';return [name,require('node:crypto').createHash('sha256').update(raws[name]).digest('hex')];
    }));
    raws['version.json']=JSON.stringify({schema:1,version,publishedAt:'2026-12-05T01:00:00Z',files:digests});
  }
  seal();return {raws,seal,fetch:async name=>raws[name]};
}
test('checks and atomically adopts a snapshot, holds active data through invalid updates, rolls back and restores',async()=>{
  const catalog=boot(), first=make(1),second=make(2);
  assert.equal(catalog.adopt(await catalog.fetchSnapshot(first.fetch)),1);
  assert.equal(catalog.metadata('東京喰種')[0].title,'Токийский гуль:re');
  assert.equal(catalog.adopt(await catalog.fetchSnapshot(second.fetch)),2);
  const tampered=make(3);
  tampered.raws['manga.json']='[]';
  await assert.rejects(catalog.fetchSnapshot(tampered.fetch),/Контрольная сумма/);
  assert.equal(catalog.current().version,2);
  const sameVersion=make(2);
  sameVersion.raws['blocked.json']=JSON.stringify([{source:'mangadex',reason:'HTTP 403',checkedAt:'2026-12-05T01:00:00Z'}]);
  sameVersion.seal();
  const inconsistent=await catalog.fetchSnapshot(sameVersion.fetch);
  assert.throws(()=>catalog.adopt(inconsistent),/без новой версии/);
  assert(catalog.rollback());
  assert.equal(catalog.current().version,1);
  assert.equal(catalog.adopt(await catalog.fetchSnapshot(second.fetch),true),2);
  const older=await catalog.fetchSnapshot(first.fetch);
  assert.throws(()=>catalog.adopt(older),/устарела/);
});
test('rejects unknown origins, unverified chapters and non-Russian evidence even with valid hashes',async()=>{
  for(const edited of [{url:'https://example.test/a'},{sampleChapter:'chapter-unknown'},{language:'en'},{chapterCount:0}]){
    const fixture=make(1),rows=JSON.parse(fixture.raws['alternatives.json']);
    Object.assign(rows[0],edited);fixture.raws['alternatives.json']=JSON.stringify(rows);fixture.seal();
    await assert.rejects(boot().fetchSnapshot(fixture.fetch),/ссылка не прошла проверку/);
  }
});
test('unchanged verified catalog files require only the version manifest',async()=>{
  const catalog=boot(),fixture=make(5),snapshot=await catalog.fetchSnapshot(fixture.fetch);
  const loaded=[];
  const result=await catalog.fetchSnapshot(name=>{loaded.push(name);return fixture.fetch(name);},snapshot);
  assert.deepEqual(loaded,['version.json']);
  assert.deepEqual(result.doc,snapshot.doc);
});
test('segment directory skips unrelated pages and rejects damaged content',async()=>{
  let raw=JSON.stringify([{id:'berserk',title:'Берсерк',names:['Berserk']}]);
  const sha256=require('node:crypto').createHash('sha256').update(raw).digest('hex');
  const pages=[0,255].map(value=>({sha256,count:1,grams:Buffer.alloc(128,value).toString('base64')}));
  const catalog=boot(async url=>({url,body:url.endsWith('manifest.json')?JSON.stringify({schema:2,version:1,count:2,pages}):raw}));
  const directory=await catalog.browseSegments(catalog.repo());
  assert.deepEqual([...directory.candidates('Берсерк')],[1]);
  assert.equal((await directory.read(1))[0].id,'berserk');
  raw='[]';
  await assert.rejects(directory.read(1),/Повреждён сегмент/);
});
