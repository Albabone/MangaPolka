'use strict';

const hub={name:'MangaHub',ref:'https://mangahub.cc',
  async search(q,signal){
    const search=async term=>{
      const p=await html(this.ref+'/search?q='+enc(term),this.ref,signal);
      const hits=[];
      for(const a of p.doc.querySelectorAll('.horizontal_titles_place a[href^="/manga/"]')){
        const names=strings((a.querySelector('.horizontal_title_info_title_name')?.textContent||'').split(/\s+\/\s+/).map(x=>x.trim()));
        const id=abs(a.getAttribute('href'),this.ref);
        if(names.length&&id&&/^\/manga\/[^/]+$/.test(new URL(id).pathname))hits.push({id,title:names[0],names,cover:abs(a.querySelector('.title_image')?.dataset.src,this.ref)});
      }
      return hits;
    };
    const key=normalizeTitle(q);
    const hits=(await search(q)).filter(t=>titles(t).some(n=>normalizeTitle(n).includes(key)));
    if(hits.length)return hits;
    const word=key.split(' ').find(w=>w.length>=4);
    if(!word||word===key)return [];
    return (await search(word)).filter(t=>titles(t).some(n=>normalizeTitle(n).includes(key)));
  },
  async chapters(t){
    const p=await html(t.id,this.ref),box=p.doc.querySelector('.chapters_container');
    if(!box){checkAccess(p.body,p.url);throw Error('Список глав недоступен');}
    Object.assign(t,documentMeta(p));
    const rows=[];
    for(const a of box.querySelectorAll('a[href]')){
      const id=abs(a.getAttribute('href'),p.url);
      if(!id||!id.startsWith(t.id+'/'))continue;
      const parts=new URL(id).pathname.match(/\/v([\d.]+)\/c([\d.]+)\/?$/);
      if(parts)rows.push(chapter(id,parts[2],parts[1]));
    }
    if(!rows.length&&box.querySelector('a[href="/user/login"]'))throw accessError('login');
    return cleanChapters(rows);
  },
  async pages(c){
    const p=await html(c.id,this.ref);
    const pages=[...p.doc.querySelectorAll('img.chapter_page_image')].map(img=>abs(img.dataset.src||img.getAttribute('src'),p.url)).filter(Boolean);
    if(!pages.length)checkAccess(p.body,p.url);
    return [...new Set(pages)];
  }
};

sources.push(hub);
