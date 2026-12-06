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
