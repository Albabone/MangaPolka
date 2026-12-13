'use strict';

const DiscoveryIndex=(()=>{
  const alphabet='абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
  const latin='a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya'.split(' ');
  function fold(value){
    return String(value||'').normalize('NFKC').toLowerCase().replace(/[а-яё]/g,c=>latin[alphabet.indexOf(c)].replace('_','')).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  }
  function alternateLayout(query){
    const en="qwertyuiop[]asdfghjkl;'zxcvbnm,.",ru="йцукенгшщзхъфывапролджэячсмитьбю";
    const text=String(query||'').toLowerCase();
    if(/[a-z]/.test(text)&&/[а-яё]/.test(text))return '';
    const [from,to]=/[а-яё]/.test(text)?[ru,en]:[en,ru];
    return Array.from(text,c=>from.includes(c)?to[from.indexOf(c)]:c).join('');
  }
  function grams(value){
    const out=new Set();
    for(let i=0;i<value.length-1;i++)out.add(value.slice(i,i+2));
    return out;
  }
  function oneEdit(a,b){
    if(Math.abs(a.length-b.length)>1)return false;
    if(a.length>b.length)return oneEdit(b,a);
    let i=0;
    while(i<a.length&&a[i]===b[i])i++;
    if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
    return a.slice(i+1)===b.slice(i+1)||(a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
  }
  function score(q,name){
    if(q===name)return 100;
    if(name.startsWith(q))return 80;
    if(name.includes(q))return 65;
    return q.length>=4&&oneEdit(q,name)?50:0;
  }
  function build(rows,tags=[]){
    const synonyms=new Map();
    for(const tag of tags){
      const values=[tag.id,tag.name,...tag.aliases].map(fold);
      for(const value of values)synonyms.set(value,values);
    }
    const postings=new Map(),initial=new Map(),exactNames=new Map();
    const records=rows.map((row,i)=>{
      const names=[...new Set([row.title,...(row.names||[])].map(fold).filter(Boolean))];
      for(const name of names){
        if(!exactNames.has(name))exactNames.set(name,[]);
        exactNames.get(name).push(row);
      }
      const fields=[...(row.authors||[]),...(row.tags||[]),...(row.genres||[])].map(v=>fold(typeof v==='string'?v:v?.name)).filter(Boolean);
      for(const value of [...fields])if(synonyms.has(value))fields.push(...synonyms.get(value));
      for(const name of names){
        const words=name.split(' ');
        if(words.length>=2)fields.push(words.map(w=>w[0]).join(''));
      }
      const summary=typeof row.description==='string'?fold(row.description.slice(0,2000)):'';
      // Rows arrive in index order. Skip repeated occurrences within the same row.
      function post(index,key){
        const list=index.get(key);
        if(!list)index.set(key,[i]);
        else if(list[list.length-1]!==i)list.push(i);
      }
      for(const field of [...names,...fields,summary]){
        for(let pos=0;pos<field.length;pos++){
          post(initial,field[pos]);
          if(pos)post(postings,field.slice(pos-1,pos+1));
        }
      }
      return {row,names,fields,summary};
    });
    function candidates(q){
      const lists=[...grams(q)].map(k=>postings.get(k)||[]).sort((a,b)=>a.length-b.length);
      const ids=new Set();
      if(q.length===1){for(const id of initial.get(q)||[])ids.add(id);}
      else if(q.length>=4&&lists.length<=3){
        for(const c of new Set(q))for(const id of initial.get(c)||[])ids.add(id);
      }else{
        for(const list of lists.slice(0,q.length>=4?4:1))for(const id of list)ids.add(id);
      }
      return ids;
    }
    function page(query,after=null,limit=20){
      limit=Math.min(100,Math.max(1,Math.floor(limit)||20));
      const q=fold(query), corrected=fold(alternateLayout(query));
      if(!q)return {rows:[],next:null};
      const ids=candidates(q);
      if(corrected&&corrected!==q)for(const id of candidates(corrected))ids.add(id);
      const best=[];
      const compare=(a,b)=>b.rank-a.rank||a.id-b.id;
      let eligible=0;
      for(const id of ids){
        const {names,fields,summary}=records[id];
        const match=term=>Math.max(term.length>=4&&summary.includes(term)?20:0,...names.map(n=>score(term,n)),...fields.map(n=>score(term,n)*.45));
        const rank=Math.max(match(q),corrected&&corrected!==q?match(corrected)*.68:0);
        const item={id,rank};
        if(!rank||(after&&compare(item,after)<=0))continue;
        eligible++;
        if(best.length===limit&&compare(item,best[limit-1])>=0)continue;
        let pos=best.length;
        while(pos&&compare(item,best[pos-1])<0)pos--;
        best.splice(pos,0,item);
        if(best.length>limit)best.pop();
      }
      return {rows:best.map(hit=>records[hit.id].row),next:eligible>limit?best[best.length-1]:null};
    }
    const lookup=(query,exact=false)=>exact?(exactNames.get(fold(query))||[]).slice():page(query).rows;
    lookup.page=page;
    return lookup;
  }
  return {build,fold,score,alternateLayout};
})();
if(typeof module!=='undefined')module.exports=DiscoveryIndex;
