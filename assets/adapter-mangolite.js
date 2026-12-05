'use strict';

const mango={name:'Mango Lite',ref:'https://mangolite.org',siteReader:true,
  async search(q,signal){
    const rows=await json(this.ref+'/api/search?q='+enc(q),this.ref,'',signal);
    return rows.filter(x=>!excludedFormat(x)&&/^[\w-]+$/.test(x.slug)&&(!x.content_type||/^(?:manga|manhwa|manhua|comic|webtoon)$/i.test(x.content_type)))
      .map(x=>{const names=strings([x.title?.split(/\s+\/\s+/)]);return {id:this.ref+'/manhwa/'+enc(x.slug),title:names[0],names,cover:abs(x.cover,this.ref)};});
  },
  async chapters(t){
    const p=await html(t.id,this.ref);
    const allowed=new URL(t.id).pathname+'/chapter/';
    Object.assign(t,documentMeta(p));
    const rows=flightArray(p.doc,'chapters').filter(c=>c.num!=null).map(c=>
      chapter(this.ref+allowed+enc(c.num),c.num,c.volume,c.title));
    if(!rows.length){checkAccess(p.body,p.url);throw Error('Список глав недоступен');}
    return cleanChapters(rows);
  }
};

sources.push(mango);
