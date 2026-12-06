'use strict';

const remAPI='https://api.remanga.org/api/v2';
const unavailableReManga=row=>row.is_forbidden===true||row.is_paid===true||row.is_locked===true||row.is_available===false;
async function reMangaWork(t,ref){
  const raw=await json(remAPI+'/titles/'+enc(t.id)+'/',ref);
  const info=raw.content??raw.results??raw.data??raw;
  requireComic(info);
  if(unavailableReManga(info))throw accessError(info.is_paid===true?'paid':'restricted');
  const meta=metadata(info,ref);
  Object.assign(t,meta,publication(info.issue_year,info.type),{cover:meta.cover||t.cover,cleanCover:meta.cleanCover||t.cleanCover});
  if(info.avg_rating){
    t.ratingScale=Number(info.bestRating??info.max_rating??10);
    t.rating=tenPointRating(info.avg_rating,t.ratingScale);
  }
  return info;
}
async function reMangaBranch(branch,ref){
  const rows=[],seen=new Set();
  const credits=(branch.publishers||[]).filter(team=>typeof team.name==='string').map(team=>({name:team.name}));
  for(let page=1;page<=80;page++){
    const response=await json(remAPI+'/titles/chapters/?branch_id='+enc(branch.id)+'&ordering=index&count=100&page='+page,ref);
    const batch=response.content??response.results??response.data;
    if(!Array.isArray(batch))throw Error('Не распознан список');
    const fresh=batch.filter(item=>!seen.has(item.id));
    for(const entry of fresh){
      seen.add(entry.id);
      if(!unavailableReManga(entry))rows.push({...chapter(entry.id,entry.chapter,entry.tome),credits,updated:entry.upload_date||entry.created_at||''});
    }
    if(!fresh.length||(Object.hasOwn(response,'next')?!response.next:response.props?.next===null||batch.length<100))break;
  }
  const key='ReManga|'+branch.id;
  return {key,label:'ReManga',language:'ru',rows:cleanChapters(rows),updated:rows.map(c=>c.updated).filter(Boolean).sort().at(-1)||branch.new_chapter_date||''};
}
const re={name:'ReManga',ref:'https://remanga.org/',
  async search(q,signal){let r=await json(remAPI+'/search/?query='+enc(q)+'&count=12&field=titles',this.ref,'',signal);
    let data=r.content??r.results??r.data;let rows=Array.isArray(data)?data:data?.titles??data?.results??data?.items;
    if(!Array.isArray(rows))throw Error('Не распознан список ReManga');
    return rows.map(x=>x.title&&typeof x.title==='object'?x.title:x).filter(x=>!excludedFormat(x)&&x.is_forbidden!==true).map(x=>({id:x.dir||x.slug,lastChapterAt:x.new_chapter_date,sourceGenres:(Array.isArray(x.genres)?x.genres:[]).map(g=>g.name||g).filter(g=>typeof g==='string'),count:x.count_chapters||x.chapters_count,title:x.main_name||x.rus_name||x.secondary_name||x.en_name,names:strings([x.rus_name,x.en_name,x.secondary_name,x.another_name?.split?.(/\s+\/\s+/)]),...metadata(x,this.ref),...publication(x.issue_year,x.type)}));},
  async editions(t){
    const info=await reMangaWork(t,this.ref);
    const branches=(info.branches||[]).filter(branch=>branch.id&&!unavailableReManga(branch)).slice(0,8);
    const outcomes=await Promise.allSettled(branches.map(branch=>reMangaBranch(branch,this.ref)));
    if(outcomes.length&&outcomes.every(result=>result.status==='rejected'))throw outcomes[0].reason;
    return outcomes.filter(result=>result.status==='fulfilled').map(result=>({...result.value,title:t}));
  },
  async chapters(t){
    const info=await reMangaWork(t,this.ref);
    const branches=(info.branches||[]).filter(branch=>branch.id&&!unavailableReManga(branch));
    const selected=branches.find(branch=>'ReManga|'+branch.id===t.editionKey)||branches[0];
    return selected?(await reMangaBranch(selected,this.ref)).rows:[];
  },
  async pages(c){
    const path='/titles/chapters/'+enc(c.id)+'/';
    for(const base of [remAPI,'https://api.remanga.org/api']){
      let r;
      try{r=await json(base+path,this.ref);}
      catch(e){if(base===remAPI&&/HTTP 404\b/.test(e.message))continue;throw e;}
      const d=r.content??r.results??r.data??r;
      if(unavailableReManga(d))throw accessError(d.is_paid===true?'paid':'restricted');
      const urls=Array.isArray(d.pages)?d.pages.flat(Infinity).map(x=>abs(typeof x==='string'?x:x?.link||x?.url,this.ref)).filter(Boolean):[];
      if(urls.length)return urls;
    }
    throw Error('Страницы главы не найдены');
  }
};

sources.push(re);
