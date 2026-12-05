'use strict';

const fairyTailReadManga='https://readmanga.me/fairytail__A1b916d';
async function directReadManga(address){
  const response=await fetchOne(address,'https://readmanga.me/','readmanga-public');
  if(new URL(response.url).origin!=='https://readmanga.me'||/^\s*NOT FOUND/i.test(response.body))throw Error('ReadManga не вернул оглавление');
  const doc=new DOMParser().parseFromString(response.body,'text/html');
  return {doc,url:response.url,base:response.url,body:response.body};
}
function group(name,ref){
  const source=htmlSource(name,ref,'/search/advanced?q=','.tile h3 a,.tiles h3 a,.tile a.title-link',/^\/[^/]+\/?$/,/\/vol[^/]+\/[^/]+/);
  source.chapters=async t=>{
    const page=t.id===fairyTailReadManga?await directReadManga(t.id):await html(t.id,ref);
    const declared=page.doc.querySelector('[itemprop="bookFormat"],meta[property="book:format"]');
    requireComic({type:declared?.getAttribute('content')||declared?.textContent});
    if(excludedTitle(page.doc.title)||/^(?:читать\s+)?(?:раноб[эе]|новелла|дорама|аниме)\s/i.test(page.doc.title)||/librebook|doramatv|findanime|selflib/i.test(new URL(page.url).hostname))requireComic({type:'novel'});
    checkAccess(page.body,page.url);
    Object.assign(t,documentMeta(page));
    const titleUrl=new URL(page.url);
    const titlePath=titleUrl.pathname.replace(/\/$/,'');
    const byNumber=new Map();
    // A shortcut to the first chapter can precede its actual table row.
    const tableLinks=page.doc.querySelectorAll('.chapters a[href],table a[href]');
    const links=[...tableLinks,...page.doc.querySelectorAll('a[href]')];
    for(const a of links){
      const id=abs(a.getAttribute('href'),page.url);
      if(!id)continue;
      const target=new URL(id),path=target.pathname;
      if(target.origin!==titleUrl.origin||!path.startsWith(titlePath+'/vol'))continue;
      const route=path.match(/\/vol(\d+(?:[.,]\d+)?)\/(?:ch)?(\d+(?:[.,]\d+)?)(?:\/|$)/i);
      if(!/\/vol[^/]+\/[^/]+/i.test(path))continue;
      const text=a.textContent.trim().replace(/\s+/g,' ');
      const pair=text.match(/^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)(?=\s|$|[:(])/);
      const explicit=text.match(/глав[ау]\s*[№#]?\s*(\d+(?:[.,]\d+)?)/i);
      const n=pair?.[2]??explicit?.[1]??route?.[2];
      if(n===undefined)continue;
      const v=pair?.[1]??text.match(/том\s*(\d+)/i)?.[1]??route?.[1]??'';
      const num=n.replace(',','.'),vol=v.replace(',','.'),key=vol+'|'+num;
      const suffix=(pair||explicit)?text.slice((pair||explicit).index+(pair||explicit)[0].length).trim():'';
      const label='Глава '+num+(suffix&&!/переводчик/i.test(suffix)?' · '+suffix:'');
      const priority=pair||explicit?2:1;
      if((byNumber.get(key)?.priority||0)<priority)byNumber.set(key,{priority,row:chapter(id,num,vol,label)});
    }
    if(!byNumber.size)throw Error('Список глав недоступен');
    return ordered(Array.from(byNumber.values(),x=>x.row));
  };
  const searchHtml=source.search;
  if(name==='ReadManga'){
    const originalPages=source.pages;
    source.pages=async c=>{
      const url=new URL(c.id);
      if(!['readmanga.me','readmanga.live'].includes(url.hostname)||!url.pathname.startsWith('/fairytail__A1b916d/vol'))return originalPages(c);
      const direct='https://readmanga.me'+url.pathname+url.search;
      return originalPages(c,()=>directReadManga(direct));
    };
    source.editions=async t=>{
      const edition={key:'ReadManga|ru',label:name,language:'ru',rows:[]};
      if(t.id!==fairyTailReadManga)return [{...edition,rows:await source.chapters(t),title:t}];
      try{return [{...edition,rows:await source.chapters(t),title:t}];}
      catch(error){
        if(error.access)return [{...edition,error}];
        return [{...edition,error,url:fairyTailReadManga}];
      }
    };
  }
  source.search=async (q,signal)=>{
    const alias=knownTitle(q);
    if(name==='ReadManga'&&alias?.title==='Хвост Феи')return [{...alias,id:fairyTailReadManga}];
    try{
      const r=await json(ref+'/search/suggestion?query='+enc(q),ref,'',signal);
      const allowed=new Set([new URL(ref).hostname,...(name==='ReadManga'?['readmanga.me','a.zazaza.me']:[])]);
      return r.suggestions.filter(x=>x.link&&x.value&&!excludedFormat(x)&&!excludedTitle(x.value)).map(x=>({id:abs(x.link,ref),title:x.value,names:x.names||[]}))
        .filter(t=>t.id&&allowed.has(new URL(t.id).hostname)&&/^\/[^/]+\/?$/.test(new URL(t.id).pathname));
    }catch(e){if(e.name==='AbortError'||e.mirrorsDown||e.sourceUnavailable||e.access)throw e;return searchHtml(q,signal);}
  };return source;
}

sources.push(group('ReadManga','https://readmanga.live'));
