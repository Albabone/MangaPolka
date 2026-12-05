'use strict';

const acomics={name:'Авторский Комикс',ref:'https://acomics.ru',
  async search(q,signal){
    const p=await html(this.ref+'/search?keyword='+enc(q),this.ref,signal);
    return Array.from(p.doc.querySelectorAll('.serial-card'),card=>{
      const a=card.querySelector('.title a[href]'),image=card.querySelector('.cover img');
      return {id:abs(a?.getAttribute('href'),this.ref),title:a?.textContent.trim(),count:parseInt(card.querySelector('.issue-count')?.textContent,10),
        description:card.querySelector('.about')?.textContent,cover:abs(image?.dataset.realSrc,this.ref)};
    }).filter(t=>t.title&&t.id&&new URL(t.id).origin===this.ref&&/^\/~[^/]+$/.test(new URL(t.id).pathname));
  },
  async chapters(t){
    const p=await html(t.id+'/1',this.ref);checkAccess(p.body,p.url);
    const path=new URL(t.id).pathname+'/';
    const numbers=Array.from(p.doc.querySelectorAll('a[href]'),a=>{
      const u=new URL(a.getAttribute('href'),p.url),suffix=u.pathname.slice(path.length);
      return u.pathname.startsWith(path)&&/^\d+$/.test(suffix)?Number(suffix):0;
    });
    const last=Math.max(t.count||0,...numbers);
    if(!last||!p.doc.querySelector('img.issue'))throw Error('Список выпусков недоступен');
    return Array.from({length:last},(_,i)=>chapter(t.id+'/'+(i+1),i+1,'','Выпуск '+(i+1)));
  },
  async pages(c){const p=await html(c.id,this.ref);checkAccess(p.body,p.url);return Array.from(p.doc.querySelectorAll('img.issue'),i=>abs(i.getAttribute('src'),p.url)).filter(Boolean);}
};

sources.push(acomics);
