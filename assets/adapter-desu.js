'use strict';

const desu=htmlSource('Desu','https://desu.uno','/search/search?title_only=1&keywords=','a[href*="/manga/"],a[href^="manga/"]',/^\/manga\/[^/]+\.\d+\/?$/,/\/vol[^/]+\/ch[^/]+\/rus(?:\/|$)/i);
const desuPublicSearch=desu.search;
desu.search=async function(q){
  try{
    const data=await json(this.ref+'/manga/search/?q='+enc(q)+'&type=manga&_xfResponseType=json',this.ref);
    if(typeof data.templateHtml==='string'){
      const doc=new DOMParser().parseFromString(data.templateHtml,'text/html');
      const hits=Array.from(doc.querySelectorAll('.AniMangaSearchCard__link'),a=>({
        id:abs(a.getAttribute('href'),this.ref+'/'),
        ...publication(a.querySelector('.AniMangaSearchCard__facts span:nth-child(2)')?.textContent,a.querySelector('.AniMangaSearchCard__facts span')?.textContent),rating:tenPointRating(a.querySelector('.is-score')?.textContent,10),title:a.querySelector('.AniMangaSearchCard__title')?.textContent.trim(),
        names:strings([a.querySelector('.AniMangaSearchCard__subtitle')?.textContent.trim()]),
        cover:abs(a.querySelector('img')?.getAttribute('src'),this.ref+'/')
      })).filter(t=>t.title&&t.id&&new URL(t.id).origin===this.ref&&/^\/manga\//.test(new URL(t.id).pathname));
      if(hits.length)return hits;
      if(doc.querySelector('.AniMangaSearchEmpty'))return desuIndexMatches(q);
    }
  }catch(e){if(e.access||e.mirrorsDown||/HTTP (?:401|403|429)\b/.test(e.message))throw e;}
  try{
    const r=await json(this.ref+'/api/manga?search='+enc(q),this.ref);
    const rows=[r.data?.items,r.data?.response,r.data,r.response,r.items,r].find(Array.isArray);
    if(rows){
      const matches=rows.filter(x=>!excludedFormat(x)).map(x=>{
        const names=strings([x.russian,x.name_ru,x.name,x.name_en,x.english,x.title]);
        let id=abs(x.url||x.link||('manga/'+(x.slug||x.id)+'/'),this.ref+'/');
        return {title:names[0],names,id};
      }).filter(t=>t.title&&t.id&&new URL(t.id).host==='desu.uno'&&titles(t).some(n=>normalizeTitle(n).includes(normalizeTitle(q))));
      if(matches.length)return matches;
    }
  }catch(e){if(e.access||/HTTP (?:401|403|429)\b/.test(e.message))throw e;}
  let hits=[];
  try{hits=await desuPublicSearch(q);}catch(e){if(e.access||/HTTP (?:401|403|429)\b/.test(e.message))throw e;}
  if(hits.length)return hits;
  return desuIndexMatches(q);
};
async function desuIndexMatches(q){
  const known=knownTitle(q);
  const compact=n=>normalizeTitle(n).replace(/ /g,'');
  const keys=(known?titles(known):[q]).filter(n=>/[a-z]/i.test(n)).map(compact);
  if(!keys.length)return [];
  const entries=await desuIndex();
  return entries.filter(t=>keys.some(key=>compact(t.title).includes(key))).slice(0,10).map(t=>
    known&&keys.includes(compact(t.title))?{...t,title:known.title,names:strings([t.title,known.names])}:t);
}
let desuIndexPromise;
function desuIndex(){
  if(!desuIndexPromise)desuIndexPromise=(async()=>{
    const read=async url=>{
      const {body}=await request(url,desu.ref);
      const doc=new DOMParser().parseFromString(body,'application/xml');
      if(doc.querySelector('parsererror'))throw Error('Карта каталога Desu недоступна');
      return {index:doc.documentElement.localName==='sitemapindex',urls:Array.from(doc.getElementsByTagName('loc'),n=>n.textContent.trim()).filter(u=>u.startsWith(desu.ref+'/'))};
    };
    const root=await read(desu.ref+'/sitemap.php');let urls=root.urls;
    if(root.index){
      urls=[];for(const u of root.urls.filter(u=>/manga/i.test(u)).concat(root.urls.filter(u=>!/manga/i.test(u))).slice(0,8)){
        try{urls.push(...(await read(u)).urls);}catch(e){continue;}
      }
    }
    const list=[];
    for(const id of urls){const match=new URL(id).pathname.match(/^\/manga\/([^/]+)\.\d+\/?$/);if(match)list.push({id,title:decodeURIComponent(match[1]).replace(/-/g,' ')});}
    if(!list.length)throw Error('Не удалось прочитать каталог Desu');
    return unique(list,t=>t.id);
  })().catch(e=>{desuIndexPromise=null;throw e;});
  return desuIndexPromise;
}

sources.push(desu);
