const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = name => fs.readFileSync(path.join(__dirname, '../assets', name), 'utf8');
function boot() {
  const calls = [];
  const context = vm.createContext({
    window: {},
    currentSession: 1,
    setTimeout,clearTimeout,
    transient:error=>/503|timeout/i.test(error.message),
    async verifyChapterPage(variant,pages){
      if(pages[0]==='404')throw Error('HTTP 404');
      return {verifiedIndex:0};
    },
    async chapterPages(adapter, row) {
      calls.push(adapter.name);
      return adapter.pages(row);
    }
  });
  vm.runInContext('let session = currentSession;', context);
  vm.runInContext(source('sources.js'), context);
  vm.runInContext(source('unified-chapters.js'), context);
  return { chapters: context.window.UnifiedChapters, calls };
}
const row = (id, n, v = '', url) => ({ id, n, v, url, label: 'Глава ' + n });
const edition = (name, rows, pages = async () => ['page']) =>
  ({ s: {name, pages}, t: { id: name }, key: name, label: name, language: 'ru', rows });
const values = items => JSON.parse(JSON.stringify(items));

test('merges editions, decimals and duplicate rows, keeping translators and chapter extras', () => {
  const { chapters } = boot();
  const first = edition('ru', [row('a', '1', '1'), row('b', '2,5'), row('extra', '')]);
  const later = edition('alt', [{...row('c', '1.0'), credits: [{name: 'Group'}]}, row('d', '2.50')]);
  const out = chapters.merge([first, later]);
  assert.deepEqual(values(out.map(c => [c.n, c.v, c.variants.length])), [['1','1',2],['2.5','',2],['','',1]]);
  assert.match(chapters.label(out[0].variants[1]), /Group/);
});

test('same chapter number in two known volumes remains separate', () => {
  const { chapters } = boot();
  const out = chapters.merge([edition('a', [row('1','1','1'),row('2','1','2')]),edition('b',[row('x','1')])]);
  assert.equal(out.length, 3);
  assert.deepEqual(values(out.map(c => c.v)), ['', '1', '2']);
});

test('missing numbers use verified series totals, excluding extras and adjacent seasons', () => {
  const { chapters } = boot();
  assert.equal(chapters.expected({ title: 'Tokyo Ghoul' }), 143);
  assert.equal(chapters.expected({ title: 'Токийский гуль:re' }), 179);
  assert.equal(chapters.expected({ title: 'Tokyo Ghoul: Jack' }), 0);
  assert.deepEqual(values(chapters.missing([row('1','1'),row('3','3'),row('4','3.5')], {title:'Example'})), []);
  assert.equal(chapters.missing([row('179','179')], {title:'Tokyo Ghoul:re'}).length, 178);
});

test('tries a healthy inline source after a failed manifest and never opens a publisher URL itself', async () => {
  const { chapters, calls } = boot();
  const broken = edition('broken', [row('1','1')], async () => { throw Error('HTTP 503'); });
  const healthy = edition('healthy', [row('1','1')], async () => ['image']);
  const publisher = edition('publisher',[row('1','1','','https://example.com')]);
  const [chapter] = chapters.merge([publisher,broken,healthy]);
  const owner = {t:{title:'Test'}};
  const out = await chapters.resolve(owner,chapter,1);
  assert.deepEqual(calls, ['broken','healthy']);
  assert.equal(out.variant.s.name,'healthy');
  assert.equal(chapters.route(owner,chapter).s.name,'healthy');
  assert.equal(chapters.rejectRoute(owner,chapter,out.variant),true);
  await assert.rejects(chapters.resolve(owner,chapter,1), /503/);
  assert.deepEqual(calls, ['broken','healthy','broken']);
});

test('without an inline source, preserves the external edition as an explicit option', async () => {
  const { chapters, calls } = boot();
  const [chapter] = chapters.merge([edition('publisher',[row('1','1','','https://example.com')])]);
  await assert.rejects(chapters.resolve({t:{title:'Test'}},chapter,1), /Нет страниц/);
  assert.equal(chapters.route({},chapter).row.url, 'https://example.com');
  assert.deepEqual(calls, []);
});


test('discards an undecodable image, stays on the requested language, and remembers the working edition', async () => {
  const {chapters,calls}=boot();
  const broken=edition('broken',[row('1','1'),row('2','2')],async()=>['404']);
  const english={...edition('english',[row('1','1'),row('2','2')]),language:'en'};
  const working=edition('working',[row('1','1'),row('2','2')],async()=>['image']);
  const [first,second]=chapters.merge([broken,english,working]);
  const owner={s:broken.s,t:{title:'Test'},seriesKey:'test'};
  assert.equal((await chapters.resolve(owner,first,1)).variant.s.name,'working');
  assert.equal((await chapters.resolve(owner,second,1)).variant.s.name,'working');
  assert.deepEqual(calls,['broken','working','working']);
  const [untranslated]=chapters.merge([english]);
  await assert.rejects(chapters.resolve({s:broken.s,t:owner.t},untranslated,1),/выбранном языке/);
  assert.deepEqual(calls,['broken','working','working']);
});

test('inferred gaps do not count numbered parts or renumbered volumes as missing',()=>{
  const {chapters}=boot();
  const t={title:'One Punch Man'};
  assert.deepEqual(values(chapters.missing([row('1','1'),row('a','2.1'),row('b','2.2'),row('4','4')],t)),[]);
  assert.deepEqual(values(chapters.missing([row('1','1','1'),row('6','6','1'),row('a','1','2')],t)),[]);
});

test('fractional chapters retain their own sequence and translations',()=>{
  const {chapters}=boot();
  const rows=chapters.merge([edition('a',['1.3','1.03','1','1.01','2'].map(n=>row(n,n,'1'))),
    edition('b',[row('translated','1,03','1')])]);
  assert.deepEqual(values(rows.map(c=>[c.n,c.variants.length])),[['1',1],['1.01',1],['1.03',2],['1.3',1],['2',1]]);
});

require('./discovery.cjs');

test('Android serves every script and stylesheet loaded by the app shell',()=>{
  const root=path.join(__dirname,'..');
  const activity=fs.readFileSync(path.join(root,'src/ru/shelf/reader/Reader.java'),'utf8');
  const pattern=activity.match(/if\(!p\.matches\(("(?:[^"\\]|\\.)*")\)\)throw new IOException/);
  assert.ok(pattern,'native asset route is present');
  const allowed=new RegExp('^'+JSON.parse(pattern[1])+'$');
  const html=fs.readFileSync(path.join(root,'assets/index.html'),'utf8');
  for(const [,name] of html.matchAll(/(?:src|href)="([^"]+\.(?:css|js))"/g)){
    assert.ok(allowed.test('/'+name),'Android must serve '+name);
    assert.ok(fs.existsSync(path.join(root,'assets',name)));
  }
  assert.equal(allowed.test('/login.js'),false);
});
for(const code of [403,404,429,500]){
  test('HTTP '+code+' falls back to the same chapter in Russian',async()=>{
    const {chapters}=boot();
    const broken=edition('failed',[row('first','1.03')],async()=>{throw Error('HTTP '+code);});
    const other=edition('other',[row('next','1.3'),row('right','1.03')]);
    const [target]=chapters.merge([broken,other]);
    const result=await chapters.resolve({s:broken.s,t:{title:'Test'}},target,1);
    assert.equal(result.variant.row.id,'right');
  });
}
