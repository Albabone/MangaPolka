'use strict';

function flightArray(doc,key){
  for(const script of doc.scripts){
    const payload=script.textContent.match(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/);
    if(!payload)continue;
    const line=JSON.parse(payload[1]),start=line.indexOf('"'+key+'":[');
    if(start<0)continue;
    const from=start+key.length+3,items=line.slice(from).match(/^\[(?:[^"\[\]]|"(?:\\.|[^"\\])*")*\]/);
    if(items)return JSON.parse(items[0]);
  }
  return [];
}
const tl={name:'MangaTL',ref:'https://mangatl.app',
  async search(q,signal){
    const p=await html(this.ref+'/search?q='+enc(q),this.ref,signal),hits=[];
    for(const a of p.doc.querySelectorAll('a[href^="/manga/"]')){
      const u=new URL(a.getAttribute('href'),p.url),title=a.querySelector('img')?.alt||u.searchParams.get('q');
      if(!title||!/^\/manga\/[^/]+$/.test(u.pathname)||u.pathname.includes('--'))continue;
      if(normalizeTitle(title).includes(normalizeTitle(q)))hits.push({title,id:this.ref+u.pathname});
    }
    return unique(hits,x=>x.id);
  },
  async chapters(t){
    const p=await html(t.id,this.ref);Object.assign(t,documentMeta(p));
    const rows=flightArray(p.doc,'chapters').filter(x=>x.source==='mangabuff');
    if(!rows.length){checkAccess(p.body,p.url);throw Error('Список глав недоступен');}
    return cleanChapters(rows.map(x=>chapter(t.id+'/'+enc(x.volume)+'/'+enc(x.number),x.number,x.volume)));
  },
  async pages(c){
    const p=await html(c.id,this.ref),first=p.doc.querySelector('img[data-mtl-gen]')?.getAttribute('src');
    const imgs=flightArray(p.doc,'images');
    if(!first||!imgs.length){checkAccess(p.body,p.url);throw Error('Страницы не найдены');}
    return imgs.map(src=>{const u=new URL(first,p.url);if(u.pathname==='/api/img'){u.searchParams.set('u',src);return u.href;}return abs(src,p.url);}).filter(Boolean);
  }
};

sources.push(tl);
