'use strict';

const poisk={name:'МангаПоиск',ref:'https://mangapoisk.me',
  async search(q,signal){
    const p=await html(this.ref+'/search?q='+enc(q),this.ref,signal);
    return titleLinks(p,'a[title][href^="/manga/"]',/^\/manga\/[^/]+$/);
  },
  async props(url){
    const p=await html(url,this.ref),data=p.doc.querySelector('[data-page]')?.dataset.page;
    if(!data){checkAccess(p.body,p.url);throw Error('Сайт изменил формат страницы');}
    return JSON.parse(data).props;
  },
  async chapters(t){
    let url=t.id+'?tab=chapters',rows=[];const seen=new Set();
    while(url&&!seen.has(url)&&new URL(url).origin===this.ref){
      seen.add(url);
      const p=await this.props(url),m=p.manga.data,list=p.chapters;
      t.count=m.chapters_count;t.description=plainDescription(m.description);
      t.cover=abs(m.poster?.medium||m.poster?.url,this.ref);
      if(!Array.isArray(list?.data))throw Error('Список глав недоступен');
      for(const c of list.data)rows.push(chapter(abs(c.link,this.ref),c.number,c.volume));
      url=abs(list.links?.next,this.ref);
    }
    return cleanChapters(rows);
  },
  async pages(c){const p=await this.props(c.id);return (p.chapter?.data?.pages||[]).map(x=>abs(x.link,c.id)).filter(Boolean);}
};
