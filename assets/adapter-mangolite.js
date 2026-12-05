'use strict';

const mango={name:'Mango Lite',ref:'https://mangolite.org',siteReader:true,
  async search(q,signal){
    const rows=await json(this.ref+'/api/search?q='+enc(q),this.ref,'',signal);
    return rows.filter(x=>!excludedFormat(x)&&/^[\w-]+$/.test(x.slug)&&(!x.content_type||/^(?:manga|manhwa|manhua|comic|webtoon)$/i.test(x.content_type)))
      .map(x=>{const names=strings([x.title?.split(/\s+\/\s+/)]);return {id:this.ref+'/manhwa/'+enc(x.slug),title:names[0],names,sourceGenres:Array.isArray(x.genre)?x.genre:[],cover:abs(x.cover,this.ref)};});
  },
  readContext(t,doc){
    const genres=flightArray(doc,'genres').filter(x=>typeof x==='string');
    if(genres.length)t.sourceGenres=genres;
    t.ageCatalog=[...doc.querySelectorAll('a[href="/genre/18-plus"]')].some(a=>/18\+|эротика/i.test(a.textContent));
    t.similarCandidates=flightArray(doc,'initialSimilar').filter(row=>row.title&&/^[\w-]+$/.test(row.slug||row.id)).slice(0,12)
      .map(row=>({title:row.title.split(/\s+\/\s+/)[0],id:this.ref+'/manhwa/'+(row.slug||row.id)}));
  },
  async genreMatches(t){
    if(!t.ageCatalog)return [];
    const key=this.ref+'/genre/18-plus';
    if(!this.genrePage||Date.now()-this.genrePage.at>300000){
      const job=html(key,this.ref).then(({doc})=>[...doc.querySelectorAll('a[data-type][href^="/manhwa/"]')].flatMap(a=>{
        const path=a.getAttribute('href'),image=a.querySelector('img');
        if(!/^\/manhwa\/[\w-]+$/.test(path)||!image?.alt||![...a.querySelectorAll('div')].some(el=>el.textContent.trim()==='18+'))return [];
        const tags=a.querySelectorAll('p')[1]?.textContent.split('·').map(g=>g.trim()).filter(Boolean)||[];
        return [{id:this.ref+path,title:image.alt,sourceGenres:[...tags,'18+'],cover:abs(image.getAttribute('src'),this.ref)}];
      }));
      this.genrePage={at:Date.now(),job};
      job.catch(()=>{if(this.genrePage?.job===job)this.genrePage=null;});
    }
    const genres=t.sourceGenres.filter(g=>!['18+','Эротика'].includes(g));
    return (await this.genrePage.job).map(item=>({item,score:item.sourceGenres.filter(g=>genres.includes(g)).length}))
      .filter(row=>row.score>0).sort((a,b)=>b.score-a.score).map(row=>row.item);
  },
  async chapters(t){
    const p=await html(t.id,this.ref);
    const allowed=new URL(t.id).pathname+'/chapter/';
    Object.assign(t,documentMeta(p));
    this.readContext(t,p.doc);
    const rows=flightArray(p.doc,'chapters').filter(c=>c.num!=null).map(c=>
      chapter(this.ref+allowed+enc(c.num),c.num,c.volume,c.title));
    if(!rows.length){checkAccess(p.body,p.url);throw Error('Список глав недоступен');}
    return cleanChapters(rows);
  }
};

sources.push(mango);
