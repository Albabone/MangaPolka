'use strict';

const libAPI='https://api.cdnlibs.org/api/manga';
const lib={name:'MangaLib',ref:'https://mangalib.me/',
  async search(q,signal){let r=await json(libAPI+'?site_id%5B%5D=1&q='+enc(q),this.ref,'1',signal);return r.data.filter(x=>!excludedFormat(x)&&(!x.site_id||Number(x.site_id)===1)).map(x=>({id:x.slug_url,...publication(x.releaseDate||x.release_date,x.type),ratingScale:Number(x.rating?.bestRating??x.rating?.max??10),rating:tenPointRating(x.rating?.average,x.rating?.bestRating??x.rating?.max??10,x.rating?.votes),votes:Number(x.rating?.votes)||null,lastChapterAt:x.last_chapter_at,sourceGenres:(Array.isArray(x.genres)?x.genres:[]).map(g=>g.name||g).filter(g=>typeof g==='string'),count:x.chapters_count,title:x.rus_name||x.name,cover:x.cover?.default||x.cover?.md,names:strings([x.name,x.eng_name,x.otherNames,x.other_names])}));},
  async chapters(t){let base=libAPI+'/'+enc(t.id);let r=await json(base+'/chapters',this.ref,'1');
    if(!t.rating&&r.data.length)try{
      const info=(await json(base+'?fields%5B%5D=rating',this.ref,'1')).data;
      if(info){const score=tenPointRating(info.rating?.average,info.rating?.bestRating??info.rating?.max??10,info.rating?.votes);
        if(score){t.rating=score;t.ratingScale=Number(info.rating?.bestRating??info.rating?.max??10);}Object.assign(t,publication(info.releaseDate||info.release_date,info.type));}
    }catch{}
    return cleanChapters(r.data.flatMap(x=>{
      if(x.is_locked===true||x.is_paid===true)return [];
      const b=x.branches?.find(b=>b.is_locked!==true&&b.is_paid!==true);
      if(x.branches?.length&&!b)return [];
      return [{...chapter(base+'/chapter?number='+enc(x.number)+'&volume='+enc(x.volume)+(b?.branch_id?'&branch_id='+enc(b.branch_id):''),x.number,x.volume),updated:x.created_at||b?.created_at||''}];
    }));
  },
  async pages(c){
    const r=await json(c.id,this.ref,'1'),data=r.data;
    if(data?.is_paid===true)throw accessError('paid');
    if(data?.is_locked===true||data?.is_available===false||data?.is_forbidden===true)throw accessError('restricted');
    return (data?.pages||[]).map(p=>/^https:\/\//.test(p.url)?p.url:'https://img3.cdnlibs.org/'+p.url.replace(/^\/+/,'')); 
  }
};

sources.push(lib);
