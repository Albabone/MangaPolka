const {test}=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('../assets/discovery-index');
for(const size of [10000,30000,50000]){
  test('bounded discovery page on '+size+' generated test records',()=>{
    const fixtures=Array.from({length:size},(_,i)=>({id:i,title:'Контрольный образец '+i,names:['Benchmark record '+i]}));
    const find=build(fixtures);
    const first=find.page('Контрольный',null,40);
    const second=find.page('Контрольный',first.next,40);
    assert.equal(new Set([...first.rows,...second.rows].map(r=>r.id)).size,80);
    assert.equal(find('Benchmark record '+(size-1),true)[0].id,size-1);
  });
}
