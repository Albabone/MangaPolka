const test=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('../assets/discovery-index');
const rows=[
  {id:1,title:'Токийский гуль',names:['Tokyo Ghoul','東京喰種']},
  {id:2,title:'Токийский гуль:re',names:['Tokyo Ghoul:re']},
  {id:3,title:'Берсерк',names:['Berserk','ベルセルク'],authors:['Kentaro Miura'],tags:['Dark Fantasy']}
];
test('Alternative scripts, partial titles, typo and transliteration preserve identity',()=>{
  const find=build(rows);
  for(const q of ['Берсерк','Berserk','ベルセルク','Bersrk','Берсрек','Berse'])assert.equal(find(q)[0]?.id,3,q);
  for(const q of ['Токийский гуль','tokiyskiy gul','東京喰種'])assert.equal(find(q)[0]?.id,1,q);
  assert.deepEqual(find('Tokyo Ghoul:re',true).map(r=>r.id),[2]);
  assert.deepEqual(find('missing гуль'),[]);
});
test('Author and theme match without becoming exact identity aliases',()=>{
  const find=build(rows);
  assert.equal(find('miura')[0].id,3);assert.equal(find('dark fantasy')[0].id,3);
  assert.deepEqual(find('miura',true),[]);
});
test('paged ranking retains tied matches and corrects keyboard layout without changing identity',()=>{
  const find=build([...rows,...Array.from({length:105},(_,i)=>({id:i+4,title:'Хроники '+i}))]);
  const ids=[];
  let cursor=null;
  do{
    const page=find.page('хроники',cursor,17);
    ids.push(...page.rows.map(r=>r.id));
    cursor=page.next;
  }while(cursor);
  assert.equal(new Set(ids).size,105);
  assert.equal(ids.length,105);
  assert.equal(find(',thcthr')[0].id,3);
  assert.equal(find('иукыукл')[0].id,3);
  assert.deepEqual(find(',thcthr',true),[]);
});

test('description is searchable but does not establish identity',()=>{
  const find=build([{id:1,title:'Путешествие',description:'Герои исследуют подземелья.'}]);
  assert.equal(find('подземелья')[0].id,1);
  assert.deepEqual(find('подземелья',true),[]);
});
