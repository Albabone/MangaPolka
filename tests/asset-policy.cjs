const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
test('publisher WebView has no app bridge or local file access',()=>{
  const java=fs.readFileSync(path.join(__dirname,'../src/ru/shelf/reader/Reader.java'),'utf8');
  assert.equal(java.match(/\.addJavascriptInterface\(/g).length,1);
  assert.match(java,/web\.addJavascriptInterface\(new Bridge\(\),"App"\)/);
  for(const view of ['siteView','web']){
    for(const setting of ['AllowContentAccess','AllowFileAccess']){
      assert.ok(java.includes(view+'.getSettings().set'+setting+'(false)'));
    }
  }
});
