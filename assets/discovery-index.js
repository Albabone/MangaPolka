'use strict';

const DiscoveryIndex=(()=>{
  const alphabet='абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
  const latin='a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya'.split(' ');
  function fold(value){
    return String(value||'').normalize('NFKC').toLowerCase().replace(/[а-яё]/g,c=>latin[alphabet.indexOf(c)].replace('_','')).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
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
      const keys=new Set();
      for(const name of [...names,...fields]){
        for(const g of grams(name))keys.add(g);
        for(const c of new Set(name)){
          if(!initial.has(c))initial.set(c,new Set());
          initial.get(c).add(i);
        }
      }
      for(const g of keys){if(!postings.has(g))postings.set(g,[]);postings.get(g).push(i);}
      return {row,names,fields};
    });
    return (query,exact=false)=>{
      const q=fold(query);
      if(!q)return [];
      if(exact)return (exactNames.get(q)||[]).slice(0,20);
      // A transposition can destroy at most three adjacent bigrams.
      // Every longer match must contain one of the four rarest query bigrams.
      const lists=[...grams(q)].map(k=>postings.get(k)||[]).sort((a,b)=>a.length-b.length);
      const ids=new Set();
      if(q.length===1){for(const id of initial.get(q)||[])ids.add(id);}
      else if(q.length>=4&&lists.length<=3){
        for(const c of new Set(q))for(const id of initial.get(c)||[])ids.add(id);
      }else{
        for(const list of lists.slice(0,q.length>=4?4:1))for(const id of list)ids.add(id);
      }
      const best=[];
      for(const id of ids){
        const {row,names,fields}=records[id];
        const rank=Math.max(0,...names.map(n=>score(q,n)),...fields.map(n=>score(q,n)*.45));
        if(rank>0&&(!exact||rank===100)){
          best.push({row,rank});
          best.sort((a,b)=>b.rank-a.rank);
          if(best.length>20)best.pop();
        }
      }
      return best.map(item=>item.row);
    };
  }
  return {build,fold,score};
})();
if(typeof module!=='undefined')module.exports=DiscoveryIndex;
