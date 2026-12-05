'use strict';

function shiVote(p){
  const scales=[...p.doc.querySelectorAll('span')].map(el=>el.textContent.trim().match(/^(\d+(?:[.,]\d+)?)\s*\/\s*(10|5)$/)).filter(Boolean);
  const choice=scales.find(match=>match[2]==='10')||scales[0];
  if(!choice)return documentMeta(p);
  const ratingScale=Number(choice[2]);
  return {rating:tenPointRating(choice[1],ratingScale),ratingScale};
}
function shiScore(p){return shiVote(p).rating??null;}
function shiPublication(page){
  const spans=[...page.doc.querySelectorAll('span')];
  const year=spans.find(el=>/^год\s*:$/i.test(el.textContent.trim()))?.nextElementSibling?.textContent.trim();
  const kind=spans.find(el=>el.classList.contains('tracking-widest')&&publication(null,el.textContent).format)?.textContent;
  return publication(year,kind);
}
const shi={name:'Manga-Shi',ref:'https://manga-shi.org',
  async search(q,signal){
    const p=await html(this.ref+'/api/search/suggest/?q='+enc(q),this.ref,signal);
    const box=p.doc.querySelector('#search-suggest-root');
    if(!box){checkAccess(p.body,p.url);throw Error('Не удалось разобрать подсказки Manga-Shi');}
    const hits=[];
    for(const a of box.querySelectorAll('a[data-search-suggest-item][href]')){
      const id=abs(a.getAttribute('href'),p.url);
      if(!id||new URL(id).origin!==this.ref||!/^\/manga\/[^/]+\/$/.test(new URL(id).pathname))continue;
      const image=a.querySelector('img');
      const title=a.querySelector('.text-white.truncate')?.textContent.trim()||image?.alt;
      if(!title)continue;
      const names=strings(title.split(/\s+\/\s+/));
      hits.push({id,title:names[0],names,cover:abs(image?.getAttribute('src'),p.url),count:Number(a.textContent.match(/(\d+)\s*гл\./i)?.[1])||0});
    }
    return unique(hits,t=>t.id);
  },
  async chapters(t){
    const p=await html(t.id,this.ref);
    const cover=abs(p.doc.querySelector('img[alt^="Обложка манги"]')?.getAttribute('src'),p.url);
    const meta=documentMeta(p);
    Object.assign(t,meta,shiPublication(p),shiVote(p),{cover:cover||meta.cover||t.cover});
    if(!p.doc.querySelector('.chapter-title'))checkAccess(p.body,p.url);
    const menu=await html(new URL('reader-chapters/',t.id).href,t.id);
    const rows=[];
    for(const a of menu.doc.querySelectorAll('a[data-search][href]')){
      const id=abs(a.getAttribute('href'),menu.url);
      if(!id||!id.startsWith(t.id))continue;
      const label=(a.querySelector('span.truncate')?.textContent||a.textContent).replace(/\s+/g,' ').trim();
      const number=label.match(/глава\s*([\d]+(?:[.,]\d+)?)/i)?.[1];
      const volume=label.match(/том\s*(\d+)/i)?.[1];
      rows.push(chapter(id,number?.replace(',','.'),volume,label));
    }
    if(!rows.length){checkAccess(menu.body,menu.url);throw Error('Список глав недоступен');}
    return cleanChapters(rows);
  },
  async pages(c){
    const p=await html(c.id,this.ref);
    const urls=[...p.doc.querySelectorAll('.reader-pages img.reader-image')].map(img=>
      abs(img.getAttribute('data-src')||img.getAttribute('src'),p.url)).filter(Boolean);
    if(!urls.length){checkAccess(p.body,p.url);throw Error('Не удалось получить страницы главы');}
    return [...new Set(urls)];
  }
};

sources.push(shi);
