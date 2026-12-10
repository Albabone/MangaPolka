const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
test('all bundled entrypoint scripts and styles are permitted by the trusted WebView',()=>{
 const java=fs.readFileSync(path.join(root,'src/ru/shelf/reader/Reader.java'),'utf8');
 const literal=java.match(/if\(!p\.matches\(("(?:\\.|[^"\\])*")\)\)throw new IOException/);
 assert(literal);
 const allowed=new RegExp('^'+JSON.parse(literal[1])+'$');
 const html=fs.readFileSync(path.join(root,'assets/index.html'),'utf8');
 for(const match of html.matchAll(/(?:src|href)="([^":?]+\.(?:js|css))"/g)){
   assert(allowed.test('/'+match[1]),match[1]);
   assert(fs.existsSync(path.join(root,'assets',match[1])));
 }
});
